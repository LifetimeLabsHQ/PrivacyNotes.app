#![cfg(test)]

use serde_json::json;
use tauri::ipc::InvokeBody;

use crate::own_storage::flow::{RestorePrepared, Which};
use crate::own_storage::names::{Folder, Kind, Name};
use crate::own_storage::request::{build, build_restore, Cond, Depth, RestoreOp, Scope};

use super::wire::MAX_REFUSAL_BODY;
use super::*;

fn commands_prod_source() -> String {
    let root = include_str!("../commands.rs").split("#[cfg(test)]").next().unwrap();
    assert_eq!(root.matches("\nmod ").count(), 1);
    let wire = include_str!("wire.rs").split("#[cfg(test)]").next().unwrap();
    format!("{root}\n{wire}")
}

const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
const UUID: &str = "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab";

fn op_of(value: serde_json::Value) -> Result<Op, &'static str> {
    let (call, _) = parse_call(&InvokeBody::Json(json!({ "call": { "which": "pinned", "account": ACCOUNT, "op": value } })), None)?;
    call.op.into_op()
}

#[test]
fn the_calls_the_web_view_can_make() {
    assert_eq!(op_of(json!({ "kind": "get", "uuid": UUID })), Ok(Op::Get { name: Name::File { uuid: UUID.into() }, version_id: None }));
    assert_eq!(op_of(json!({ "kind": "get", "uuid": UUID, "versionId": "v1" })), Ok(Op::Get { name: Name::File { uuid: UUID.into() }, version_id: Some("v1".into()) }));
    assert_eq!(op_of(json!({ "kind": "put", "uuid": UUID, "cond": "create" })), Ok(Op::Put { name: Name::File { uuid: UUID.into() }, cond: Cond::Create }));
    assert_eq!(op_of(json!({ "kind": "put", "uuid": UUID, "cond": { "match": "\"e1\"" } })), Ok(Op::Put { name: Name::File { uuid: UUID.into() }, cond: Cond::Match("\"e1\"".into()) }));
    assert_eq!(op_of(json!({ "kind": "list", "startAfter": UUID, "maxKeys": 1000 })), Ok(Op::List { scope: Scope::Files, start_after: Some(UUID.into()), continuation: None, max_keys: 1000 }));
    assert_eq!(op_of(json!({ "kind": "bucketHead" })), Ok(Op::BucketHead));
    assert_eq!(op_of(json!({ "kind": "mkcol" })), Ok(Op::Mkcol { folder: Folder::Account }));
    assert_eq!(op_of(json!({ "kind": "propfind", "depth": 1 })), Ok(Op::Propfind { depth: Depth::One, folder: Folder::Account }));
}

#[test]
fn nothing_else_gets_through() {
    for bad in [
        json!({ "kind": "propfind", "depth": 2 }),
        json!({ "kind": "copy", "uuid": UUID }),
        json!({ "kind": "get", "uuid": UUID, "url": "https://evil.example/" }),
        json!({ "kind": "put", "uuid": UUID, "cond": "create", "headers": { "authorization": "x" } }),
        json!({ "kind": "list", "maxKeys": 10, "prefix": "other/" }),
        json!({ "kind": "list", "maxKeys": 10, "delimiter": "" }),
        json!({ "kind": "put", "uuid": UUID, "cond": "*" }),
    ] {
        assert!(op_of(bad.clone()).is_err(), "{bad}");
    }
    // No secret, date or signature can ride along with a call.
    for extra in [json!({ "secret": "x" }), json!({ "amzDate": "x" }), json!({ "region": "x" })] {
        let mut call = json!({ "which": "pinned", "account": ACCOUNT, "op": { "kind": "get", "uuid": UUID } });
        call.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        assert_eq!(parse_call(&InvokeBody::Json(json!({ "call": call })), None).err(), Some("bad-request"));
    }
    assert_eq!(parse_call(&InvokeBody::Json(json!({ "call": { "which": "both", "account": ACCOUNT, "op": { "kind": "mkcol" } } })), None).err(), Some("bad-request"));
}

const NONCE: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c";

#[test]
fn step3_calls_become_ops() {
    let note = json!({ "kind": "note", "id": UUID, "nonce": NONCE });
    let n = || Name::Note { id: UUID.into(), nonce: NONCE.into() };
    assert_eq!(op_of(json!({ "kind": "get", "object": note })), Ok(Op::Get { name: n(), version_id: None }));
    let history = json!({ "kind": "history", "id": UUID, "nonce": NONCE });
    assert_eq!(op_of(json!({ "kind": "head", "object": history })), Ok(Op::Head { name: Name::History { id: UUID.into(), nonce: NONCE.into() } }));
    assert_eq!(op_of(json!({ "kind": "put", "object": note, "cond": "create" })), Ok(Op::Put { name: n(), cond: Cond::Create }));
    let settings = json!({ "kind": "settings", "nonce": NONCE });
    assert_eq!(op_of(json!({ "kind": "delete", "object": settings })), Ok(Op::Delete { name: Name::Settings { nonce: NONCE.into() } }));
    let list = json!({ "kind": "list", "nonce": NONCE });
    assert_eq!(op_of(json!({ "kind": "get", "object": list })), Ok(Op::Get { name: Name::List { nonce: NONCE.into() }, version_id: None }));
    let shard = Scope::Folder(Folder::Shard(Kind::Notes, "3f".into()));
    assert_eq!(op_of(json!({ "kind": "list", "folder": { "kind": "notes", "shard": "3f" }, "maxKeys": 1000 })), Ok(Op::List { scope: shard, start_after: None, continuation: None, max_keys: 1000 }));
    let lists = Scope::Folder(Folder::Kind(Kind::Lists));
    assert_eq!(op_of(json!({ "kind": "list", "folder": { "kind": "lists" }, "maxKeys": 10, "continuation": "tok" })), Ok(Op::List { scope: lists, start_after: None, continuation: Some("tok".into()), max_keys: 10 }));
    assert_eq!(op_of(json!({ "kind": "list", "everything": true, "maxKeys": 1000 })), Ok(Op::List { scope: Scope::Everything, start_after: None, continuation: None, max_keys: 1000 }));
    assert_eq!(op_of(json!({ "kind": "mkcol", "folder": { "kind": "history", "shard": "00" } })), Ok(Op::Mkcol { folder: Folder::Shard(Kind::History, "00".into()) }));
    assert_eq!(op_of(json!({ "kind": "propfind", "depth": 1, "folder": { "kind": "settings" } })), Ok(Op::Propfind { depth: Depth::One, folder: Folder::Kind(Kind::Settings) }));
    assert_eq!(op_of(json!({ "kind": "deleteFolder", "folder": { "kind": "notes" } })), Ok(Op::DeleteFolder { folder: Folder::Kind(Kind::Notes) }));
}

