//! The own storage commands. The web view never passes a secret, a URL, a
//! date or a signature, and no command answers a secret. Every command
//! refuses a caller that is not the main window (`main_only`) and answers a
//! short code on failure, never a host, bucket, folder or user name. The pin
//! and the sealed secret live in `own-storage.json` in the local data folder,
//! which no command reads back to the web view and no fs grant reaches.

mod wire;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tauri::{Emitter, Manager};

use self::wire::{frame, new_token, parse_call, parse_restore_call, restore_answer};
use super::flow::{judge, judge_target, Disk, Env, Flow, Prepared, Status, Verdict, Watch};
use super::pin::{Pin, PinRequest, RestorePin, RestoreRequest, Target};
use super::prompt::{self, Reply};
use super::request::Op;
use super::send::{self, Answer, Secret};
use super::store::{self, Sealed};
use crate::backup_dest::{blocking, main_only};

const FILE_NAME: &str = "own-storage.json";
/// The header that carries the call of a PUT whose bytes are the raw body.
const CALL_HEADER: &str = "x-own-storage";

/// The flow, loaded from the file at its first use.
#[derive(Default)]
pub struct State {
    flow: Mutex<Option<Flow>>,
    reloaded: std::sync::atomic::AtomicBool,
}

impl State {
    pub fn page_started(&self) {
        self.reloaded.store(true, std::sync::atomic::Ordering::Release);
    }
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
    #[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
    crate::share_inbox::catalog::exclude_from_backup(dir);
    let partial = path.with_extension("json.partial");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&partial).map_err(|_| "io")?;
    #[cfg(target_os = "ios")]
    crate::share_inbox::catalog::protect_complete_ios(&file).map_err(|_| "io")?;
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
    blocking(move || use_flow(&app, work)).await
}

fn use_flow<T>(app: &tauri::AppHandle, work: impl FnOnce(&mut Flow, &AppEnv) -> T) -> Result<T, String> {
    let env = AppEnv { path: file_path(app), app: app.clone() };
    let state = app.try_state::<State>().ok_or("failed")?;
    let mut slot = flow_of(&state)?;
    let flow = slot.get_or_insert_with(|| Flow::load(env.path.as_deref().map(read_file).unwrap_or_default()));
    // Every command passes here, so a restore whose time is up ends before any of them runs (`Flow::at`).
    Ok(flow.at(Instant::now(), now_ms(), |flow| work(flow, &env)))
}

/// Reload and command dispatch share this lock so neither can use a setup
/// or restore left by an earlier page. A poisoned lock ends both sessions.
fn flow_of(state: &State) -> Result<std::sync::MutexGuard<'_, Option<Flow>>, String> {
    let mut slot = state.flow.lock().map_err(|left| {
        if let Some(flow) = left.into_inner().as_mut() {
            flow.restore_watch_lost();
            flow.cancel();
        }
        "failed".to_owned()
    })?;
    if state.reloaded.swap(false, std::sync::atomic::Ordering::AcqRel) {
        if let Some(flow) = slot.as_mut() {
            flow.cancel();
            flow.restore_end();
        }
    }
    Ok(slot)
}

#[cfg(feature = "own-storage")]
pub fn on_reload(app: tauri::AppHandle) {
    app.state::<State>().page_started();
    // Device storage can be busy. The first command also consumes this flag.
    tauri::async_runtime::spawn_blocking(move || drop(flow_of(&app.state::<State>())));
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
    let (generation, ask) = with_flow(&app, move |flow, _| flow.begin_ask(&asked, Instant::now(), now_ms()).map(|ask| (flow.pin_generation(), ask))).await?.map_err(code)?;
    let (ask, reply) = show(&app, &window, ask).await?;
    with_flow(&app, move |flow, env| flow.answer(generation, |flow| flow.begin_reply(pin, &ask, reply, Instant::now(), now_ms(), env))).await?.map_err(code)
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
    let (generation, ask) = with_flow(&app, move |flow, _| flow.adopt_ask(&asked, now_ms()).map(|ask| (flow.pin_generation(), ask))).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let Reply::Secret(text) = reply else {
        // The pause is recorded before the gate goes, so a prompt held behind
        // this one meets it.
        with_flow(&app, |flow, env| flow.cancelled(now_ms(), env)).await?;
        drop(prompt);
        return Err(code("cancelled"));
    };
    let prepared = with_flow(&app, move |flow, _| flow.answer(generation, |flow| flow.adopt(pin, text))).await?.map_err(code)?;
    drop(prompt);
    check(&app, prepared).await
}

