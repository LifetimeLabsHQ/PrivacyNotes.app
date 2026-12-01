//! Live checks of the request path against the test bed
//! (`tools/own-storage-testbed`): RustFS and SeaweedFS (S3), Apache mod_dav
//! and Nextcloud (WebDAV), a host that only redirects, and one whose
//! certificate comes from a CA of its own, behind one `https` front end with
//! a public certificate. They are ignored by default, so `cargo test` stays
//! offline. To run them, start the test bed as its README says (the bucket
//! `privacynotes` on both S3 servers, `loop.<domain>` at 127.0.0.1), and run
//! `cargo test --lib own_storage::live -- --ignored --test-threads=1`
//! with `OWN_STORAGE_TESTBED` naming the test bed's `.env`.

use std::collections::HashMap;
use std::time::SystemTime;

use ring::rand::{SecureRandom, SystemRandom};

use super::pin::{Pin, PinRequest, Style};
use super::names::{Folder, Name};
use super::request::{build, Cond, Depth, Op, Scope};
use super::send::{send, Answer, Secret, MAX_OBJECT_BYTES};

const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";

fn testbed() -> HashMap<String, String> {
    let path = std::env::var("OWN_STORAGE_TESTBED").expect("OWN_STORAGE_TESTBED names the test bed's .env (tools/own-storage-testbed)");
    std::fs::read_to_string(&path)
        .unwrap_or_else(|_| panic!("no test bed credentials at {path}"))
        .lines()
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect()
}

/// A server of the test bed, by its name under the test bed's domain.
fn server_at(env: &HashMap<String, String>, server: &str, port: u16) -> String {
    format!("{server}.{}:{port}", env["TESTBED_DOMAIN"])
}

fn uuid() -> String {
    let mut b = [0u8; 16];
    SystemRandom::new().fill(&mut b).expect("random bytes");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    let mut out = String::new();
    for (i, c) in h.chars().enumerate() {
        if matches!(i, 8 | 12 | 16 | 20) {
            out.push('-');
        }
        out.push(c);
    }
    out
}

fn go(pin: &Pin, op: Op, payload: Option<Vec<u8>>, secret: &Secret<'_>) -> Result<Answer, &'static str> {
    let built = build(pin, &op)?;
    tauri::async_runtime::block_on(send(&pin.target, &op, &built, payload, secret, SystemTime::now()))
}

fn s3_pin(host: &str, key_id: &str) -> Pin {
    Pin::parse(&PinRequest::S3 {
        account: ACCOUNT.into(),
        endpoint: format!("https://{host}"),
        bucket: "privacynotes".into(),
        region: "us-east-1".into(),
        style: Style::Path,
        key_id: key_id.into(),
    })
    .expect("a pin")
}

#[test]
#[ignore]
fn s3_round_trip_on_rustfs_and_seaweedfs() {
    let env = testbed();
    for (host, key_id, secret) in [
        (server_at(&env, "rustfs", 8443), &env["RUSTFS_ACCESS_KEY"], &env["RUSTFS_SECRET_KEY"]),
        (server_at(&env, "seaweedfs", 8444), &env["SEAWEED_ACCESS_KEY"], &env["SEAWEED_SECRET_KEY"]),
    ] {
        let pin = s3_pin(&host, key_id);
        let key = Secret::S3(secret);
        let name = uuid();
        let body = b"sealed bytes for the own storage test".to_vec();
        let put = go(&pin, Op::Put { name: Name::File { uuid: name.clone() }, cond: Cond::Create }, Some(body.clone()), &key).unwrap();
        assert_eq!(put.status, 200, "{host}: create {:?}", put.s3_code);
        let again = go(&pin, Op::Put { name: Name::File { uuid: name.clone() }, cond: Cond::Create }, Some(b"other".to_vec()), &key).unwrap();
        assert_eq!(again.status, 412, "{host}: a second create is refused");
        let got = go(&pin, Op::Get { name: Name::File { uuid: name.clone() }, version_id: None }, None, &key).unwrap();
        assert_eq!((got.status, got.body), (200, body), "{host}: read back");
        let head = go(&pin, Op::Head { name: Name::File { uuid: name.clone() } }, None, &key).unwrap();
        assert_eq!(head.status, 200, "{host}: head");
        assert!(head.headers.iter().any(|(n, _)| n == "etag"), "{host}: an etag");
        let list = go(&pin, Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1000 }, None, &key).unwrap();
        assert_eq!(list.status, 200, "{host}: list {:?}", list.s3_code);
        assert!(String::from_utf8_lossy(&list.body).contains(&name), "{host}: the list holds the object");
        assert_eq!(go(&pin, Op::BucketHead, None, &key).unwrap().status, 200, "{host}: bucket head");
        let del = go(&pin, Op::Delete { name: Name::File { uuid: name.clone() } }, None, &key).unwrap();
        assert_eq!(del.status, 204, "{host}: delete");
        let gone = go(&pin, Op::Get { name: Name::File { uuid: name.clone() }, version_id: None }, None, &key).unwrap();
        assert_eq!((gone.status, gone.s3_code.as_deref()), (404, Some("NoSuchKey")), "{host}: gone");
        let wrong = go(&pin, Op::Head { name: Name::File { uuid: name } }, None, &Secret::S3("not-the-secret")).unwrap();
        assert_eq!(wrong.status, 403, "{host}: a wrong secret is refused");
        let wrong_get = go(&pin, Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1 }, None, &Secret::S3("not-the-secret")).unwrap();
        assert_eq!(wrong_get.s3_code.as_deref(), Some("SignatureDoesNotMatch"), "{host}: and says why");
    }
}

