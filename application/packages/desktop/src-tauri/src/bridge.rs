//! Local desktop bridge for the `privacynotes` CLI and MCP. Rust is transport
//! and gate only: it binds a per-user local endpoint (a Unix socket, or a
//! per-start named pipe with a current-user DACL on Windows), checks each
//! single-request connection with a per-start HMAC-SHA256 key and queues
//! requests for the `main` web view. All policy and note data live there.

mod pointer;
mod protocol;
mod state;
pub use self::state::BridgeRequestItem;

#[cfg(unix)]
use std::fs;
#[cfg(unix)]
use std::path::Path;
use std::sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex, MutexGuard, PoisonError};
use std::{path::PathBuf, time::Duration};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};
use self::pointer::{probe_and_clean_stale, write_pointer_file};
#[cfg(windows)]
use self::protocol::hex_encode;
use self::protocol::{handle_connection, random_bytes};
use self::state::{BridgeCore, Config};

/// Protocol version spoken by this bridge.
pub const PROTOCOL_VERSION: u32 = 1;
/// Max UTF-8 line length in bytes (request or reply): 16 MiB.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
/// Max concurrent client connections; a 9th is closed immediately.
pub const MAX_CONNECTIONS: usize = 8;
/// Timeout for each client line (hello, request).
pub const CLIENT_LINE_TIMEOUT: Duration = Duration::from_secs(5);
/// Timeout from request line received to web view reply.
pub const REPLY_TIMEOUT: Duration = Duration::from_secs(30);
/// Consecutive reply timeouts (outside storage prompt hold) that stop the listener.
pub const MAX_CONSECUTIVE_TIMEOUTS: u32 = 3;

const EVENT_PENDING: &str = "pn-bridge-pending";
const EVENT_STOPPED: &str = "pn-bridge-stopped";
const POINTER_FILE: &str = "bridge.json";
#[cfg(unix)]
const SOCKET_FILE: &str = "bridge.sock";

/// Global active listener generation, if running.
static ACTIVE: Mutex<Option<Arc<BridgeCore>>> = Mutex::new(None);
/// Serializes launch stale-cleanup, `bridge_start`, and `bridge_stop` so a
/// concurrent start/stop or late launch probe can never remove a live socket.
static LIFECYCLE_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();

fn lock_active() -> MutexGuard<'static, Option<Arc<BridgeCore>>> {
    ACTIVE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn lifecycle_lock() -> &'static tokio::sync::Mutex<()> {
    LIFECYCLE_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

#[cfg(unix)]
fn bind_unix_listener(socket_path: &Path) -> Result<tokio::net::UnixListener, String> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    if let Some(parent) = socket_path.parent() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|e| format!("dir_create: {e}"))?;
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }
    let listener = tokio::net::UnixListener::bind(socket_path).map_err(|e| format!("bind: {e}"))?;
    fs::set_permissions(socket_path, fs::Permissions::from_mode(0o600)).map_err(|e| {
        let _ = fs::remove_file(socket_path);
        format!("chmod: {e}")
    })?;
    Ok(listener)
}

#[cfg(unix)]
fn spawn_unix_accept_loop(core: Arc<BridgeCore>, listener: tokio::net::UnixListener) {
    // SAFETY: libc::geteuid takes no pointers, cannot fail, and is thread-safe.
    let my_uid = unsafe { libc::geteuid() };
    tauri::async_runtime::spawn(async move {
        loop {
            if core.is_stopped() {
                break;
            }
            tokio::select! {
                _ = core.stop_notify.notified() => break,
                accepted = listener.accept() => {
                    let Ok((stream, _addr)) = accepted else {
                        if core.is_stopped() { break; }
                        continue;
                    };
                    // Peer UID check: only our own OS user account may connect (4.2).
                    let Ok(cred) = stream.peer_cred() else {
                        continue;
                    };
                    if cred.uid() != my_uid {
                        continue;
                    }
                    let Ok(permit) = core.sem.clone().try_acquire_owned() else {
                        // 9th connection closed immediately (4.3).
                        continue;
                    };
                    let conn_core = core.clone();
                    tauri::async_runtime::spawn(async move {
                        let _permit = permit;
                        handle_connection(conn_core, stream).await;
                    });
                }
            }
        }
    });
}

