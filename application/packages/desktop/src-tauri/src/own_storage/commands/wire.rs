use serde::Deserialize;

use crate::own_storage::flow::{Flow, RestorePrepared, Which};
use crate::own_storage::names::{Folder, Kind, Name};
use crate::own_storage::request::{Cond, Depth, Op, RestoreOp, Scope};
use crate::own_storage::send::{Answer, MAX_DAV_PART_BYTES, MAX_OBJECT_BYTES};
use crate::own_storage::top;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Call {
    pub(super) which: Which,
    pub(super) pin_generation: Option<u64>,
    pub(super) account: String,
    pub(super) op: OpCall,
}

/// The operations as the web view names them; every value is checked again
/// by `request::build`. An object is a file's `uuid` or a named `object`,
/// never both. A folder left out is the account's own. Every
/// variant has braces, even one that takes nothing: serde lets a unit variant
/// of a tagged enum through with any field beside its tag.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub(super) enum OpCall {
    Get {
        #[serde(default)]
        uuid: Option<String>,
        #[serde(default)]
        object: Option<ObjectCall>,
        #[serde(default)]
        version_id: Option<String>,
        #[serde(default)]
        range: Option<String>,
    },
    Head {
        #[serde(default)]
        uuid: Option<String>,
        #[serde(default)]
        object: Option<ObjectCall>,
    },
    Put {
        #[serde(default)]
        uuid: Option<String>,
        #[serde(default)]
        object: Option<ObjectCall>,
        cond: CondCall,
    },
    Delete {
        #[serde(default)]
        uuid: Option<String>,
        #[serde(default)]
        object: Option<ObjectCall>,
        #[serde(default, rename = "match", deserialize_with = "delete_tag")]
        tag: Option<String>,
    },
    MpCreate {
        uuid: String,
    },
    MpPart {
        uuid: String,
        upload_id: String,
        part_number: u16,
    },
    MpComplete {
        uuid: String,
        upload_id: String,
        parts: Vec<MpPartCall>,
    },
    MpAbort {
        uuid: String,
        upload_id: String,
    },
    MpList {
        #[serde(default)]
        key_marker: Option<String>,
        #[serde(default)]
        upload_id_marker: Option<String>,
        max_uploads: u32,
    },
    List {
        #[serde(default)]
        start_after: Option<String>,
        #[serde(default)]
        continuation: Option<String>,
        max_keys: u32,
        #[serde(default)]
        folder: Option<FolderCall>,
        #[serde(default)]
        everything: Option<bool>,
    },
    BucketHead {},
    Mkcol {
        #[serde(default)]
        folder: Option<FolderCall>,
    },
    Propfind {
        depth: u8,
        #[serde(default)]
        folder: Option<FolderCall>,
    },
    DeleteFolder {
        folder: DeleteFolderCall,
    },
}

// Only omission chooses an unconditional delete. Reject an explicit null.
fn delete_tag<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<String>, D::Error> {
    String::deserialize(input).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum ObjectCall {
    DavPart { id: String, generation: String, part: u16 },
    Note { id: String, nonce: String },
    History { id: String, nonce: String },
    Settings { nonce: String },
    List { nonce: String },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum FolderCall {
    DavParts { id: String, generation: String },
    Notes {
        #[serde(default)]
        shard: Option<String>,
    },
    History {
        #[serde(default)]
        shard: Option<String>,
    },
    Settings {},
    Lists {},
}

/// No shape here can name the account folder or a shard.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum DeleteFolderCall {
    DavParts { id: String, generation: String },
    Notes {},
    History {},
    Settings {},
    Lists {},
}

fn name_of(uuid: Option<String>, object: Option<ObjectCall>) -> Result<Name, &'static str> {
    Ok(match (uuid, object) {
        (Some(uuid), None) => Name::File { uuid },
        (None, Some(ObjectCall::DavPart { id, generation, part })) => Name::DavPart { id, generation, part },
        (None, Some(ObjectCall::Note { id, nonce })) => Name::Note { id, nonce },
        (None, Some(ObjectCall::History { id, nonce })) => Name::History { id, nonce },
        (None, Some(ObjectCall::Settings { nonce })) => Name::Settings { nonce },
        (None, Some(ObjectCall::List { nonce })) => Name::List { nonce },
        _ => return Err("bad-request"),
    })
}