// Rule 8's size limit and deadline: the largest file a plan allows goes up and
// comes back in one request each way, and an answer larger than any file the
// app writes is refused, not held.
#[test]
#[ignore]
fn a_100_mb_file_goes_and_comes_back_and_a_larger_answer_is_refused() {
    let env = testbed();
    let pin = s3_pin(&server_at(&env, "rustfs", 8443), &env["RUSTFS_ACCESS_KEY"]);
    let key = Secret::S3(&env["RUSTFS_SECRET_KEY"]);
    let big = uuid();
    let body: Vec<u8> = (0..100u32 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
    let started = std::time::Instant::now();
    assert_eq!(go(&pin, Op::Put { name: Name::File { uuid: big.clone() }, cond: Cond::Create }, Some(body.clone()), &key).unwrap().status, 200, "100 MB up");
    let got = go(&pin, Op::Get { name: Name::File { uuid: big.clone() }, version_id: None }, None, &key).unwrap();
    assert_eq!(got.status, 200, "100 MB down");
    assert!(got.body == body, "it comes back unchanged");
    eprintln!("100 MB up and down in {:?}", started.elapsed());
    let over = uuid();
    assert_eq!(go(&pin, Op::Put { name: Name::File { uuid: over.clone() }, cond: Cond::Create }, Some(vec![7u8; MAX_OBJECT_BYTES + 1]), &key).unwrap().status, 200);
    assert_eq!(go(&pin, Op::Get { name: Name::File { uuid: over.clone() }, version_id: None }, None, &key).unwrap_err(), "too-large");
    for name in [big, over] {
        assert_eq!(go(&pin, Op::Delete { name: Name::File { uuid: name } }, None, &key).unwrap().status, 204);
    }
}

#[test]
#[ignore]
fn webdav_round_trip_on_apache_and_nextcloud() {
    let env = testbed();
    for (address, user, password) in [
        (format!("https://{}/", server_at(&env, "dav-apache", 8445)), &env["DAV_USER"], &env["DAV_PASSWORD"]),
        (format!("https://{}/remote.php/dav/files/pn/", server_at(&env, "dav-nc", 8446)), &env["NC_USER"], &env["NC_PASSWORD"]),
    ] {
        let pin = Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: address.clone(), user: user.clone() }).expect("a pin");
        let key = Secret::Webdav(password);
        let made = go(&pin, Op::Mkcol { folder: Folder::Account }, None, &key).unwrap();
        assert!(made.status == 201 || made.status == 405, "{address}: mkcol {}", made.status);
        let name = uuid();
        let body = b"sealed bytes for the own storage test".to_vec();
        let put = go(&pin, Op::Put { name: Name::File { uuid: name.clone() }, cond: Cond::Create }, Some(body.clone()), &key).unwrap();
        assert!(put.status == 201 || put.status == 204, "{address}: create {}", put.status);
        let again = go(&pin, Op::Put { name: Name::File { uuid: name.clone() }, cond: Cond::Create }, Some(b"other".to_vec()), &key).unwrap();
        assert_eq!(again.status, 412, "{address}: a second create is refused");
        let got = go(&pin, Op::Get { name: Name::File { uuid: name.clone() }, version_id: None }, None, &key).unwrap();
        assert_eq!((got.status, got.body), (200, body), "{address}: read back");
        let listed = go(&pin, Op::Propfind { depth: Depth::One, folder: Folder::Account }, None, &key).unwrap();
        assert_eq!(listed.status, 207, "{address}: propfind");
        assert!(String::from_utf8_lossy(&listed.body).contains(&name), "{address}: the folder lists the object");
        let del = go(&pin, Op::Delete { name: Name::File { uuid: name.clone() } }, None, &key).unwrap();
        assert!(del.status == 204 || del.status == 200, "{address}: delete {}", del.status);
        let wrong = go(&pin, Op::Head { name: Name::File { uuid: name } }, None, &Secret::Webdav("not-the-password")).unwrap();
        assert_eq!(wrong.status, 401, "{address}: a wrong password is refused");
    }
}

#[test]
#[ignore]
fn no_redirect_no_loopback_and_public_certificates_only() {
    let env = testbed();
    let key = Secret::S3(&env["RUSTFS_SECRET_KEY"]);
    let name = uuid();
    // The redirect is answered, never followed, and its target is not handed back.
    let redirected = go(&s3_pin(&server_at(&env, "redirect", 8447), &env["RUSTFS_ACCESS_KEY"]), Op::Get { name: Name::File { uuid: name.clone() }, version_id: None }, None, &key).unwrap();
    assert_eq!(redirected.status, 301);
    assert!(!redirected.headers.iter().any(|(n, _)| n == "location"));
    // A name that resolves to this device is refused before any connection.
    let looped = go(&s3_pin(&server_at(&env, "loop", 8443), &env["RUSTFS_ACCESS_KEY"]), Op::Head { name: Name::File { uuid: name.clone() } }, None, &key);
    assert_eq!(looped.unwrap_err(), "refused-address");
    // A certificate from a CA of its own, as a NAS has out of the box: the setup's certificate message (O12).
    let own_ca = go(&s3_pin(&server_at(&env, "nas.selfsigned", 8448), &env["RUSTFS_ACCESS_KEY"]), Op::Head { name: Name::File { uuid: name.clone() } }, None, &key);
    assert_eq!(own_ca.unwrap_err(), "certificate");
    // The front end by its private address: allowed, but with no name to ask for, the handshake ends.
    let by_address = go(&s3_pin("10.248.1.10:8443", &env["RUSTFS_ACCESS_KEY"]), Op::Head { name: Name::File { uuid: name } }, None, &key);
    assert_eq!(by_address.unwrap_err(), "tls");
}