/// The notice's button: the window for the secret alone, then the check.
#[tauri::command]
pub async fn own_storage_ask_secret(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<&'static str, String> {
    main_only(&window)?;
    let prompt = crate::gate::open_for(&app).ok_or("busy")?;
    let (generation, (pin, ask)) = with_flow(&app, |flow, _| flow.secret_ask(now_ms()).map(|ask| (flow.pin_generation(), ask))).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let Reply::Secret(text) = reply else {
        with_flow(&app, |flow, env| flow.cancelled(now_ms(), env)).await?;
        drop(prompt);
        return Err(code("cancelled"));
    };
    let prepared = with_flow(&app, move |flow, _| flow.answer(generation, |flow| flow.secret_reply(&pin, text))).await?.map_err(code)?;
    drop(prompt);
    check(&app, prepared).await
}

#[tauri::command]
pub async fn own_storage_status(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Status, String> {
    main_only(&window)?;
    with_flow(&app, |flow, _| flow.status(Instant::now())).await
}

#[tauri::command]
pub async fn own_storage_remove(app: tauri::AppHandle, window: tauri::WebviewWindow, expected_account: Option<String>) -> Result<(), String> {
    main_only(&window)?;
    with_flow(&app, move |flow, env| {
        if expected_account.as_deref().is_some_and(|account| !flow.can_remove_for(account)) {
            return Ok(());
        }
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
    let (generation, ask) = with_flow(&app, move |flow, _| flow.restore_ask(&asked, now_ms()).map(|ask| (flow.pin_generation(), ask))).await?.map_err(code)?;
    let (_, reply) = show(&app, &window, ask).await?;
    let token = new_token().map_err(code)?;
    // The watch is asked for in the same hold of the flow as the session begins, so none is ever unwatched.
    let (token, watch) = with_flow(&app, move |flow, env| flow.answer(generation, |flow| flow.restore_reply(pin, reply, token, Instant::now(), now_ms(), env)).map(|token| (token, flow.restore_watch_begin())))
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
    let started = Instant::now();
    let shown = {
        let app = app.clone();
        blocking(move || {
            let answer = prompt::show(&app, &window, &ask);
            let result = use_flow(&app, |flow, env| {
                if let Ok(reply) = answer {
                    if started.elapsed() < left {
                        flow.restore_continue(id, reply, Instant::now(), now_ms(), env);
                    }
                }
            });
            drop(prompt);
            let _ = app.emit_to("main", RESTORE_ASKING, false);
            result
        })
    };
    // The native window can outlive the cap. Expire the session on time even then.
    if tokio::time::timeout(left, shown).await.is_err() {
        let _ = with_flow(app, |flow, _| flow.restoring()).await;
    }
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
        let reply = result.and_then(|answer| restore_answer(flow, &prepared, answer));
        flow.restore_settle(&prepared, verdict);
        reply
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
    let prepared = with_flow(&app, move |flow, env| flow.prepare_bound(which, &account, op, call.pin_generation, Instant::now(), env)).await?.map_err(code)?;
    let result = send_prepared(&prepared, payload).await;
    let verdict = judge(&prepared.pin, &result);
    let prepared_kind = prepared.pin.target.clone();
    with_flow(&app, move |flow, env| flow.settle(&prepared, verdict, env)).await?;
    let s3 = matches!(prepared_kind, Target::S3 { .. });
    Ok(tauri::ipc::Response::new(frame(result.map_err(code)?, s3)))
}

#[cfg(test)]
mod tests;
