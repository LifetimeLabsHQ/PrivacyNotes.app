#![cfg(test)]

use crate::own_storage::names::Name;
use crate::own_storage::pin::{RestorePin, RestoreRequest};
use crate::own_storage::prompt::{self, Ask, Kind, Reply};
use crate::own_storage::request::RestoreOp;

use super::restore::{Zeroing, RESTORE_ASK_BEFORE, RESTORE_IDLE_FOR, RESTORE_MAX_FOR, WIPES};
use super::tests::{answer, begun, get, s3, send, Fake, ACCOUNT, T0, UUID};
use super::*;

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
    assert!(!flow.can_remove_for("departed"));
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

#[test]
fn signing_wipes_the_prefix_and_derived_keys_on_return() {
    use crate::own_storage::sigv4::{sign, Key};
    let key = Key { key_id: "sample", secret: "synthetic", region: "us-east-1" };
    let url = url::Url::parse("https://example.org/item").unwrap();
    WIPES.with(|count| {
        let before = count.get();
        let signed = sign("GET", &url, &[], &[], &key, std::time::UNIX_EPOCH);
        assert!(signed.authorization.contains("Signature="));
        assert_eq!(count.get() - before, 6, "prefix, four keys and signature");
    });
}