#[test]
fn ambiguous_calls_are_refused() {
    let note = json!({ "kind": "note", "id": UUID, "nonce": NONCE });
    for bad in [
        json!({ "kind": "get", "uuid": UUID, "object": note }),
        json!({ "kind": "get" }),
        json!({ "kind": "delete" }),
        json!({ "kind": "list", "folder": { "kind": "notes" }, "everything": true, "maxKeys": 10 }),
        json!({ "kind": "list", "everything": false, "maxKeys": 10 }),
        json!({ "kind": "get", "object": { "kind": "note", "id": UUID, "nonce": NONCE, "path": "x" } }),
        json!({ "kind": "mkcol", "folder": { "kind": "notes", "shard": "3f", "up": true } }),
        json!({ "kind": "mkcol", "folder": { "kind": "settings", "shard": "3f" } }),
        json!({ "kind": "deleteFolder", "folder": { "kind": "notes", "shard": "3f" } }),
        json!({ "kind": "deleteFolder" }),
        // A call with nothing to name still takes no field it does not know.
        json!({ "kind": "bucketHead", "prefix": "other/" }),
    ] {
        assert_eq!(op_of(bad.clone()), Err("bad-request"), "{bad}");
    }
}

const TOKEN: &str = "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8";

fn restore_call(op: serde_json::Value) -> InvokeBody {
    InvokeBody::Json(json!({ "call": { "session": TOKEN, "op": op } }))
}

fn restore_op_of(op: serde_json::Value) -> Result<RestoreOp, &'static str> {
    let call = parse_restore_call(&restore_call(op))?;
    assert_eq!(call.session, TOKEN);
    call.op.into_op()
}

#[test]
fn the_reads_a_restore_can_ask_for() {
    assert_eq!(restore_op_of(json!({ "kind": "top" })), Ok(RestoreOp::Top { continuation: None }));
    assert_eq!(restore_op_of(json!({ "kind": "top", "continuation": "tok" })), Ok(RestoreOp::Top { continuation: Some("tok".into()) }));
    assert_eq!(restore_op_of(json!({ "kind": "lists", "account": ACCOUNT })), Ok(RestoreOp::Lists { account: ACCOUNT.into(), continuation: None }));
    assert_eq!(restore_op_of(json!({ "kind": "lists", "account": ACCOUNT, "continuation": "tok" })), Ok(RestoreOp::Lists { account: ACCOUNT.into(), continuation: Some("tok".into()) }));
    let get = |name: Name| Ok(RestoreOp::Get { account: ACCOUNT.into(), name });
    assert_eq!(restore_op_of(json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID })), get(Name::File { uuid: UUID.into() }));
    assert_eq!(restore_op_of(json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "note", "id": UUID, "nonce": NONCE } })), get(Name::Note { id: UUID.into(), nonce: NONCE.into() }));
    assert_eq!(restore_op_of(json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "settings", "nonce": NONCE } })), get(Name::Settings { nonce: NONCE.into() }));
    assert_eq!(restore_op_of(json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "list", "nonce": NONCE } })), get(Name::List { nonce: NONCE.into() }));
}

#[test]
fn a_restore_call_that_writes_or_reads_anything_else_is_refused_as_the_wrong_kind() {
    let note = json!({ "kind": "note", "id": UUID, "nonce": NONCE });
    for bad in [
        json!({ "kind": "put", "account": ACCOUNT, "uuid": UUID, "cond": "none" }),
        json!({ "kind": "put", "account": ACCOUNT, "object": note, "cond": "create" }),
        json!({ "kind": "put", "uuid": UUID, "cond": "create" }),
        json!({ "kind": "delete", "account": ACCOUNT, "uuid": UUID }),
        json!({ "kind": "delete", "account": ACCOUNT, "object": note }),
        json!({ "kind": "mkcol" }),
        json!({ "kind": "mkcol", "account": ACCOUNT, "folder": { "kind": "lists" } }),
        json!({ "kind": "deleteFolder", "folder": { "kind": "notes" } }),
        json!({ "kind": "head", "account": ACCOUNT, "uuid": UUID }),
        json!({ "kind": "list", "maxKeys": 1000 }),
        json!({ "kind": "list", "everything": true, "maxKeys": 1000 }),
        json!({ "kind": "list", "folder": { "kind": "notes", "shard": "3f" }, "maxKeys": 1000 }),
        json!({ "kind": "propfind", "depth": 1 }),
        json!({ "kind": "bucketHead" }),
        // History stays in the storage, unread.
        json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "history", "id": UUID, "nonce": NONCE } }),
    ] {
        assert_eq!(restore_op_of(bad.clone()), Err("wrong-kind"), "{bad}");
    }
    // Bytes are a put's: a raw body, or base64 beside the call, whatever the call says.
    assert_eq!(parse_restore_call(&InvokeBody::Raw(vec![1, 2, 3])).err(), Some("wrong-kind"));
    assert_eq!(parse_restore_call(&InvokeBody::Raw(Vec::new())).err(), Some("wrong-kind"));
    let with_bytes = json!({ "call": { "session": TOKEN, "op": { "kind": "get", "account": ACCOUNT, "uuid": UUID } }, "b64": "AQID" });
    assert_eq!(parse_restore_call(&InvokeBody::Json(with_bytes)).err(), Some("wrong-kind"));
}

