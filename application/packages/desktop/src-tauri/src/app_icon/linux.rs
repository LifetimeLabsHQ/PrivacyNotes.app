use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::image::Image;
use tauri::{AppHandle, Manager};

use super::desktop_entry::{
    desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
    has_icon_marker, replace_desktop_icon_only, DESKTOP_ICON_MARKER,
};
use super::{write_bytes_if_changed_atomic, AppIconResult};

const SYSTEM_DESKTOP: &str = "/usr/share/applications/PrivacyNotes.desktop";
const DESKTOP_ID: &str = "PrivacyNotes.desktop";
const MARKDOWN_DESKTOP_ID: &str = "privacynotes-markdown.desktop";
const DEFAULT_TILE_PNG: &[u8] = include_bytes!("../../icons/128x128@2x.png");

fn user_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .data_dir()
        .map_err(|_| "No user data directory available.".to_owned())
}

fn write_icon_png(
    data_dir: &Path,
    slug: &str,
    bytes: &[u8],
) -> Result<(PathBuf, bool), String> {
    let dir = data_dir.join("icons/hicolor/256x256/apps");
    let path = dir.join(format!("privacynotes-alt-{slug}.png"));
    let changed = write_bytes_if_changed_atomic(&path, bytes).map_err(|e| e.to_string())?;
    Ok((path, changed))
}

fn current_exec_line(app: &AppHandle) -> Result<String, String> {
    let exec = match app.env().appimage {
        Some(path) => PathBuf::from(path),
        None => std::env::current_exe().map_err(|e| e.to_string())?,
    };
    let escaped = crate::file_assoc::escape_exec_arg(&exec.to_string_lossy())
        .ok_or_else(|| "App path cannot be written into a desktop entry.".to_owned())?;
    Ok(format!("\"{escaped}\" %F"))
}

