//! The opener's and the dialog's commands for the main window, as app
//! commands, so the gate of rule 13 holds them while the prompt for a storage
//! secret is open (own-storage.md, PR 4; gate.rs). Plugin commands never pass
//! the app's invoke handler, so main has no grant of these two plugins any
//! more (capabilities/default.json, desktop.json) and the page calls these
//! instead (packages/web/src/nativeShell.ts).
//!
//! Each does what the plugin's command does, no more:
//! - `open_url`: what main's opener grants allowed: http, https, mailto,
//!   tel and sms with the system's handler (`opener:default` and the `sms:`
//!   grant of default.json), and on iOS also `itms-apps:` and http(s) in the
//!   in-app sheet (`inAppBrowser`, the grant of ios.json).
//! - `reveal_item_in_dir` (desktop): shows a local file in the selected scope.
//! - `save_dialog`, `open_dialog` (open on desktop only, as its grant was):
//!   the system's own dialog over main, and the path the person chose added
//!   to the fs scope and the asset scope, as the dialog plugin does, which
//!   `saveBlob` and the Markdown folders rely on. An editable file also
//!   needs its exact staging path for a save by rename.
//!
//! The About window keeps the opener plugin (capabilities/about.json): it
//! holds none of the app's commands.

use std::path::PathBuf;

use serde::Deserialize;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tauri_plugin_fs::FsExt;
use tauri_plugin_opener::OpenerExt;

use crate::backup_dest::{blocking, main_only};

#[cfg(desktop)]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileRect {
    w: u32,
    h: u32,
    x: i32,
    y: i32,
    max: bool,
}

// Core window commands accept a target label. Only the calling main window
// may move or change presentation (tests/app_command_acl.rs).
#[cfg(desktop)]
#[tauri::command]
pub fn apply_file_window(window: tauri::WebviewWindow, rect: FileRect) -> Result<(), String> {
    main_only(&window)?;
    let failed = |_| "window".to_owned();
    if rect.max {
        return window.maximize().map_err(failed);
    }
    if window.is_maximized().map_err(failed)? {
        window.unmaximize().map_err(failed)?;
    }
    window.set_size(tauri::PhysicalSize::new(rect.w, rect.h)).map_err(failed)?;
    window.set_position(tauri::PhysicalPosition::new(rect.x, rect.y)).map_err(failed)
}

#[cfg(desktop)]
#[tauri::command]
pub fn set_main_fullscreen(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    main_only(&window)?;
    window.set_fullscreen(enabled).map_err(|_| "window".to_owned())
}

/// What `opener:default` allowed, and the `sms:` grant beside it.
const SCHEMES: &[&str] = &["http", "https", "mailto", "tel", "sms"];

/// The scheme of `url` with the handler `with` names: the system's (None),
/// or on iOS the in-app sheet for http(s).
fn openable(url: &str, with: Option<&str>, ios: bool) -> bool {
    let Ok(parsed) = url::Url::parse(url) else { return false };
    let scheme = parsed.scheme();
    match with {
        None => SCHEMES.contains(&scheme) || (ios && scheme == "itms-apps"),
        Some("inAppBrowser") => ios && matches!(scheme, "http" | "https"),
        Some(_) => false,
    }
}