#[test]
fn a_restore_call_takes_no_path_no_address_and_no_field_it_does_not_know() {
    let note = json!({ "kind": "note", "id": UUID, "nonce": NONCE });
    for bad in [
        json!({ "kind": "copy", "account": ACCOUNT, "uuid": UUID }),
        json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID, "url": "https://evil.example/" }),
        json!({ "kind": "get", "account": ACCOUNT, "url": "https://evil.example/" }),
        json!({ "kind": "get", "account": ACCOUNT, "path": "../other/readme.txt" }),
        json!({ "kind": "get", "account": ACCOUNT, "key": "readme.txt" }),
        json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID, "object": note }),
        json!({ "kind": "get", "account": ACCOUNT }),
        json!({ "kind": "get", "uuid": UUID }),
        json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID, "versionId": "v1" }),
        json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "note", "id": UUID, "nonce": NONCE, "path": "x" } }),
        json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "folder" } }),
        json!({ "kind": "top", "prefix": "other/" }),
        json!({ "kind": "top", "account": ACCOUNT }),
        json!({ "kind": "top", "delimiter": "" }),
        json!({ "kind": "top", "maxKeys": 5 }),
        json!({ "kind": "lists" }),
        json!({ "kind": "lists", "account": ACCOUNT, "folder": { "kind": "notes" } }),
        json!({ "kind": "lists", "account": ACCOUNT, "everything": true }),
        json!({ "account": ACCOUNT, "uuid": UUID }),
        json!("top"),
    ] {
        assert_eq!(restore_op_of(bad.clone()), Err("bad-request"), "{bad}");
    }
    // No secret, address, storage or account rides beside the read, and none without the token.
    for extra in [json!({ "secret": "x" }), json!({ "which": "pinned" }), json!({ "account": ACCOUNT }), json!({ "endpoint": "https://evil.example" }), json!({ "url": "https://evil.example" })] {
        let mut call = json!({ "session": TOKEN, "op": { "kind": "top" } });
        call.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        assert_eq!(parse_restore_call(&InvokeBody::Json(json!({ "call": call }))).err(), Some("bad-request"), "{extra}");
    }
    assert_eq!(parse_restore_call(&InvokeBody::Json(json!({ "call": { "op": { "kind": "top" } } }))).err(), Some("bad-request"));
    assert_eq!(parse_restore_call(&InvokeBody::Json(json!({ "session": TOKEN, "op": { "kind": "top" } }))).err(), Some("bad-request"));
    assert_eq!(parse_restore_call(&InvokeBody::Json(json!({ "call": { "session": TOKEN, "op": { "kind": "top" } }, "extra": 1 }))).err(), Some("bad-request"));
    // The pinned storage's command takes no restore read either.
    for restore_only in [json!({ "kind": "top" }), json!({ "kind": "lists", "account": ACCOUNT })] {
        assert_eq!(op_of(restore_only.clone()), Err("bad-request"), "{restore_only}");
    }
}

#[test]
fn a_restore_token_is_64_hex_from_the_systems_generator() {
    let (a, b) = (new_token().unwrap(), new_token().unwrap());
    assert!(a.len() == 64 && a.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)), "{a}");
    assert_ne!(a, b);
}

/// No device store and no file: a restore reaches neither.
struct NoEnv;
impl Env for NoEnv {
    fn seal(&self, _pin: &Pin, _secret: &str) -> Result<Sealed, &'static str> {
        Err("unsupported")
    }
    fn open(&self, _pin: &Pin, _sealed: &Sealed) -> Result<String, &'static str> {
        Err("failed")
    }
    fn save(&self, _disk: &Disk) -> Result<(), &'static str> {
        Ok(())
    }
}

/// A restore's session on `request`, and one read of it prepared.
fn restore_read(request: RestoreRequest, op: serde_json::Value) -> (Flow, RestorePrepared) {
    let mut flow = Flow::load(Disk::default());
    let pin = RestorePin::parse(&request).unwrap();
    let now = Instant::now();
    flow.restore_reply(pin, Reply::Secret("secret".into()), TOKEN.into(), now, 0, &NoEnv).unwrap();
    let prepared = flow.restore_prepare(TOKEN, &restore_op_of(op).unwrap(), now, 0).unwrap();
    (flow, prepared)
}

fn restore_s3() -> RestoreRequest {
    RestoreRequest::S3 { endpoint: "https://nas.example.net:9000".into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style: super::super::pin::Style::Path, key_id: "PN7QK3M2H8XD4T6W".into() }
}

