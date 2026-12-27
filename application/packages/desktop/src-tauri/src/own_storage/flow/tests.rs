#![cfg(test)]

use std::cell::{Cell, RefCell};

use crate::own_storage::names::{Folder, Name};
use crate::own_storage::pin::PinRequest;
use crate::own_storage::prompt::{Kind, Reply};
use crate::own_storage::request::{Depth, Scope};

use super::*;

pub(super) const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
const OTHER: &str = "0000000000000000000000000000000000000000000000000000000000000001";
pub(super) const UUID: &str = "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab";
pub(super) const T0: u64 = 1_800_000_000_000;

/// A store that seals by prefixing, or answers `unsupported`, and a file in memory.
pub(super) struct Fake {
    store: Cell<bool>,
    file: RefCell<Option<Disk>>,
    pub(super) opens: Cell<u32>,
    pub(super) seals: Cell<u32>,
    pub(super) saves: Cell<u32>,
}

impl Fake {
    pub(super) fn new(store: bool) -> Fake {
        Fake { store: Cell::new(store), file: RefCell::new(None), opens: Cell::new(0), seals: Cell::new(0), saves: Cell::new(0) }
    }
    pub(super) fn file(&self) -> Disk {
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

pub(super) fn s3() -> Pin {
    s3_at(ACCOUNT, "https://nas.example.net:9000", Style::Path)
}

pub(super) fn dav() -> Pin {
    Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: "https://cloud.example.net/dav".into(), user: "anna".into() }).unwrap()
}

pub(super) fn get() -> Op {
    Op::Get { name: Name::File { uuid: UUID.into() }, version_id: None }
}

pub(super) fn answer(status: u16, code: Option<&str>) -> Result<Answer, &'static str> {
    Ok(Answer { status, headers: vec![], body: vec![], s3_code: code.map(str::to_string) })
}

/// The setup's window answered with `secret`.
pub(super) fn begun(flow: &mut Flow, env: &Fake, pin: Pin, secret: &str, now: Instant) {
    let ask = flow.begin_ask(&pin, now, T0).unwrap();
    assert_eq!(ask.kind, Kind::Secret);
    flow.begin_reply(pin, &ask, Reply::Secret(secret.into()), now, T0, env).unwrap();
}

pub(super) fn send(flow: &mut Flow, env: &Fake, which: Which, verdict: Verdict, now: Instant) -> Prepared {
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
    let mut restarted = Flow::load(env.file());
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
    assert!(!flow.can_remove_for(OTHER));
    assert!(flow.can_remove_for(ACCOUNT));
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

#[test]
fn a_pinned_request_cannot_follow_a_replacement_for_the_same_account() {
    let (env, now) = (Fake::new(true), Instant::now());
    let mut flow = Flow::load(Disk::default());
    flow.adopt(s3(), "first".into()).unwrap();
    let generation = flow.status(now).pin_generation.unwrap();
    flow.adopt(dav(), "second".into()).unwrap();
    assert_ne!(flow.status(now).pin_generation, Some(generation));
    assert_eq!(flow.prepare_bound(Which::Pinned, ACCOUNT, get(), Some(generation), now, &env).err(), Some("no-pin"));
    assert!(flow.prepare_bound(Which::Pinned, ACCOUNT, get(), None, now, &env).is_ok());
}

#[test]
fn removing_storage_invalidates_an_open_window_even_without_a_saved_pin() {
    let (env, now) = (Fake::new(true), Instant::now());
    let mut flow = Flow::load(Disk::default());
    let ask = flow.begin_ask(&s3(), now, T0).unwrap();
    let generation = flow.pin_generation();
    flow.remove(&env).unwrap();
    let reply = flow.answer(generation, |f| f.begin_reply(s3(), &ask, Reply::Secret("sample".into()), now, T0, &env));
    assert_eq!(reply, Err("no-pin"));
    assert!(flow.status(now).pending.is_none());
    let current = flow.pin_generation();
    flow.answer(current, |f| f.adopt(dav(), "sample".into())).unwrap();
    assert!(flow.answer(current, |f| f.adopt(s3(), "sample".into())).is_err());
    assert_eq!(flow.status(now).pinned, Some(View::of(&dav())));
}

#[test]
fn setup_expires_on_either_clock_before_any_command() {
    let (env, now) = (Fake::new(true), Instant::now());
    let mut flow = Flow::load(Disk::default());
    let deadline = T0 + PENDING_FOR.as_millis() as u64;
    begun(&mut flow, &env, s3(), "sample", now);
    send(&mut flow, &env, Which::Pending, Verdict::Passed, now);
    assert!(flow.at(now, deadline - 1, |f| f.status(now)).tested);
    flow.at(now, deadline, |f| {
        assert!(f.pending.is_none());
        assert_eq!(f.commit(now, &env), Err("no-pin"));
        assert_eq!(f.prepare(Which::Pending, ACCOUNT, get(), now, &env).err(), Some("no-pin"));
    });
    begun(&mut flow, &env, s3(), "sample", now);
    flow.at(now + PENDING_FOR, T0 - 1, |f| assert!(f.pending.is_none()));
    begun(&mut flow, &env, s3(), "sample", now);
    let host = s3_at(ACCOUNT, "https://nas.example.net:9000", Style::Host);
    let ask = flow.begin_ask(&host, now, deadline - 1).unwrap();
    assert_eq!(ask.kind, Kind::Confirm);
    assert_eq!(flow.begin_reply(host, &ask, Reply::Yes, now, deadline, &env), Err("no-pin"));
}