/// Find launcher `.desktop` files created by an external AppImage manager
/// (such as Gear Lever or AppImageLauncher) that already point at our
/// running AppImage. Updating those in place avoids creating a second
/// `StartupWMClass=privacynotes` entry that races with KDE Wayland's task
/// manager icon lookup.
fn find_appimage_launchers(apps_dir: &Path, appimage: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(apps_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("desktop") {
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name == DESKTOP_ID || name == MARKDOWN_DESKTOP_ID {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        if desktop_targets_appimage(&text, appimage) {
            out.push(path);
        }
    }
    out.sort();
    out
}

pub(super) fn apply(
    app: &AppHandle,
    file_slug: &str,
    window_img: Option<Image<'static>>,
    tile_png: Option<&[u8]>,
) -> Result<AppIconResult, String> {
    if let Some(img) = window_img {
        for win in app.webview_windows().values() {
            let _ = win.set_icon(img.clone());
        }
    }

    let data_dir = user_data_dir(app)?;
    let apps_dir = data_dir.join("applications");
    std::fs::create_dir_all(&apps_dir).map_err(|e| e.to_string())?;
    let user_desktop = apps_dir.join(DESKTOP_ID);
    let md_desktop = apps_dir.join(MARKDOWN_DESKTOP_ID);
    let system_exists = Path::new(SYSTEM_DESKTOP).exists();
    let appimage_str = app
        .env()
        .appimage
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());
    let other_launchers = appimage_str
        .as_deref()
        .map(|p| find_appimage_launchers(&apps_dir, p))
        .unwrap_or_default();

    let mut icon_changed = false;
    let mut desktop_changed = false;

    match tile_png {
        Some(png_bytes) => {
            let (icon_path, changed) = write_icon_png(&data_dir, file_slug, png_bytes)?;
            icon_changed |= changed;
            let icon_value = icon_path.to_string_lossy().into_owned();
            if icon_value.contains(['\n', '\r']) {
                return Err("Icon path cannot be written into a desktop entry.".to_owned());
            }

            if !other_launchers.is_empty() {
                for launcher in &other_launchers {
                    if let Ok(text) = std::fs::read_to_string(launcher) {
                        let updated = replace_desktop_icon_only(&text, &icon_value);
                        if write_bytes_if_changed_atomic(launcher, updated.as_bytes())
                            .unwrap_or(false)
                        {
                            desktop_changed = true;
                        }
                    }
                }
                // If a previous run created our own managed PrivacyNotes.desktop
                // alongside a Gear Lever / AppImageLauncher entry, remove the
                // duplicate so KDE does not race between two entries with the
                // same StartupWMClass.
                if !system_exists {
                    if let Ok(existing) = std::fs::read_to_string(&user_desktop) {
                        if has_icon_marker(&existing)
                            && std::fs::remove_file(&user_desktop).is_ok()
                        {
                            desktop_changed = true;
                        }
                    }
                } else if let Ok(existing) = std::fs::read_to_string(SYSTEM_DESKTOP) {
                    let next = desktop_entry_with_icon(&existing, &icon_value);
                    if write_bytes_if_changed_atomic(&user_desktop, next.as_bytes())
                        .map_err(|e| e.to_string())?
                    {
                        desktop_changed = true;
                    }
                }
            } else {
                // Prefer copying the packaged .deb desktop entry so Categories,
                // MimeType, and StartupWMClass stay identical and override it cleanly.
                let base = if system_exists {
                    std::fs::read_to_string(SYSTEM_DESKTOP).ok()
                } else {
                    std::fs::read_to_string(&user_desktop).ok()
                };

                let next = match base {
                    Some(existing) => {
                        let with_icon = desktop_entry_with_icon(&existing, &icon_value);
                        if !system_exists && has_icon_marker(&existing) {
                            match current_exec_line(app) {
                                Ok(exec) => desktop_entry_with_exec(&with_icon, &exec),
                                Err(_) => with_icon,
                            }
                        } else {
                            with_icon
                        }
                    }
                    None => {
                        let exec = current_exec_line(app)?;
                        format!(
                            "{DESKTOP_ICON_MARKER}\n\
                             [Desktop Entry]\n\
                             Type=Application\n\
                             Name=PrivacyNotes\n\
                             Exec={exec}\n\
                             StartupWMClass=privacynotes\n\
                             Icon={icon_value}\n\
                             Terminal=false\n\
                             Categories=Office;TextEditor;\n"
                        )
                    }
                };
                if write_bytes_if_changed_atomic(&user_desktop, next.as_bytes())
                    .map_err(|e| e.to_string())?
                {
                    desktop_changed = true;
                }
            }

            if let Ok(md_text) = std::fs::read_to_string(&md_desktop) {
                let next = desktop_entry_with_icon(&md_text, &icon_value);
                if write_bytes_if_changed_atomic(&md_desktop, next.as_bytes()).unwrap_or(false)
                {
                    desktop_changed = true;
                }
            }
        }
        None => {
            if !other_launchers.is_empty() {
                let default_icon = if system_exists {
                    "privacynotes".to_owned()
                } else {
                    let (path, changed) =
                        write_icon_png(&data_dir, "default", DEFAULT_TILE_PNG)?;
                    icon_changed |= changed;
                    path.to_string_lossy().into_owned()
                };
                for launcher in &other_launchers {
                    if let Ok(text) = std::fs::read_to_string(launcher) {
                        let updated = replace_desktop_icon_only(&text, &default_icon);
                        if write_bytes_if_changed_atomic(launcher, updated.as_bytes())
                            .unwrap_or(false)
                        {
                            desktop_changed = true;
                        }
                    }
                }
            }
            if let Ok(existing) = std::fs::read_to_string(&user_desktop) {
                if system_exists && has_icon_marker(&existing) {
                    if std::fs::remove_file(&user_desktop).is_ok() {
                        desktop_changed = true;
                    }
                } else {
                    let default_icon = if system_exists {
                        "privacynotes".to_owned()
                    } else {
                        let (path, changed) =
                            write_icon_png(&data_dir, "default", DEFAULT_TILE_PNG)?;
                        icon_changed |= changed;
                        path.to_string_lossy().into_owned()
                    };
                    let next = desktop_entry_with_icon(&existing, &default_icon);
                    if write_bytes_if_changed_atomic(&user_desktop, next.as_bytes())
                        .unwrap_or(false)
                    {
                        desktop_changed = true;
                    }
                }
            }
            if let Ok(md_text) = std::fs::read_to_string(&md_desktop) {
                let next = desktop_entry_with_icon(&md_text, "privacynotes");
                if write_bytes_if_changed_atomic(&md_desktop, next.as_bytes()).unwrap_or(false)
                {
                    desktop_changed = true;
                }
            }
        }
    }

    // Skip cache rebuilds when nothing on disk changed: re-running them on
    // every startup races with KWin / KSycoca resolving the opening window's
    // icon.
    if desktop_changed {
        let _ = Command::new("update-desktop-database").arg(&apps_dir).status();
        let _ = Command::new("kbuildsycoca6").status();
    }
    if icon_changed {
        let _ = Command::new("gtk-update-icon-cache")
            .args(["-f", "-t"])
            .arg(data_dir.join("icons/hicolor"))
            .status();
    }

    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    Ok(AppIconResult {
        platform: "linux",
        persisted: true,
        note: if wayland { Some("wayland_relaunch") } else { None },
    })
}
