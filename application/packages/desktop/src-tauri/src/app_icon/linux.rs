use std::path::{Path, PathBuf};
#[cfg(target_os = "linux")]
use std::process::Command;

#[cfg(target_os = "linux")]
use tauri::image::Image;
#[cfg(target_os = "linux")]
use tauri::{AppHandle, Manager};

use super::desktop_entry::{
    desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
    entry_exec, has_icon_marker, launcher_entry, managed_appimage, replace_desktop_icon_only,
};
use super::write_bytes_if_changed_atomic;
#[cfg(target_os = "linux")]
use super::AppIconResult;

#[cfg(target_os = "linux")]
const SYSTEM_DESKTOP: &str = "/usr/share/applications/PrivacyNotes.desktop";
const DESKTOP_ID: &str = "PrivacyNotes.desktop";
const IMAGE_ID: &str = "PrivacyNotes-AppImage.desktop";
const MARKDOWN_DESKTOP_ID: &str = "privacynotes-markdown.desktop";
const LEGACY_DEB_EXEC: &str = "privacynotes %F";
const DEFAULT_TILE_PNG: &[u8] = include_bytes!("../../icons/128x128@2x.png");

#[cfg(target_os = "linux")]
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

#[cfg(target_os = "linux")]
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
        if matches!(name, DESKTOP_ID | IMAGE_ID | MARKDOWN_DESKTOP_ID) {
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

#[cfg(target_os = "linux")]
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
    let appimage_str = app
        .env()
        .appimage
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());
    let (desktop_changed, icon_changed) = update_launchers(
        &data_dir,
        Path::new(SYSTEM_DESKTOP),
        appimage_str.as_deref(),
        || current_exec_line(app),
        file_slug,
        tile_png,
    )?;

    // Skip cache rebuilds when nothing on disk changed: re-running them on
    // every startup races with KWin / KSycoca resolving the opening window's
    // icon.
    if desktop_changed {
        let _ = Command::new("update-desktop-database").arg(data_dir.join("applications")).status();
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

fn update_launchers(
    data_dir: &Path,
    system_desktop: &Path,
    appimage_str: Option<&str>,
    exec_line: impl Fn() -> Result<String, String>,
    file_slug: &str,
    tile_png: Option<&[u8]>,
) -> Result<(bool, bool), String> {
    let apps_dir = data_dir.join("applications");
    std::fs::create_dir_all(&apps_dir).map_err(|e| e.to_string())?;
    if data_dir.to_string_lossy().contains(['\n', '\r', '\0']) {
        return Err("Icon path cannot be written into a desktop entry.".to_owned());
    }
    let image = appimage_str.is_some();
    let user_desktop = apps_dir.join(if image { IMAGE_ID } else { DESKTOP_ID });
    let system = if image { None } else { std::fs::read_to_string(system_desktop).ok() };
    let external = appimage_str.map(|path| find_appimage_launchers(&apps_dir, path)).unwrap_or_default();
    let previous = std::fs::read_to_string(&user_desktop).ok();
    let managed = previous.as_deref().filter(|text| {
        if !has_icon_marker(text) { return false; }
        if image { return true; }
        let system_exec = system.as_deref().and_then(entry_exec);
        entry_exec(text).is_some_and(|cmd| {
            Some(cmd) == system_exec
                || (system_exec.is_some() && cmd == LEGACY_DEB_EXEC)
                || exec_line().is_ok_and(|exec| exec == cmd)
        })
    });
    // A desktop favorite stores the file ID. The AppImage can copy its
    // old entry, but neither installer knows when that pin is retired.
    let legacy = appimage_str.filter(|_| previous.is_none() && external.is_empty()).and_then(|path| {
        std::fs::read_to_string(apps_dir.join(DESKTOP_ID)).ok().filter(|text| managed_appimage(text, path))
    });
    let write_launcher = managed.is_some() || (!user_desktop.exists() && external.is_empty()
        && (tile_png.is_some() || legacy.is_some()));
    let restore_system = system.is_some() && tile_png.is_none();
    let (icon, icon_changed) = match tile_png {
        Some(png) => {
            let (path, changed) = write_icon_png(data_dir, file_slug, png)?;
            (path.to_string_lossy().into_owned(), changed)
        }
        None if !restore_system && (write_launcher || !external.is_empty()) => {
            let (path, changed) = write_icon_png(data_dir, "default", DEFAULT_TILE_PNG)?;
            (path.to_string_lossy().into_owned(), changed)
        }
        None => ("privacynotes".to_owned(), false),
    };
    let mut desktop_changed = false;
    for launcher in &external {
        if let Ok(text) = std::fs::read_to_string(launcher) {
            let updated = replace_desktop_icon_only(&text, &icon);
            desktop_changed |= write_bytes_if_changed_atomic(launcher, updated.as_bytes()).unwrap_or(false);
        }
    }
    if write_launcher {
        if restore_system {
            desktop_changed |= std::fs::remove_file(&user_desktop).is_ok();
        } else {
            let next = if let Some(packaged) = system.as_deref() {
                desktop_entry_with_icon(packaged, &icon)
            } else if let Some(base) = managed.or(legacy.as_deref()) {
                desktop_entry_with_exec(&desktop_entry_with_icon(base, &icon), &exec_line()?)
            } else {
                launcher_entry(&exec_line()?, &icon)
            };
            desktop_changed |= write_bytes_if_changed_atomic(&user_desktop, next.as_bytes())
                .map_err(|e| e.to_string())?;
        }
    }
    let md_desktop = apps_dir.join(MARKDOWN_DESKTOP_ID);
    if let Ok(text) = std::fs::read_to_string(&md_desktop) {
        let value = if tile_png.is_some() { &icon } else { "privacynotes" };
        let next = desktop_entry_with_icon(&text, value);
        desktop_changed |= write_bytes_if_changed_atomic(&md_desktop, next.as_bytes()).unwrap_or(false);
    }
    Ok((desktop_changed, icon_changed))
}

#[cfg(test)]
mod pin_tests {
    use super::*;

    fn verified_launcher(file: &Path, image: &str) -> bool {
        std::fs::read_to_string(file).is_ok_and(|s| {
            s.lines().any(|line| line == "Type=Application") &&
                s.lines().any(|line| line == "Name=PrivacyNotes") &&
                s.lines().any(|line| line == format!("Exec=\"{image}\" %F"))
        })
    }

    #[test]
    fn only_the_active_image_can_supply_a_legacy_pin() {
        let image = r"/Apps/My Folder/PrivacyNotes 100%.AppImage";
        let exec = format!("\"{}\" %F", crate::file_assoc::escape_exec_arg(image).unwrap());
        let entry = launcher_entry(&exec, "custom");
        assert!(managed_appimage(&entry, image));
        assert!(!managed_appimage(&entry, "/Apps/Other.AppImage"));
        assert!(!managed_appimage(&entry.replace(&exec, &format!("other\nTryExec={image}")), image));
        assert!(!managed_appimage(&entry.replace("Type=Application", "Type=Application\nNoDisplay=true"), image));
        assert!(!managed_appimage(&entry.replace(super::super::desktop_entry::DESKTOP_ICON_MARKER, ""), image));
    }

    #[test]
    fn existing_appimage_pins_survive_deb_install_and_removal() {
        let dir = std::env::temp_dir().join(format!("pn-pin-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let apps = dir.join("applications");
        std::fs::create_dir(&apps).unwrap();
        let system = dir.join("system.desktop");
        let pin = apps.join("PrivacyNotes.desktop");
        let image = "/Apps/PrivacyNotes.AppImage";
        let exec = format!("\"{image}\" %F");
        let original = super::super::desktop_entry::launcher_entry(&exec, "old");
        let deb = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=/usr/bin/privacynotes %F\n";
        let custom = Some(&b"custom"[..]);
        let refresh = |is_image: bool, png: Option<&[u8]>| {
            update_launchers(
                &dir, &system, is_image.then_some(image),
                || Ok(if is_image { exec.clone() } else { "\"/usr/bin/privacynotes\" %F".to_owned() }),
                "blue", png,
            ).unwrap();
        };
        for external in [false, true] {
            let manager = apps.join("manager.desktop");
            if external {
                std::fs::write(&manager, deb.replace("/usr/bin/privacynotes %F", &exec)).unwrap();
            }
            std::fs::write(&pin, &original).unwrap();
            std::fs::write(&system, deb).unwrap();
            refresh(false, custom);
            assert!(verified_launcher(&pin, image));
            for icon in [custom, None] {
                refresh(true, icon);
                let replacement = if external { manager.clone() } else { apps.join("PrivacyNotes-AppImage.desktop") };
                assert!(verified_launcher(&replacement, image));
                refresh(false, icon);
                assert!(verified_launcher(&pin, image), "deb must not take an existing pin");
            }
            std::fs::remove_file(&system).unwrap();
            for icon in [None, custom] {
                refresh(true, icon);
                assert!(verified_launcher(&pin, image), "the pin must work without the deb");
                assert_eq!(std::fs::read_to_string(&pin).unwrap(), original);
            }
            std::fs::remove_file(&pin).unwrap();
            std::fs::write(&system, deb).unwrap();
            refresh(false, custom);
            assert!(!verified_launcher(&pin, image));
            assert!(std::fs::read_to_string(&pin).unwrap().contains("Exec=/usr/bin/privacynotes %F"));
            refresh(false, None);
            assert!(!pin.exists());
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_managed_deb_override_upgrades_exec_and_resets_cleanly() {
        let dir = std::env::temp_dir().join(format!("pn-deb-upgrade-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let apps = dir.join("applications");
        std::fs::create_dir_all(&apps).unwrap();
        let system = dir.join("system.desktop");
        let user = apps.join(DESKTOP_ID);
        let new_deb = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=/usr/bin/privacynotes %F\nStartupWMClass=privacynotes\nIcon=privacynotes\n";
        let old_deb = new_deb.replace("Exec=/usr/bin/privacynotes %F", "Exec=privacynotes %F");
        let custom = Some(&b"custom-png"[..]);
        let run = |png: Option<&[u8]>| {
            update_launchers(
                &dir,
                &system,
                None,
                || Ok("\"/usr/bin/privacynotes\" %F".to_owned()),
                "dark",
                png,
            )
            .unwrap()
        };

        std::fs::write(&system, new_deb).unwrap();

        // Managed override from an older .deb (Exec=privacynotes %F) upgrades in place.
        let legacy_managed = desktop_entry_with_icon(&old_deb, "/old/icon.png");
        std::fs::write(&user, &legacy_managed).unwrap();
        let (desktop_changed, _) = run(custom);
        assert!(desktop_changed, "legacy managed deb override must rewrite to /usr/bin/privacynotes %F");
        let upgraded = std::fs::read_to_string(&user).unwrap();
        assert!(upgraded.contains("Exec=/usr/bin/privacynotes %F\n"));
        assert!(!upgraded.contains("Exec=privacynotes %F\n"));
        assert!(has_icon_marker(&upgraded));
        // Second launch with the same icon is a steady-state no-op.
        let (desktop_changed_again, icon_changed_again) = run(custom);
        assert!(!desktop_changed_again && !icon_changed_again);

        // Resetting a legacy managed override back to Default removes the user override.
        std::fs::write(&user, &legacy_managed).unwrap();
        let (removed, _) = run(None);
        assert!(removed, "resetting a legacy managed deb override must remove it");
        assert!(!user.exists());

        // An unmarked manual user override (e.g. a hand-edited file) stays untouched.
        let manual = old_deb.replace("Icon=privacynotes", "Icon=/user/manual.png");
        std::fs::write(&user, &manual).unwrap();
        let (touched_custom, _) = run(custom);
        assert!(!touched_custom);
        assert_eq!(std::fs::read_to_string(&user).unwrap(), manual);
        let (touched_reset, _) = run(None);
        assert!(!touched_reset);
        assert_eq!(std::fs::read_to_string(&user).unwrap(), manual);

        std::fs::remove_dir_all(dir).unwrap();
    }
}
