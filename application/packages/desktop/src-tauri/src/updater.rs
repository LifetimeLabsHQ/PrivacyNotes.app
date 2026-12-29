//! Desktop self-updater policy, install checks, update-restart argv marker, and platform relaunches.

use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;

#[derive(serde::Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum UpdaterRequest {
    Check {},
    Download { rid: u32 },
    DownloadAndInstall { rid: u32 },
    Install { rid: u32 },
    Close { rid: u32 },
}

// Keep the verified bytes attached to the exact update that verified them.
struct PendingUpdate {
    update: tauri_plugin_updater::Update,
    bytes: std::sync::Mutex<Option<Vec<u8>>>,
}

impl tauri::Resource for PendingUpdate {}

#[tauri::command]
pub async fn updater_request(
    window: tauri::WebviewWindow,
    request: UpdaterRequest,
    on_event: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<serde_json::Value, String> {
    use serde_json::{json, Value};
    use std::time::Duration;
    use UpdaterRequest::*;
    crate::backup_dest::main_only(&window)?;
    let missing = || "Update unavailable".to_owned();
    let rid = match request {
        Check {} => {
            let updater = window
                .updater_builder()
                .timeout(Duration::from_secs(30))
                .header("Cache-Control", "no-cache")
                .and_then(|b| b.header("X-App-Version", window.package_info().version.to_string()))
                .and_then(|b| b.build())
                .map_err(|_| missing())?;
            let Some(mut update) = updater.check().await.map_err(|_| missing())? else {
                return Ok(Value::Null);
            };
            // Allow slow links a full hour for the installer, independently of the check.
            update.timeout = Some(Duration::from_secs(3600));
            let version = update.version.clone();
            let rid = window.resources_table().add(PendingUpdate { update, bytes: Default::default() });
            return Ok(json!({ "rid": rid, "version": version }));
        }
        Close { rid } => {
            window.resources_table().take::<PendingUpdate>(rid).map_err(|_| missing())?;
            return Ok(Value::Null);
        }
        Download { rid } | DownloadAndInstall { rid } | Install { rid } => rid,
    };
    let pending = window.resources_table().get::<PendingUpdate>(rid).map_err(|_| missing())?;
    if matches!(request, Install { .. }) {
        let bytes = pending.bytes.lock().map_err(|_| missing())?.take().ok_or_else(missing)?;
        pending.update.install(bytes).map_err(|_| "Installation failed".to_owned())?;
    } else {
        let events = on_event
            .ok_or_else(missing)?
            .channel_on::<_, Value>(window.as_ref().clone());
        let mut first = true;
        let bytes = pending.update.download(
            |size, length| {
                if first {
                    first = false;
                    let _ = events.send(json!({"event":"Started","data":{"contentLength":length}}));
                }
                let _ = events.send(json!({"event":"Progress","data":{"chunkLength":size}}));
            },
            || { let _ = events.send(json!({"event":"Finished"})); },
        ).await.map_err(|_| "Download or signature verification failed".to_owned())?;
        if matches!(request, Download { .. }) {
            *pending.bytes.lock().map_err(|_| missing())? = Some(bytes);
        } else {
            pending.update.install(bytes).map_err(|_| "Installation failed".to_owned())?;
        }
    }
    Ok(Value::Null)
}

/// Whether `path` points at or inside a Linux AppImage FUSE mount, so a
/// restarted AppImage never pins the old mount as its working directory (#987).
#[cfg(all(desktop, any(target_os = "linux", test)))]
fn is_inside_appimage_mount(path: &std::path::Path, appdir: Option<&str>) -> bool {
    if appdir
        .map(|d| d.trim_end_matches('/'))
        .filter(|d| !d.is_empty())
        .is_some_and(|dir| path.starts_with(std::path::Path::new(dir)))
    {
        return true;
    }
    path.to_string_lossy().contains("/.mount_")
}

/// Working directory for a relaunched Linux AppImage: prefer the original
/// launch directory (`OWD`), then `HOME`, then `/`, skipping anything inside
/// the current AppImage mount (`APPDIR` / `/.mount_`).
#[cfg(all(desktop, any(target_os = "linux", test)))]
fn clean_restart_dir(
    owd: Option<&std::ffi::OsStr>,
    home: Option<&std::ffi::OsStr>,
    appdir: Option<&str>,
    is_dir: impl Fn(&std::path::Path) -> bool,
) -> std::path::PathBuf {
    for candidate in [owd, home].into_iter().flatten() {
        if candidate.is_empty() {
            continue;
        }
        let path = std::path::Path::new(candidate);
        if !is_inside_appimage_mount(path, appdir) && is_dir(path) {
            return path.to_path_buf();
        }
    }
    std::path::PathBuf::from("/")
}

/// Relaunch a Linux AppImage cleanly after an in-app update (#987).
/// Tauri's default `process::restart` inherits `cwd` (`$APPDIR/usr`) and the
/// old AppImage's `LD_LIBRARY_PATH` / `APPDIR` / `PN_HOST_ENV_SAVED`, so the
/// new AppImage's FUSE runtime pins the old `/tmp/.mount_*` mount open until
/// the user fully quits. Spawning with a clean host environment, a working
/// directory outside the mount, null stdio, and a fresh session lets the old
/// FUSE mount unmount immediately when this process exits.
#[cfg(target_os = "linux")]
pub(crate) fn restart_linux_appimage(env: &tauri::Env) -> ! {
    use std::os::unix::process::CommandExt as _;
    use std::process::{Command, Stdio};

    if let Some(appimage) = &env.appimage {
        let clean_env = tauri_plugin_opener::clean_host_env(std::env::vars_os());
        let appdir = env
            .appdir
            .as_ref()
            .and_then(|v| v.to_str())
            .map(str::to_owned)
            .or_else(|| std::env::var("APPDIR").ok());
        let cwd = clean_restart_dir(
            std::env::var_os("OWD").as_deref(),
            std::env::var_os("HOME").as_deref(),
            appdir.as_deref(),
            |p| p.is_dir(),
        );
        let mut cmd = Command::new(appimage);
        cmd.args(env.args_os.iter().skip(1))
            .env_clear()
            .envs(clean_env)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // SAFETY: The pre_exec closure calls only async-signal-safe libc::setsid and performs no allocation or locking.
        unsafe {
            cmd.pre_exec(|| {
                let _ = libc::setsid();
                Ok(())
            });
        }
        if let Err(e) = cmd.spawn() {
            eprintln!("failed to restart AppImage: {e}");
        }
    }
    std::process::exit(0);
}

/// Whether this executable was unpacked by Scoop rather than installed by our NSIS
/// installer. Scoop keeps each app under `<root>\apps\<name>\<version>\` and treats that
/// path as its record of what is installed, so a build written into it out of band makes
/// the folder name a lie: `scoop list` keeps reporting the old version and the next
/// `scoop update` puts it back. The root is relocatable, so honour SCOOP and SCOOP_GLOBAL
/// before falling back to the default layout.
#[cfg(all(desktop, target_os = "windows"))]
fn unpacked_by_scoop() -> bool {
    let Ok(exe) = std::env::current_exe() else {
        // Nothing to match against. Answering "not Scoop" keeps the ordinary NSIS
        // install self-updating, which is the far more common case.
        return false;
    };
    let exe = exe.to_string_lossy().to_lowercase();
    for var in ["SCOOP", "SCOOP_GLOBAL"] {
        let Some(root) = std::env::var_os(var) else { continue };
        let root = root.to_string_lossy().to_lowercase();
        let root = root.trim_end_matches('\\');
        if !root.is_empty() && exe.starts_with(&format!("{root}\\apps\\")) {
            return true;
        }
    }
    exe.contains("\\scoop\\apps\\")
}

/// Whether this install can self-update via the Tauri updater.
///
/// Two formats cannot, for the same underlying reason: the updater runs an installer
/// that writes somewhere other than where this copy lives. A Linux .deb sits in
/// root-owned /usr, so the AppImage payload fails to apply every launch; the APPIMAGE
/// env var the AppImage runtime sets is what tells the two apart. A Scoop install sits
/// in Scoop's own directory while our NSIS installer targets %LOCALAPPDATA%\PrivacyNotes,
/// so self-updating would leave a second copy the user's shortcut never points at.
/// The frontend nudges instead of installing whenever this is false.
#[cfg(desktop)]
#[tauri::command]
pub fn can_self_update() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("APPIMAGE").is_some()
    }
    #[cfg(target_os = "windows")]
    {
        !unpacked_by_scoop()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        true
    }
}