fn folder_of(folder: Option<FolderCall>) -> Folder {
    match folder {
        None => Folder::Account,
        Some(FolderCall::DavParts { id, generation }) => Folder::DavParts { id, generation },
        Some(FolderCall::Notes { shard: None }) => Folder::Kind(Kind::Notes),
        Some(FolderCall::Notes { shard: Some(shard) }) => Folder::Shard(Kind::Notes, shard),
        Some(FolderCall::History { shard: None }) => Folder::Kind(Kind::History),
        Some(FolderCall::History { shard: Some(shard) }) => Folder::Shard(Kind::History, shard),
        Some(FolderCall::Settings {}) => Folder::Kind(Kind::Settings),
        Some(FolderCall::Lists {}) => Folder::Kind(Kind::Lists),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MpPartCall {
    part_number: u16,
    etag: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
pub(super) enum CondCall {
    None,
    Create,
    Match(String),
}

impl OpCall {
    fn payload_cap(&self) -> usize {
        match self {
            Self::Put { object: Some(ObjectCall::DavPart { .. }), .. } => MAX_DAV_PART_BYTES,
            _ => MAX_OBJECT_BYTES,
        }
    }

    pub(super) fn into_op(self) -> Result<Op, &'static str> {
        Ok(match self {
            OpCall::Get { uuid, object, version_id, range } => {
                let name = name_of(uuid, object)?;
                if let Some(range) = range {
                    if version_id.is_some() {
                        return Err("bad-query");
                    }
                    Op::GetRange { name, range }
                } else {
                    Op::Get { name, version_id }
                }
            }
            OpCall::Head { uuid, object } => Op::Head { name: name_of(uuid, object)? },
            OpCall::Put { uuid, object, cond } => Op::Put {
                name: name_of(uuid, object)?,
                cond: match cond {
                    CondCall::None => Cond::None,
                    CondCall::Create => Cond::Create,
                    CondCall::Match(tag) => Cond::Match(tag),
                },
            },
            OpCall::Delete { uuid, object, tag: None } => Op::Delete { name: name_of(uuid, object)? },
            OpCall::Delete { uuid: Some(uuid), object: None, tag: Some(tag) } => Op::DeleteIfMatch { name: Name::File { uuid }, tag },
            OpCall::Delete { .. } => return Err("bad-request"),
            OpCall::MpCreate { uuid } => Op::MpCreate { name: Name::File { uuid } },
            OpCall::MpPart { uuid, upload_id, part_number } => Op::MpPart {
                name: Name::File { uuid },
                upload_id,
                part_number,
            },
            OpCall::MpComplete { uuid, upload_id, parts } => Op::MpComplete {
                name: Name::File { uuid },
                upload_id,
                parts: parts.into_iter().map(|p| (p.part_number, p.etag)).collect(),
            },
            OpCall::MpAbort { uuid, upload_id } => Op::MpAbort {
                name: Name::File { uuid },
                upload_id,
            },
            OpCall::MpList { key_marker, upload_id_marker, max_uploads } => Op::MpList { key_marker, upload_id_marker, max_uploads },
            OpCall::List { start_after, continuation, max_keys, folder, everything } => {
                let scope = match (folder, everything) {
                    (None, None) => Scope::Files,
                    (Some(folder), None) => Scope::Folder(folder_of(Some(folder))),
                    (None, Some(true)) => Scope::Everything,
                    _ => return Err("bad-request"),
                };
                Op::List { scope, start_after, continuation, max_keys }
            }
            OpCall::BucketHead {} => Op::BucketHead,
            OpCall::Mkcol { folder } => Op::Mkcol { folder: folder_of(folder) },
            OpCall::Propfind { depth: 0, folder } => Op::Propfind { depth: Depth::Zero, folder: folder_of(folder) },
            OpCall::Propfind { depth: 1, folder } => Op::Propfind { depth: Depth::One, folder: folder_of(folder) },
            OpCall::Propfind { .. } => return Err("bad-query"),
            OpCall::DeleteFolder { folder } => Op::DeleteFolder {
                folder: match folder {
                    DeleteFolderCall::DavParts { id, generation } => Folder::DavParts { id, generation },
                    DeleteFolderCall::Notes {} => Folder::Kind(Kind::Notes),
                    DeleteFolderCall::History {} => Folder::Kind(Kind::History),
                    DeleteFolderCall::Settings {} => Folder::Kind(Kind::Settings),
                    DeleteFolderCall::Lists {} => Folder::Kind(Kind::Lists),
                },
            },
        })
    }
}

/// A restore's call: the token its window answered, and one read.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RestoreCall {
    pub(super) session: String,
    pub(super) op: RestoreOpCall,
}

/// The reads a restore can ask for (own-storage.md, S6 and 8.10), as the web
/// view names them: the storage's top level, one account's lists, and a GET of
/// one object of an account. There is no shape here for a put, a delete, a
/// folder to make or any other listing; every value is checked again by
/// `request::build_restore`.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub(super) enum RestoreOpCall {
    Top {
        #[serde(default)]
        continuation: Option<String>,
    },
    Lists {
        account: String,
        #[serde(default)]
        continuation: Option<String>,
    },
    Get {
        account: String,
        #[serde(default)]
        uuid: Option<String>,
        #[serde(default)]
        object: Option<RestoreObjectCall>,
    },
}

