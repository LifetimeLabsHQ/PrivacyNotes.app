//! The own storage commands (own-storage.md, PR 4, rules 1, 2, 4, 9, 10, 14
//! and 15). The web view asks for a window, a request or the status; it never
//! passes a secret, a URL, a date or a signature, and no command answers a
//! secret. Every command refuses a caller that is not the main window
//! (`main_only`, rule 4) and answers a short code on failure, never a host,
//! bucket, folder or user name (rule 9).
//!
//! - `own_storage_begin`: the window for a storage the setup tests (rule 1),
//!   or the Yes/No of another URL style that keeps the typed secret (rule 2).
//! - `own_storage_request`: one request to the pending or the pinned storage,
//!   for the account the pin belongs to. A PUT sends its bytes as the raw
//!   body with the call in the `x-own-storage` header; Android, whose web
//!   view cannot send a raw body, sends `{ call, b64 }`. The answer is framed:
//!   four bytes of header length, a JSON header (status, headers, S3 code),
//!   the body.
//! - `own_storage_commit`: saves the pending storage and its secret, once a
//!   request with them passed (rule 14).
//! - `own_storage_cancel`: drops the pending storage.
//! - `own_storage_adopt`: every other device: the window, then the command's
//!   own check (rule 15).
//! - `own_storage_ask_secret`: the notice's button: the window for the secret
//!   alone, then the check. Takes nothing from the web view.
//! - `own_storage_status`: the storages and where the secret is kept.
//! - `own_storage_remove`: drops the pin and its secret (rule 10).
//! - `own_storage_restore_begin`: the restore's window (S6), for a storage
//!   with no account: it names the storage and takes its secret, which then
//!   lives in memory only, apart from the pin, for that restore. One task
//!   of the app watches the session from then on (`watch_restore`): it ends
//!   a session whose time is up with no command at all, and five minutes
//!   before the two hours it asks, in the same window with no field,
//!   whether to go on (`ask_to_go_on`). The page hears of that window as the
//!   event `pn-restore-asking`, true or false, and of nothing else.
//! - `own_storage_restore_request`: one read of that storage (8.10): its
//!   top level as account names alone, one account's lists, a GET of a list,
//!   a note version, the settings or a file. A call for anything that
//!   writes is refused (`wrong-kind`) with nothing sent.
//! - `own_storage_restore_end`: drops that storage and its secret.
//!
//! The pin and the sealed secret live in `own-storage.json` in the app's
//! local data folder, which no command reads back to the web view and no fs
//! grant reaches.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{Emitter, Manager};

use super::flow::{judge, judge_target, Disk, Env, Flow, Prepared, RestorePrepared, Status, Verdict, Watch, Which};
use super::pin::{Pin, PinRequest, RestorePin, RestoreRequest, Target};
use super::prompt::{self, Reply};
use super::names::{Folder, Kind, Name};
use super::request::{Cond, Depth, Op, RestoreOp, Scope};
use super::send::{self, Answer, Secret, MAX_OBJECT_BYTES};
use super::store::{self, Sealed};
use super::top;
use crate::backup_dest::{blocking, main_only};

const FILE_NAME: &str = "own-storage.json";
/// The header that carries the call of a PUT whose bytes are the raw body.
const CALL_HEADER: &str = "x-own-storage";

/// The flow, loaded from the file at its first use.
#[derive(Default)]
pub struct State {
    flow: Mutex<Option<Flow>>,
}

struct AppEnv {
    app: tauri::AppHandle,
    path: Option<PathBuf>,
}

impl Env for AppEnv {
    fn seal(&self, pin: &Pin, secret: &str) -> Result<Sealed, &'static str> {
        store::seal_on(&self.app, pin, secret)
    }
    fn open(&self, pin: &Pin, sealed: &Sealed) -> Result<String, &'static str> {
        store::open_on(&self.app, pin, sealed)
    }
    fn save(&self, disk: &Disk) -> Result<(), &'static str> {
        write_file(self.path.as_deref().ok_or("io")?, disk)
    }
}

fn file_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join(FILE_NAME))
}