/// Whether the nudge shown in place of a self-update should name Scoop. Both blocked
/// formats answer false to can_self_update, and their advice is opposite: a .deb user
/// fetches a newer package from the website, while a Scoop user must NOT, because the
/// download there is the NSIS installer that creates the second copy. Scoop is off the
/// homepage, so that user is handed the command that moves the install to winget.
#[cfg(desktop)]
#[tauri::command]
pub fn is_scoop_install() -> bool {
    #[cfg(target_os = "windows")]
    {
        unpacked_by_scoop()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[cfg(desktop)]
pub(crate) static RELAUNCH_SUPPRESSED_ARGS: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Compiled target slug and whether background updates should only download and
/// defer `install()` until the user clicks Restart (always on Windows, and on
/// macOS when the `.app` bundle or its parent directory is not writable by the
/// current user so background checks never pop an unsolicited `osascript`
/// administrator password prompt).
#[cfg(desktop)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterTargetInfo {
    target: &'static str,
    install_on_restart: bool,
    relaunch_suppressed_args: bool,
}

#[cfg(all(desktop, target_os = "macos"))]
fn path_is_writable(path: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c_path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: c_path is a valid NUL-terminated CString living for the duration of libc::access.
    unsafe { libc::access(c_path.as_ptr(), libc::W_OK) == 0 }
}

#[cfg(all(desktop, target_os = "macos"))]
fn macos_bundle(exe: &std::path::Path) -> Option<&std::path::Path> {
    let dir = exe.parent()?;
    let bundle = dir.parent()?.parent()?;
    (exe.is_absolute() && dir.ends_with("Contents/MacOS") && bundle.extension()? == "app")
        .then_some(bundle)
}

#[cfg(all(desktop, target_os = "macos"))]
fn macos_bundle_writable() -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return true;
    };
    let Some(bundle) = macos_bundle(&exe) else {
        return true;
    };
    let Some(parent) = bundle.parent() else {
        return false;
    };
    path_is_writable(bundle) && path_is_writable(parent)
}