/// The objects a restore reads. History is not one of them.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum RestoreObjectCall {
    DavPart { id: String, generation: String, part: u16 },
    Note { id: String, nonce: String },
    Settings { nonce: String },
    List { nonce: String },
}

impl RestoreOpCall {
    pub(super) fn into_op(self) -> Result<RestoreOp, &'static str> {
        Ok(match self {
            RestoreOpCall::Top { continuation } => RestoreOp::Top { continuation },
            RestoreOpCall::Lists { account, continuation } => RestoreOp::Lists { account, continuation },
            RestoreOpCall::Get { account, uuid, object } => RestoreOp::Get {
                account,
                // Exactly one of the root UUID and a typed object.
                name: match (uuid, object) {
                    (Some(uuid), None) => Name::File { uuid },
                    (None, Some(RestoreObjectCall::DavPart { id, generation, part })) => Name::DavPart { id, generation, part },
                    (None, Some(RestoreObjectCall::Note { id, nonce })) => Name::Note { id, nonce },
                    (None, Some(RestoreObjectCall::Settings { nonce })) => Name::Settings { nonce },
                    (None, Some(RestoreObjectCall::List { nonce })) => Name::List { nonce },
                    _ => return Err("bad-request"),
                },
            },
        })
    }
}

/// The kinds of the pinned storage's command that are no read of a restore.
const NOT_A_RESTORE_READ: [&str; 13] = [
    "put",
    "delete",
    "mkcol",
    "deleteFolder",
    "head",
    "list",
    "propfind",
    "bucketHead",
    "mpCreate",
    "mpPart",
    "mpComplete",
    "mpAbort",
    "mpList",
];

/// A restore's call from the body of its request. A restore sends no bytes,
/// so a raw body or a `b64` beside the call is a write and is refused as one
/// (`wrong-kind`), and so is every kind of the pinned storage's command that
/// is not one of the restore's reads.
pub(super) fn parse_restore_call(body: &tauri::ipc::InvokeBody) -> Result<RestoreCall, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Wrapped {
        call: RestoreCall,
    }
    let tauri::ipc::InvokeBody::Json(value) = body else { return Err("wrong-kind") };
    if value.get("b64").is_some() {
        return Err("wrong-kind");
    }
    // These only name the refusal. What is taken is what `RestoreOpCall` has a shape for, and nothing else.
    let op = value.pointer("/call/op");
    let kind = op.and_then(|o| o.get("kind")).and_then(|k| k.as_str());
    let object = op.and_then(|o| o.pointer("/object/kind")).and_then(|k| k.as_str());
    if kind.is_some_and(|k| NOT_A_RESTORE_READ.contains(&k)) || object == Some("history") {
        return Err("wrong-kind");
    }
    serde_json::from_value::<Wrapped>(value.clone()).map(|wrapped| wrapped.call).map_err(|_| "bad-request")
}