/// A missing file is an empty one: no pin, no secret. One that does not read
/// is moved aside, so the next save does not write over what it held.
fn read_file(path: &Path) -> Disk {
    let Ok(bytes) = fs::read(path) else { return Disk::default() };
    serde_json::from_slice(&bytes).unwrap_or_else(|_| {
        let _ = fs::rename(path, path.with_extension("unreadable.json"));
        Disk::default()
    })
}

/// Written whole and moved into place, so a crash leaves the old file or the new one.
fn write_file(path: &Path, disk: &Disk) -> Result<(), &'static str> {
    let json = serde_json::to_vec(disk).map_err(|_| "io")?;
    let dir = path.parent().ok_or("io")?;
    fs::create_dir_all(dir).map_err(|_| "io")?;
    let partial = path.with_extension("json.partial");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&partial).map_err(|_| "io")?;
    file.write_all(&json).and_then(|_| file.sync_all()).map_err(|_| "io")?;
    drop(file);
    fs::rename(&partial, path).map_err(|_| "io")
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn code(c: &'static str) -> String {
    c.to_owned()
}

/// Runs `work` on the flow, off the async workers: the device's store can take a moment.
async fn with_flow<T: Send + 'static>(app: &tauri::AppHandle, work: impl FnOnce(&mut Flow, &AppEnv) -> T + Send + 'static) -> Result<T, String> {
    let app = app.clone();
    blocking(move || {
        let env = AppEnv { path: file_path(&app), app: app.clone() };
        let state = app.try_state::<State>().ok_or("failed")?;
        let mut slot = flow_of(&state)?;
        let flow = slot.get_or_insert_with(|| Flow::load(env.path.as_deref().map(read_file).unwrap_or_default()));
        // Every command passes here, so a restore whose time is up ends before any of them runs (`Flow::at`).
        Ok(flow.at(Instant::now(), now_ms(), |flow| work(flow, &env)))
    })
    .await
}

/// The flow's lock, for `with_flow` alone. A command that ended in a panic with the flow in hand leaves
/// the lock poisoned, and every command after it is refused; what a restore holds must not stay behind
/// that refusal, so its session ends here first, its secret written over.
fn flow_of(state: &State) -> Result<std::sync::MutexGuard<'_, Option<Flow>>, String> {
    state.flow.lock().map_err(|left| {
        if let Some(flow) = left.into_inner().as_mut() {
            flow.restore_watch_lost();
        }
        "failed".to_owned()
    })
}

async fn show(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: prompt::Ask) -> Result<(prompt::Ask, Reply), String> {
    let (app, window) = (app.clone(), window.clone());
    blocking(move || prompt::show(&app, &window, &ask).map(|reply| (ask, reply)).map_err(code)).await
}

async fn send_prepared(prepared: &Prepared, payload: Option<Vec<u8>>) -> Result<Answer, &'static str> {
    let secret = match prepared.pin.target {
        Target::S3 { .. } => Secret::S3(&prepared.secret),
        Target::Webdav { .. } => Secret::Webdav(&prepared.secret),
    };
    send::send(&prepared.pin.target, &prepared.op, &prepared.built, payload, &secret, SystemTime::now()).await
}

/// Rule 15's check, judged here: `device` or `memory` when it passed,
/// `unchecked` when the storage did not say, `refused` for a refused secret.
async fn check(app: &tauri::AppHandle, prepared: Prepared) -> Result<&'static str, String> {
    let verdict = judge(&prepared.pin, &send_prepared(&prepared, None).await);
    let kept = with_flow(app, move |flow, env| {
        flow.settle(&prepared, verdict, env);
        flow.status(Instant::now()).secret
    })
    .await?;
    match verdict {
        Verdict::Passed => Ok(kept),
        Verdict::Refused => Err(code("refused")),
        Verdict::Other => Ok("unchecked"),
    }
}

