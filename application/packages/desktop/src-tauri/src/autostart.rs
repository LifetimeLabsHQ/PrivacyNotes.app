//! Open at login (Settings > System). On macOS we serialize the LaunchAgent
//! with its bundle identifier so Login Items shows the app icon. Other systems
//! use auto-launch to write the entry. `--autostart` shows no window until
//! the web view says how (`finish_login_start`); `decide` in `tray.rs` is the rule.

use auto_launch::{AutoLaunch, AutoLaunchBuilder};
#[cfg(target_os = "linux")]
use tauri::Manager;
use tauri::{AppHandle, Runtime};

pub const ARG: &str = "--autostart";

/// Debug and dev-server builds load the Vite dev server instead of bundled
/// assets; registering one as a sign-in entry leaves a blank white window
/// after reboot once Vite is not running, and would overwrite a real
/// installed copy's login item.
fn is_dev_build() -> bool {
    cfg!(debug_assertions) || tauri::is_dev()
}

/// Whether this build may read or modify the OS sign-in entry.
fn allow_autostart_for_build(dev_build: bool) -> Result<(), String> {
    if dev_build {
        Err("Open at login is disabled in debug builds".into())
    } else {
        Ok(())
    }
}

/// The sign-in entry for this copy of the app.
fn entry<R: Runtime>(app: &AppHandle<R>) -> Result<AutoLaunch, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // An AppImage runs from a mount that changes at every start: the entry names the file.
    #[cfg(target_os = "linux")]
    let path = app.env().appimage.map(std::path::PathBuf::from).unwrap_or(exe);
    #[cfg(not(target_os = "linux"))]
    let path = exe;
    // The Run key value is one command line, path and arguments joined by a
    // space, and auto-launch does not quote the path. For an unquoted path
    // with a space, Windows first tries each part before a space as a
    // program, so a C:\Program.exe, or C:\Users\John.exe for the folder
    // C:\Users\John Smith, would start at sign-in in place of the app.
    #[cfg(windows)]
    let path = format!("\"{}\"", path.to_string_lossy());
    // Linux: auto-launch writes `Exec={path} {args}` as it comes, and a
    // desktop entry splits `Exec` on spaces, so an AppImage kept in
    // `~/App Images/` named `/home/<user>/App` as the program (beta issue
    // 174). Quoted and escaped the way the Markdown association's entry is.
    #[cfg(target_os = "linux")]
    let path = format!(
        "\"{}\"",
        crate::file_assoc::escape_exec_arg(&path.to_string_lossy()).ok_or("this path cannot be written into a desktop entry")?
    );
    #[cfg(not(any(windows, target_os = "linux")))]
    let path = path.to_string_lossy();
    let mut builder = AutoLaunchBuilder::new();
    builder
        .set_app_name(&app.package_info().name)
        .set_app_path(&path)
        .set_args(&[ARG]);
    // The person's own sign-in only. The library's default writes the
    // machine-wide Run key when the app has admin rights, which would start
    // PrivacyNotes for every account on the computer.
    #[cfg(windows)]
    builder.set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser);
    #[cfg(target_os = "macos")]
    builder
        .set_macos_launch_mode(auto_launch::MacOSLaunchMode::LaunchAgent)
        .set_bundle_identifiers(&[app.config().identifier.as_str()]);
    builder.build().map_err(|e| e.to_string())
}

/// This process was started by the sign-in entry.
pub fn started_at_login() -> bool {
    std::env::args().any(|a| a == ARG)
}

/// Whether the sign-in entry is there. The system is the record: the person
/// can remove it in the system settings, and the switch must say so. Always
/// false in debug/dev builds so they never touch an installed copy's entry.
#[tauri::command]
pub fn autostart_enabled<R: Runtime>(app: AppHandle<R>) -> bool {
    if allow_autostart_for_build(is_dev_build()).is_err() {
        return false;
    }
    entry(&app).and_then(|e| e.is_enabled().map_err(|e| e.to_string())).unwrap_or(false)
}

/// Write the sign-in entry again at start when it is on, so an entry from an
/// earlier build (an unquoted path, a copy that moved) names this copy as it
/// is now. An entry the person turned off in Task Manager reads as off and
/// stays off. Skipped in debug/dev builds so launching dev never overwrites
/// an installed copy's Run key.
#[cfg(windows)]
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    if allow_autostart_for_build(is_dev_build()).is_err() {
        return;
    }
    if let Ok(launch) = entry(app) {
        if launch.is_enabled().unwrap_or(false) {
            let _ = launch.enable();
        }
    }
}

/// The same at start on Linux, so an entry an earlier build wrote with the
/// AppImage path unquoted gets the quoted one (beta issue 200, item 5). An
/// entry the desktop's own settings switched off (`Hidden=true`, GNOME's
/// `X-GNOME-Autostart-enabled=false`) is left as it is. Skipped in debug/dev
/// builds so launching dev never overwrites an installed copy's entry.
#[cfg(target_os = "linux")]
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    if allow_autostart_for_build(is_dev_build()).is_err() {
        return;
    }
    let Ok(launch) = entry(app) else { return };
    if !launch.is_enabled().unwrap_or(false) {
        return;
    }
    // Where auto-launch keeps it (`get_xdg_desktop_file` in auto-launch 0.6).
    let file = std::env::var_os("HOME")
        .map(|home| std::path::Path::new(&home).join(".config/autostart").join(format!("{}.desktop", app.package_info().name)));
    let text = file.and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    if !switched_off_in_entry(&text) {
        let _ = launch.enable();
    }
}