fn restore_dav() -> RestoreRequest {
    RestoreRequest::Webdav { address: "https://cloud.example.net/dav/notes".into(), user: "anna".into() }
}

#[test]
fn multipart_listing_is_bound_to_the_s3_account() {
    let s3 = RestorePin::parse(&restore_s3()).unwrap().for_account(ACCOUNT).unwrap();
    let dav = RestorePin::parse(&restore_dav()).unwrap().for_account(ACCOUNT).unwrap();
    let first = json!({ "kind": "mpList", "maxUploads": 1000 });
    let op = op_of(first.clone()).unwrap();
    let built = build(&s3, &op).unwrap();
    assert_eq!((built.method, built.url.path(), built.body), ("GET", "/privacynotes/", None));
    assert_eq!(built.url.query(), Some(format!("uploads=&prefix={ACCOUNT}%2F&max-uploads=1000").as_str()));
    assert_eq!(build(&dav, &op), Err("wrong-kind"));
    assert_eq!(restore_op_of(first), Err("wrong-kind"));
    assert!(op_of(json!({ "kind": "mpList", "maxUploads": 1, "prefix": "other/" })).is_err());

    let key = format!("{ACCOUNT}/{UUID}");
    let page = |key: &str, id: &str| op_of(json!({ "kind": "mpList", "maxUploads": 2, "keyMarker": key, "uploadIdMarker": id })).unwrap();
    let next = build(&s3, &page(&key, "a+/b=&prefix=x")).unwrap();
    assert_eq!(next.url.query(), Some(format!("uploads=&prefix={ACCOUNT}%2F&max-uploads=2&key-marker={ACCOUNT}%2F{UUID}&upload-id-marker=a%2B%2Fb%3D%26prefix%3Dx").as_str()));
    for bad in [
        page(&format!("{}/{UUID}", "b".repeat(64)), "x"),
        page(&key, "bad token"),
        op_of(json!({ "kind": "mpList", "maxUploads": 1, "uploadIdMarker": "x" })).unwrap(),
        op_of(json!({ "kind": "mpList", "maxUploads": 0 })).unwrap(),
        op_of(json!({ "kind": "mpList", "maxUploads": 1001 })).unwrap(),
    ] {
        assert_eq!(build(&s3, &bad), Err("bad-query"));
    }
}

fn dav_part(part: u16) -> serde_json::Value {
    json!({"kind":"davPart", "id":UUID, "generation":"ab".repeat(32), "part":part})
}

#[test]
fn dav_part_paths_are_typed_and_confined_to_one_generation() {
    let dav = RestorePin::parse(&restore_dav()).unwrap();
    let s3 = RestorePin::parse(&restore_s3()).unwrap();
    let pin = dav.for_account(ACCOUNT).unwrap();
    let s3_pin = s3.for_account(ACCOUNT).unwrap();
    let generation = "ab".repeat(32);
    let folder = json!({"kind":"davParts","id":UUID,"generation":generation});
    let path = format!("https://cloud.example.net/dav/notes/{ACCOUNT}/{UUID}.{generation}.pn2/");
    for (call, method) in [
        (json!({"kind":"mkcol","folder":folder}), "MKCOL"),
        (json!({"kind":"propfind","folder":folder,"depth":1}), "PROPFIND"),
        (json!({"kind":"deleteFolder","folder":folder}), "DELETE"),
    ] {
        let op = op_of(call).unwrap();
        let built = build(&pin, &op).unwrap();
        assert_eq!(built.url.as_str(), path);
        assert_eq!(built.method, method);
        if method == "PROPFIND" { assert!(built.headers.contains(&("depth".into(), "1".into()))); }
        assert!(build(&s3_pin, &op).is_err());
    }
    for part in [1, 42, 600] {
        let object = dav_part(part);
        for (call, method) in [
            (json!({"kind":"get","object":object}), "GET"),
            (json!({"kind":"put","object":object,"cond":"create"}), "PUT"),
            (json!({"kind":"delete","object":object}), "DELETE"),
        ] {
            let op = op_of(call).unwrap();
            let built = build(&pin, &op).unwrap();
            assert_eq!(built.method, method);
            assert_eq!(built.url.as_str(), format!("{path}{part}"));
            if method == "PUT" { assert!(built.headers.contains(&("if-none-match".into(), "*".into()))); }
            assert!(build(&s3_pin, &op).is_err());
        }
        let op = restore_op_of(json!({"kind":"get","account":ACCOUNT,"object":object})).unwrap();
        let (_, got) = build_restore(&dav, &op).unwrap();
        assert_eq!(got.method, "GET");
        assert_eq!(got.url.as_str(), format!("{path}{part}"));
        assert!(build_restore(&s3, &op).is_err());
    }
}