/// The window for a storage the setup is about to test.
#[tauri::command]
pub async fn own_storage_begin(app: tauri::AppHandle, window: tauri::WebviewWindow, request: PinRequest) -> Result<(), String> {
    main_only(&window)?;
    let pin = Pin::parse(&request).map_err(code)?;
    let _prompt = crate::gate::open_for(&app).ok_or("busy")?;
    let asked = pin.clone();
    let ask = with_flow(&app, move |flow, _| flow.begin_ask(&asked, Instant::now(), now_ms())).await?.map_err(code)?;
    let (ask, reply) = show(&app, &window, ask).await?;
    with_flow(&app, move |flow, env| flow.begin_reply(pin, &ask, reply, Instant::now(), now_ms(), env)).await?.map_err(code)
}

/// Saves the pending storage and its secret. Answers `device` or `memory`.
#[tauri::command]
pub async fn own_storage_commit(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<&'static str, String> {
    main_only(&window)?;
    with_flow(&app, |flow, env| flow.commit(Instant::now(), env)).await?.map_err(code)
}

#[tauri::command]
pub async fn own_storage_cancel(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    with_flow(&app, |flow, _| flow.cancel()).await
}

/// A storage this device takes from the key record: the window, then the check.
#[tauri::command]
pub async fn own_storage_adopt(app: tauri::AppHandle, window: tauri::WebviewWindow, request: PinRequest) -> Result<&'static str, String> {
    main_only(&window)?;
    let pin = Pin::parse(&request).map_err(code)?;
    let prompt = crate::gate::open_for(&app).ok_or("busy")?;
    let asked = pin.clone();
    let ask = with_flow(&app, move |flow, _| flow.adopt_ask(&asked, now_ms())).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let Reply::Secret(text) = reply else {
        // The pause is recorded before the gate goes, so a prompt held behind
        // this one meets it.
        with_flow(&app, |flow, env| flow.cancelled(now_ms(), env)).await?;
        drop(prompt);
        return Err(code("cancelled"));
    };
    // The prompt is closed: the check that follows may take a while, and the
    // app's commands need not wait for it.
    drop(prompt);
    let prepared = with_flow(&app, move |flow, _| flow.adopt(pin, text)).await?.map_err(code)?;
    check(&app, prepared).await
}

/// The notice's button: the window for the secret alone, then the check.
#[tauri::command]
pub async fn own_storage_ask_secret(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<&'static str, String> {
    main_only(&window)?;
    let prompt = crate::gate::open_for(&app).ok_or("busy")?;
    let (pin, ask) = with_flow(&app, |flow, _| flow.secret_ask(now_ms())).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let Reply::Secret(text) = reply else {
        with_flow(&app, |flow, env| flow.cancelled(now_ms(), env)).await?;
        drop(prompt);
        return Err(code("cancelled"));
    };
    drop(prompt);
    let prepared = with_flow(&app, move |flow, _| flow.secret_reply(&pin, text)).await?.map_err(code)?;
    check(&app, prepared).await
}

#[tauri::command]
pub async fn own_storage_status(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Status, String> {
    main_only(&window)?;
    with_flow(&app, |flow, _| flow.status(Instant::now())).await
}

#[tauri::command]
pub async fn own_storage_remove(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    with_flow(&app, |flow, env| {
        // A file set aside because it did not read may hold a pin and a sealed secret too.
        if let Some(path) = env.path.as_deref() {
            let _ = fs::remove_file(path.with_extension("unreadable.json"));
        }
        remove_saved(flow, env, env.path.as_deref())
    })
    .await?
    .map_err(code)
}

/// `Flow::remove`, and when its save fails (a full disk), the file goes whole:
/// it still holds the pin and the sealed secret, which would be back at the
/// next start. Only the kind, host and port that `remove` keeps, and the pause
/// after a canceled window, are lost at the next start.
fn remove_saved(flow: &mut Flow, env: &dyn Env, path: Option<&Path>) -> Result<(), &'static str> {
    let saved = flow.remove(env);
    if saved.is_err() {
        if let Some(path) = path {
            match fs::remove_file(path) {
                Ok(()) => return Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(_) => {}
            }
        }
    }
    saved
}