/// A token for one restore: 32 bytes of the system's generator, in hex.
pub(super) fn new_token() -> Result<String, &'static str> {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut bytes = [0u8; 32];
    SystemRandom::new().fill(&mut bytes).map_err(|_| "failed")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// A restore's answer for the web view: its status, the S3 code of a refusal,
/// and the bytes of what was read. No header goes on (the page reads none, and
/// a listing's own say how much else the storage holds). A refusal hands on no
/// byte of the server's answer, on either kind: a WebDAV server's page can name
/// what the folder holds. The top level is handed on as the account folders
/// alone (`top`), and its next page as a handle of the session's own
/// (`Flow::restore_page`), never the storage's token.
pub(super) fn restore_answer(flow: &mut Flow, prepared: &RestorePrepared, mut answer: Answer) -> Result<Answer, &'static str> {
    if !flow.restore_active(prepared) {
        return Err("no-session");
    }
    answer.headers.clear();
    if !(200..300).contains(&answer.status) {
        answer.body.clear();
        return Ok(answer);
    }
    if matches!(prepared.op, Op::Top { .. }) {
        let found = top::accounts_of(&prepared.target, &answer.body)?;
        let next = flow.restore_page(prepared, found.next)?;
        answer.body = top::Accounts { accounts: found.accounts, next }.json();
    }
    Ok(answer)
}

/// The call and the bytes of a PUT: a raw body with the call in its header,
/// or JSON, `{ call }` or `{ call, b64 }`.
pub(super) fn parse_call(body: &tauri::ipc::InvokeBody, header: Option<&str>) -> Result<(Call, Option<Vec<u8>>), &'static str> {
    use base64::Engine as _;
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Wrapped<'a> {
        call: Call,
        #[serde(default, borrow)]
        b64: Option<&'a str>,
    }
    let (call, payload) = match body {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            let call: Call = serde_json::from_str(header.ok_or("bad-request")?).map_err(|_| "bad-request")?;
            if bytes.len() > call.op.payload_cap() { return Err("too-large"); }
            (call, Some(bytes.clone()))
        }
        tauri::ipc::InvokeBody::Json(value) => {
            let wrapped = Wrapped::deserialize(value).map_err(|_| "bad-request")?;
            if wrapped.b64.is_some_and(|t| t.len() > wrapped.call.op.payload_cap().div_ceil(3) * 4) {
                return Err("too-large");
            }
            let payload = match wrapped.b64 {
                Some(text) => Some(base64::engine::general_purpose::STANDARD.decode(text).map_err(|_| "bad-request")?),
                None => None,
            };
            (wrapped.call, payload)
        }
    };
    if payload.as_ref().is_some_and(|p| p.len() > call.op.payload_cap()) {
        return Err("too-large");
    }
    Ok((call, payload))
}

/// The longest part of a WebDAV refusal's body the web view gets (rule 9).
pub(super) const MAX_REFUSAL_BODY: usize = 1024;

/// The answer for the web view: header length, JSON header, body. A refusal's
/// body stays here for S3, which hands on its code (an AWS
/// `SignatureDoesNotMatch` body carries the string signed and the signature),
/// and is cut to a small part for WebDAV (rule 9).
pub(super) fn frame(mut answer: Answer, s3: bool) -> Vec<u8> {
    if !(200..300).contains(&answer.status) {
        answer.body.truncate(if s3 { 0 } else { MAX_REFUSAL_BODY });
    }
    let header = serde_json::json!({ "status": answer.status, "headers": answer.headers, "s3Code": answer.s3_code }).to_string();
    let mut out = Vec::with_capacity(4 + header.len() + answer.body.len());
    out.extend_from_slice(&(header.len() as u32).to_be_bytes());
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(&answer.body);
    out
}