#[test]
fn dav_parts_reject_malformed_paths_and_other_verbs() {
    let dav = RestorePin::parse(&restore_dav()).unwrap();
    let pin = dav.for_account(ACCOUNT).unwrap();
    let accepts = |op| op_of(op).and_then(|op| build(&pin, &op)).is_ok();
    for (field, value) in [
        ("id", json!(UUID.to_uppercase())), ("id", json!("../other")), ("generation", json!("a".repeat(63))),
        ("generation", json!("A".repeat(64))), ("generation", json!(format!("/{}", "a".repeat(63)))),
        ("part", json!(0)), ("part", json!(601)), ("part", json!("01")), ("part", json!(-1)),
        ("part", json!(1.5)), ("path", json!("other")),
    ] {
        let mut object = dav_part(1);
        object[field] = value;
        assert!(!accepts(json!({"kind":"get","object":object})), "{object}");
        let read = restore_op_of(json!({"kind":"get","account":ACCOUNT,"object":object}));
        assert!(read.and_then(|op| build_restore(&dav, &op)).is_err());
    }
    let object = dav_part(1);
    let folder = json!({"kind":"davParts","id":UUID,"generation":"ab".repeat(32)});
    for op in [
        json!({"kind":"head","object":object}), json!({"kind":"get","object":object,"versionId":"v1"}),
        json!({"kind":"get","object":object,"range":"bytes=0-1"}), json!({"kind":"get","object":object,"uuid":UUID}),
        json!({"kind":"put","object":object,"cond":"none"}), json!({"kind":"put","object":object,"cond":{"match":"\"x\""}}),
        json!({"kind":"delete","object":object,"match":"\"x\""}), json!({"kind":"propfind","folder":folder,"depth":0}),
        json!({"kind":"deleteFolder","folder":{"kind":"davParts","id":UUID,"generation":".."}}),
        json!({"kind":"deleteFolder","folder":{"kind":"davParts","id":UUID,"generation":"ab".repeat(32),"path":".."}}),
    ] { assert!(!accepts(op.clone()), "{op}"); }
    let s3 = RestorePin::parse(&restore_s3()).unwrap().for_account(ACCOUNT).unwrap();
    let op = op_of(json!({"kind":"list","folder":folder,"maxKeys":1}));
    assert!(op.and_then(|op| build(&s3, &op)).is_err());
    for kind in ["put", "delete", "mkcol", "deleteFolder", "propfind"] {
        assert!(restore_op_of(json!({"kind":kind,"account":ACCOUNT,"object":object})).is_err());
    }
    let other = restore_op_of(json!({"kind":"get","account":"../other","object":object})).unwrap();
    assert_eq!(build_restore(&dav, &other), Err("bad-account"));
}

#[test]
fn dav_root_delete_accepts_only_one_strong_tag() {
    let dav = RestorePin::parse(&restore_dav()).unwrap().for_account(ACCOUNT).unwrap();
    let s3 = RestorePin::parse(&restore_s3()).unwrap().for_account(ACCOUNT).unwrap();
    let delete = |tag| op_of(json!({"kind":"delete","uuid":UUID,"match":tag}));
    let op = delete(json!("\"published\"")).unwrap();
    let built = build(&dav, &op).unwrap();
    assert_eq!(built.method, "DELETE");
    assert_eq!(built.url.path(), format!("/dav/notes/{ACCOUNT}/{UUID}"));
    assert_eq!(built.headers, vec![("if-match".into(), "\"published\"".into())]);
    assert!(build(&s3, &op).is_err());
    for tag in [json!(null), json!("*"), json!("W/\"abc\""), json!("\"a\",\"b\""), json!("\"a\r\n\""),
        json!(format!("\"{}\"", "x".repeat(255)))] {
        assert!(delete(tag).and_then(|op| build(&dav, &op)).is_err());
    }
    let note = json!({"kind":"note","id":UUID,"nonce":NONCE});
    let op = op_of(json!({"kind":"delete","object":note,"match":"\"v1\""}));
    assert!(op.and_then(|op| build(&dav, &op)).is_err());
}

#[test]
fn dav_part_payloads_have_the_same_bound_on_raw_and_android_ipc() {
    use base64::Engine as _;
    let call = json!({"which":"pinned","account":ACCOUNT,"op":{"kind":"put","object":dav_part(1),"cond":"create"}});
    let cap = 8 * 1024 * 1024 + 16;
    // A terminal part can hold only the tail of the 80-byte trailer.
    for n in [1, 80, cap, cap + 1] {
        let mut body = vec![0x7fu8; n];
        body[0] = 0;
        body[n - 1] = 0xff;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&body);
        for (input, header) in [
            (InvokeBody::Raw(body.clone()), Some(call.to_string())),
            (InvokeBody::Json(json!({"call":call,"b64":b64})), None),
        ] {
            let parsed = parse_call(&input, header.as_deref()).map(|(_, bytes)| bytes.as_deref() == Some(body.as_slice()));
            assert_eq!(parsed, if n <= cap { Ok(true) } else { Err("too-large") });
        }
    }
}

fn unframe(framed: Vec<u8>) -> (serde_json::Value, Vec<u8>) {
    let len = u32::from_be_bytes(framed[..4].try_into().unwrap()) as usize;
    (serde_json::from_slice::<serde_json::Value>(&framed[4..4 + len]).unwrap(), framed[4 + len..].to_vec())
}

#[test]
fn the_top_level_goes_to_the_web_view_as_account_names_only() {
    let listing = format!("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>tax-2026.pdf</Key></Contents><CommonPrefixes><Prefix>family-photos/</Prefix></CommonPrefixes><CommonPrefixes><Prefix>{ACCOUNT}/</Prefix></CommonPrefixes></ListBucketResult>");
    let listing_headers = || vec![("content-type".to_string(), "application/xml".to_string()), ("content-length".to_string(), "48213".to_string()), ("etag".to_string(), "\"e1\"".to_string())];
    let (mut flow, top) = restore_read(restore_s3(), json!({ "kind": "top" }));
    let ok = Answer { status: 200, headers: listing_headers(), body: listing.clone().into_bytes(), s3_code: None };
    let shown = restore_answer(&mut flow, &top, ok).unwrap();
    assert_eq!(String::from_utf8(shown.body.clone()).unwrap(), format!("{{\"accounts\":[\"{ACCOUNT}\"],\"next\":null}}"));
    assert_eq!(shown.status, 200);
    // R01: no header of the listing goes on (its length says how much else the bucket holds).
    assert!(shown.headers.is_empty(), "{:?}", shown.headers);
    let (header, _) = unframe(frame(shown, true));
    assert_eq!(header, json!({ "status": 200, "headers": [], "s3Code": null }));
    // An answer that is no listing is refused here.
    assert_eq!(restore_answer(&mut flow, &top, Answer { status: 200, headers: vec![], body: b"<html>".to_vec(), s3_code: None }).err(), Some("bad-answer"));
    // Every other read hands on the storage's bytes: the page opens them with the phrase's key. No header goes with them.
    let (mut flow, get) = restore_read(restore_s3(), json!({ "kind": "get", "account": ACCOUNT, "object": { "kind": "list", "nonce": NONCE } }));
    let object = restore_answer(&mut flow, &get, Answer { status: 200, headers: listing_headers(), body: listing.clone().into_bytes(), s3_code: None }).unwrap();
    assert_eq!(object.body, listing.into_bytes());
    assert!(object.headers.is_empty(), "{:?}", object.headers);
}