/// Whether a desktop entry carries a desktop's own "do not start" mark.
#[cfg(any(target_os = "linux", test))]
fn switched_off_in_entry(text: &str) -> bool {
    text.lines().map(str::trim).any(|l| l == "Hidden=true" || l == "X-GNOME-Autostart-enabled=false")
}

#[cfg(target_os = "macos")]
fn agent_plist(name: &str, identifier: &str, path: &str) -> Result<Vec<u8>, String> {
    use plist::{Dictionary, Value};
    let mut fields = Dictionary::new();
    fields.insert("Label".into(), name.into());
    fields.insert("AssociatedBundleIdentifiers".into(), Value::Array(vec![identifier.into()]));
    fields.insert("ProgramArguments".into(), Value::Array(vec![path.into(), ARG.into()]));
    fields.insert("RunAtLoad".into(), true.into());
    let mut xml = Vec::new();
    Value::Dictionary(fields).to_writer_xml(&mut xml).map_err(|e| e.to_string())?;
    Ok(xml)
}

#[cfg(target_os = "macos")]
fn enable_agent<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    use tauri::Manager;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if !exe.is_absolute() || !exe.is_file() {
        return Err("Missing app executable".into());
    }
    let name = &app.package_info().name;
    let xml = agent_plist(name, &app.config().identifier, exe.to_str().ok_or("Invalid app path")?)?;
    let dir = app.path().home_dir().map_err(|e| e.to_string())?.join("Library/LaunchAgents");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{name}.plist")), xml).map_err(|e| e.to_string())
}

/// Write or remove the sign-in entry, and answer what the system now has.
/// Refused in debug/dev builds so `target/debug/privacynotes` can never
/// register itself to start at login.
#[tauri::command]
pub fn set_autostart<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<bool, String> {
    allow_autostart_for_build(is_dev_build())?;
    let launch = entry(&app)?;
    if enabled {
        // auto-launch embeds the executable path verbatim in LaunchAgent XML.
        #[cfg(target_os = "macos")]
        enable_agent(&app)?;
        #[cfg(not(target_os = "macos"))]
        launch.enable().map_err(|e| e.to_string())?;
    } else {
        launch.disable().map_err(|e| e.to_string())?;
    }
    Ok(launch.is_enabled().unwrap_or(enabled))
}

/// How a start at sign-in shows, from the Start minimized switch. Any other
/// start, and a second call, change nothing (tray.rs, `decide`). The tray
/// switch comes with the call: `set_tray_mode` is a separate request, and
/// Tauri does not keep two requests in order, so reading it from `tray.rs`
/// here could see it still off and leave the window minimized in the taskbar
/// instead of in the tray.
#[tauri::command]
pub fn finish_login_start<R: Runtime>(app: AppHandle<R>, minimized: bool, tray: bool) {
    crate::tray::show(&app, crate::tray::Ask::LoginChoice { minimized, tray });
}

#[cfg(test)]
mod tests {
    use super::{allow_autostart_for_build, is_dev_build, switched_off_in_entry};

    #[cfg(target_os = "macos")]
    #[test]
    fn agent_path_is_one_literal_argument() {
        let path = "/Applications/Work & Home <Test>/PrivacyNotes.app/Contents/MacOS/privacynotes";
        let xml = super::agent_plist("PrivacyNotes", "app.privacynotes", path).unwrap();
        let parsed = plist::Value::from_reader_xml(xml.as_slice()).unwrap();
        let args = parsed.as_dictionary().unwrap()["ProgramArguments"].as_array().unwrap();
        assert_eq!(args.len(), 2);
        assert_eq!(args[0].as_string(), Some(path));
        assert_eq!(args[1].as_string(), Some(super::ARG));
    }

    /// Beta issue 200 (5): the rewrite at start keeps an entry the desktop
    /// switched off, and rewrites any other.
    #[test]
    fn a_switched_off_entry_is_left_alone() {
        let ours = "[Desktop Entry]\nType=Application\nExec=/home/a/App Images/PrivacyNotes.AppImage --autostart\n";
        assert!(!switched_off_in_entry(ours));
        assert!(switched_off_in_entry(&format!("{ours}Hidden=true\n")));
        assert!(switched_off_in_entry(&format!("{ours}X-GNOME-Autostart-enabled=false\n")));
        assert!(!switched_off_in_entry(&format!("{ours}X-GNOME-Autostart-enabled=true\n")));
    }

    #[test]
    fn debug_and_dev_builds_cannot_register_autostart() {
        assert!(is_dev_build());
        assert!(allow_autostart_for_build(true).is_err());
        assert!(allow_autostart_for_build(false).is_ok());
    }
}