// The parent holds stdin open until it exits. After EOF the Dock still takes
// about half a second to retire the old tile before a normal reopen (#1436).
#[cfg(all(desktop, target_os = "macos"))]
fn after_macos_exit() -> std::process::Command {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", r#"read -r _; /bin/sleep 0.6; exec "$@""#, "update-relaunch"])
        .current_dir("/")
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cmd
}

#[cfg(all(desktop, target_os = "macos"))]
fn prepare_macos_relaunch<R: tauri::Runtime>(app: &tauri::AppHandle<R>, active: bool) {
    const NAME: &str = "update-relaunch";
    if !active {
        app.remove_plugin(NAME);
        return;
    }
    // Use Tauri's cached launch path even if the updater already swapped the bundle.
    let Ok(exe) = tauri::process::current_binary(&app.env()) else { return };
    let Some(bundle) = macos_bundle(&exe).map(std::path::Path::to_owned) else { return };
    let mut restarting = false;
    // Run after the single-instance and window-state plugins. A canceled install
    // or ordinary quit must never start another process.
    let plugin = tauri::plugin::Builder::<R>::new(NAME)
        .on_event(move |app, event| match event {
            tauri::RunEvent::ExitRequested { code, .. } => {
                restarting = *code == Some(tauri::RESTART_EXIT_CODE);
            }
            tauri::RunEvent::Exit if restarting => {
                let spawned = after_macos_exit()
                    .args(["/usr/bin/open", "-g"])
                    .arg(&bundle)
                    .arg("--args")
                    .args(app.env().args_os.iter().skip(1))
                    .spawn();
                if let Ok(_helper) = spawned {
                    // Tauri's default restart forces a second instance with open -n
                    // while this process is still registered with LaunchServices.
                    crate::bridge::stop_now();
                    crate::pasteboard::clear_pending_secret_at_quit();
                    app.cleanup_before_exit();
                    std::process::exit(0);
                }
            }
            _ => {}
        })
        .build();
    let _ = app.plugin(plugin);
}