/// The restore's window (S6): names the storage, with no account, and takes
/// its secret. Answers the token the page hands back with each read.
#[tauri::command]
pub async fn own_storage_restore_begin(app: tauri::AppHandle, window: tauri::WebviewWindow, request: RestoreRequest) -> Result<String, String> {
    main_only(&window)?;
    let pin = RestorePin::parse(&request).map_err(code)?;
    let _prompt = crate::gate::open_for(&app).ok_or("busy")?;
    let asked = pin.clone();
    let ask = with_flow(&app, move |flow, _| flow.restore_ask(&asked, now_ms())).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let token = new_token().map_err(code)?;
    // The watch is asked for in the same hold of the flow as the session begins, so none is ever unwatched.
    let (token, watch) = with_flow(&app, move |flow, env| flow.restore_reply(pin, reply, token, Instant::now(), now_ms(), env).map(|token| (token, flow.restore_watch_begin())))
        .await?
        .map_err(code)?;
    if watch {
        watch_restore(&app);
    }
    Ok(token)
}

/// How often a held restore session is looked at when no command comes.
const RESTORE_WATCH: std::time::Duration = std::time::Duration::from_secs(60);

/// The event the main window hears while the window that asks to go on is open: true, then false.
const RESTORE_ASKING: &str = "pn-restore-asking";

/// A restore's secret goes when its time is up even if the page asks for nothing more: while a session is
/// held, this looks once a minute (`Flow::restore_watch` ends one whose time is up) and, near the cap,
/// asks whether to go on. One task at a time (`Flow::restore_watch_begin`); it ends with the session. A
/// flow that does not answer ends the session too: it is never left to a watch that cannot see it.
fn watch_restore(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(RESTORE_WATCH).await;
            match with_flow(&app, |flow, _| flow.restore_watch(Instant::now(), now_ms())).await {
                Ok(Watch::Held) => {}
                Ok(Watch::Ask(id, ask, left)) => ask_to_go_on(&app, id, ask, left).await,
                Ok(Watch::Gone) => break,
                Err(_) => {
                    // `with_flow` has ended it already where a panic left the lock; this covers the rest.
                    let _ = with_flow(&app, |flow, _| flow.restore_watch_lost()).await;
                    break;
                }
            }
        }
    });
}

/// Near the cap: the restore's own window, with no field, asks whether to go on with the same storage.
/// It opens only through the gate, so never beside another window (rule 13); while the gate is busy
/// nothing is asked now, and the watch's next look asks again. The gate is held for as long as the
/// window is on the screen. Yes gives the session two more hours; Cancel ends it; with no answer by the
/// cap this stops waiting and the cap ends the session, whatever is answered later.
async fn ask_to_go_on(app: &tauri::AppHandle, id: u64, ask: prompt::Ask, left: std::time::Duration) {
    let Some(window) = app.get_webview_window("main") else { return };
    let Some(prompt) = crate::gate::open_for(app) else { return };
    if !with_flow(app, move |flow, _| flow.restore_asked(id)).await.unwrap_or(false) {
        return;
    }
    let _ = app.emit_to("main", RESTORE_ASKING, true);
    let shown = {
        let app = app.clone();
        blocking(move || {
            let reply = prompt::show(&app, &window, &ask);
            drop(prompt);
            let _ = app.emit_to("main", RESTORE_ASKING, false);
            reply.map_err(code)
        })
    };
    // No answer by the cap: the session ends there (the look below), with the window still open.
    let reply = tokio::time::timeout(left, shown).await.ok().and_then(Result::ok);
    let _ = with_flow(app, move |flow, env| match reply {
        Some(reply) => flow.restore_continue(id, reply, Instant::now(), now_ms(), env),
        None => flow.restoring(),
    })
    .await;
}