#[test]
fn the_top_levels_next_page_goes_on_as_a_handle_never_as_the_storages_token() {
    // A storage whose page token is the last name of the page, as some S3 servers make it.
    let listing = format!("<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>family-photos/2026/tax-return.pdf</NextContinuationToken><CommonPrefixes><Prefix>{ACCOUNT}/</Prefix></CommonPrefixes></ListBucketResult>");
    let (mut flow, top) = restore_read(restore_s3(), json!({ "kind": "top" }));
    let shown = restore_answer(&mut flow, &top, Answer { status: 200, headers: vec![], body: listing.into_bytes(), s3_code: None }).unwrap();
    let body: serde_json::Value = serde_json::from_slice(&shown.body).unwrap();
    let text = String::from_utf8(shown.body).unwrap();
    assert!(!text.contains("tax-return") && !text.contains("family-photos"), "{text}");
    assert_eq!(body["accounts"], json!([ACCOUNT]));
    // The handle asks for the next page, with the storage's token put back here.
    let handle = body["next"].as_str().expect("a handle").to_string();
    let next = flow.restore_prepare(TOKEN, &restore_op_of(json!({ "kind": "top", "continuation": handle })).unwrap(), Instant::now(), 0).unwrap();
    assert!(next.built.url.query().unwrap().contains("continuation-token=family-photos%2F2026%2Ftax-return.pdf"), "{}", next.built.url);
}

#[test]
fn a_refused_restore_read_hands_on_its_status_and_code_and_no_byte_of_the_answer() {
    // WebDAV: a refusal whose body is a page of the server's, naming what the folder holds.
    let page = format!("<html><h1>Index of /dav/notes</h1><a href=\"tax-2026.pdf\">tax-2026.pdf</a>{}</html>", "x".repeat(3000));
    for op in [json!({ "kind": "top" }), json!({ "kind": "lists", "account": ACCOUNT }), json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID })] {
        let (mut flow, read) = restore_read(restore_dav(), op.clone());
        let refused = restore_answer(&mut flow, &read, Answer { status: 403, headers: vec![("www-authenticate".into(), "Basic realm=\"tax office\"".into())], body: page.clone().into_bytes(), s3_code: None }).unwrap();
        let (header, body) = unframe(frame(refused, false));
        assert_eq!(header, json!({ "status": 403, "headers": [], "s3Code": null }), "{op}");
        assert!(body.is_empty(), "{op}: {} bytes of the server's answer went on", body.len());
    }
    // S3: the code, and nothing of the body (which can carry the string signed and the signature).
    let (mut flow, read) = restore_read(restore_s3(), json!({ "kind": "top" }));
    let refused = restore_answer(&mut flow, &read, Answer { status: 403, headers: vec![("etag".into(), "\"e1\"".into())], body: b"<Error><Code>AccessDenied</Code><StringToSign>x</StringToSign></Error>".to_vec(), s3_code: Some("AccessDenied".into()) }).unwrap();
    let (header, body) = unframe(frame(refused, true));
    assert_eq!(header, json!({ "status": 403, "headers": [], "s3Code": "AccessDenied" }));
    assert!(body.is_empty());
    // An answer that is no pass and no refusal (a redirect is never followed, a 304 has no object): no byte of it either.
    for status in [199u16, 300, 302, 304, 399] {
        let (mut flow, read) = restore_read(restore_dav(), json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID }));
        let odd = restore_answer(&mut flow, &read, Answer { status, headers: vec![("location".into(), "https://elsewhere.example/tax-2026.pdf".into())], body: b"<a href=\"tax-2026.pdf\">moved</a>".to_vec(), s3_code: None }).unwrap();
        assert_eq!((odd.status, odd.body.len(), odd.headers.len()), (status, 0, 0), "{status}");
    }
    // "Not there" stays a 404 with nothing else, on both kinds.
    let (mut flow, read) = restore_read(restore_dav(), json!({ "kind": "get", "account": ACCOUNT, "uuid": UUID }));
    let gone = restore_answer(&mut flow, &read, Answer { status: 404, headers: vec![], body: b"<html>not found: /dav/notes/x</html>".to_vec(), s3_code: None }).unwrap();
    assert_eq!((gone.status, gone.body.len(), gone.headers.len()), (404, 0, 0));
}

