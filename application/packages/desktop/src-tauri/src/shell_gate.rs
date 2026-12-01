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
//! - `reveal_item_in_dir` (desktop): shows a path in the file manager.
//! - `save_dialog`, `open_dialog` (open on desktop only, as its grant was):
//!   the system's own dialog over main, and the path the person chose added
//!   to the fs scope and the asset scope, as the dialog plugin does, which
//!   `saveBlob` and the Markdown folders rely on.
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
#[tauri::command]
pub async fn reveal_item_in_dir(app: tauri::AppHandle, window: tauri::WebviewWindow, path: PathBuf) -> Result<(), String> {
    main_only(&window)?;
    app.opener().reveal_item_in_dir(path).map_err(|_| "failed".to_owned())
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
fn allow(window: &tauri::WebviewWindow, chosen: &FilePath, folder: Option<bool>) -> Result<(), String> {
    let Ok(path) = chosen.clone().into_path() else { return Ok(()) };
    let assets = window.state::<tauri::scope::Scopes>();
    match folder {
        None => {
            if let Some(scope) = window.try_fs_scope() {
                scope.allow_file(&path).map_err(|_| "failed".to_owned())?;
            }
            assets.allow_file(&path).map_err(|_| "failed".to_owned())
        }
        Some(recursive) => {
            if let Some(scope) = window.try_fs_scope() {
                scope.allow_directory(&path, recursive).map_err(|_| "failed".to_owned())?;
            }
            assets.allow_directory(&path, true).map_err(|_| "failed".to_owned())
        }
    }
}

#[tauri::command]
pub async fn save_dialog(window: tauri::WebviewWindow, options: SaveOptions) -> Result<Option<FilePath>, String> {
    main_only(&window)?;
    blocking(move || {
        // Never beside the prompt for a storage secret: its typed name comes back to the page.
        let _beside = crate::gate::dialog();
        let chosen = dialog(&window, options.title, &options.filters, options.default_path).blocking_save_file();
        if let Some(chosen) = &chosen {
            allow(&window, chosen, None)?;
        }
        Ok(chosen.map(FilePath::simplified))
    })
    .await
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
            allow(&window, chosen, options.directory.then_some(options.recursive))?;
        }
        Ok(chosen.map(FilePath::simplified))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn the_options_take_only_what_the_page_sends() {
        let save: SaveOptions = serde_json::from_value(serde_json::json!({ "defaultPath": "notes.pnbackupz" })).unwrap();
        assert_eq!(save.default_path, Some(PathBuf::from("notes.pnbackupz")));
        assert!(serde_json::from_value::<SaveOptions>(serde_json::json!({ "canCreateDirectories": true })).is_err());
        #[cfg(desktop)]
        {
            let open: OpenOptions = serde_json::from_value(serde_json::json!({ "directory": true, "recursive": true, "filters": [{ "name": "Markdown", "extensions": ["md"] }] })).unwrap();
            assert!(open.directory && open.recursive && open.filters.len() == 1);
            assert!(serde_json::from_value::<OpenOptions>(serde_json::json!({ "multiple": true })).is_err());
        }
    }
}