/// One read of the storage a restore's window confirmed. Nothing is saved,
/// whatever the storage answers.
#[tauri::command]
pub async fn own_storage_restore_request(app: tauri::AppHandle, window: tauri::WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    main_only(&window)?;
    let call = parse_restore_call(request.body()).map_err(code)?;
    let op = call.op.into_op().map_err(code)?;
    let token = call.session;
    let prepared = with_flow(&app, move |flow, _| flow.restore_prepare(&token, &op, Instant::now(), now_ms())).await?.map_err(code)?;
    let secret = match prepared.target {
        Target::S3 { .. } => Secret::S3(prepared.secret.as_str()),
        Target::Webdav { .. } => Secret::Webdav(prepared.secret.as_str()),
    };
    let result = send::send(&prepared.target, &prepared.op, &prepared.built, None, &secret, SystemTime::now()).await;
    let verdict = judge_target(&prepared.target, &result);
    let s3 = matches!(prepared.target, Target::S3 { .. });
    let answer = with_flow(&app, move |flow, _| {
        flow.restore_settle(&prepared, verdict);
        result.and_then(|answer| restore_answer(flow, &prepared, answer))
    })
    .await?
    .map_err(code)?;
    Ok(tauri::ipc::Response::new(frame(answer, s3)))
}

/// Drops the restore's storage and writes over its secret. Takes nothing.
#[tauri::command]
pub async fn own_storage_restore_end(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    with_flow(&app, |flow, _| flow.restore_end()).await
}

/// One request to a storage of this device.
#[tauri::command]
pub async fn own_storage_request(app: tauri::AppHandle, window: tauri::WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    main_only(&window)?;
    let (call, payload) = parse_call(request.body(), request.headers().get(CALL_HEADER).and_then(|v| v.to_str().ok())).map_err(code)?;
    let op = call.op.into_op().map_err(code)?;
    if matches!(op, Op::Put { .. } | Op::MpPart { .. }) != payload.is_some() {
        return Err(code("bad-request"));
    }
    let (which, account) = (call.which, call.account);
    let prepared = with_flow(&app, move |flow, env| flow.prepare(which, &account, op, Instant::now(), env)).await?.map_err(code)?;
    let result = send_prepared(&prepared, payload).await;
    let verdict = judge(&prepared.pin, &result);
    let prepared_kind = prepared.pin.target.clone();
    with_flow(&app, move |flow, env| flow.settle(&prepared, verdict, env)).await?;
    let s3 = matches!(prepared_kind, Target::S3 { .. });
    Ok(tauri::ipc::Response::new(frame(result.map_err(code)?, s3)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Call {
    which: Which,
    account: String,
    op: OpCall,
}

/// The operations as the web view names them; every value is checked again
/// by `request::build`. An object is a file's `uuid` (step 2) or an `object`
/// of step 3, never both; a folder left out is the account's own. Every
/// variant has braces, even one that takes nothing: serde lets a unit variant
/// of a tagged enum through with any field beside its tag.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
enum OpCall {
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
        folder: KindCall,
    },
}

/// A step 3 object (own-storage.md, 8.3).
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum ObjectCall {
    Note { id: String, nonce: String },
    History { id: String, nonce: String },
    Settings { nonce: String },
    List { nonce: String },
}

/// A step 3 folder: a kind's, or a shard of the note or history folder.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum FolderCall {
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

/// A step 3 kind's whole folder, for an emptying.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum KindCall {
    Notes {},
    History {},
    Settings {},
    Lists {},
}

fn name_of(uuid: Option<String>, object: Option<ObjectCall>) -> Result<Name, &'static str> {
    Ok(match (uuid, object) {
        (Some(uuid), None) => Name::File { uuid },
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
struct MpPartCall {
    part_number: u16,
    etag: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
enum CondCall {
    None,
    Create,
    Match(String),
}

impl OpCall {
    fn into_op(self) -> Result<Op, &'static str> {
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
            OpCall::Delete { uuid, object } => Op::Delete { name: name_of(uuid, object)? },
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
                kind: match folder {
                    KindCall::Notes {} => Kind::Notes,
                    KindCall::History {} => Kind::History,
                    KindCall::Settings {} => Kind::Settings,
                    KindCall::Lists {} => Kind::Lists,
                },
            },
        })
    }
}

/// A restore's call: the token its window answered, and one read.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreCall {
    session: String,
    op: RestoreOpCall,
}

/// The reads a restore can ask for (own-storage.md, S6 and 8.10), as the web
/// view names them: the storage's top level, one account's lists, and a GET of
/// one object of an account. There is no shape here for a put, a delete, a
/// folder to make or any other listing; every value is checked again by
/// `request::build_restore`.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
enum RestoreOpCall {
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

/// The step 3 objects a restore reads. History is not one of them.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum RestoreObjectCall {
    Note { id: String, nonce: String },
    Settings { nonce: String },
    List { nonce: String },
}