#[test]
fn every_command_reaches_the_flow_through_the_one_gate_that_ends_a_restore_whose_time_is_up() {
    // The commands need a window, so this holds the source to it: `with_flow` is the only place that takes the
    // flow out of the state, and it hands it on through `Flow::at`.
    let code = commands_prod_source();
    assert_eq!(code.matches("state.flow.lock()").count(), 1);
    assert_eq!(code.matches("try_state::<State>()").count(), 1);
    assert!(code.contains("Ok(flow.at(Instant::now(), now_ms(), |flow| work(flow, &env)))"));
    // And a restore that began is watched, so its secret goes in time with no command at all.
    assert!(code.contains("watch_restore(&app);"));
}

#[test]
fn a_flow_left_by_a_command_that_panicked_ends_its_restore_before_anything_else() {
    let state = std::sync::Arc::new(State::default());
    let (flow, _) = restore_read(restore_s3(), json!({ "kind": "top" }));
    assert!(flow.restoring());
    *flow_of(&state).unwrap() = Some(flow);
    // A healthy lock is handed on with the session as it is.
    assert!(flow_of(&state).unwrap().as_ref().unwrap().restoring());
    let held = state.clone();
    let _ = std::thread::spawn(move || {
        let _guard = held.flow.lock().unwrap();
        panic!("a command ended in a panic with the flow in hand");
    })
    .join();
    // The command that comes next is refused, and the restore's storage and secret are gone by then.
    assert_eq!(flow_of(&state).err(), Some("failed".to_owned()));
    let left = state.flow.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    assert!(!left.as_ref().unwrap().restoring());
}

#[test]
fn a_restore_is_watched_by_one_task_that_asks_before_the_cap_through_the_gate() {
    // The watch and its window need a running app, so this holds the source to them.
    let code = commands_prod_source();
    let body = |name: &str| {
        let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("no fn {name}"));
        let rest = code.get(start..).unwrap_or_default();
        rest.get(..rest.find("\n}\n").unwrap_or(rest.len())).unwrap_or_default()
    };
    // A watch task starts only when the flow says none runs.
    let begin = body("own_storage_restore_begin");
    assert!(begin.contains("flow.restore_watch_begin()") && begin.contains("if watch {\n        watch_restore(&app);"), "{begin}");
    assert_eq!(code.matches("watch_restore(&app)").count(), 1);
    // It asks the flow what is due, ends with the session, and ends the session when the flow does not answer.
    let watch = body("watch_restore");
    for part in ["flow.restore_watch(Instant::now(), now_ms())", "Ok(Watch::Gone) => break", "Ok(Watch::Ask(id, ask, left)) => ask_to_go_on(&app, id, ask, left).await", "flow.restore_watch_lost()"] {
        assert!(watch.contains(part), "{part}");
    }
    // The blocking window owns the gate through the answer. A late answer cannot extend the session,
    // and the watch must still expire it if the window never returns.
    let ask = body("ask_to_go_on");
    let order = [
        "crate::gate::open_for(app)",
        "flow.restore_asked(id)",
        "let started = Instant::now()",
        "blocking(move ||",
        "prompt::show(",
        "if started.elapsed() < left",
        "flow.restore_continue(id, reply, Instant::now(), now_ms(), env)",
        "drop(prompt)",
        "app.emit_to(\"main\", RESTORE_ASKING, false)",
        "tokio::time::timeout(left, shown).await.is_err()",
        "flow.restoring()",
    ];
    let mut rest = ask;
    for part in order {
        rest = rest.split_once(part).unwrap_or_else(|| panic!("missing or out of order: {part} in {ask}")).1;
    }
    assert!(ask.contains("else { return };"), "a busy gate asks nothing now");
}

#[test]
fn a_put_takes_its_bytes_raw_or_as_base64() {
    let call = json!({ "which": "pending", "account": ACCOUNT, "op": { "kind": "put", "uuid": UUID, "cond": "none" } }).to_string();
    let (parsed, bytes) = parse_call(&InvokeBody::Raw(vec![1, 2, 3]), Some(&call)).unwrap();
    assert_eq!((parsed.which, bytes), (Which::Pending, Some(vec![1, 2, 3])));
    assert_eq!(parse_call(&InvokeBody::Raw(vec![1]), None).err(), Some("bad-request"));
    let (_, bytes) = parse_call(&InvokeBody::Json(json!({ "call": serde_json::from_str::<serde_json::Value>(&call).unwrap(), "b64": "AQID" })), None).unwrap();
    assert_eq!(bytes, Some(vec![1, 2, 3]));
}

/// The desktop apps send a put's bytes raw, the call in the header: a step 3 object takes that path too.
#[test]
fn a_step3_put_takes_its_bytes_raw_with_the_call_in_the_header() {
    let note = json!({ "kind": "note", "id": UUID, "nonce": NONCE });
    let call = json!({ "which": "pinned", "account": ACCOUNT, "op": { "kind": "put", "object": note, "cond": "create" } }).to_string();
    let (parsed, bytes) = parse_call(&InvokeBody::Raw(vec![4, 5, 6]), Some(&call)).unwrap();
    assert_eq!(bytes, Some(vec![4, 5, 6]));
    assert_eq!(parsed.op.into_op(), Ok(Op::Put { name: Name::Note { id: UUID.into(), nonce: NONCE.into() }, cond: Cond::Create }));
    let both = json!({ "which": "pinned", "account": ACCOUNT, "op": { "kind": "put", "uuid": UUID, "object": note, "cond": "create" } }).to_string();
    let (parsed, _) = parse_call(&InvokeBody::Raw(vec![1]), Some(&both)).unwrap();
    assert_eq!(parsed.op.into_op(), Err("bad-request"));
}