#[cfg(desktop)]
#[tauri::command]
pub fn updater_target_info() -> UpdaterTargetInfo {
    let target = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "aarch64") => "windows-aarch64",
        ("windows", _) => "windows-x86_64",
        ("macos", "x86_64") => "darwin-x86_64",
        ("macos", _) => "darwin-aarch64",
        ("linux", "aarch64") => "linux-aarch64",
        ("linux", _) => "linux-x86_64",
        _ => "linux-x86_64",
    };
    let install_on_restart = {
        #[cfg(target_os = "windows")]
        {
            true
        }
        #[cfg(target_os = "macos")]
        {
            !macos_bundle_writable()
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            false
        }
    };
    UpdaterTargetInfo {
        target,
        install_on_restart,
        relaunch_suppressed_args: RELAUNCH_SUPPRESSED_ARGS
            .load(std::sync::atomic::Ordering::SeqCst),
    }
}

#[cfg(desktop)]
const UPDATE_RESTART_MARKER: &str = "update-relaunch";
#[cfg(desktop)]
const UPDATE_RESTART_MARKER_TTL_SECS: u64 = 30 * 60;

#[cfg(desktop)]
#[derive(serde::Serialize, serde::Deserialize)]
struct UpdateRestartMarker {
    ts: u64,
    args: Vec<String>,
}

#[cfg(desktop)]
fn current_cli_args() -> Vec<String> {
    std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect()
}

#[cfg(desktop)]
fn update_restart_marker_path<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join(UPDATE_RESTART_MARKER))
}

/// Suppress replayed CLI arguments only when a fresh marker exists AND the
/// incoming argv matches the previous launch's argv. A user double-clicking a
/// new `.md` file after a failed installer still opens that file normally.
#[cfg(desktop)]
pub(crate) fn consume_update_restart_marker<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let Some(path) = update_restart_marker_path(app) else {
        return false;
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return false;
    };
    let _ = std::fs::remove_file(&path);
    let Ok(marker) = serde_json::from_str::<UpdateRestartMarker>(&raw) else {
        return false;
    };
    let Ok(now) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) else {
        return false;
    };
    let now = now.as_secs();
    let fresh = marker.ts <= now.saturating_add(60)
        && now.saturating_sub(marker.ts) <= UPDATE_RESTART_MARKER_TTL_SECS;
    fresh && !marker.args.is_empty() && marker.args == current_cli_args()
}

