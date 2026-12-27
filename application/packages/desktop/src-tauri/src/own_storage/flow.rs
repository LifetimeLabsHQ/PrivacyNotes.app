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

use super::pin::{Pin, StorageKind, Style, Target};
use super::prompt::Before;
use super::request::{Built, Op};
use super::send::Answer;
use super::store::Sealed;

mod account;
mod restore;
#[cfg(test)]
mod restore_tests;
#[cfg(test)]
mod tests;

pub use self::restore::{RestorePrepared, Watch, Zeroing};

/// How long the setup has for its test once the person said Yes.
pub const PENDING_FOR: Duration = Duration::from_secs(10 * 60);
/// The pause after a cancelled window before the next one may open.
pub const PAUSE_MS: u64 = 20_000;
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
    since_ms: u64,
    passed: bool,
}

struct Pinned {
    generation: u64,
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
    pub pin_generation: Option<u64>,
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

pub struct Flow {
    restore: Option<restore::RestoreSession>,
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
    pin_generation: u64,
}

/// An S3 secret access key as it is used: the typed text without the spaces around it, when it is one.
fn s3_secret(text: &str) -> Option<&str> {
    let t = text.trim();
    ((1..=MAX_S3_SECRET_BYTES).contains(&t.len()) && t.bytes().all(|b| (0x21..=0x7e).contains(&b))).then_some(t)
}

impl Flow {
    pub fn load(disk: Disk) -> Flow {
        let pinned = disk.pin.map(|pin| Pinned { generation: 0, pin, saved: true, sealed: disk.sealed, sealed_stopped: disk.stopped, secret: None, replaced: None, open_tried: false });
        Flow { restore: None, restore_capped: None, restore_watched: false, pending: None, pinned, prior: None, last: disk.last, pause_until: disk.pause_until, next_id: 0, pin_generation: 0 }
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

    pub fn pin_generation(&self) -> u64 {
        self.pin_generation
    }

    // Removal can race a window even if there is no pin to compare.
    pub fn answer<T>(&mut self, generation: u64, apply: impl FnOnce(&mut Self) -> Result<T, &'static str>) -> Result<T, &'static str> {
        if generation != self.pin_generation {
            return Err("no-pin");
        }
        apply(self)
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
}
