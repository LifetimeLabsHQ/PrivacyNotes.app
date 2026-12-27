use std::time::{Duration, Instant};

use crate::own_storage::pin::{valid_password, RestorePin, Target};
use crate::own_storage::prompt::{self, Ask, Reply};
use crate::own_storage::request::{self, Built, Op, RestoreOp};

use super::{s3_secret, Env, Flow, Verdict};

/// How long a restore's storage and secret stay without a request (S6).
pub const RESTORE_IDLE_FOR: Duration = Duration::from_secs(30 * 60);
/// How long a restore's storage and secret stay at most, however often it reads.
pub const RESTORE_MAX_FOR: Duration = Duration::from_secs(2 * 60 * 60);
/// How long before that cap the app asks, in the restore's own window, whether to go on.
pub const RESTORE_ASK_BEFORE: Duration = Duration::from_secs(5 * 60);

/// Temporary restore and request buffers share the same wipe on drop.
pub struct Zeroing(pub(super) Vec<u8>);

#[cfg(test)]
thread_local! {
    /// How many secrets were written over in this test.
    pub(super) static WIPES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

impl Zeroing {
    pub fn new(text: String) -> Zeroing {
        Zeroing(text.into_bytes())
    }

    pub fn bytes(bytes: Vec<u8>) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    pub fn as_str(&self) -> &str {
        std::str::from_utf8(&self.0).unwrap_or_default()
    }

    fn copy(&self) -> Zeroing {
        Zeroing(self.0.clone())
    }

    /// Zeros over every byte, where it lies. `black_box` keeps the writes: nothing reads them afterwards.
    pub(super) fn wipe(&mut self) {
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
pub(super) struct RestoreSession {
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
pub(super) fn elapsed(now: Instant, now_ms: u64, then: Instant, then_ms: u64) -> Duration {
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

impl Flow {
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
        self.live_pending(now, now_ms);
        work(self)
    }

    /// Whether a restore's session is held.
    pub fn restoring(&self) -> bool {
        self.restore.is_some()
    }

    pub fn restore_active(&self, prepared: &RestorePrepared) -> bool {
        self.restore.as_ref().is_some_and(|r| r.id == prepared.id)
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
        let Some(session) = self.restore.as_mut().filter(|r| same_token(&r.token, token)) else {
            // The page whose restore ran to its two hours is told so; every other page holds no session.
            return Err(if self.restore_capped.as_deref().is_some_and(|t| same_token(t, token)) { "time-up" } else { "no-session" });
        };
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
        if verdict == Verdict::Refused && self.restore_active(prepared) {
            self.restore = None;
        }
    }

    /// The restore ended, or the start screen opened: the session goes.
    pub fn restore_end(&mut self) {
        self.restore = None;
        self.restore_capped = None;
    }
}