#[cfg(windows)]
mod win_pipe {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
    use windows::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows::Win32::Security::{
        GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    /// Set the owner and the sole access entry to this user, even for an elevated launch.
    pub fn create_instance(name: &str, first: bool) -> Result<NamedPipeServer, String> {
        let sid = current_user_sid()?;
        create_with_descriptor(name, first, &format!("O:{sid}D:(A;;GA;;;{sid})"))
    }

    #[cfg(test)]
    pub(super) fn legacy_instance(name: &str) -> Result<NamedPipeServer, String> {
        create_with_descriptor(name, true, &format!("D:(A;;GA;;;{})", current_user_sid()?))
    }

    fn create_with_descriptor(name: &str, first: bool, sddl: &str) -> Result<NamedPipeServer, String> {
        let wide: Vec<u16> = OsStr::new(&sddl).encode_wide().chain(std::iter::once(0)).collect();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        // SAFETY: wide is a NUL-terminated UTF-16 SDDL string and sd is a valid out-pointer freed via LocalFree below.
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(wide.as_ptr()),
                SDDL_REVISION_1,
                &mut sd,
                None,
            )
            .map_err(|e| format!("sddl: {e}"))?;
        }
        let mut sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        let mut opts = ServerOptions::new();
        // Allow extra pipe instances above MAX_CONNECTIONS so the 8th active
        // client never blocks creation of the waiting listener instance; the
        // tokio Semaphore enforces the 8-connection cap and closes the 9th.
        opts.reject_remote_clients(true)
            .max_instances(254)
            .in_buffer_size(65536)
            .out_buffer_size(65536);
        if first {
            opts.first_pipe_instance(true);
        }
        // SAFETY: sa is a valid SECURITY_ATTRIBUTES pointing to sd which stays live until after pipe creation.
        let res = unsafe { opts.create_with_security_attributes_raw(name, (&mut sa as *mut SECURITY_ATTRIBUTES).cast()) };
        // SAFETY: sd.0 was allocated by ConvertStringSecurityDescriptorToSecurityDescriptorW and is freed once here.
        unsafe {
            let _ = LocalFree(Some(HLOCAL(sd.0)));
        }
        res.map_err(|e| format!("pipe: {e}"))
    }

    pub(super) fn owned_by_user(client: &tokio::net::windows::named_pipe::NamedPipeClient) -> bool {
        current_user_sid().is_ok_and(|sid| owned_by_sid(client, &sid))
    }

    fn owned_by_sid(client: &tokio::net::windows::named_pipe::NamedPipeClient, user: &str) -> bool {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Security::Authorization::{GetSecurityInfo, SE_KERNEL_OBJECT};
        use windows::Win32::Security::{OWNER_SECURITY_INFORMATION, PSID};

        let mut owner = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        let mut text = PWSTR::null();
        // SAFETY: the client holds the handle. The owner borrows sd, freed after conversion.
        unsafe {
            let handle = HANDLE(client.as_raw_handle());
            if GetSecurityInfo(handle, SE_KERNEL_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut owner), None, None, None, Some(&mut sd)).is_err() {
                return false;
            }
            let matches = !owner.0.is_null() && ConvertSidToStringSidW(owner, &mut text).is_ok()
                && text.to_string().is_ok_and(|sid| sid == user);
            let _ = LocalFree(Some(HLOCAL(text.0.cast())));
            let _ = LocalFree(Some(HLOCAL(sd.0)));
            matches
        }
    }

    #[tokio::test]
    async fn the_client_checks_the_listener_owner() {
        use tokio::net::windows::named_pipe::ClientOptions;
        let name = format!(r"\\.\pipe\app.privacynotes.bridge.{:032x}", std::process::id());
        let server = create_instance(&name, true).unwrap();
        let client = ClientOptions::new().open(&name).unwrap();
        server.connect().await.unwrap();
        assert!(owned_by_user(&client));
        assert!(!owned_by_sid(&client, "S-1-0-0"));
    }

    fn current_user_sid() -> Result<String, String> {
        // SAFETY: Win32 token and SID buffers are sized from GetTokenInformation, CloseHandle runs on every exit, and sid_pwstr is freed via LocalFree after decoding.
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)
                .map_err(|e| format!("token: {e}"))?;
            let mut needed = 0u32;
            let _ = GetTokenInformation(token, TokenUser, None, 0, &mut needed);
            if needed == 0 {
                let _ = CloseHandle(token);
                return Err("token_size".to_owned());
            }
            let mut buf = vec![0u8; needed as usize];
            let ok = GetTokenInformation(
                token,
                TokenUser,
                Some(buf.as_mut_ptr().cast()),
                needed,
                &mut needed,
            );
            let _ = CloseHandle(token);
            ok.map_err(|e| format!("token_user: {e}"))?;
            let user = &*(buf.as_ptr() as *const TOKEN_USER);
            let mut sid_pwstr = PWSTR::null();
            ConvertSidToStringSidW(user.User.Sid, &mut sid_pwstr)
                .map_err(|e| format!("sid_str: {e}"))?;
            let sid = sid_pwstr.to_string().map_err(|e| format!("sid_utf16: {e}"));
            let _ = LocalFree(Some(HLOCAL(sid_pwstr.0.cast())));
            sid
        }
    }
}

