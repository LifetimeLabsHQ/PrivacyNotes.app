//! The life of the pin and its secret on this device (own-storage.md, PR 4,
//! rules 2, 10, 14 and 15). Nothing here touches Tauri: the commands hold one
//! `Flow`, show the windows it asks for, send the requests it prepares, and
//! give it back the verdict of each answer. Its `Disk` is what the command
//! keeps in a file of the app's local data folder, which no command reads
//! back to the web view.
//!
//! - **Pending** (rule 2): the storage the setup tests, in memory, one at a
//!   time, dropped on a cancel, after `PENDING_FOR` and at a restart. A change
//!   of the URL style alone keeps the typed secret, after a Yes.
//! - **Pinned** (rule 10): the storage of one account on this device. Saved
//!   with its secret only after the person's Yes and a request with that
//!   secret that passed (rule 14): on the first device the setup commits after
//!   its whole test, on every other device the command's own check does.
//! - **The secret** is sealed on the device where it can be, and otherwise
//!   kept in memory only. A secret the storage refuses stops every request
//!   with it until a newly typed one goes out (rule 15); a newly typed secret
//!   replaces the old one only once a request with it passed.
//! - **Another device's storage** (`adopt`) is in use as soon as the person
//!   said Yes, but the storage saved before it stays in the file, and comes
//!   back when the new secret is refused, until a request with the new one
//!   passes. A newly typed secret at the notice works the same way against the
//!   secret it replaces.
//! - **After a removal** the kind, host and port of the last pin stay, for the
//!   window of the next new storage (rule 15), and so does the pause after a
//!   cancelled window, across a restart, unless the save at the removal failed
//!   and the file went whole.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::pin::{valid_password, Pin, RestorePin, StorageKind, Style, Target};
use super::prompt::{self, Ask, Before, Kind, Reply};
use super::names::Folder;
use super::request::{self, Built, Depth, Op, RestoreOp, Scope};
use super::send::Answer;
use super::store::Sealed;

/// How long the setup has for its test once the person said Yes.
pub const PENDING_FOR: Duration = Duration::from_secs(10 * 60);
/// The pause after a cancelled window before the next one may open.
pub const PAUSE_MS: u64 = 20_000;
/// How long a restore's storage and secret stay without a request (S6).
pub const RESTORE_IDLE_FOR: Duration = Duration::from_secs(30 * 60);
/// How long a restore's storage and secret stay at most, however often it reads.
pub const RESTORE_MAX_FOR: Duration = Duration::from_secs(2 * 60 * 60);
/// How long before that cap the app asks, in the restore's own window, whether to go on.
pub const RESTORE_ASK_BEFORE: Duration = Duration::from_secs(5 * 60);
/// The longest S3 secret access key taken (AWS 40 characters, R2 64).
const MAX_S3_SECRET_BYTES: usize = 256;

/// What the device keeps of a pin after its removal (rule 15).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Last {
    pub kind: StorageKind,
    pub host: String,
    pub port: Option<u16>,
}

impl Last {
    pub fn of(pin: &Pin) -> Last {
        Last { kind: pin.target_kind(), host: pin.host.clone(), port: pin.port }
    }

    pub fn authority(&self) -> String {
        match self.port {
            Some(p) => format!("{}:{p}", self.host),
            None => self.host.clone(),
        }
    }
}

/// The file's content. A field this version does not know is skipped, so a
/// file a newer version wrote still reads.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Disk {
    #[serde(default)]
    pub pin: Option<Pin>,
    #[serde(default)]
    pub sealed: Option<Sealed>,
    /// The sealed secret was refused by the storage.
    #[serde(default)]
    pub stopped: bool,
    #[serde(default)]
    pub last: Option<Last>,
    /// Unix milliseconds before which no window opens.
    #[serde(default)]
    pub pause_until: Option<u64>,
}

/// The device's store and the file, as the flow needs them.
pub trait Env {
    fn seal(&self, pin: &Pin, secret: &str) -> Result<Sealed, &'static str>;
    fn open(&self, pin: &Pin, sealed: &Sealed) -> Result<String, &'static str>;
    fn save(&self, disk: &Disk) -> Result<(), &'static str>;
}

/// Which storage a request of the web view is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Which {
    /// The one the setup tests.
    Pending,
    /// The one in use.
    Pinned,
}

/// What an answer says about the secret it was sent with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Passed,
    Refused,
    Other,
}

/// S3 `SignatureDoesNotMatch` and a WebDAV 401 refuse the secret. A key ID the
/// storage does not know is no secret problem: a new key is a new pin (rule 15).
pub fn judge(pin: &Pin, answer: &Result<Answer, &'static str>) -> Verdict {
    judge_target(&pin.target, answer)
}

/// `judge`, for a storage named by its target alone (a restore's has no account).
pub fn judge_target(target: &Target, answer: &Result<Answer, &'static str>) -> Verdict {
    match answer {
        Ok(a) if (200..300).contains(&a.status) => Verdict::Passed,
        Ok(a) => match target {
            Target::S3 { .. } if a.status == 403 && a.s3_code.as_deref() == Some("SignatureDoesNotMatch") => Verdict::Refused,
            Target::Webdav { .. } if a.status == 401 => Verdict::Refused,
            _ => Verdict::Other,
        },
        Err(_) => Verdict::Other,
    }
}

struct Held {
    text: String,
    /// Which secret this is, so the answer to a request with an older one
    /// cannot stop or save a newer one.
    id: u64,
    stopped: bool,
    on_device: bool,
    /// Newly typed and not passed yet: the first request that passes saves it.
    save_on_pass: bool,
}

struct Pending {
    pin: Pin,
    secret: Held,
    since: Instant,
    passed: bool,
}

struct Pinned {
    pin: Pin,
    /// The pin is in the file.
    saved: bool,
    /// The secret in the file, and whether the storage refused it.
    sealed: Option<Sealed>,
    sealed_stopped: bool,
    /// The secret in use.
    secret: Option<Held>,
    /// The secret a newly typed one replaces until that one passes.
    replaced: Option<Held>,
    /// The sealed secret has been opened, or tried, in this run.
    open_tried: bool,
}

/// A request ready to send.
pub struct Prepared {
    pub which: Which,
    pub pin: Pin,
    pub op: Op,
    pub built: Built,
    pub secret: String,
    id: u64,
}

/// What the setting may know: the storages, never the secret.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub pinned: Option<View>,
    /// `device`, `memory`, `unchecked` (typed, no request has passed yet),
    /// `refused`, or `none`.
    pub secret: &'static str,
    pub pending: Option<View>,
    /// A request with the pending storage has passed, so it can be committed.
    pub tested: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub kind: StorageKind,
    pub account: String,
    pub host: String,
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<Style>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
}

impl View {
    fn of(pin: &Pin) -> View {
        let mut view = View {
            kind: pin.target_kind(),
            account: pin.account.clone(),
            host: pin.host.clone(),
            port: pin.port,
            bucket: None,
            region: None,
            style: None,
            key_id: None,
            folder: None,
            user: None,
        };
        match &pin.target {
            Target::S3 { bucket, region, style, key_id } => {
                view.bucket = Some(bucket.clone());
                view.region = Some(region.clone());
                view.style = Some(*style);
                view.key_id = Some(key_id.clone());
            }
            Target::Webdav { folder, user } => {
                view.folder = Some(folder.clone());
                view.user = Some(user.clone());
            }
        }
        view
    }
}

/// A restore's secret: written over with zeros when it goes, and never
/// printed, copied to the file or sealed.
pub struct Zeroing(Vec<u8>);

#[cfg(test)]
thread_local! {
    /// How many secrets were written over in this test.
    static WIPES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

impl Zeroing {
    pub fn new(text: String) -> Zeroing {
        Zeroing(text.into_bytes())
    }

    pub fn as_str(&self) -> &str {
        std::str::from_utf8(&self.0).unwrap_or_default()
    }

    fn copy(&self) -> Zeroing {
        Zeroing(self.0.clone())
    }

    /// Zeros over every byte, where it lies. `black_box` keeps the writes: nothing reads them afterwards.
    fn wipe(&mut self) {
        for b in self.0.iter_mut() {
            *b = 0;
        }
        std::hint::black_box(&self.0);
        #[cfg(test)]
        WIPES.with(|w| w.set(w.get() + 1));
    }
}

impl Drop for Zeroing {
    fn drop(&mut self) {
        self.wipe();
    }
}

/// The storage a restore reads and its secret (S6): in memory only, apart
/// from the pinned and the pending storage, and gone at the restore's end,
/// after `RESTORE_IDLE_FOR` without a request, `RESTORE_MAX_FOR` after its
/// window answered whatever it reads (or after the person last said, in the
/// window that asks `RESTORE_ASK_BEFORE` before that, to go on), at a
/// sign-out, and at a restart.
struct RestoreSession {
    pin: RestorePin,
    secret: Zeroing,
    /// What the page that began the restore holds; a page loaded since holds none.
    token: String,
    began: Instant,
    used: Instant,
    /// The wall clock at those two moments (ms since 1970), beside the monotonic one, which stops while
    /// the machine sleeps on Linux, macOS and Android. Either clock ends the session.
    began_ms: u64,
    used_ms: u64,
    /// The window that asks whether to go on was shown for the cap that is coming.
    asked: bool,
    id: u64,
    /// The next page of the top level: the handle the page holds for it, and the storage's own token.
    page: Option<(String, String)>,
    /// How many handles this session has given out.
    pages: u32,
}

/// A restore's read, ready to send.
pub struct RestorePrepared {
    pub target: Target,
    pub op: Op,
    pub built: Built,
    pub secret: Zeroing,
    id: u64,
}

/// What the app's watch of a restore session finds (`Flow::restore_watch`).
pub enum Watch {
    /// No session is held: the watch ends.
    Gone,
    /// A session in its time.
    Held,
    /// The cap is near: the session's id, the window that asks whether to go on, and how long until the cap.
    Ask(u64, Ask, Duration),
}

pub struct Flow {
    restore: Option<RestoreSession>,
    /// The token of a restore that ended at its cap, or that the person did not let go on: the page that
    /// holds it is told so (`time-up`), until another restore begins or this one is ended by the page.
    restore_capped: Option<String>,
    /// A task of the app looks at the restore session once a minute (`commands::watch_restore`): one at most.
    restore_watched: bool,
    pending: Option<Pending>,
    pinned: Option<Pinned>,
    /// The saved storage another device's storage replaced, until that one passes.
    prior: Option<Pinned>,
    last: Option<Last>,
    pause_until: Option<u64>,
    next_id: u64,
}

/// A typed secret in the shape its kind allows: an S3 key is printable ASCII
/// (a pasted one loses the spaces around it), a WebDAV password is rule 3's.
fn checked_secret(pin: &Pin, text: String) -> Result<String, &'static str> {
    match pin.target {
        Target::S3 { .. } => s3_secret(&text).map(str::to_string).ok_or("bad-secret"),
        Target::Webdav { .. } => {
            if valid_password(&text) {
                Ok(text)
            } else {
                Err("bad-secret")
            }
        }
    }
}

/// An S3 secret access key as it is used: the typed text without the spaces around it, when it is one.
fn s3_secret(text: &str) -> Option<&str> {
    let t = text.trim();
    ((1..=MAX_S3_SECRET_BYTES).contains(&t.len()) && t.bytes().all(|b| (0x21..=0x7e).contains(&b))).then_some(t)
}

/// A restore's typed secret, held to the shape `checked_secret` holds one to. The typed text is the
/// secret itself, or is written over once the secret is taken from it.
fn checked_restore_secret(target: &Target, typed: Zeroing) -> Result<Zeroing, &'static str> {
    match target {
        Target::S3 { .. } => s3_secret(typed.as_str()).map(|t| Zeroing::new(t.to_string())).ok_or("bad-secret"),
        Target::Webdav { .. } => {
            if valid_password(typed.as_str()) {
                Ok(typed)
            } else {
                Err("bad-secret")
            }
        }
    }
}