/// Persist desktop window geometry and clear a copied secret still waiting for
/// its timed clear before an updater exit (Windows `install()` calls
/// `std::process::exit(0)` and skips `RunEvent::Exit`), and arm/clear a
/// short-lived marker carrying the current argv so replayed CLI file/deep-link
/// arguments are ignored on restart.
#[cfg(desktop)]
#[tauri::command]
pub fn prepare_update_restart<R: tauri::Runtime>(app: tauri::AppHandle<R>, active: bool) {
    if active {
        crate::bridge::stop_now();
        crate::pasteboard::clear_pending_secret_at_quit();
        use tauri_plugin_window_state::{AppHandleExt, StateFlags};
        let _ = app.save_window_state(StateFlags::all() & !StateFlags::VISIBLE);
    }
    #[cfg(target_os = "macos")]
    prepare_macos_relaunch(&app, active);
    let Some(path) = update_restart_marker_path(&app) else {
        return;
    };
    if !active {
        let _ = std::fs::remove_file(&path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(now) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        let marker = UpdateRestartMarker {
            ts: now.as_secs(),
            args: current_cli_args(),
        };
        if let Ok(json) = serde_json::to_string(&marker) {
            let _ = std::fs::write(&path, json);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_relaunch_targets_only_the_running_app_bundle() {
        use std::path::Path;
        let app = Path::new("/Volumes/Work Files/Notes Beta.app");
        assert_eq!(macos_bundle(&app.join("Contents/MacOS/notes")), Some(app));
        assert_eq!(macos_bundle(&app.join("Contents/Resources/notes")), None);
        assert_eq!(macos_bundle(Path::new("/tmp/target/debug/notes")), None);
        assert_eq!(macos_bundle(Path::new("/tmp/staging/Contents/MacOS/notes")), None);
        assert_eq!(macos_bundle(Path::new("Notes.app/Contents/MacOS/notes")), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_handoff_waits_for_parent_pipe_and_preserves_literal_arguments() {
        let path = "/tmp/Notes 'Beta' $(echo test).app";
        let mut helper = after_macos_exit()
            .args(["/usr/bin/printf", "%s\\n", path, "--args", "file name.md"])
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(750));
        assert!(helper.try_wait().unwrap().is_none());
        drop(helper.stdin.take().unwrap());
        let output = helper.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, format!("{path}\n--args\nfile name.md\n").as_bytes());
    }

    #[test]
    fn updater_handler_accepts_an_optional_progress_channel() {
        fn check_handler(_: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool) {}
        check_handler(tauri::generate_handler![crate::updater::updater_request]);
        let id = serde_json::from_str::<Option<tauri::ipc::JavaScriptChannelId>>;
        assert!(id("null").unwrap().is_none());
        assert!(id(r#""__CHANNEL__:7""#).unwrap().is_some());
    }

    #[test]
    fn check_accepts_no_network_options() {
        use serde_json::json;
        let parse = serde_json::from_value::<UpdaterRequest>;
        assert!(parse(json!({"action":"check"})).is_ok());
        for key in ["proxy", "target", "headers", "url", "timeout"] {
            assert!(parse(json!({"action":"check", (key):null})).is_err());
        }
        assert!(parse(json!({"action":"download", "rid":7, "headers":[]})).is_err());
    }

    /// Issue #987: a relaunched Linux AppImage must pick a working directory
    /// outside the old `/tmp/.mount_*` / `$APPDIR` mount so FUSE unmounts it.
    #[test]
    fn clean_restart_dir_avoids_appimage_mounts() {
        use std::ffi::OsStr;
        use std::path::{Path, PathBuf};

        let exists = |p: &Path| {
            matches!(
                p.to_str(),
                Some("/home/user" | "/home/user/docs" | "/tmp/.mount_PrivacOLD/usr" | "/opt/app2")
            )
        };

        // Prefers OWD when it is an existing directory outside the mount.
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/home/user/docs")),
                Some(OsStr::new("/home/user")),
                Some("/tmp/.mount_PrivacOLD"),
                exists,
            ),
            PathBuf::from("/home/user/docs"),
        );

        // Skips OWD when it points inside APPDIR or any /.mount_ path.
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/tmp/.mount_PrivacOLD/usr")),
                Some(OsStr::new("/home/user")),
                Some("/tmp/.mount_PrivacOLD/"),
                exists,
            ),
            PathBuf::from("/home/user"),
        );
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/tmp/.mount_PrivacOLD/usr")),
                Some(OsStr::new("/home/user")),
                None,
                exists,
            ),
            PathBuf::from("/home/user"),
        );

        // Skips missing OWD and falls back to HOME, then /.
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/deleted/dir")),
                Some(OsStr::new("/home/user")),
                Some("/tmp/.mount_PrivacOLD"),
                exists,
            ),
            PathBuf::from("/home/user"),
        );
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/tmp/.mount_PrivacOLD/usr")),
                Some(OsStr::new("/missing/home")),
                Some("/tmp/.mount_PrivacOLD"),
                exists,
            ),
            PathBuf::from("/"),
        );

        // Component-wise APPDIR match: /opt/app2 is not inside /opt/app.
        assert_eq!(
            clean_restart_dir(
                Some(OsStr::new("/opt/app2")),
                Some(OsStr::new("/home/user")),
                Some("/opt/app"),
                exists,
            ),
            PathBuf::from("/opt/app2"),
        );
    }
}
