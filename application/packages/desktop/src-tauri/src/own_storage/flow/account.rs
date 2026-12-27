use std::time::Instant;

use crate::own_storage::names::Folder;
use crate::own_storage::pin::{valid_password, Pin, Target};
use crate::own_storage::prompt::{self, Ask, Kind, Reply};
use crate::own_storage::request::{self, Depth, Op, Scope};

use super::{s3_secret, Env, Flow, Held, Last, Pending, Pinned, Prepared, Status, Verdict, View, Which, PENDING_FOR};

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

/// The check of rule 15: one request of the command's own choosing.
fn check_op(pin: &Pin) -> Op {
    match pin.target {
        Target::S3 { .. } => Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1 },
        Target::Webdav { .. } => Op::Propfind { depth: Depth::Zero, folder: Folder::Account },
    }
}

impl Flow {
    pub(super) fn live_pending(&mut self, now: Instant, now_ms: u64) -> Option<&mut Pending> {
        if self.pending.as_ref().is_some_and(|p| super::restore::elapsed(now, now_ms, p.since, p.since_ms) >= PENDING_FOR) {
            self.pending = None;
        }
        self.pending.as_mut()
    }

    /// The window for a storage the setup is about to test.
    pub fn begin_ask(&mut self, pin: &Pin, now: Instant, now_ms: u64) -> Result<Ask, &'static str> {
        self.check_pause(now_ms)?;
        if let Some(pending) = self.live_pending(now, now_ms) {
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
                let pending = self.live_pending(now, now_ms).filter(|p| !p.secret.stopped && pin.differs_in_style_only(&p.pin)).ok_or("no-pin")?;
                pending.pin = pin;
                pending.secret.id = id;
                pending.passed = false;
                pending.since = now;
                pending.since_ms = now_ms;
                self.pin_generation += 1;
                Ok(())
            }
            (Kind::Secret, Reply::Secret(text)) => {
                let text = checked_secret(&pin, text)?;
                let secret = self.held(text, false);
                self.pin_generation += 1;
                self.pending = Some(Pending { pin, secret, since: now, since_ms: now_ms, passed: false });
                Ok(())
            }
            _ => Err("failed"),
        }
    }

    /// The setup was left: the pending storage goes, with its secret.
    pub fn cancel(&mut self) {
        self.pin_generation += 1;
        self.pending = None;
    }

    /// Save the pending storage and its secret (rule 14). Answers where the
    /// secret is kept: `device`, or `memory` where the device has no store.
    pub fn commit(&mut self, now: Instant, env: &dyn Env) -> Result<&'static str, &'static str> {
        let pending = self.live_pending(now, 0).ok_or("no-pin")?;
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
        self.pin_generation += 1;
        self.pinned = Some(Pinned { generation: self.next(), pin, saved: true, sealed, sealed_stopped: false, secret: Some(secret), replaced: None, open_tried: true });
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
        self.pin_generation += 1;
        self.pinned = Some(Pinned { generation: self.next(), pin, saved: false, sealed: None, sealed_stopped: false, secret: Some(secret), replaced: None, open_tried: true });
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

    /// Older views omit the generation. A bound call must still name the pin it opened.
    pub fn prepare_bound(&mut self, which: Which, account: &str, op: Op, generation: Option<u64>, now: Instant, env: &dyn Env) -> Result<Prepared, &'static str> {
        if which == Which::Pinned && generation.is_some() && generation != self.pinned.as_ref().map(|p| p.generation) {
            return Err("no-pin");
        }
        self.prepare(which, account, op, now, env)
    }

    /// A request of the web view, for the storage `which` of `account`.
    pub fn prepare(&mut self, which: Which, account: &str, op: Op, now: Instant, env: &dyn Env) -> Result<Prepared, &'static str> {
        match which {
            Which::Pending => {
                let pending = self.live_pending(now, 0).filter(|p| p.pin.account == account).ok_or("no-pin")?;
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
                        self.pin_generation += 1;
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

    // Check under the flow lock so a different account cannot arrive between status and removal.
    pub fn can_remove_for(&self, account: &str) -> bool {
        self.restore.is_none()
            && self.pinned.as_ref().is_none_or(|p| p.pin.account == account)
            && self.pending.as_ref().is_none_or(|p| p.pin.account == account)
    }

    /// Rule 10: at a sign-out, an account switch, and once the move back has
    /// removed the storage's copies. The kind, host and port stay. A restore's
    /// session ends with it: no storage's secret outlives the person who typed it.
    pub fn remove(&mut self, env: &dyn Env) -> Result<(), &'static str> {
        self.pin_generation += 1;
        self.restore = None;
        self.restore_capped = None;
        self.pending = None;
        self.prior = None;
        if let Some(pinned) = self.pinned.take() {
            self.last = Some(Last::of(&pinned.pin));
        }
        env.save(&self.disk()).map_err(|_| "io")
    }

    pub fn status(&mut self, now: Instant) -> Status {
        self.live_pending(now, 0);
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
        let pending = self.pending.as_ref();
        Status {
            pin_generation: self.pinned.as_ref().map(|p| p.generation),
            pinned: self.pinned.as_ref().map(|p| View::of(&p.pin)),
            secret,
            pending: pending.map(|p| View::of(&p.pin)),
            tested: pending.is_some_and(|p| p.passed && !p.secret.stopped),
        }
    }
}