#[cfg(windows)]
fn spawn_windows_accept_loop(core: Arc<BridgeCore>, first_server: tokio::net::windows::named_pipe::NamedPipeServer) {
    tauri::async_runtime::spawn(async move {
        let mut server = first_server;
        loop {
            if core.is_stopped() {
                break;
            }
            tokio::select! {
                _ = core.stop_notify.notified() => break,
                connected = server.connect() => {
                    if connected.is_err() {
                        if core.is_stopped() { break; }
                        match win_pipe::create_instance(&core.endpoint, false) {
                            Ok(next) => { server = next; continue; }
                            Err(_) => {
                                if core.stop() {
                                    (core.on_auto_stopped)(&core);
                                }
                                break;
                            }
                        }
                    }
                    let ready = server;
                    // Create the next waiting instance immediately so up to 8 clients can connect.
                    let mut next_server = None;
                    for attempt in 0..3 {
                        match win_pipe::create_instance(&core.endpoint, false) {
                            Ok(next) => {
                                next_server = Some(next);
                                break;
                            }
                            Err(_) if attempt < 2 && !core.is_stopped() => {
                                tokio::time::sleep(Duration::from_millis(25)).await;
                            }
                            Err(_) => break,
                        }
                    }
                    let Some(next) = next_server else {
                        // Fatal listener failure: stop cleanly so bridge.json is removed and UI reflects Stopped.
                        drop(ready);
                        if core.stop() {
                            (core.on_auto_stopped)(&core);
                        }
                        break;
                    };
                    server = next;
                    let Ok(permit) = core.sem.clone().try_acquire_owned() else {
                        drop(ready);
                        continue;
                    };
                    let conn_core = core.clone();
                    tauri::async_runtime::spawn(async move {
                        let _permit = permit;
                        handle_connection(conn_core, ready).await;
                    });
                }
            }
        }
    });
}

fn paths_for<R: Runtime>(app: &AppHandle<R>) -> Result<(PathBuf, PathBuf), String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "no_data_dir".to_owned())?;
    let pointer = base.join("cli").join(POINTER_FILE);
    Ok((base, pointer))
}

fn main_only<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("forbidden".to_owned());
    }
    Ok(())
}

/// Called at desktop launch to remove a stale `bridge.json` / socket from a
/// previous crash (only after probing that no other live app owns it, 4.1).
pub fn cleanup_stale_at_launch<R: Runtime>(app: &AppHandle<R>) {
    let Ok((base, pointer)) = paths_for(app) else {
        return;
    };
    #[cfg(unix)]
    let socket = base.join(SOCKET_FILE);
    #[cfg(not(unix))]
    let _ = base;
    tauri::async_runtime::spawn(async move {
        let _guard = lifecycle_lock().lock().await;
        // Skip if `bridge_start` already started a live listener before this task ran.
        if lock_active().is_some() {
            return;
        }
        #[cfg(unix)]
        let _ = probe_and_clean_stale(&pointer, &socket).await;
        #[cfg(not(unix))]
        let _ = probe_and_clean_stale(&pointer).await;
    });
}

/// Monotonic counter bumped under `ACTIVE` whenever `stop_now` runs, so an
/// in-flight `bridge_start` that was awaiting stale-probe I/O aborts cleanly
/// instead of publishing a listener after a reload/lock/wipe (L15).
static STOP_GEN: AtomicU64 = AtomicU64::new(0);

/// Stop any active bridge listener immediately (page reload, app exit, tray quit,
/// updater exit, or `bridge_stop`). Safe to call from any thread.
pub fn stop_now() {
    stop_generation();
}

fn stop_generation() -> u64 {
    let mut active = lock_active();
    let generation = STOP_GEN.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    // Keep the paths reserved through cleanup, including an auto-stop in progress.
    if let Some(core) = active.take() {
        core.stop();
    }
    generation
}