impl RestoreOpCall {
    fn into_op(self) -> Result<RestoreOp, &'static str> {
        Ok(match self {
            RestoreOpCall::Top { continuation } => RestoreOp::Top { continuation },
            RestoreOpCall::Lists { account, continuation } => RestoreOp::Lists { account, continuation },
            RestoreOpCall::Get { account, uuid, object } => RestoreOp::Get {
                account,
                // A file's uuid or a step 3 object, never both and never neither.
                name: match (uuid, object) {
                    (Some(uuid), None) => Name::File { uuid },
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
const NOT_A_RESTORE_READ: [&str; 12] = [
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
];

/// A restore's call from the body of its request. A restore sends no bytes,
/// so a raw body or a `b64` beside the call is a write and is refused as one
/// (`wrong-kind`), and so is every kind of the pinned storage's command that
/// is not one of the restore's reads.
fn parse_restore_call(body: &tauri::ipc::InvokeBody) -> Result<RestoreCall, &'static str> {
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
fn new_token() -> Result<String, &'static str> {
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
fn restore_answer(flow: &mut Flow, prepared: &RestorePrepared, mut answer: Answer) -> Result<Answer, &'static str> {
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
fn parse_call(body: &tauri::ipc::InvokeBody, header: Option<&str>) -> Result<(Call, Option<Vec<u8>>), &'static str> {
    use base64::Engine as _;
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Wrapped {
        call: Call,
        #[serde(default)]
        b64: Option<String>,
    }
    let (call, payload) = match body {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            let call: Call = serde_json::from_str(header.ok_or("bad-request")?).map_err(|_| "bad-request")?;
            (call, Some(bytes.clone()))
        }
        tauri::ipc::InvokeBody::Json(value) => {
            let wrapped: Wrapped = serde_json::from_value(value.clone()).map_err(|_| "bad-request")?;
            if wrapped.b64.as_ref().is_some_and(|t| t.len() > MAX_OBJECT_BYTES / 3 * 4 + 4) {
                return Err("too-large");
            }
            let payload = match wrapped.b64 {
                Some(text) => Some(base64::engine::general_purpose::STANDARD.decode(text).map_err(|_| "bad-request")?),
                None => None,
            };
            (wrapped.call, payload)
        }
    };
    if payload.as_ref().is_some_and(|p| p.len() > MAX_OBJECT_BYTES) {
        return Err("too-large");
    }
    Ok((call, payload))
}

/// The longest part of a WebDAV refusal's body the web view gets (rule 9).
const MAX_REFUSAL_BODY: usize = 1024;

/// The answer for the web view: header length, JSON header, body. A refusal's
/// body stays here for S3, which hands on its code (an AWS
/// `SignatureDoesNotMatch` body carries the string signed and the signature),
/// and is cut to a small part for WebDAV (rule 9).
fn frame(mut answer: Answer, s3: bool) -> Vec<u8> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::ipc::InvokeBody;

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
        assert_eq!(op_of(json!({ "kind": "deleteFolder", "folder": { "kind": "notes" } })), Ok(Op::DeleteFolder { kind: Kind::Notes }));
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
        let source = include_str!("commands.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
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
        let source = include_str!("commands.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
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
        // The window that asks: only through the gate (one window at a time), marked as shown before it shows, the
        // gate held until the window is gone, no longer waited for than the cap, and its answer handed to the flow.
        let ask = body("ask_to_go_on");
        let at = |part: &str| ask.find(part).unwrap_or_else(|| panic!("{part}"));
        let (gate, shown, show, drop_at, wait, reply) = (at("crate::gate::open_for(app)"), at("flow.restore_asked(id)"), at("prompt::show("), at("drop(prompt)"), at("tokio::time::timeout(left, "), at("flow.restore_continue(id, reply, Instant::now(), now_ms(), env)"));
        assert!(gate < shown && shown < show && show < drop_at && drop_at < wait && wait < reply, "{ask}");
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
}