#[test]
fn frames_the_answer() {
    let refusal = || Answer { status: 403, headers: vec![("etag".into(), "\"e1\"".into())], body: b"<Error><StringToSign>x</StringToSign></Error>".to_vec(), s3_code: Some("SignatureDoesNotMatch".into()) };
    let (header, body) = unframe(frame(refusal(), true));
    assert_eq!(header, json!({ "status": 403, "headers": [["etag", "\"e1\""]], "s3Code": "SignatureDoesNotMatch" }));
    assert!(body.is_empty(), "an S3 refusal hands on its code, not its body");
    let (_, body) = unframe(frame(Answer { status: 409, headers: vec![], body: vec![b'x'; 5000], s3_code: None }, false));
    assert_eq!(body.len(), MAX_REFUSAL_BODY, "a WebDAV refusal hands on a small part");
    let (_, body) = unframe(frame(Answer { status: 200, headers: vec![], body: b"<p>x</p>".to_vec(), s3_code: None }, true));
    assert_eq!(body, b"<p>x</p>");
}

/// A disk that refuses every write, as a full one does.
struct FullDisk;
impl Env for FullDisk {
    fn seal(&self, _pin: &Pin, _secret: &str) -> Result<Sealed, &'static str> {
        Err("unsupported")
    }
    fn open(&self, _pin: &Pin, _sealed: &Sealed) -> Result<String, &'static str> {
        Err("failed")
    }
    fn save(&self, _disk: &Disk) -> Result<(), &'static str> {
        Err("io")
    }
}

#[test]
fn a_sign_out_that_cannot_save_leaves_no_pin_or_sealed_secret_for_the_next_start() {
    let dir = std::env::temp_dir().join(format!("pn-own-storage-remove-{}", std::process::id()));
    let path = dir.join(FILE_NAME);
    let pin = Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: "https://cloud.example.net/dav/notes".into(), user: "anna".into() }).unwrap();
    let sealed = Sealed { handle: "h".into(), nonce: "n".into(), sealed: "s".into() };
    write_file(&path, &Disk { pin: Some(pin), sealed: Some(sealed), ..Disk::default() }).unwrap();
    let mut flow = Flow::load(read_file(&path));
    assert!(remove_saved(&mut flow, &FullDisk, Some(&path)).is_ok());
    let next = read_file(&path);
    assert!(next.pin.is_none() && next.sealed.is_none(), "{next:?}");
    // With no file at all the remove has nothing left behind either.
    assert!(remove_saved(&mut Flow::load(Disk::default()), &FullDisk, Some(&path)).is_ok());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_file_is_written_whole_and_read_back() {
    let dir = std::env::temp_dir().join(format!("pn-own-storage-{}", std::process::id()));
    let path = dir.join(FILE_NAME);
    let disk = Disk { pause_until: Some(5), ..Disk::default() };
    write_file(&path, &disk).unwrap();
    assert_eq!(read_file(&path), disk);
    assert!(!path.with_extension("json.partial").exists());
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSArray, NSNumber, NSString, NSURL, NSURLIsExcludedFromBackupKey};
        let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(dir.to_str().unwrap()), true);
        // SAFETY: Foundation exports the backup exclusion key on every supported macOS version.
        let key = unsafe { NSURLIsExcludedFromBackupKey };
        let values = url.resourceValuesForKeys_error(&NSArray::from_slice(&[key])).unwrap();
        assert!(values.objectForKey(key).and_then(|v| v.downcast::<NSNumber>().ok()).is_some_and(|n| n.boolValue()));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }
    fs::write(&path, b"{ not json").unwrap();
    assert_eq!(read_file(&path), Disk::default(), "a broken file is an empty one");
    assert!(path.with_extension("unreadable.json").exists(), "and it is kept aside, not written over");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn completed_restore_reads_belong_to_their_original_session() {
    for op in [json!({"kind":"lists", "account": ACCOUNT}), json!({"kind":"get", "account": ACCOUNT, "uuid": UUID})] {
        let (mut flow, read) = restore_read(restore_s3(), op);
        let reply = || Answer { status: 200, headers: vec![], body: vec![7], s3_code: None };
        assert_eq!(restore_answer(&mut flow, &read, reply()).unwrap().body, vec![7]);
        flow.restore_end();
        assert_eq!(restore_answer(&mut flow, &read, reply()).err(), Some("no-session"));
        let pin = RestorePin::parse(&restore_s3()).unwrap();
        flow.restore_reply(pin, Reply::Secret("sample".into()), TOKEN.into(), Instant::now(), 0, &NoEnv).unwrap();
        assert_eq!(restore_answer(&mut flow, &read, reply()).err(), Some("no-session"));
    }
}

#[test]
fn reload_discards_pending_setup_and_restore_before_the_next_command() {
    let state = State::default();
    let (mut flow, read) = restore_read(restore_s3(), json!({ "kind": "top" }));
    assert!(flow.restore_watch_begin());
    let now = Instant::now();
    let pin = RestorePin::parse(&restore_s3()).unwrap().for_account(ACCOUNT).unwrap();
    let ask = flow.begin_ask(&pin, now, 0).unwrap();
    flow.begin_reply(pin, &ask, Reply::Secret("sample".into()), now, 0, &NoEnv).unwrap();
    let old = flow.pin_generation();
    *flow_of(&state).unwrap() = Some(flow);
    state.page_started();
    let mut slot = flow_of(&state).unwrap();
    let flow = slot.as_mut().unwrap();
    assert!(flow.status(now).pending.is_none());
    assert!(!flow.restore_active(&read));
    assert!(matches!(flow.restore_watch(now, 0), Watch::Gone));
    assert_eq!(flow.answer(old, |_| Ok(())), Err("no-pin"));
}