fn clear_stopped(active: &mut Option<Arc<BridgeCore>>, stopped: &BridgeCore) -> bool {
    active.take_if(|core| std::ptr::eq(core.as_ref(), stopped) && core.is_stopped()).is_some()
}

/// Called from `on_page_load` on `PageLoadEvent::Started` for `main` only (4.4).
pub fn on_main_page_load_started(window_label: &str) {
    if window_label == "main" {
        stop_now();
    }
}

/// Start listening for local `privacynotes` CLI / MCP requests.
#[tauri::command]
pub async fn bridge_start<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    generation: Option<u64>,
) -> Result<(), String> {
    main_only(&window)?;
    let _guard = lifecycle_lock().lock().await;
    // Stop our own previous generation if any before starting a fresh one,
    // then snapshot STOP_GEN so any synchronous `stop_now()` during the
    // async stale probe below cancels this start before bind/install.
    let start_gen = stop_generation();

    let (base, pointer) = paths_for(&app)?;
    #[cfg(unix)]
    let socket_path = base.join(SOCKET_FILE);
    #[cfg(not(unix))]
    let _ = base;

    #[cfg(unix)]
    probe_and_clean_stale(&pointer, &socket_path).await?;
    #[cfg(not(unix))]
    probe_and_clean_stale(&pointer).await?;

    if STOP_GEN.load(Ordering::SeqCst) != start_gen {
        return Err("stopped".to_owned());
    }

    let key = random_bytes::<32>()?;

    #[cfg(unix)]
    let endpoint = socket_path
        .to_str()
        .ok_or_else(|| "non_utf8_path".to_owned())?
        .to_owned();
    #[cfg(windows)]
    let endpoint = {
        let suffix = random_bytes::<16>()?;
        format!(r"\\.\pipe\app.privacynotes.bridge.{}", hex_encode(&suffix))
    };

    #[cfg(unix)]
    let listener = bind_unix_listener(&socket_path)?;
    #[cfg(windows)]
    let first_pipe = win_pipe::create_instance(&endpoint, true)?;

    #[cfg_attr(not(unix), allow(clippy::question_mark))]
    if let Err(e) = write_pointer_file(&pointer, &endpoint, &key) {
        #[cfg(unix)]
        let _ = fs::remove_file(&socket_path);
        return Err(e);
    }

    let app_pending = app.clone();
    let on_pending: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        let _ = app_pending.emit_to("main", EVENT_PENDING, ());
    });
    let app_stopped = app.clone();
    let on_auto_stopped = Arc::new(move |core: &BridgeCore| {
        if clear_stopped(&mut lock_active(), core) {
            let _ = app_stopped.emit_to("main", EVENT_STOPPED, generation);
        }
    });
    let is_gate_open: Arc<dyn Fn() -> bool + Send + Sync> = Arc::new(crate::gate::is_open);

    let core = BridgeCore::new(
        key,
        endpoint,
        pointer,
        #[cfg(unix)]
        socket_path,
        Config::default(),
        on_pending,
        on_auto_stopped,
        is_gate_open,
    );

    {
        let mut active = lock_active();
        if STOP_GEN.load(Ordering::SeqCst) != start_gen {
            drop(active);
            core.stop();
            return Err("stopped".to_owned());
        }
        *active = Some(core.clone());
    }

    #[cfg(unix)]
    spawn_unix_accept_loop(core, listener);
    #[cfg(windows)]
    spawn_windows_accept_loop(core, first_pipe);

    Ok(())
}

/// Stop listening, drop waiting/in-flight requests, and delete `bridge.json`.
#[tauri::command]
pub async fn bridge_stop<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    main_only(&window)?;
    let _guard = lifecycle_lock().lock().await;
    stop_now();
    Ok(())
}

/// Pull waiting requests for the `main` web view host.
#[tauri::command]
pub async fn bridge_take<R: Runtime>(window: WebviewWindow<R>) -> Result<Vec<BridgeRequestItem>, String> {
    main_only(&window)?;
    let core = lock_active().clone();
    Ok(core.map(|c| c.take()).unwrap_or_default())
}

/// Deliver the web view host's JSON reply for one request id.
/// A reply for a forgotten or stopped id is dropped silently (4.4).
#[tauri::command]
pub async fn bridge_reply<R: Runtime>(
    window: WebviewWindow<R>,
    id: String,
    json: String,
) -> Result<(), String> {
    main_only(&window)?;
    let core = lock_active().clone();
    if let Some(c) = core {
        c.reply(&id, json);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