/// How long ago a moment was, by the clock that says more: the monotonic one, or the wall clock, which
/// also counts the time a machine slept. A wall clock that was set back counts nothing.
fn elapsed(now: Instant, now_ms: u64, then: Instant, then_ms: u64) -> Duration {
    now.saturating_duration_since(then).max(Duration::from_millis(now_ms.saturating_sub(then_ms)))
}

/// A restore's token: 32 bytes in lowercase hex, as the command makes it.
fn is_restore_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether `given` is the session's token, compared in full whatever differs.
fn same_token(held: &str, given: &str) -> bool {
    held.len() == given.len() && held.bytes().zip(given.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

/// The check of rule 15: one request of the command's own choosing.
fn check_op(pin: &Pin) -> Op {
    match pin.target {
        Target::S3 { .. } => Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1 },
        Target::Webdav { .. } => Op::Propfind { depth: Depth::Zero, folder: Folder::Account },
    }
}

impl Flow {
    pub fn load(disk: Disk) -> Flow {
        let pinned = disk.pin.map(|pin| Pinned { pin, saved: true, sealed: disk.sealed, sealed_stopped: disk.stopped, secret: None, replaced: None, open_tried: false });
        Flow { restore: None, restore_capped: None, restore_watched: false, pending: None, pinned, prior: None, last: disk.last, pause_until: disk.pause_until, next_id: 0 }
    }

    pub fn disk(&self) -> Disk {
        let saved = self.pinned.as_ref().filter(|p| p.saved).or(self.prior.as_ref().filter(|p| p.saved));
        Disk {
            pin: saved.map(|p| p.pin.clone()),
            sealed: saved.and_then(|p| p.sealed.clone()),
            stopped: saved.is_some_and(|p| p.sealed.is_some() && p.sealed_stopped),
            last: self.last.clone(),
            pause_until: self.pause_until,
        }
    }

    fn next(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    fn held(&mut self, text: String, save_on_pass: bool) -> Held {
        Held { text, id: self.next(), stopped: false, on_device: false, save_on_pass }
    }

    fn before(&self) -> Before<'_> {
        match (&self.pinned, &self.last) {
            (Some(p), _) => Before::Pin(&p.pin),
            (None, Some(last)) => Before::Last(last),
            (None, None) => Before::None,
        }
    }

    /// A pause longer than `PAUSE_MS` from now means the clock went back; it is over.
    fn check_pause(&self, now_ms: u64) -> Result<(), &'static str> {
        match self.pause_until {
            Some(until) if now_ms < until && until - now_ms <= PAUSE_MS => Err("paused"),
            _ => Ok(()),
        }
    }

    fn pause(&mut self, now_ms: u64, env: &dyn Env) {
        self.pause_until = Some(now_ms + PAUSE_MS);
        let _ = env.save(&self.disk());
    }

    fn live_pending(&mut self, now: Instant) -> Option<&mut Pending> {
        if self.pending.as_ref().is_some_and(|p| now.saturating_duration_since(p.since) >= PENDING_FOR) {
            self.pending = None;
        }
        self.pending.as_mut()
    }

    /// The window for a storage the setup is about to test.
    pub fn begin_ask(&mut self, pin: &Pin, now: Instant, now_ms: u64) -> Result<Ask, &'static str> {
        self.check_pause(now_ms)?;
        if let Some(pending) = self.live_pending(now) {
            if !pending.secret.stopped && pin.differs_in_style_only(&pending.pin) {
                return Ok(prompt::for_style(pin));
            }
        }
        Ok(prompt::for_pin(pin, self.before()))
    }

    /// The person's answer to the window of `begin_ask` for `pin`.
    pub fn begin_reply(&mut self, pin: Pin, ask: &Ask, reply: Reply, now: Instant, now_ms: u64, env: &dyn Env) -> Result<(), &'static str> {
        match (ask.kind, reply) {
            (_, Reply::Cancel) => {
                self.pending = None;
                self.pause(now_ms, env);
                Err("cancelled")
            }
            (Kind::Confirm, Reply::Yes) => {
                let id = self.next();
                let pending = self.live_pending(now).filter(|p| !p.secret.stopped && pin.differs_in_style_only(&p.pin)).ok_or("no-pin")?;
                pending.pin = pin;
                pending.secret.id = id;
                pending.passed = false;
                pending.since = now;
                Ok(())
            }
            (Kind::Secret, Reply::Secret(text)) => {
                let text = checked_secret(&pin, text)?;
                let secret = self.held(text, false);
                self.pending = Some(Pending { pin, secret, since: now, passed: false });
                Ok(())
            }
            _ => Err("failed"),
        }
    }

    /// The setup was left: the pending storage goes, with its secret.
    pub fn cancel(&mut self) {
        self.pending = None;
    }

    /// Save the pending storage and its secret (rule 14). Answers where the
    /// secret is kept: `device`, or `memory` where the device has no store.
    pub fn commit(&mut self, now: Instant, env: &dyn Env) -> Result<&'static str, &'static str> {
        let pending = self.live_pending(now).ok_or("no-pin")?;
        if pending.secret.stopped {
            return Err("no-secret");
        }
        if !pending.passed {
            return Err("untested");
        }
        let Some(Pending { pin, mut secret, .. }) = self.pending.take() else { return Err("no-pin") };
        let sealed = env.seal(&pin, &secret.text).ok();
        secret.on_device = sealed.is_some();
        let kept = if secret.on_device { "device" } else { "memory" };
        self.pinned = Some(Pinned { pin, saved: true, sealed, sealed_stopped: false, secret: Some(secret), replaced: None, open_tried: true });
        self.prior = None;
        self.last = None;
        if env.save(&self.disk()).is_err() {
            // Nothing reached the file: the storage and its secret live in memory only.
            if let Some(p) = self.pinned.as_mut() {
                p.saved = false;
                p.sealed = None;
                if let Some(s) = p.secret.as_mut() {
                    s.on_device = false;
                }
            }
            return Ok("memory");
        }
        Ok(kept)
    }

    /// Every other device (rule 15): the person confirmed `pin` in the window
    /// of `adopt_ask` and typed its secret. Answers the check to send; its
    /// verdict saves both, drops the secret, or keeps both in memory.
    pub fn adopt(&mut self, pin: Pin, text: String) -> Result<Prepared, &'static str> {
        let text = checked_secret(&pin, text)?;
        let secret = self.held(text, true);
        // The saved storage stays in the file, and comes back on a refusal.
        let replaced = self.pinned.take();
        if self.prior.is_none() {
            self.prior = replaced.filter(|p| p.saved);
        }
        self.pinned = Some(Pinned { pin, saved: false, sealed: None, sealed_stopped: false, secret: Some(secret), replaced: None, open_tried: true });
        self.prepare_check()
    }

    /// The window of a storage this device takes from the key record.
    pub fn adopt_ask(&self, pin: &Pin, now_ms: u64) -> Result<Ask, &'static str> {
        self.check_pause(now_ms)?;
        Ok(prompt::for_pin(pin, self.before()))
    }

    /// The window of the notice's button (rule 15): the secret alone, for the storage in use.
    pub fn secret_ask(&self, now_ms: u64) -> Result<(Pin, Ask), &'static str> {
        self.check_pause(now_ms)?;
        let pinned = self.pinned.as_ref().ok_or("no-pin")?;
        Ok((pinned.pin.clone(), prompt::for_secret(&pinned.pin)))
    }

    /// The secret typed in `secret_ask`'s window for `pin`. The one on the
    /// device stays until a request with the new one passes.
    pub fn secret_reply(&mut self, pin: &Pin, text: String) -> Result<Prepared, &'static str> {
        if self.pinned.as_ref().map(|p| &p.pin) != Some(pin) {
            return Err("no-pin");
        }
        let text = checked_secret(pin, text)?;
        let secret = self.held(text, true);
        if let Some(pinned) = self.pinned.as_mut() {
            // The secret in use stays at hand until the new one passes.
            if let Some(old) = pinned.secret.replace(secret) {
                if pinned.replaced.is_none() {
                    pinned.replaced = Some(old);
                }
            }
            pinned.open_tried = true;
        }
        self.prepare_check()
    }

    /// A cancelled window of `adopt_ask` or `secret_ask`.
    pub fn cancelled(&mut self, now_ms: u64, env: &dyn Env) {
        self.pause(now_ms, env);
    }

    fn prepare_check(&mut self) -> Result<Prepared, &'static str> {
        let pinned = self.pinned.as_ref().ok_or("no-pin")?;
        let secret = pinned.secret.as_ref().ok_or("no-secret")?;
        let op = check_op(&pinned.pin);
        let built = request::build(&pinned.pin, &op)?;
        Ok(Prepared { which: Which::Pinned, pin: pinned.pin.clone(), op, built, secret: secret.text.clone(), id: secret.id })
    }

    /// A request of the web view, for the storage `which` of `account`.
    pub fn prepare(&mut self, which: Which, account: &str, op: Op, now: Instant, env: &dyn Env) -> Result<Prepared, &'static str> {
        match which {
            Which::Pending => {
                let pending = self.live_pending(now).filter(|p| p.pin.account == account).ok_or("no-pin")?;
                let built = request::build(&pending.pin, &op)?;
                if pending.secret.stopped {
                    return Err("no-secret");
                }
                Ok(Prepared { which, pin: pending.pin.clone(), op, built, secret: pending.secret.text.clone(), id: pending.secret.id })
            }
            Which::Pinned => {
                let id = self.next();
                let pinned = self.pinned.as_mut().filter(|p| p.pin.account == account).ok_or("no-pin")?;
                let built = request::build(&pinned.pin, &op)?;
                if pinned.secret.is_none() && !pinned.open_tried {
                    pinned.open_tried = true;
                    if let Some(text) = pinned.sealed.as_ref().and_then(|sealed| env.open(&pinned.pin, sealed).ok()) {
                        pinned.secret = Some(Held { text, id, stopped: pinned.sealed_stopped, on_device: true, save_on_pass: false });
                    }
                }
                let secret = pinned.secret.as_ref().filter(|s| !s.stopped).ok_or("no-secret")?;
                Ok(Prepared { which, pin: pinned.pin.clone(), op, built, secret: secret.text.clone(), id: secret.id })
            }
        }
    }

    /// What the answer to `prepared` means for its secret (rules 14 and 15).
    pub fn settle(&mut self, prepared: &Prepared, verdict: Verdict, env: &dyn Env) {
        match prepared.which {
            Which::Pending => {
                if let Some(pending) = self.pending.as_mut().filter(|p| p.secret.id == prepared.id) {
                    match verdict {
                        Verdict::Passed => pending.passed = true,
                        Verdict::Refused => pending.secret.stopped = true,
                        Verdict::Other => {}
                    }
                }
            }
            Which::Pinned => {
                let Some(pinned) = self.pinned.as_mut() else { return };
                let Some(secret) = pinned.secret.as_mut().filter(|s| s.id == prepared.id) else { return };
                match verdict {
                    Verdict::Passed if secret.save_on_pass => {
                        secret.save_on_pass = false;
                        pinned.sealed = env.seal(&pinned.pin, &secret.text).ok();
                        secret.on_device = pinned.sealed.is_some();
                        pinned.sealed_stopped = false;
                        pinned.saved = true;
                        pinned.replaced = None;
                        self.prior = None;
                        self.last = None;
                        if env.save(&self.disk()).is_err() {
                            // Nothing reached the file: memory only, as `commit` says.
                            if let Some(p) = self.pinned.as_mut() {
                                p.saved = false;
                                p.sealed = None;
                                if let Some(s) = p.secret.as_mut() {
                                    s.on_device = false;
                                }
                            }
                        }
                    }
                    Verdict::Passed | Verdict::Other => {}
                    Verdict::Refused if secret.save_on_pass && pinned.replaced.is_some() => {
                        // A newly typed secret is dropped; the one it replaced goes on.
                        pinned.secret = pinned.replaced.take();
                    }
                    Verdict::Refused if secret.save_on_pass && !pinned.saved => {
                        // Another device's storage whose first secret is refused:
                        // the storage saved before it comes back.
                        self.pinned = self.prior.take();
                    }
                    Verdict::Refused if secret.save_on_pass => {
                        // Dropped; the one on the device is read again.
                        pinned.secret = None;
                        pinned.open_tried = false;
                    }
                    Verdict::Refused => {
                        secret.stopped = true;
                        if secret.on_device {
                            pinned.sealed_stopped = true;
                            let _ = env.save(&self.disk());
                        }
                    }
                }
            }
        }
    }

    /// The restore's window (S6), for a storage with no account, beside the storage this device used.
    pub fn restore_ask(&self, pin: &RestorePin, now_ms: u64) -> Result<Ask, &'static str> {
        self.check_pause(now_ms)?;
        Ok(prompt::for_restore(pin, self.before()))
    }

    /// The person's answer to the window of `restore_ask` for `pin`. Answers the session's token.
    pub fn restore_reply(&mut self, pin: RestorePin, reply: Reply, token: String, now: Instant, now_ms: u64, env: &dyn Env) -> Result<String, &'static str> {
        match reply {
            Reply::Cancel => {
                // The window answered: a restore begun before it ends with it.
                self.restore = None;
                self.pause(now_ms, env);
                Err("cancelled")
            }
            Reply::Secret(text) => {
                let secret = checked_restore_secret(&pin.target, Zeroing::new(text))?;
                if !is_restore_token(&token) {
                    return Err("failed");
                }
                let id = self.next();
                // Only now does a session begun before give way, its secret written over as it goes.
                self.restore_capped = None;
                self.restore = Some(RestoreSession { pin, secret, token: token.clone(), began: now, used: now, began_ms: now_ms, used_ms: now_ms, asked: false, id, page: None, pages: 0 });
                Ok(token)
            }
            Reply::Yes => Err("failed"),
        }
    }

    /// A restore whose time is up ends here, its secret written over: `RESTORE_IDLE_FOR` without a
    /// request of its own, or `RESTORE_MAX_FOR` since its window answered or the person last said to go
    /// on, however often it read. Both are counted on the monotonic clock and on the wall clock
    /// (`elapsed`), and either ends it: the monotonic clock stops while the machine sleeps on Linux,
    /// macOS and Android, so a laptop closed overnight drops the secret when it wakes.
    pub fn restore_expire(&mut self, now: Instant, now_ms: u64) {
        let Some(r) = self.restore.as_ref() else { return };
        let idle = elapsed(now, now_ms, r.used, r.used_ms) >= RESTORE_IDLE_FOR;
        let capped = elapsed(now, now_ms, r.began, r.began_ms) >= RESTORE_MAX_FOR;
        // A restore nobody used went idle first, whatever its age: only one that read to its cap is told so.
        if capped && !idle {
            self.restore_capped = Some(r.token.clone());
        }
        if idle || capped {
            self.restore = None;
        }
    }

    /// A restore's session began: whether the app must start its watch (`commands::watch_restore`). False
    /// while one runs, so a second restore starts no second task; the one that runs sees the new session.
    pub fn restore_watch_begin(&mut self) -> bool {
        !std::mem::replace(&mut self.restore_watched, true)
    }

    /// The watch's look, once a minute: a session whose time is up ends here, and `RESTORE_ASK_BEFORE`
    /// before the cap the window that asks whether to go on is due, until it was shown (`restore_asked`).
    /// With no session the watch ends, and the next restore starts one again.
    pub fn restore_watch(&mut self, now: Instant, now_ms: u64) -> Watch {
        self.restore_expire(now, now_ms);
        let Some(r) = self.restore.as_ref() else {
            self.restore_watched = false;
            return Watch::Gone;
        };
        let left = RESTORE_MAX_FOR.saturating_sub(elapsed(now, now_ms, r.began, r.began_ms));
        if r.asked || left > RESTORE_ASK_BEFORE {
            return Watch::Held;
        }
        Watch::Ask(r.id, prompt::for_restore_continue(&r.pin), left)
    }

    /// The watch could not reach the flow and ends: the session is not left to nobody, it ends too.
    pub fn restore_watch_lost(&mut self) {
        self.restore = None;
        self.restore_watched = false;
    }

    /// The window that asks whether session `id` goes on is about to show. False when that session went.
    pub fn restore_asked(&mut self, id: u64) -> bool {
        match self.restore.as_mut().filter(|r| r.id == id) {
            Some(r) => {
                r.asked = true;
                true
            }
            None => false,
        }
    }

    /// The person's answer to that window. Yes: two more hours from this answer, with the same storage
    /// and the secret still held, and the ask comes again before they end. Cancel: the session ends here,
    /// and the next window is paused as after every cancel. No answer needs no call: the cap ends the
    /// session as before, and a Yes that comes after it renews nothing. Answers whether it goes on.
    pub fn restore_continue(&mut self, id: u64, reply: Reply, now: Instant, now_ms: u64, env: &dyn Env) -> bool {
        self.restore_expire(now, now_ms);
        // Only the session the window was shown for: a Yes nobody was asked for renews nothing.
        let Some(r) = self.restore.as_mut().filter(|r| r.id == id && r.asked) else { return false };
        match reply {
            Reply::Yes => {
                r.began = now;
                r.began_ms = now_ms;
                r.asked = false;
                true
            }
            Reply::Cancel => {
                let token = r.token.clone();
                self.restore = None;
                self.restore_capped = Some(token);
                self.pause(now_ms, env);
                false
            }
            // The window has no field: there is no secret it could answer.
            Reply::Secret(_) => false,
        }
    }

    /// The one way a command reaches the flow (`commands::with_flow`): a restore whose time is up ends
    /// first, whatever the command is, so its secret never waits for a read of the restore to go.
    pub fn at<T>(&mut self, now: Instant, now_ms: u64, work: impl FnOnce(&mut Flow) -> T) -> T {
        self.restore_expire(now, now_ms);
        work(self)
    }

    /// Whether a restore's session is held.
    pub fn restoring(&self) -> bool {
        self.restore.is_some()
    }

    /// The top level named a next page in its answer to `prepared`: the handle the page gets for it.
    /// The storage's own token stays here (on some servers it is a name of the bucket), and only the
    /// newest handle asks for a page. `None`: the listing ended.
    pub fn restore_page(&mut self, prepared: &RestorePrepared, next: Option<String>) -> Result<Option<String>, &'static str> {
        let session = self.restore.as_mut().filter(|r| r.id == prepared.id).ok_or("no-session")?;
        session.page = None;
        let Some(token) = next else { return Ok(None) };
        session.pages += 1;
        let handle = format!("page-{}", session.pages);
        session.page = Some((handle.clone(), token));
        Ok(Some(handle))
    }

    /// One read of the restore that holds `token`. `time-up` for the page whose restore ran to its cap.
    pub fn restore_prepare(&mut self, token: &str, op: &RestoreOp, now: Instant, now_ms: u64) -> Result<RestorePrepared, &'static str> {
        self.restore_expire(now, now_ms);
        if !self.restore.as_ref().is_some_and(|r| same_token(&r.token, token)) {
            // The page whose restore ran to its two hours is told so; every other page holds no session.
            return Err(if self.restore_capped.as_deref().is_some_and(|t| same_token(t, token)) { "time-up" } else { "no-session" });
        }
        let session = self.restore.as_mut().filter(|r| same_token(&r.token, token)).ok_or("no-session")?;
        // A next page of the top level is asked for by the session's own handle, never by a token of the page's.
        let mapped;
        let op = match op {
            RestoreOp::Top { continuation: Some(handle) } => {
                let token = session.page.as_ref().filter(|(held, _)| same_token(held, handle)).map(|(_, token)| token.clone()).ok_or("bad-request")?;
                mapped = RestoreOp::Top { continuation: Some(token) };
                &mapped
            }
            other => other,
        };
        // Only the restore's reads are built (`request::build_restore`); a refused one sends nothing and
        // does not count as a request.
        let (op, built) = request::build_restore(&session.pin, op)?;
        session.used = now;
        session.used_ms = now_ms;
        Ok(RestorePrepared { target: session.pin.target.clone(), op, built, secret: session.secret.copy(), id: session.id })
    }

    /// What the answer to `prepared` means for the restore's secret.
    pub fn restore_settle(&mut self, prepared: &RestorePrepared, verdict: Verdict) {
        // A secret the storage refused goes out with no second request (rule 15's stop): the session ends,
        // and the person types it again in a new window. Nothing is saved on a pass.
        if verdict == Verdict::Refused && self.restore.as_ref().is_some_and(|r| r.id == prepared.id) {
            self.restore = None;
        }
    }

    /// The restore ended, or the start screen opened: the session goes.
    pub fn restore_end(&mut self) {
        self.restore = None;
        self.restore_capped = None;
    }

    /// Rule 10: at a sign-out, an account switch, and once the move back has
    /// removed the storage's copies. The kind, host and port stay. A restore's
    /// session ends with it: no storage's secret outlives the person who typed it.
    pub fn remove(&mut self, env: &dyn Env) -> Result<(), &'static str> {
        self.restore = None;
        self.restore_capped = None;
        self.pending = None;
        self.prior = None;
        if let Some(pinned) = self.pinned.take() {
            self.last = Some(Last::of(&pinned.pin));
        }
        env.save(&self.disk()).map_err(|_| "io")
    }

    pub fn status(&self, now: Instant) -> Status {
        let secret = match &self.pinned {
            None => "none",
            Some(Pinned { secret: Some(s), .. }) if s.stopped => "refused",
            Some(Pinned { secret: Some(s), .. }) if s.save_on_pass => "unchecked",
            Some(Pinned { secret: Some(s), .. }) => {
                if s.on_device {
                    "device"
                } else {
                    "memory"
                }
            }
            Some(Pinned { sealed: Some(_), sealed_stopped: true, .. }) => "refused",
            Some(Pinned { sealed: Some(_), open_tried: false, .. }) => "device",
            Some(_) => "none",
        };
        let pending = self.pending.as_ref().filter(|p| now.saturating_duration_since(p.since) < PENDING_FOR);
        Status {
            pinned: self.pinned.as_ref().map(|p| View::of(&p.pin)),
            secret,
            pending: pending.map(|p| View::of(&p.pin)),
            tested: pending.is_some_and(|p| p.passed && !p.secret.stopped),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::own_storage::names::Name;
    use crate::own_storage::pin::PinRequest;
    use std::cell::{Cell, RefCell};

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
    const OTHER: &str = "0000000000000000000000000000000000000000000000000000000000000001";
    const UUID: &str = "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab";
    const T0: u64 = 1_800_000_000_000;

    /// A store that seals by prefixing, or answers `unsupported`, and a file in memory.
    struct Fake {
        store: Cell<bool>,
        file: RefCell<Option<Disk>>,
        opens: Cell<u32>,
        seals: Cell<u32>,
        saves: Cell<u32>,
    }

    impl Fake {
        fn new(store: bool) -> Fake {
            Fake { store: Cell::new(store), file: RefCell::new(None), opens: Cell::new(0), seals: Cell::new(0), saves: Cell::new(0) }
        }
        fn file(&self) -> Disk {
            self.file.borrow().clone().unwrap_or_default()
        }
    }

    impl Env for Fake {
        fn seal(&self, _pin: &Pin, secret: &str) -> Result<Sealed, &'static str> {
            self.seals.set(self.seals.get() + 1);
            if !self.store.get() {
                return Err("unsupported");
            }
            Ok(Sealed { handle: "so1.h".into(), nonce: "00".into(), sealed: format!("sealed:{secret}") })
        }
        fn open(&self, _pin: &Pin, sealed: &Sealed) -> Result<String, &'static str> {
            self.opens.set(self.opens.get() + 1);
            sealed.sealed.strip_prefix("sealed:").map(str::to_string).ok_or("failed")
        }
        fn save(&self, disk: &Disk) -> Result<(), &'static str> {
            self.saves.set(self.saves.get() + 1);
            *self.file.borrow_mut() = Some(disk.clone());
            Ok(())
        }
    }

    fn s3_at(account: &str, endpoint: &str, style: Style) -> Pin {
        Pin::parse(&PinRequest::S3 {
            account: account.into(),
            endpoint: endpoint.into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        })
        .unwrap()
    }

    fn s3() -> Pin {
        s3_at(ACCOUNT, "https://nas.example.net:9000", Style::Path)
    }

    fn dav() -> Pin {
        Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: "https://cloud.example.net/dav".into(), user: "anna".into() }).unwrap()
    }

    fn get() -> Op {
        Op::Get { name: Name::File { uuid: UUID.into() }, version_id: None }
    }

    fn answer(status: u16, code: Option<&str>) -> Result<Answer, &'static str> {
        Ok(Answer { status, headers: vec![], body: vec![], s3_code: code.map(str::to_string) })
    }

    /// The setup's window answered with `secret`.
    fn begun(flow: &mut Flow, env: &Fake, pin: Pin, secret: &str, now: Instant) {
        let ask = flow.begin_ask(&pin, now, T0).unwrap();
        assert_eq!(ask.kind, Kind::Secret);
        flow.begin_reply(pin, &ask, Reply::Secret(secret.into()), now, T0, env).unwrap();
    }

    fn send(flow: &mut Flow, env: &Fake, which: Which, verdict: Verdict, now: Instant) -> Prepared {
        let p = flow.prepare(which, ACCOUNT, get(), now, env).unwrap();
        flow.settle(&p, verdict, env);
        p
    }

    #[test]
    fn the_first_device_saves_both_only_after_a_request_passed() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), " sEcReT/key+1 ", now);
        assert_eq!(flow.commit(now, &env), Err("untested"));
        let p = send(&mut flow, &env, Which::Pending, Verdict::Other, now);
        assert_eq!(p.secret, "sEcReT/key+1", "the spaces around a paste go");
        assert_eq!(flow.commit(now, &env), Err("untested"));
        assert_eq!(env.file(), Disk::default(), "nothing in the file before the commit");
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        assert!(flow.status(now).tested);
        assert_eq!(flow.commit(now, &env), Ok("device"));
        let file = env.file();
        assert_eq!(file.pin, Some(s3()));
        assert_eq!(file.sealed.unwrap().sealed, "sealed:sEcReT/key+1");
        let status = flow.status(now);
        assert_eq!((status.secret, status.pending.is_none(), status.pinned.unwrap().bucket.as_deref()), ("device", true, Some("privacynotes")));
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "sEcReT/key+1");
    }

    #[test]
    fn a_device_without_a_store_keeps_the_secret_in_memory_only() {
        let (env, now) = (Fake::new(false), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, dav(), "pass word", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        assert_eq!(flow.commit(now, &env), Ok("memory"));
        let file = env.file();
        assert_eq!((file.pin.clone(), file.sealed.clone()), (Some(dav()), None), "the pin is saved, the secret is not");
        assert_eq!(flow.status(now).secret, "memory");
        // After a restart the storage is known and its secret is not: the notice asks.
        let mut again = Flow::load(file);
        assert_eq!(again.status(now).secret, "none");
        assert_eq!(again.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
    }

    #[test]
    fn the_pending_storage_goes_on_a_cancel_after_a_while_and_at_a_restart() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "secret", now);
        let later = now + PENDING_FOR;
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, get(), later, &env).err(), Some("no-pin"));
        assert_eq!(flow.commit(later, &env), Err("no-pin"));
        begun(&mut flow, &env, s3(), "secret", now);
        flow.cancel();
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, get(), now, &env).err(), Some("no-pin"));
        begun(&mut flow, &env, s3(), "secret", now);
        let restarted = Flow::load(env.file());
        assert!(restarted.status(now).pending.is_none());
    }

    #[test]
    fn a_cancelled_window_pauses_the_next_one_across_a_restart() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        let ask = flow.begin_ask(&s3(), now, T0).unwrap();
        assert_eq!(flow.begin_reply(s3(), &ask, Reply::Cancel, now, T0, &env), Err("cancelled"));
        assert_eq!(env.file().pause_until, Some(T0 + PAUSE_MS));
        let mut restarted = Flow::load(env.file());
        assert_eq!(restarted.begin_ask(&s3(), now, T0 + PAUSE_MS - 1).err(), Some("paused"));
        assert_eq!(restarted.adopt_ask(&s3(), T0 + 1).err(), Some("paused"));
        assert!(restarted.begin_ask(&s3(), now, T0 + PAUSE_MS).is_ok());
        // A clock set back does not make the pause longer.
        assert!(restarted.begin_ask(&s3(), now, T0 - 60_000).is_ok());
    }

    #[test]
    fn another_url_style_keeps_the_typed_secret_after_a_yes() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3_at(ACCOUNT, "https://s3.example.com", Style::Path), "secret", now);
        let first = send(&mut flow, &env, Which::Pending, Verdict::Other, now);
        let host = s3_at(ACCOUNT, "https://s3.example.com", Style::Host);
        let ask = flow.begin_ask(&host, now, T0).unwrap();
        assert_eq!(ask.kind, Kind::Confirm);
        assert!(ask.text().contains("Server: privacynotes.s3.example.com"));
        flow.begin_reply(host.clone(), &ask, Reply::Yes, now, T0, &env).unwrap();
        let p = flow.prepare(Which::Pending, ACCOUNT, get(), now, &env).unwrap();
        assert_eq!((p.secret.as_str(), p.built.url.host_str()), ("secret", Some("privacynotes.s3.example.com")));
        // A late answer to a request of the old style changes nothing.
        flow.settle(&first, Verdict::Passed, &env);
        assert!(!flow.status(now).tested);
        // Any other change asks for the secret again.
        let moved = s3_at(ACCOUNT, "https://s4.example.com", Style::Path);
        assert_eq!(flow.begin_ask(&moved, now, T0).unwrap().kind, Kind::Secret);
        // A Yes for a storage that is not the pending one with another style is refused.
        assert_eq!(flow.begin_reply(moved, &ask, Reply::Yes, now, T0, &env), Err("no-pin"));
    }

    #[test]
    fn a_refused_secret_stops_its_requests_until_a_new_one_is_typed() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "wrong", now);
        let p = flow.prepare(Which::Pending, ACCOUNT, get(), now, &env).unwrap();
        flow.settle(&p, judge(&p.pin, &answer(403, Some("SignatureDoesNotMatch"))), &env);
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
        assert_eq!(flow.commit(now, &env), Err("no-secret"));
        assert_eq!(flow.begin_ask(&s3(), now, T0).unwrap().kind, Kind::Secret, "the same storage asks for the secret again");
        begun(&mut flow, &env, s3(), "right", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        flow.commit(now, &env).unwrap();
        // In use: refused, stopped, and the stop is in the file.
        let p = flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap();
        flow.settle(&p, Verdict::Refused, &env);
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
        assert_eq!(flow.status(now).secret, "refused");
        assert!(env.file().stopped);
        let mut restarted = Flow::load(env.file());
        assert_eq!(restarted.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
        assert_eq!(restarted.status(now).secret, "refused");
        // A newly typed secret lifts the stop: its check goes out.
        let (pin, ask) = restarted.secret_ask(T0).unwrap();
        assert_eq!(ask.kind, Kind::Secret);
        let check = restarted.secret_reply(&pin, "newer".into()).unwrap();
        assert_eq!(check.op, Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1 });
        assert_eq!(restarted.status(now).secret, "unchecked");
        restarted.settle(&check, Verdict::Passed, &env);
        assert_eq!(restarted.status(now).secret, "device");
        let file = env.file();
        assert!(!file.stopped);
        assert_eq!(file.sealed.unwrap().sealed, "sealed:newer");
    }

    #[test]
    fn a_new_secret_replaces_the_old_one_only_once_a_request_with_it_passed() {
        let (env, now) = (Fake::new(true), Instant::now());
        env.save(&Disk { pin: Some(dav()), sealed: env.seal(&dav(), "old").ok(), ..Disk::default() }).unwrap();
        let mut flow = Flow::load(env.file());
        let (pin, _) = flow.secret_ask(T0).unwrap();
        let check = flow.secret_reply(&pin, "typo".into()).unwrap();
        assert_eq!(check.op, Op::Propfind { depth: Depth::Zero, folder: Folder::Account });
        flow.settle(&check, judge(&check.pin, &answer(401, None)), &env);
        // The typo is dropped and the one on the device is read again.
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "old");
        // A check the storage does not answer keeps the new one in memory,
        // requests go on with it, and the first that passes saves it.
        let check = flow.secret_reply(&pin, "new".into()).unwrap();
        flow.settle(&check, judge(&check.pin, &Err("timeout")), &env);
        assert_eq!(flow.status(now).secret, "unchecked");
        assert_eq!(env.file().sealed.clone().map(|s| s.sealed), Some("sealed:old".into()), "the old one stays in the file");
        let p = flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap();
        assert_eq!(p.secret, "new");
        flow.settle(&p, judge(&p.pin, &answer(207, None)), &env);
        assert_eq!(env.file().sealed.map(|s| s.sealed), Some("sealed:new".into()));
        assert_eq!(flow.status(now).secret, "device");
    }

    #[test]
    fn another_device_saves_after_its_own_check() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        assert_eq!(flow.adopt_ask(&s3(), T0).unwrap().kind, Kind::Secret);
        let check = flow.adopt(s3(), "secret".into()).unwrap();
        assert_eq!(env.file(), Disk::default());
        flow.settle(&check, Verdict::Passed, &env);
        assert_eq!(env.file().pin, Some(s3()));
        assert_eq!(flow.status(now).secret, "device");
        // Refused: the secret goes, nothing is saved, and the notice can ask again.
        let env = Fake::new(true);
        let mut flow = Flow::load(Disk::default());
        let check = flow.adopt(dav(), "wrong".into()).unwrap();
        flow.settle(&check, Verdict::Refused, &env);
        assert_eq!(env.file(), Disk::default());
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-pin"));
        assert!(flow.status(now).pinned.is_none(), "a refused storage is not kept");
        // Not answered: both stay in memory, and the first request that passes saves them.
        let mut flow = Flow::load(Disk::default());
        let check = flow.adopt(dav(), "right".into()).unwrap();
        flow.settle(&check, Verdict::Other, &env);
        assert_eq!(env.file(), Disk::default());
        send(&mut flow, &env, Which::Pinned, Verdict::Passed, now);
        assert_eq!(env.file().pin, Some(dav()));
    }

    #[test]
    fn a_request_is_only_for_the_account_and_kind_of_its_pin() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "secret", now);
        assert_eq!(flow.prepare(Which::Pending, OTHER, get(), now, &env).err(), Some("no-pin"));
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-pin"));
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, Op::Mkcol { folder: Folder::Account }, now, &env).err(), Some("wrong-kind"));
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        flow.commit(now, &env).unwrap();
        assert_eq!(flow.prepare(Which::Pinned, OTHER, get(), now, &env).err(), Some("no-pin"));
    }

    #[test]
    fn the_secret_on_the_device_is_opened_once_when_first_needed() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk { pin: Some(s3()), sealed: env.seal(&s3(), "kept").ok(), ..Disk::default() });
        assert_eq!(flow.status(now).secret, "device");
        assert_eq!(env.opens.get(), 0);
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "kept");
        flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap();
        assert_eq!(env.opens.get(), 1);
        // One that cannot be opened is tried once, then the notice asks.
        let mut flow = Flow::load(Disk { pin: Some(s3()), sealed: Some(Sealed { handle: "so1.h".into(), nonce: "00".into(), sealed: "broken".into() }), ..Disk::default() });
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-secret"));
        assert_eq!(env.opens.get(), 2);
        assert_eq!(flow.status(now).secret, "none");
    }

    #[test]
    fn a_removal_keeps_the_kind_host_and_port_for_the_next_window() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "secret", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        flow.commit(now, &env).unwrap();
        flow.remove(&env).unwrap();
        let file = env.file();
        assert_eq!((file.pin.clone(), file.sealed.clone()), (None, None));
        assert_eq!(file.last.clone(), Some(Last { kind: StorageKind::S3, host: "nas.example.net".into(), port: Some(9000) }));
        let mut restarted = Flow::load(file);
        assert_eq!(restarted.prepare(Which::Pinned, ACCOUNT, get(), now, &env).err(), Some("no-pin"));
        let ask = restarted.begin_ask(&dav(), now, T0).unwrap();
        assert!(ask.text().contains("S3 to WebDAV") && ask.text().contains("Replaces: S3: nas.example.net:9000"), "{}", ask.text());
        // A new storage confirmed and saved: the old one is no longer shown.
        begun(&mut restarted, &env, dav(), "pw", now);
        send(&mut restarted, &env, Which::Pending, Verdict::Passed, now);
        restarted.commit(now, &env).unwrap();
        assert_eq!(env.file().last, None);
    }

    #[test]
    fn a_pin_change_names_the_one_in_use() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk { pin: Some(s3()), ..Disk::default() });
        let ask = flow.begin_ask(&s3_at(ACCOUNT, "https://nas.example.net:9001", Style::Path), now, T0).unwrap();
        assert!(ask.lead.starts_with("The port changes."), "{}", ask.lead);
        let _ = env;
    }

    #[test]
    fn only_a_secret_of_its_kind_is_taken() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        for bad in ["", "   ", "has space", "tab\tkey", "\u{e9}t\u{e9}"] {
            let ask = flow.begin_ask(&s3(), now, T0).unwrap();
            assert_eq!(flow.begin_reply(s3(), &ask, Reply::Secret(bad.into()), now, T0, &env), Err("bad-secret"), "{bad:?}");
        }
        let ask = flow.begin_ask(&s3(), now, T0).unwrap();
        assert_eq!(flow.begin_reply(s3(), &ask, Reply::Secret("x".repeat(257)), now, T0, &env), Err("bad-secret"));
        let ask = flow.begin_ask(&dav(), now, T0).unwrap();
        assert_eq!(flow.begin_reply(dav(), &ask, Reply::Secret("line\nbreak".into()), now, T0, &env), Err("bad-secret"));
        assert!(flow.begin_reply(dav(), &ask, Reply::Secret(" sp\u{e4}ces kept ".into()), now, T0, &env).is_ok());
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, get(), now, &env).unwrap().secret, " sp\u{e4}ces kept ");
    }

    /// A fake whose file cannot be written.
    struct Full;
    impl Env for Full {
        fn seal(&self, _pin: &Pin, secret: &str) -> Result<Sealed, &'static str> {
            Ok(Sealed { handle: "so1.h".into(), nonce: "00".into(), sealed: format!("sealed:{secret}") })
        }
        fn open(&self, _pin: &Pin, _sealed: &Sealed) -> Result<String, &'static str> {
            Err("failed")
        }
        fn save(&self, _disk: &Disk) -> Result<(), &'static str> {
            Err("io")
        }
    }

    #[test]
    fn another_devices_storage_does_not_lose_the_saved_one() {
        let (env, now) = (Fake::new(true), Instant::now());
        env.save(&Disk { pin: Some(s3()), sealed: env.seal(&s3(), "kept").ok(), ..Disk::default() }).unwrap();
        // Refused: the saved storage comes back, in memory and in the file, even after a cancelled window.
        let mut flow = Flow::load(env.file());
        let check = flow.adopt(dav(), "wrong".into()).unwrap();
        flow.settle(&check, Verdict::Refused, &env);
        assert_eq!(flow.status(now).pinned.unwrap().host, "nas.example.net");
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "kept");
        flow.cancelled(T0, &env);
        assert_eq!((env.file().pin, env.file().sealed.map(|s| s.sealed)), (Some(s3()), Some("sealed:kept".into())));
        // Not answered: the new one is in use, the saved one stays in the file until a request passes.
        let check = flow.adopt(dav(), "new".into()).unwrap();
        flow.settle(&check, Verdict::Other, &env);
        assert_eq!(flow.status(now).pinned.unwrap().host, "cloud.example.net");
        flow.cancelled(T0, &env);
        assert_eq!(env.file().pin, Some(s3()), "the saved storage stays in the file");
        let p = flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap();
        flow.settle(&p, Verdict::Passed, &env);
        assert_eq!(env.file().pin, Some(dav()));
        // A removal after a refused one names the storage that was in use.
        let mut flow = Flow::load(Disk { pin: Some(s3()), ..Disk::default() });
        let check = flow.adopt(dav(), "wrong".into()).unwrap();
        flow.settle(&check, Verdict::Refused, &env);
        flow.remove(&env).unwrap();
        assert_eq!(env.file().last.map(|l| l.host), Some("nas.example.net".into()));
    }

    #[test]
    fn the_saved_storage_is_let_go_once_it_is_no_longer_needed() {
        let (env, now) = (Fake::new(true), Instant::now());
        let saved = || Disk { pin: Some(s3()), sealed: Fake::new(true).seal(&s3(), "kept").ok(), ..Disk::default() };
        // A removal during an unchecked adopt does not write the old storage back.
        let mut flow = Flow::load(saved());
        let check = flow.adopt(dav(), "new".into()).unwrap();
        flow.settle(&check, Verdict::Other, &env);
        flow.remove(&env).unwrap();
        assert_eq!((env.file().pin, env.file().sealed), (None, None), "a removal writes no storage back");
        // A pass lets it go: a later cancel writes the new storage, not the old one.
        let mut flow = Flow::load(saved());
        let check = flow.adopt(dav(), "new".into()).unwrap();
        flow.settle(&check, Verdict::Passed, &env);
        flow.cancelled(T0, &env);
        assert_eq!(env.file().pin, Some(dav()));
        // So does a commit of a new setup.
        let mut flow = Flow::load(saved());
        let check = flow.adopt(dav(), "new".into()).unwrap();
        flow.settle(&check, Verdict::Other, &env);
        begun(&mut flow, &env, s3_at(ACCOUNT, "https://other.example.net", Style::Path), "third", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        flow.commit(now, &env).unwrap();
        flow.cancelled(T0, &env);
        assert_eq!(env.file().pin.map(|p| p.host), Some("other.example.net".into()));
        // A second adopt before the first passed keeps the first saved storage.
        let mut flow = Flow::load(saved());
        let first = flow.adopt(dav(), "a".into()).unwrap();
        flow.settle(&first, Verdict::Other, &env);
        let second = flow.adopt(s3_at(ACCOUNT, "https://other.example.net", Style::Path), "b".into()).unwrap();
        flow.settle(&second, Verdict::Refused, &env);
        assert_eq!(flow.status(now).pinned.unwrap().host, "nas.example.net", "the storage saved before both comes back");
    }

    #[test]
    fn a_typo_after_an_unchecked_adopt_keeps_the_adopted_storage() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        let check = flow.adopt(dav(), "first".into()).unwrap();
        flow.settle(&check, Verdict::Other, &env);
        let (pin, _) = flow.secret_ask(T0).unwrap();
        let typo = flow.secret_reply(&pin, "typo".into()).unwrap();
        flow.settle(&typo, Verdict::Refused, &env);
        assert_eq!(flow.status(now).pinned.unwrap().host, "cloud.example.net");
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "first");
    }

    #[test]
    fn a_passed_secret_lets_the_replaced_one_go_and_the_first_replaced_stays() {
        let (env, now) = (Fake::new(false), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "one", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        flow.commit(now, &env).unwrap();
        // Two new secrets typed, neither answered: a refusal of the second brings back the first one in use.
        let (pin, _) = flow.secret_ask(T0).unwrap();
        let two = flow.secret_reply(&pin, "two".into()).unwrap();
        flow.settle(&two, Verdict::Other, &env);
        let three = flow.secret_reply(&pin, "three".into()).unwrap();
        flow.settle(&three, Verdict::Refused, &env);
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "one");
        // A pass lets the replaced one go: a later refusal leaves no secret behind it.
        let four = flow.secret_reply(&pin, "four".into()).unwrap();
        flow.settle(&four, Verdict::Passed, &env);
        let p = flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap();
        flow.settle(&p, Verdict::Refused, &env);
        assert_eq!(flow.status(now).secret, "refused");
    }

    #[test]
    fn a_pass_with_an_unwritable_file_says_memory() {
        let now = Instant::now();
        let mut flow = Flow::load(Disk::default());
        let check = flow.adopt(dav(), "pw".into()).unwrap();
        flow.settle(&check, Verdict::Passed, &Full);
        assert_eq!(flow.status(now).secret, "memory");
    }

    #[test]
    fn a_typo_at_the_notice_keeps_the_secret_in_memory() {
        let (env, now) = (Fake::new(false), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "working", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        assert_eq!(flow.commit(now, &env), Ok("memory"));
        let (pin, _) = flow.secret_ask(T0).unwrap();
        let check = flow.secret_reply(&pin, "typo".into()).unwrap();
        flow.settle(&check, Verdict::Refused, &env);
        assert_eq!(flow.status(now).secret, "memory");
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "working");
    }

    #[test]
    fn a_file_that_cannot_be_written_leaves_the_secret_in_memory() {
        let now = Instant::now();
        let fake = Fake::new(true);
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &fake, s3(), "secret", now);
        send(&mut flow, &fake, Which::Pending, Verdict::Passed, now);
        assert_eq!(flow.commit(now, &Full), Ok("memory"));
        assert_eq!(flow.status(now).secret, "memory");
    }

    #[test]
    fn a_newer_file_still_reads() {
        let disk: Disk = serde_json::from_str(r#"{"pauseUntil":5,"somethingNew":true}"#).unwrap();
        assert_eq!(disk.pause_until, Some(5));
    }

    #[test]
    fn the_verdicts() {
        let (s3, dav) = (s3(), dav());
        assert_eq!(judge(&s3, &answer(200, None)), Verdict::Passed);
        assert_eq!(judge(&s3, &answer(403, Some("SignatureDoesNotMatch"))), Verdict::Refused);
        for other in [answer(403, Some("InvalidAccessKeyId")), answer(401, None), answer(400, Some("InvalidArgument")), answer(403, Some("RequestTimeTooSkewed")), answer(404, Some("NoSuchKey")), Err("timeout")] {
            assert_eq!(judge(&s3, &other), Verdict::Other);
        }
        assert_eq!(judge(&dav, &answer(207, None)), Verdict::Passed);
        assert_eq!(judge(&dav, &answer(401, None)), Verdict::Refused);
        assert_eq!(judge(&dav, &answer(403, None)), Verdict::Other);
    }

    use crate::own_storage::pin::RestoreRequest;

    const TOKEN: &str = "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8";
    const TOKEN_2: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    const NONCE: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c";

    fn restore_s3_at(endpoint: &str) -> RestorePin {
        RestorePin::parse(&RestoreRequest::S3 { endpoint: endpoint.into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style: Style::Path, key_id: "PN7QK3M2H8XD4T6W".into() }).unwrap()
    }

    fn restore_s3() -> RestorePin {
        restore_s3_at("https://backup.example.net:9000")
    }

    fn restore_dav() -> RestorePin {
        RestorePin::parse(&RestoreRequest::Webdav { address: "https://cloud.example.net/dav".into(), user: "anna".into() }).unwrap()
    }

    fn top() -> RestoreOp {
        RestoreOp::Top { continuation: None }
    }

    /// The restore's window answered with `secret`.
    fn restoring(flow: &mut Flow, env: &Fake, pin: RestorePin, secret: &str, token: &str, now: Instant) {
        let ask = flow.restore_ask(&pin, T0).unwrap();
        assert_eq!((ask.kind, ask.heading), (Kind::Secret, "Restore from your storage"));
        assert_eq!(flow.restore_reply(pin, Reply::Secret(secret.into()), token.into(), now, T0, env), Ok(token.to_string()));
    }

    #[test]
    fn a_restore_reads_with_the_typed_secret_and_only_for_the_page_that_holds_its_token() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).err(), Some("no-session"), "nothing before the window");
        restoring(&mut flow, &env, restore_s3(), " sEcReT/key+1 ", TOKEN, now);
        let p = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        assert_eq!(p.secret.as_str(), "sEcReT/key+1", "the spaces around a paste go");
        assert_eq!((p.built.method, p.built.url.as_str()), ("GET", "https://backup.example.net:9000/privacynotes/?list-type=2&delimiter=%2F&max-keys=1000"));
        assert_eq!(p.target, restore_s3().target);
        let get = RestoreOp::Get { account: ACCOUNT.into(), name: Name::List { nonce: NONCE.into() } };
        assert_eq!(flow.restore_prepare(TOKEN, &get, now, T0).unwrap().built.url.path(), format!("/privacynotes/{ACCOUNT}/i/{NONCE}"));
        // A page that does not hold the token (one loaded since) reads nothing, and the session stays the first page's.
        for wrong in ["", TOKEN_2, TOKEN.get(..63).unwrap(), &format!("{TOKEN}0"), &TOKEN.to_uppercase()] {
            assert_eq!(flow.restore_prepare(wrong, &top(), now, T0).err(), Some("no-session"), "{wrong}");
        }
        assert!(flow.restore_prepare(TOKEN, &top(), now, T0).is_ok());
    }

    #[test]
    fn a_restore_goes_after_thirty_minutes_without_a_request() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let minute = Duration::from_secs(60);
        // Each request starts the thirty minutes again.
        assert!(flow.restore_prepare(TOKEN, &top(), now + 29 * minute, T0).is_ok());
        assert!(flow.restore_prepare(TOKEN, &top(), now + 58 * minute, T0).is_ok());
        let wipes = WIPES.with(|w| w.get());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + 58 * minute + RESTORE_IDLE_FOR, T0).err(), Some("no-session"));
        assert!(flow.restore.is_none(), "the storage and its secret are gone, not only refused");
        assert!(WIPES.with(|w| w.get()) > wipes, "and the secret was written over");
        // A request that is refused does not keep a session alive.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let history = RestoreOp::Get { account: ACCOUNT.into(), name: Name::History { id: UUID.into(), nonce: NONCE.into() } };
        assert_eq!(flow.restore_prepare(TOKEN, &history, now + 29 * minute, T0).err(), Some("wrong-kind"));
        assert_eq!(flow.restore_prepare(TOKEN_2, &top(), now + 29 * minute, T0).err(), Some("no-session"));
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + 30 * minute, T0).err(), Some("no-session"));
        // One second before the thirty minutes it still reads.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert!(flow.restore_prepare(TOKEN, &top(), now + RESTORE_IDLE_FOR - Duration::from_secs(1), T0).is_ok());
    }

    #[test]
    fn ending_a_restore_drops_the_session_and_zeroes_the_secret() {
        let mut secret = Zeroing::new("TOPSECRETVALUE".into());
        assert_eq!(secret.as_str(), "TOPSECRETVALUE");
        secret.wipe();
        assert_eq!(secret.0, vec![0u8; 14], "every byte written over, where it lay");
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_dav(), "pass word", TOKEN, now);
        let sent = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        let wipes = WIPES.with(|w| w.get());
        flow.restore_end();
        assert!(flow.restore.is_none());
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1, "the session's secret was written over as it went");
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).err(), Some("no-session"));
        // The copy a request in flight holds goes with that request.
        drop(sent);
        assert_eq!(WIPES.with(|w| w.get()), wipes + 2);
        // Ending twice, or with no restore at all, is nothing.
        flow.restore_end();
        assert!(flow.restore.is_none());
    }

    #[test]
    fn a_new_restore_replaces_the_session_only_once_its_own_window_answers() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "one", TOKEN, now);
        // The second window is open: the first restore still reads.
        let other = restore_s3_at("https://other.example.net");
        flow.restore_ask(&other, T0).unwrap();
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).unwrap().secret.as_str(), "one");
        // It answered: the first session is gone with its token, and the new one reads the new storage.
        assert_eq!(flow.restore_reply(other, Reply::Secret("two".into()), TOKEN_2.into(), now, T0, &env), Ok(TOKEN_2.to_string()));
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).err(), Some("no-session"));
        let p = flow.restore_prepare(TOKEN_2, &top(), now, T0).unwrap();
        assert_eq!((p.secret.as_str(), p.built.url.host_str()), ("two", Some("other.example.net")));
        // A cancelled window ends the restore, and pauses the next window as every cancelled one does.
        flow.restore_ask(&restore_dav(), T0).unwrap();
        assert_eq!(flow.restore_reply(restore_dav(), Reply::Cancel, TOKEN.into(), now, T0, &env), Err("cancelled"));
        assert!(flow.restore.is_none());
        assert_eq!(flow.restore_prepare(TOKEN_2, &top(), now, T0).err(), Some("no-session"));
        assert_eq!(flow.restore_ask(&restore_dav(), T0 + 1).err(), Some("paused"));
        assert_eq!(flow.begin_ask(&s3(), now, T0 + 1).err(), Some("paused"));
        assert!(flow.restore_ask(&restore_dav(), T0 + PAUSE_MS).is_ok());
    }

    #[test]
    fn a_restore_takes_only_a_secret_of_its_kind_and_no_yes() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        for bad in ["", "   ", "has space", "tab\tkey", "\u{e9}t\u{e9}"] {
            assert_eq!(flow.restore_reply(restore_s3(), Reply::Secret(bad.into()), TOKEN.into(), now, T0, &env), Err("bad-secret"), "{bad:?}");
            assert!(flow.restore.is_none());
        }
        assert_eq!(flow.restore_reply(restore_s3(), Reply::Secret("x".repeat(257)), TOKEN.into(), now, T0, &env), Err("bad-secret"));
        assert_eq!(flow.restore_reply(restore_dav(), Reply::Secret("line\nbreak".into()), TOKEN.into(), now, T0, &env), Err("bad-secret"));
        assert_eq!(flow.restore_reply(restore_dav(), Reply::Yes, TOKEN.into(), now, T0, &env), Err("failed"));
        assert!(flow.restore.is_none());
        // A token that is not one starts no session either.
        for token in ["", "short", &"g".repeat(64)] {
            assert_eq!(flow.restore_reply(restore_dav(), Reply::Secret("pw".into()), token.into(), now, T0, &env), Err("failed"), "{token}");
            assert!(flow.restore.is_none());
        }
        assert!(flow.restore_reply(restore_dav(), Reply::Secret(" sp\u{e4}ces kept ".into()), TOKEN.into(), now, T0, &env).is_ok());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).unwrap().secret.as_str(), " sp\u{e4}ces kept ");
    }

    #[test]
    fn a_refused_secret_ends_the_restore() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "wrong", TOKEN, now);
        let first = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        // An answer that says nothing of the secret keeps it, and so does one that passed.
        flow.restore_settle(&first, judge_target(&first.target, &answer(404, Some("NoSuchBucket"))));
        flow.restore_settle(&first, judge_target(&first.target, &answer(200, None)));
        assert!(flow.restore_prepare(TOKEN, &top(), now, T0).is_ok());
        flow.restore_settle(&first, judge_target(&first.target, &answer(403, Some("SignatureDoesNotMatch"))));
        assert!(flow.restore.is_none(), "no second request goes out with a secret the storage refused");
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).err(), Some("no-session"));
        // A late refusal for the session before does not end the one typed since.
        restoring(&mut flow, &env, restore_s3(), "right", TOKEN_2, now);
        flow.restore_settle(&first, Verdict::Refused);
        assert_eq!(flow.restore_prepare(TOKEN_2, &top(), now, T0).unwrap().secret.as_str(), "right");
        // WebDAV: a 401.
        restoring(&mut flow, &env, restore_dav(), "pw", TOKEN, now);
        let p = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        flow.restore_settle(&p, judge_target(&p.target, &answer(401, None)));
        assert!(flow.restore.is_none());
    }

    #[test]
    fn a_restore_never_reaches_the_device_store_the_file_or_the_status() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
        let p = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        flow.restore_settle(&p, Verdict::Passed);
        let get = RestoreOp::Get { account: ACCOUNT.into(), name: Name::File { uuid: UUID.into() } };
        let p = flow.restore_prepare(TOKEN, &get, now, T0).unwrap();
        flow.restore_settle(&p, Verdict::Other);
        // A pass saves nothing: no seal under the device key, no write of the file.
        assert_eq!((env.seals.get(), env.saves.get(), env.opens.get()), (0, 0, 0));
        assert_eq!(flow.disk(), Disk::default());
        let status = flow.status(now);
        assert_eq!((status.pinned.is_none(), status.pending.is_none(), status.secret, status.tested), (true, true, "none", false));
        for json in [serde_json::to_string(&flow.disk()).unwrap(), serde_json::to_string(&status).unwrap()] {
            assert!(!json.contains("TOPSECRETVALUE") && !json.contains("backup.example.net") && !json.contains(TOKEN), "{json}");
        }
        // It is no storage of an account: nothing commits it, and no request for an account reaches it.
        assert_eq!(flow.commit(now, &env), Err("no-pin"));
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, self::get(), now, &env).err(), Some("no-pin"));
        assert_eq!(flow.prepare(Which::Pending, ACCOUNT, self::get(), now, &env).err(), Some("no-pin"));
        flow.restore_end();
        assert_eq!((env.seals.get(), env.saves.get()), (0, 0));
        // A cancelled window writes the pause, as every cancelled window does, and nothing of the storage.
        flow.restore_ask(&restore_s3(), T0).unwrap();
        let _ = flow.restore_reply(restore_s3(), Reply::Cancel, TOKEN.into(), now, T0, &env);
        assert_eq!(env.file(), Disk { pause_until: Some(T0 + PAUSE_MS), ..Disk::default() });
        assert_eq!(env.seals.get(), 0);
    }

    #[test]
    fn a_restore_and_the_storage_in_use_do_not_touch_each_other() {
        let (env, now) = (Fake::new(true), Instant::now());
        env.save(&Disk { pin: Some(s3()), sealed: env.seal(&s3(), "kept").ok(), ..Disk::default() }).unwrap();
        let (seals, saves) = (env.seals.get(), env.saves.get());
        let mut flow = Flow::load(env.file());
        restoring(&mut flow, &env, restore_s3(), "restoring", TOKEN, now);
        // The storage in use keeps its own secret; the restore reads the other storage with its own.
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "kept");
        let p = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        assert_eq!((p.secret.as_str(), p.built.url.host_str()), ("restoring", Some("backup.example.net")));
        // A refused restore secret stops nothing of the storage in use, and saves nothing over it.
        flow.restore_settle(&p, Verdict::Refused);
        assert_eq!(flow.status(now).secret, "device");
        assert_eq!(flow.prepare(Which::Pinned, ACCOUNT, get(), now, &env).unwrap().secret, "kept");
        assert_eq!((env.seals.get(), env.saves.get()), (seals, saves));
        assert_eq!((env.file().pin, env.file().sealed.map(|s| s.sealed)), (Some(s3()), Some("sealed:kept".into())));
        // The restore's end removes no pin, and a storage that passed in a restore is never the pinned one.
        restoring(&mut flow, &env, restore_s3(), "restoring", TOKEN, now);
        let p = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        flow.restore_settle(&p, Verdict::Passed);
        flow.restore_end();
        assert_eq!(flow.status(now).pinned.unwrap().host, "nas.example.net");
        assert_eq!(env.file().pin, Some(s3()));
    }

    #[test]
    fn the_status_never_holds_the_secret() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        begun(&mut flow, &env, s3(), "TOPSECRETVALUE", now);
        send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
        let pending = serde_json::to_string(&flow.status(now)).unwrap();
        flow.commit(now, &env).unwrap();
        let pinned = serde_json::to_string(&flow.status(now)).unwrap();
        for json in [pending, pinned] {
            assert!(!json.contains("TOPSECRETVALUE") && !json.contains("sealed"), "{json}");
        }
    }

    /// A command of the app, as `commands::with_flow` runs every one of them.
    fn command<T>(flow: &mut Flow, now: Instant, work: impl FnOnce(&mut Flow) -> T) -> T {
        // The wall clock stands at T0 in the tests that move the monotonic one alone.
        flow.at(now, T0, work)
    }

    #[test]
    fn a_restore_ends_within_thirty_idle_minutes_whatever_the_app_is_asked() {
        let (env, now) = (Fake::new(true), Instant::now());
        env.save(&Disk { pin: Some(s3()), sealed: env.seal(&s3(), "kept").ok(), ..Disk::default() }).unwrap();
        let mut flow = Flow::load(env.file());
        restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
        let minute = Duration::from_secs(60);
        // The app is in use for its status and its pinned storage; no restore call comes.
        let _ = command(&mut flow, now + 29 * minute, |f| f.status(now + 29 * minute));
        assert!(flow.restoring(), "a command of another kind is no request of the restore, and is no end of it before its time");
        let wipes = WIPES.with(|w| w.get());
        let _ = command(&mut flow, now + 30 * minute, |f| f.status(now + 30 * minute));
        assert!(!flow.restoring(), "thirty idle minutes: the status alone ends it");
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1, "and its secret was written over");
        // Six hours with only the status, a request of the pinned storage and another window between.
        restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
        let wipes = WIPES.with(|w| w.get());
        let later = now + 6 * 60 * minute;
        assert_eq!(command(&mut flow, later, |f| f.prepare(Which::Pinned, ACCOUNT, get(), later, &env).map(|p| p.secret)), Ok("kept".to_string()));
        assert!(!flow.restoring());
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1);
        for (i, ask) in [0u8, 1, 2].into_iter().enumerate() {
            restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
            match ask {
                0 => drop(command(&mut flow, later, |f| f.secret_ask(T0))),
                1 => command(&mut flow, later, |f| f.cancel()),
                _ => drop(command(&mut flow, later, |f| f.commit(later, &env))),
            }
            assert!(!flow.restoring(), "command {i}");
        }
        // The read itself still ends it, as before, and a session in its time is left alone by every command.
        restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
        assert_eq!(command(&mut flow, later, |f| f.restore_prepare(TOKEN, &top(), later, T0).err()), Some("no-session"));
        restoring(&mut flow, &env, restore_s3(), "TOPSECRETVALUE", TOKEN, now);
        let _ = command(&mut flow, now + minute, |f| f.status(now + minute));
        assert!(command(&mut flow, now + 2 * minute, |f| f.restore_prepare(TOKEN, &top(), now + 2 * minute, T0)).is_ok());
    }

    #[test]
    fn a_restore_ends_two_hours_after_it_began_however_often_it_reads() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let step = Duration::from_secs(29 * 60);
        // A page that holds the token reads every 29 minutes: no thirty idle minutes ever pass.
        let (mut at, mut reads) = (now, 0u32);
        while at + step < now + RESTORE_MAX_FOR {
            at += step;
            assert!(command(&mut flow, at, |f| f.restore_prepare(TOKEN, &top(), at, T0)).is_ok(), "read {reads}");
            reads += 1;
        }
        assert_eq!(reads, 4);
        let wipes = WIPES.with(|w| w.get());
        // One second before the two hours it still reads; at two hours it is gone, read or no read.
        let last = now + RESTORE_MAX_FOR - Duration::from_secs(1);
        assert!(command(&mut flow, last, |f| f.restore_prepare(TOKEN, &top(), last, T0)).is_ok());
        let end = now + RESTORE_MAX_FOR;
        assert_eq!(command(&mut flow, end, |f| f.restore_prepare(TOKEN, &top(), end, T0).err()), Some("time-up"));
        assert!(!flow.restoring());
        assert!(WIPES.with(|w| w.get()) > wipes, "the secret was written over");
        // The cap counts from the window's answer, not from the last read, and the read alone holds to it too.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        for n in 1..=4u32 {
            assert!(flow.restore_prepare(TOKEN, &top(), now + n * step, T0).is_ok());
        }
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + RESTORE_MAX_FOR, T0).err(), Some("time-up"));
        assert!(!flow.restoring());
        // A new restore has two hours of its own.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN_2, end);
        assert!(flow.restore_prepare(TOKEN_2, &top(), end + step, T0).is_ok());
    }

    #[test]
    fn a_restore_window_names_the_storage_this_device_used_even_after_a_removal() {
        let env = Fake::new(true);
        // A pin in use: a WebDAV restore warns and names the S3 storage.
        let mut flow = Flow::load(Disk { pin: Some(s3()), ..Disk::default() });
        let ask = flow.restore_ask(&restore_dav(), T0).unwrap();
        assert_eq!(ask.warning, Some(prompt::KIND_WARNING));
        assert!(ask.text().contains("S3: bucket privacynotes at nas.example.net:9000, key PN7QK3M2H8XD4T6W"), "{}", ask.text());
        // A script drops the pin first: the kind, host and port kept still show.
        flow.remove(&env).unwrap();
        let ask = flow.restore_ask(&restore_dav(), T0).unwrap();
        assert_eq!(ask.warning, Some(prompt::KIND_WARNING));
        assert!(ask.text().contains("S3: nas.example.net:9000"), "{}", ask.text());
        // A fresh device asks as before.
        assert_eq!(Flow::load(Disk::default()).restore_ask(&restore_dav(), T0).unwrap().warning, None);
    }

    #[test]
    fn a_sign_out_ends_a_restore_too() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_dav(), "pass word", TOKEN, now);
        let wipes = WIPES.with(|w| w.get());
        flow.remove(&env).unwrap();
        assert!(!flow.restoring());
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1, "the secret was written over as the session went");
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now, T0).err(), Some("no-session"));
        // Nothing of the restore reached the file the removal wrote.
        let json = serde_json::to_string(&env.file()).unwrap();
        assert!(!json.contains("pass word") && !json.contains("cloud.example.net") && !json.contains(TOKEN), "{json}");
    }

    #[test]
    fn the_next_page_of_the_top_level_is_a_handle_of_the_sessions_own() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let first = flow.restore_prepare(TOKEN, &top(), now, T0).unwrap();
        // Some storages make the token the last name of the page: it never goes to the page.
        let real = "family-photos/2026/tax-return.pdf";
        let handle = flow.restore_page(&first, Some(real.into())).unwrap().expect("a page follows");
        assert!(!handle.contains("tax") && !handle.contains("family") && handle != real, "{handle}");
        assert!(handle.len() <= 32 && handle.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{handle}");
        // The handle asks for the page the storage named.
        let page = |handle: &str| RestoreOp::Top { continuation: Some(handle.to_string()) };
        let second = flow.restore_prepare(TOKEN, &page(&handle), now, T0).unwrap();
        assert!(second.built.url.query().unwrap().contains("continuation-token=family-photos%2F2026%2Ftax-return.pdf"), "{}", second.built.url);
        // Anything else in its place asks for nothing: the storage's own token, a made-up one, a handle of before.
        for other in [real, "page-0", "page-2", "tok", ""] {
            assert_eq!(flow.restore_prepare(TOKEN, &page(other), now, T0).err(), Some("bad-request"), "{other:?}");
        }
        let next = flow.restore_page(&second, Some("token-of-page-3".into())).unwrap().unwrap();
        assert_ne!(next, handle, "each page has a handle of its own, so a page named twice is seen");
        assert_eq!(flow.restore_prepare(TOKEN, &page(&handle), now, T0).err(), Some("bad-request"));
        assert!(flow.restore_prepare(TOKEN, &page(&next), now, T0).is_ok());
        // The last page names none, and then no handle asks for anything.
        assert_eq!(flow.restore_page(&second, None), Ok(None));
        assert_eq!(flow.restore_prepare(TOKEN, &page(&next), now, T0).err(), Some("bad-request"));
        // A refused handle is no request: it does not keep the session alive.
        assert_eq!(flow.restore_prepare(TOKEN, &page("page-9"), now + RESTORE_IDLE_FOR - Duration::from_secs(1), T0).err(), Some("bad-request"));
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + RESTORE_IDLE_FOR, T0).err(), Some("no-session"));
        // An answer that comes after its session went hands on no handle, and none of another session.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN_2, now);
        assert_eq!(flow.restore_page(&first, Some(real.into())), Err("no-session"));
        assert_eq!(flow.restore_prepare(TOKEN_2, &page("page-1"), now, T0).err(), Some("bad-request"));
        // The lists of an account page with the storage's own token, as before: that listing is the account's.
        let lists = RestoreOp::Lists { account: ACCOUNT.into(), continuation: Some("tok".into()) };
        assert!(flow.restore_prepare(TOKEN_2, &lists, now, T0).unwrap().built.url.query().unwrap().contains("continuation-token=tok"));
    }

    /// Reads every twenty minutes from `from` up to, not including, `until`: the session never goes idle.
    fn keep_reading(flow: &mut Flow, from: Instant, until: Instant) {
        let mut at = from + Duration::from_secs(20 * 60);
        while at < until {
            assert!(flow.restore_prepare(TOKEN, &top(), at, T0).is_ok());
            at += Duration::from_secs(20 * 60);
        }
    }

    fn asks(watch: Watch) -> Option<(u64, Ask, Duration)> {
        match watch {
            Watch::Ask(id, ask, left) => Some((id, ask, left)),
            _ => None,
        }
    }

    #[test]
    fn a_restore_asks_to_go_on_five_minutes_before_its_two_hours() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        assert!(matches!(flow.restore_watch(now, T0), Watch::Gone), "no session, nothing to watch");
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let ask_at = now + RESTORE_MAX_FOR - RESTORE_ASK_BEFORE;
        assert_eq!(RESTORE_ASK_BEFORE, Duration::from_secs(5 * 60));
        assert!(matches!(flow.restore_watch(now + Duration::from_secs(60), T0), Watch::Held));
        keep_reading(&mut flow, now, ask_at);
        let second = Duration::from_secs(1);
        assert!(matches!(flow.restore_watch(ask_at - second, T0), Watch::Held), "one second before, nothing is asked");
        // The ask comes before the cap: the restore's own window, the same rows, no field for a secret.
        let (id, ask, left) = asks(flow.restore_watch(ask_at, T0)).expect("the ask is due");
        assert_eq!(left, RESTORE_ASK_BEFORE);
        assert_eq!((ask.kind, ask.field, ask.heading, ask.action), (Kind::Confirm, "", "Restore from your storage", "Go on"));
        assert_eq!(ask.rows, prompt::for_restore(&restore_s3(), Before::None).rows);
        assert!(ask.lead.contains("still running"), "{}", ask.lead);
        // Until the window is on the screen the ask is due at every look (another window may hold the gate).
        let minute = Duration::from_secs(60);
        let (again, _, less) = asks(flow.restore_watch(ask_at + minute, T0)).expect("still due");
        assert_eq!((again, less), (id, RESTORE_ASK_BEFORE - minute));
        // Once it is shown it is not asked again for this cap, and the session reads on behind it.
        assert!(flow.restore_asked(id));
        assert!(matches!(flow.restore_watch(ask_at + 2 * minute, T0), Watch::Held));
        assert!(flow.restore_prepare(TOKEN, &top(), ask_at + 2 * minute, T0).is_ok());
        // An id of another session marks nothing.
        assert!(!flow.restore_asked(id + 1));
    }

    #[test]
    fn yes_gives_a_restore_two_more_hours_from_that_answer() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let ask_at = now + RESTORE_MAX_FOR - RESTORE_ASK_BEFORE;
        keep_reading(&mut flow, now, ask_at);
        let (id, _, _) = asks(flow.restore_watch(ask_at, T0)).unwrap();
        // A Yes with no window shown renews nothing.
        assert!(!flow.restore_continue(id, Reply::Yes, ask_at, T0, &env));
        assert!(flow.restore_asked(id));
        let wipes = WIPES.with(|w| w.get());
        let yes_at = ask_at + Duration::from_secs(2 * 60);
        assert!(flow.restore_continue(id, Reply::Yes, yes_at, T0, &env));
        assert_eq!(WIPES.with(|w| w.get()), wipes, "the secret is the same one, still held");
        // The first cap passes: it reads on, to one second before two hours from the answer.
        let second = Duration::from_secs(1);
        assert!(flow.restore_prepare(TOKEN, &top(), now + RESTORE_MAX_FOR, T0).is_ok());
        keep_reading(&mut flow, now + RESTORE_MAX_FOR, yes_at + RESTORE_MAX_FOR);
        // Near the new cap it is asked again, once.
        let (again, _, left) = asks(flow.restore_watch(yes_at + RESTORE_MAX_FOR - RESTORE_ASK_BEFORE, T0)).expect("asked again before the new cap");
        assert_eq!((again, left), (id, RESTORE_ASK_BEFORE));
        assert!(flow.restore_prepare(TOKEN, &top(), yes_at + RESTORE_MAX_FOR - second, T0).is_ok());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), yes_at + RESTORE_MAX_FOR, T0).err(), Some("time-up"));
        assert!(!flow.restoring());
    }

    #[test]
    fn cancel_at_the_ask_ends_the_restore_and_no_answer_ends_it_at_the_cap() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        let ask_at = now + RESTORE_MAX_FOR - RESTORE_ASK_BEFORE;
        let asked = |flow: &mut Flow| {
            restoring(flow, &env, restore_s3(), "secret", TOKEN, now);
            keep_reading(flow, now, ask_at);
            let (id, _, _) = asks(flow.restore_watch(ask_at, T0)).unwrap();
            assert!(flow.restore_asked(id));
            id
        };
        // No answer: at the cap the session ends, with the window still open; a Yes that comes later renews nothing.
        let id = asked(&mut flow);
        let cap = now + RESTORE_MAX_FOR;
        assert!(flow.restore_prepare(TOKEN, &top(), cap - Duration::from_secs(1), T0).is_ok());
        let wipes = WIPES.with(|w| w.get());
        let _ = command(&mut flow, cap, |f| f.status(cap));
        assert!(!flow.restoring(), "no answer by the cap ends it there");
        assert!(WIPES.with(|w| w.get()) > wipes);
        assert!(!flow.restore_continue(id, Reply::Yes, cap + Duration::from_secs(1), T0, &env));
        assert!(!flow.restoring());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), cap + Duration::from_secs(2), T0).err(), Some("time-up"));
        // A Yes for a session that gave way to another renews nothing of the other; the window takes no secret.
        let old = asked(&mut flow);
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN_2, ask_at);
        assert!(!flow.restore_continue(old, Reply::Yes, ask_at, T0, &env));
        assert_eq!(flow.restore_prepare(TOKEN, &top(), ask_at, T0).err(), Some("no-session"), "the first page's restore gave way: it did not run out");
        let id = asked(&mut flow);
        assert!(!flow.restore_continue(id, Reply::Secret("typed".into()), ask_at, T0, &env));
        assert!(flow.restoring(), "an answer the window cannot give changes nothing");
        // Cancel: the session goes at once, its secret written over, and the page is told its time is up.
        let id = asked(&mut flow);
        let wipes = WIPES.with(|w| w.get());
        assert!(!flow.restore_continue(id, Reply::Cancel, ask_at + Duration::from_secs(30), T0, &env));
        assert!(!flow.restoring());
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1);
        assert_eq!(flow.restore_prepare(TOKEN, &top(), ask_at + Duration::from_secs(31), T0).err(), Some("time-up"));
        // As every cancelled window, it pauses the next one.
        assert_eq!(flow.restore_ask(&restore_s3(), T0 + 1).err(), Some("paused"));
        assert_eq!(env.file().pause_until, Some(T0 + PAUSE_MS));
    }

    #[test]
    fn only_the_page_whose_restore_ran_out_is_told_time_up() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        let cap = now + RESTORE_MAX_FOR;
        let run_out = |flow: &mut Flow| {
            restoring(flow, &env, restore_s3(), "secret", TOKEN, now);
            keep_reading(flow, now, cap);
            assert_eq!(flow.restore_prepare(TOKEN, &top(), cap, T0).err(), Some("time-up"));
        };
        run_out(&mut flow);
        assert_eq!(flow.restore_prepare(TOKEN, &top(), cap + Duration::from_secs(60), T0).err(), Some("time-up"), "and again, for as long as nothing else began");
        for other in ["", TOKEN_2, &TOKEN.to_uppercase()] {
            assert_eq!(flow.restore_prepare(other, &top(), cap, T0).err(), Some("no-session"), "{other}");
        }
        // The page ended it, a sign-out, or another restore's window: the token is forgotten.
        flow.restore_end();
        assert_eq!(flow.restore_prepare(TOKEN, &top(), cap, T0).err(), Some("no-session"));
        run_out(&mut flow);
        flow.remove(&env).unwrap();
        assert_eq!(flow.restore_prepare(TOKEN, &top(), cap, T0).err(), Some("no-session"));
        run_out(&mut flow);
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN_2, cap);
        assert_eq!(flow.restore_prepare(TOKEN, &top(), cap, T0).err(), Some("no-session"));
        // Thirty idle minutes are no "time-up": the app let go of a restore nobody used.
        assert_eq!(flow.restore_prepare(TOKEN_2, &top(), cap + RESTORE_IDLE_FOR, T0).err(), Some("no-session"));
        // And a restore that sat unused past its two hours went idle first.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + 6 * RESTORE_IDLE_FOR, T0).err(), Some("no-session"));
    }

    #[test]
    fn a_machine_that_slept_drops_the_secret_on_wake_by_the_wall_clock() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        let minute = Duration::from_secs(60);
        let ms = |d: Duration| d.as_millis() as u64;
        // The monotonic clock stood still while the lid was closed: one minute by it, thirty by the wall.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let wipes = WIPES.with(|w| w.get());
        let _ = flow.at(now + minute, T0 + ms(RESTORE_IDLE_FOR) - 1, |f| f.status(now + minute));
        assert!(flow.restoring(), "one millisecond before thirty minutes of the wall clock");
        let _ = flow.at(now + minute, T0 + ms(RESTORE_IDLE_FOR), |f| f.status(now + minute));
        assert!(!flow.restoring(), "thirty minutes of the wall clock end it, whatever the monotonic clock says");
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1);
        // A read counts on both clocks: after one, each has thirty minutes again.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert!(flow.restore_prepare(TOKEN, &top(), now + minute, T0 + ms(20 * minute)).is_ok());
        assert!(flow.restore_prepare(TOKEN, &top(), now + 2 * minute, T0 + ms(49 * minute)).is_ok());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + 3 * minute, T0 + ms(79 * minute)).err(), Some("no-session"));
        // The two hours too: reads every twenty wall minutes, a few seconds apart by the other clock.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        for n in 1..=5u32 {
            assert!(flow.restore_prepare(TOKEN, &top(), now + n * minute, T0 + ms(n * 20 * minute)).is_ok(), "read {n}");
        }
        assert!(flow.restore_prepare(TOKEN, &top(), now + 6 * minute, T0 + ms(RESTORE_MAX_FOR) - 1).is_ok());
        assert_eq!(flow.restore_prepare(TOKEN, &top(), now + 6 * minute, T0 + ms(RESTORE_MAX_FOR)).err(), Some("time-up"));
        // The ask comes by the wall clock as well, and a Yes counts the next two hours on both.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        for n in 1..=5u32 {
            assert!(flow.restore_prepare(TOKEN, &top(), now + n * minute, T0 + ms(n * 20 * minute)).is_ok());
        }
        let ask_ms = T0 + ms(RESTORE_MAX_FOR - RESTORE_ASK_BEFORE);
        assert!(matches!(flow.restore_watch(now + 6 * minute, ask_ms - 1), Watch::Held));
        let (id, _, left) = asks(flow.restore_watch(now + 6 * minute, ask_ms)).expect("asked by the wall clock");
        assert_eq!(left, RESTORE_ASK_BEFORE);
        assert!(flow.restore_asked(id));
        assert!(flow.restore_continue(id, Reply::Yes, now + 7 * minute, ask_ms + 1000, &env));
        assert!(flow.restore_prepare(TOKEN, &top(), now + 8 * minute, T0 + ms(RESTORE_MAX_FOR) + 1000).is_ok(), "past the first cap of the wall clock");
        let _ = flow.at(now + 9 * minute, T0 + ms(RESTORE_MAX_FOR) + 1000 + ms(20 * minute), |f| f.restore_prepare(TOKEN, &top(), now + 9 * minute, T0 + ms(RESTORE_MAX_FOR) + 1000 + ms(20 * minute)).map(|_| ()));
        assert!(flow.restoring());
        // A wall clock set back ends nothing early, and the monotonic clock still counts.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        let _ = flow.at(now + minute, T0 - ms(60 * minute), |f| f.status(now + minute));
        assert!(flow.restoring());
        let _ = flow.at(now + RESTORE_IDLE_FOR, T0 - ms(60 * minute), |f| f.status(now));
        assert!(!flow.restoring());
    }

    #[test]
    fn one_watch_at_a_time_and_a_watch_that_lost_the_flow_ends_the_restore() {
        let (env, now) = (Fake::new(true), Instant::now());
        let mut flow = Flow::load(Disk::default());
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert!(flow.restore_watch_begin(), "the first restore starts the watch");
        // A second restore while the first is watched starts no second one: the same watch sees it.
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN_2, now);
        assert!(!flow.restore_watch_begin());
        assert!(matches!(flow.restore_watch(now, T0), Watch::Held));
        assert!(!flow.restore_watch_begin());
        // The watch ends when it finds no session, and only then is a new one started.
        flow.restore_end();
        assert!(matches!(flow.restore_watch(now, T0), Watch::Gone));
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert!(flow.restore_watch_begin());
        // A watch that could not reach the flow does not leave the session to nobody: it ends it as it goes.
        let wipes = WIPES.with(|w| w.get());
        flow.restore_watch_lost();
        assert!(!flow.restoring());
        assert_eq!(WIPES.with(|w| w.get()), wipes + 1);
        restoring(&mut flow, &env, restore_s3(), "secret", TOKEN, now);
        assert!(flow.restore_watch_begin(), "and the next restore is watched again");
    }
}