#[cfg(any(target_os = "ios", test))]
fn auth_address(address: &str, base: &str) -> Option<String> {
    let url = url::Url::parse(address).ok()?;
    let expected = url::Url::parse(&format!("{}/auth/v1/authorize", base.strip_suffix('/').unwrap_or(base))).ok()?;
    (url.scheme() == "https"
        && url.origin() == expected.origin()
        && url.path() == expected.path()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none())
    .then(|| url.to_string())
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn start_auth_session(window: tauri::WebviewWindow, auth_url: String, callback_host: String, callback_path: String) -> Result<String, String> {
    main_only(&window)?;
    let base = env!("PN_IOS_AUTH_BASE");
    let auth_url = auth_address(&auth_url, base).ok_or("bad-url")?;
    if callback_host != "use.privacynotes.app" || callback_path != "/auth/callback" {
        return Err("bad-url".to_owned());
    }
    let _front = blocking(|| Ok(crate::gate::opener())).await?;
    tauri_plugin_auth_session::start(auth_url, callback_host, callback_path).await
}

#[tauri::command]
pub async fn open_url(app: tauri::AppHandle, window: tauri::WebviewWindow, url: String, with: Option<String>) -> Result<(), String> {
    main_only(&window)?;
    if !openable(&url, with.as_deref(), cfg!(target_os = "ios")) {
        return Err("bad-url".to_owned());
    }
    blocking(move || {
        // A browser never comes up over the prompt for a storage secret (gate.rs).
        let _front = crate::gate::opener();
        #[cfg(target_os = "linux")]
        {
            let activation = crate::activation_linux::mint_for_window(&window);
            app.opener()
                .open_url_with_activation(url, with, activation.as_ref())
                .map_err(|_| "failed".to_owned())
        }
        #[cfg(not(target_os = "linux"))]
        {
            app.opener().open_url(url, with).map_err(|_| "failed".to_owned())
        }
    })
    .await
}

#[cfg(desktop)]
fn reveal_allowed(
    path: &std::path::Path,
    allowed: impl FnOnce(&std::path::Path) -> bool,
    denied: impl FnOnce(&std::path::Path) -> bool,
) -> bool {
    let bytes = path.as_os_str().as_encoded_bytes();
    path.is_absolute()
        && !matches!(bytes, [b'/' | b'\\', b'/' | b'\\', ..])
        && !path.components().any(|c| c == std::path::Component::ParentDir)
        && allowed(path)
        && !denied(path)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn reveal_item_in_dir(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    deny: tauri::ipc::CommandScope<crate::opened_file::DenyPath>,
    path: PathBuf,
) -> Result<(), String> {
    main_only(&window)?;
    let denied = crate::opened_file::deny_scope(&app, &deny).ok_or("failed")?;
    blocking(move || {
        if !reveal_allowed(&path, |p| crate::opened_file::in_fs_scope(&app, p), |p| denied.is_forbidden(p)) {
            return Err("failed".to_owned());
        }
        let _front = crate::gate::opener();
        app.opener().reveal_item_in_dir(path).map_err(|_| "failed".to_owned())
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Filter {
    name: String,
    extensions: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveOptions {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    filters: Vec<Filter>,
    #[serde(default)]
    default_path: Option<PathBuf>,
}

#[cfg(desktop)]
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOptions {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    filters: Vec<Filter>,
    #[serde(default)]
    default_path: Option<PathBuf>,
    /// A folder instead of a file.
    #[serde(default)]
    directory: bool,
    /// For a folder: its subfolders join the scope too.
    #[serde(default)]
    recursive: bool,
    #[serde(default)]
    session_only: bool,
}

#[cfg(mobile)]
fn set_default_path(builder: FileDialogBuilder<tauri::Wry>, default_path: PathBuf) -> FileDialogBuilder<tauri::Wry> {
    match default_path.file_name() {
        Some(name) => builder.set_file_name(name.to_string_lossy()),
        None => builder,
    }
}

/// As the dialog plugin does it: a path that names a file, or none yet, opens
/// its folder with the name filled in.
#[cfg(desktop)]
fn set_default_path(builder: FileDialogBuilder<tauri::Wry>, default_path: PathBuf) -> FileDialogBuilder<tauri::Wry> {
    let default_path: PathBuf = default_path.components().collect();
    if default_path.is_file() || !default_path.exists() {
        match (default_path.parent(), default_path.file_name()) {
            (Some(parent), Some(name)) => {
                let builder = if parent.components().count() > 0 { builder.set_directory(parent) } else { builder };
                builder.set_file_name(name.to_string_lossy())
            }
            _ => builder.set_directory(default_path),
        }
    } else {
        builder.set_directory(default_path)
    }
}

fn dialog(window: &tauri::WebviewWindow, title: Option<String>, filters: &[Filter], default_path: Option<PathBuf>) -> FileDialogBuilder<tauri::Wry> {
    let mut builder = window.app_handle().dialog().file();
    #[cfg(desktop)]
    {
        builder = builder.set_parent(window);
    }
    if let Some(title) = title {
        builder = builder.set_title(title);
    }
    if let Some(path) = default_path {
        builder = set_default_path(builder, path);
    }
    for filter in filters {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(&filter.name, &extensions);
    }
    builder
}

/// The fs scope and the asset scope take the path the person chose.
fn allow<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, chosen: &FilePath, folder: Option<(bool, bool)>) -> Result<(), String> {
    let Ok(path) = chosen.clone().into_path() else { return Ok(()) };
    let assets = window.state::<tauri::scope::Scopes>();
    if let Some(scope) = window.try_fs_scope() {
        #[cfg(desktop)]
        crate::folder_scope::allow(window.app_handle(), &scope, &path, folder.map(|f| f.0), folder.is_some_and(|f| f.1))
            .map_err(|_| "failed".to_owned())?;
        #[cfg(mobile)]
        scope.allow_file(&path).map_err(|_| "failed".to_owned())?;
    }
    match folder {
        None => assets.allow_file(&path),
        Some((recursive, _)) => assets.allow_directory(&path, recursive),
    }.map_err(|_| "failed".to_owned())
}

fn save_name(path: &std::path::Path) -> Option<&str> {
    let name = path.to_str()?;
    (!matches!(name.trim(), "" | "." | "..") && !name.contains(['/', '\\', ':', '\0'])).then_some(name)
}

#[tauri::command]
pub async fn save_dialog(window: tauri::WebviewWindow, options: SaveOptions) -> Result<Option<FilePath>, String> {
    main_only(&window)?;
    blocking(move || {
        // Never beside the prompt for a storage secret: its typed name comes back to the page.
        let _beside = crate::gate::dialog();
        let mut builder = dialog(&window, options.title, &options.filters, None);
        if let Some(name) = options.default_path.as_deref().and_then(save_name) {
            builder = builder.set_file_name(name);
        }
        let chosen = builder.blocking_save_file();
        if let Some(chosen) = &chosen {
            allow(&window, chosen, None)?;
        }
        Ok(chosen.map(FilePath::simplified))
    })
    .await
}

#[cfg(desktop)]
pub(crate) fn picker_staging(
    path: &std::path::Path,
    directory: bool,
    probe: impl FnOnce(&std::path::Path) -> std::io::Result<()>,
) -> Option<PathBuf> {
    let path = path.to_str()?;
    if directory || !crate::opened_file::is_editable_text(path) {
        return None;
    }
    let sibling = std::path::Path::new(path).with_added_extension("pn-tmp");
    // An existing sibling can belong to another app. The native save also uses create_new.
    matches!(probe(&sibling), Err(err) if err.kind() == std::io::ErrorKind::NotFound).then_some(sibling)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn open_dialog(window: tauri::WebviewWindow, options: OpenOptions) -> Result<Option<FilePath>, String> {
    main_only(&window)?;
    blocking(move || {
        let _beside = crate::gate::dialog();
        let builder = dialog(&window, options.title, &options.filters, options.default_path);
        let chosen = if options.directory { builder.blocking_pick_folder() } else { builder.blocking_pick_file() };
        if let Some(chosen) = &chosen {
            allow(&window, chosen, options.directory.then_some((options.recursive, options.session_only)))?;
            if !options.directory {
                if let Some(path) = chosen.clone().simplified().as_path() {
                    crate::file_pictures::remember_open(path);
                }
            }
            let staging = chosen.as_path().and_then(|path| {
                picker_staging(path, options.directory, |sibling| sibling.symlink_metadata().map(|_| ()))
            });
            if let (Some(path), Some(scope)) = (staging, window.try_fs_scope()) {
                crate::folder_scope::allow(window.app_handle(), &scope, &path, None, false).map_err(|_| "failed".to_owned())?;
            }
        }
        Ok(chosen.map(FilePath::simplified))
    })
    .await
}

#[cfg(all(test, desktop))]
mod reveal_tests {
    use super::*;

    #[test]
    fn reveal_needs_a_local_absolute_path_and_both_scope_checks() {
        let local = if cfg!(windows) { r"C:\Notes\export.txt" } else { "/notes/export.txt" };
        let path = std::path::Path::new(local);
        assert!(reveal_allowed(path, |_| true, |_| false));
        assert!(!reveal_allowed(path, |_| false, |_| false));
        assert!(!reveal_allowed(path, |_| true, |_| true));
        for name in ["notes/export.txt", "//sample/share/file", r"\\sample\share\file"] {
            assert!(!reveal_allowed(std::path::Path::new(name), |_| panic!(), |_| panic!()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(desktop)]
    #[test]
    fn folder_pick_limits_both_scopes_to_the_requested_depth() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder().plugin(tauri_plugin_fs::init()).build(mock_context(noop_assets())).unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        crate::asset_scope::watch(app.handle());
        let dir = std::env::temp_dir().join("pn-picker-depth");
        for recursive in [false, true] {
            allow(&window, &FilePath::Path(dir.clone()), Some((recursive, true))).unwrap();
            for scope in [app.fs_scope(), app.asset_protocol_scope()] {
                assert!(scope.is_allowed(dir.join("photo.jpg")));
                assert_eq!(scope.is_allowed(dir.join("sub/photo.jpg")), recursive);
            }
        }
    }

    #[test]
    fn auth_sheet_only_accepts_the_builds_authorize_endpoint() {
        let origin = "https://sync.privacynotes.app";
        assert!(auth_address("https://sync.privacynotes.app/auth/v1/authorize?provider=google", origin).is_some());
        assert!(auth_address("https://example.org/auth/v1/authorize", "https://example.org/").is_some());
        assert!(auth_address("https://auth.example.test/base/auth/v1/authorize?provider=google", "https://auth.example.test/base/").is_some());
        let base = "https://auth.example.test/base//";
        assert!(auth_address("https://auth.example.test/base//auth/v1/authorize?provider=google", base).is_some());
        assert!(auth_address("https://auth.example.test/base/auth/v1/authorize?provider=google", base).is_none());
        for address in [
            "http://sync.privacynotes.app/auth/v1/authorize",
            "https://example.org/auth/v1/authorize",
            "https://sync.privacynotes.app:8443/auth/v1/authorize",
            "https://sync.privacynotes.app/",
        ] {
            assert!(auth_address(address, origin).is_none());
        }
    }

    #[test]
    fn only_the_schemes_the_grants_allowed() {
        for ok in ["https://privacynotes.app/x", "http://example.com", "mailto:a@example.com", "tel:+15555550100", "sms:+15555550100", "HTTPS://EXAMPLE.COM"] {
            assert!(openable(ok, None, false), "{ok}");
            assert!(openable(ok, None, true), "{ok}");
        }
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "privacynotes://note/1", "ms-settings:", "smb://host/share", "C:\\Windows\\notepad.exe", "/usr/bin/xterm", "", "itms-apps://apps.apple.com/x"] {
            assert!(!openable(bad, None, false), "{bad}");
        }
        // iOS: the App Store's page, and the in-app sheet for http(s) only.
        assert!(openable("itms-apps://apps.apple.com/account/subscriptions", None, true));
        assert!(openable("https://privacynotes.app/", Some("inAppBrowser"), true));
        assert!(!openable("mailto:a@example.com", Some("inAppBrowser"), true));
        assert!(!openable("https://privacynotes.app/", Some("inAppBrowser"), false));
        assert!(!openable("https://privacynotes.app/", Some("/usr/bin/xterm"), false));
        assert!(!openable("https://privacynotes.app/", Some("safari"), true));
    }

    #[cfg(desktop)]
    #[test]
    fn picker_stages_only_the_selected_editable_file() {
        use std::io::ErrorKind;
        use std::path::Path;
        let missing = |_: &Path| Err(ErrorKind::NotFound.into());
        let picked = Path::new("Notes/one.MD");
        assert_eq!(picker_staging(picked, false, missing), Some(PathBuf::from("Notes/one.MD.pn-tmp")));
        assert_eq!(picker_staging(picked, false, |_| Ok(())), None);
        assert_eq!(picker_staging(picked, false, |_| Err(ErrorKind::PermissionDenied.into())), None);
        assert_eq!(picker_staging(picked, true, missing), None);
        for name in ["Notes/report.pdf", "Notes/note.md.png", "Notes/untitled"] {
            assert_eq!(picker_staging(Path::new(name), false, missing), None);
        }
    }

    #[cfg(desktop)]
    #[test]
    fn folder_picker_accepts_a_session_grant() {
        let pick = serde_json::json!({ "directory": true, "recursive": true, "sessionOnly": true });
        let open: OpenOptions = serde_json::from_value(pick).unwrap();
        assert!(open.directory && open.recursive && open.session_only);
    }

    #[test]
    fn the_options_take_only_what_the_page_sends() {
        let save: SaveOptions = serde_json::from_value(serde_json::json!({ "defaultPath": "notes.pnbackupz" })).unwrap();
        assert_eq!(save.default_path, Some(PathBuf::from("notes.pnbackupz")));
        assert!(serde_json::from_value::<SaveOptions>(serde_json::json!({ "canCreateDirectories": true })).is_err());
        #[cfg(desktop)]
        {
            let open: OpenOptions = serde_json::from_value(serde_json::json!({ "directory": true, "recursive": true, "filters": [{ "name": "Markdown", "extensions": ["md"] }] })).unwrap();
            assert!(open.directory && open.recursive && !open.session_only && open.filters.len() == 1);
            assert!(serde_json::from_value::<OpenOptions>(serde_json::json!({ "multiple": true })).is_err());
        }
    }
}

#[test]
fn save_suggestion_is_only_a_name() {
    for raw in ["Trip/April.png", "Trip\\April.png", "April:1.txt", ".", ".."] {
        assert_eq!(save_name(std::path::Path::new(raw)), None);
    }
    assert_eq!(save_name(std::path::Path::new(".notes")), Some(".notes"));
    assert_eq!(save_name(std::path::Path::new("Trip 2.png")), Some("Trip 2.png"));
}
