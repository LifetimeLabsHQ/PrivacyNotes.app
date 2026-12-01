//! Alternative desktop app icons (Settings > System, GitHub #977).
//!
//! Signed desktop binaries cannot be patched in place (modifying a macOS `.app`
//! breaks notarization; modifying a Windows `.exe` breaks Authenticode), so
//! each platform updates both the running icon and its OS-level icon metadata:
//!
//!   - **macOS**: `NSApplication.applicationIconImage` updates the live Dock
//!     and Cmd+Tab immediately; `NSWorkspace.setIcon:forFile:options:` applies
//!     Finder custom-icon metadata on the `.app` bundle (outside the sealed
//!     `Contents/` tree, keeping the code signature intact). Re-applied on
//!     launch after self-updates.
//!   - **Windows**: `window.set_icon` (`WM_SETICON`) and `tray::update_icon`
//!     update running surfaces immediately; bundled `.ico` files are written
//!     into `<app local data>/icons/` and Start Menu / Desktop / pinned
//!     Taskbar `.lnk` shortcuts pointing at our executable have their
//!     `IconLocation` updated via `IShellLinkW` + `SHChangeNotify`.
//!   - **Linux**: `window.set_icon` (X11) and `tray::update_icon` update
//!     running surfaces; the chosen PNG is written to
//!     `~/.local/share/icons/hicolor/256x256/apps/` and a per-user `.desktop`
//!     override in `~/.local/share/applications/` points `Icon=` at it (for
//!     both `.deb` and AppImage installs) so Wayland docks and app menus match.
//!
//! Only a fixed allowlist of bundled preset IDs is accepted; no caller-supplied
//! path or image bytes cross IPC. Only the `main` window may invoke the command.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use tauri::image::Image;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

/// Preset IDs shared with `packages/web/src/appIcon.ts` and
/// `packages/desktop/scripts/make-alt-icons.py`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum IconId {
    Default = 0,
    Dark = 1,
    Tinted = 2,
    Liquid = 3,
    NoteBoy = 4,
    PlainPage = 5,
    Calculator = 6,
    Journal = 7,
    Archive = 8,
    MinimalFold = 9,
}

impl IconId {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "default" => Some(Self::Default),
            "dark" => Some(Self::Dark),
            "tinted" => Some(Self::Tinted),
            "liquid" => Some(Self::Liquid),
            "note-boy" => Some(Self::NoteBoy),
            "plain-page" => Some(Self::PlainPage),
            "calculator" => Some(Self::Calculator),
            "journal" => Some(Self::Journal),
            "archive" => Some(Self::Archive),
            "minimal-fold" => Some(Self::MinimalFold),
            _ => None,
        }
    }

    #[cfg(any(desktop, test))]
    pub fn slug(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Dark => "dark",
            Self::Tinted => "tinted",
            Self::Liquid => "liquid",
            Self::NoteBoy => "note-boy",
            Self::PlainPage => "plain-page",
            Self::Calculator => "calculator",
            Self::Journal => "journal",
            Self::Archive => "archive",
            Self::MinimalFold => "minimal-fold",
        }
    }

    fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Dark,
            2 => Self::Tinted,
            3 => Self::Liquid,
            4 => Self::NoteBoy,
            5 => Self::PlainPage,
            6 => Self::Calculator,
            7 => Self::Journal,
            8 => Self::Archive,
            9 => Self::MinimalFold,
            _ => Self::Default,
        }
    }

    /// 256x256 rounded tile PNG bytes for tray icons, Windows/Linux windows,
    /// and Linux `.desktop` icons. None for `Default` (restores bundle icon).
    fn tile_png(self) -> Option<&'static [u8]> {
        match self {
            Self::Default => None,
            Self::Dark => Some(include_bytes!("../icons/alt/tile/dark.png")),
            Self::Tinted => Some(include_bytes!("../icons/alt/tile/tinted.png")),
            Self::Liquid => Some(include_bytes!("../icons/alt/tile/liquid.png")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/tile/note-boy.png")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/tile/plain-page.png")),
            Self::Calculator => Some(include_bytes!("../icons/alt/tile/calculator.png")),
            Self::Journal => Some(include_bytes!("../icons/alt/tile/journal.png")),
            Self::Archive => Some(include_bytes!("../icons/alt/tile/archive.png")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/tile/minimal-fold.png")),
        }
    }

    /// 512x512 macOS squircle PNG bytes (Apple 824px grid + soft shadow).
    #[cfg(target_os = "macos")]
    fn mac_png(self) -> Option<&'static [u8]> {
        match self {
            Self::Default => None,
            Self::Dark => Some(include_bytes!("../icons/alt/mac/dark.png")),
            Self::Tinted => Some(include_bytes!("../icons/alt/mac/tinted.png")),
            Self::Liquid => Some(include_bytes!("../icons/alt/mac/liquid.png")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/mac/note-boy.png")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/mac/plain-page.png")),
            Self::Calculator => Some(include_bytes!("../icons/alt/mac/calculator.png")),
            Self::Journal => Some(include_bytes!("../icons/alt/mac/journal.png")),
            Self::Archive => Some(include_bytes!("../icons/alt/mac/archive.png")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/mac/minimal-fold.png")),
        }
    }

    /// Multi-resolution Windows ICO bytes for Start Menu / Desktop shortcuts.
    #[cfg(target_os = "windows")]
    fn win_ico(self) -> Option<&'static [u8]> {
        match self {
            Self::Default => None,
            Self::Dark => Some(include_bytes!("../icons/alt/win/dark.ico")),
            Self::Tinted => Some(include_bytes!("../icons/alt/win/tinted.ico")),
            Self::Liquid => Some(include_bytes!("../icons/alt/win/liquid.ico")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/win/note-boy.ico")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/win/plain-page.ico")),
            Self::Calculator => Some(include_bytes!("../icons/alt/win/calculator.ico")),
            Self::Journal => Some(include_bytes!("../icons/alt/win/journal.ico")),
            Self::Archive => Some(include_bytes!("../icons/alt/win/archive.ico")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/win/minimal-fold.ico")),
        }
    }
}

static CURRENT: AtomicU8 = AtomicU8::new(IconId::Default as u8);

/// Outcome of applying an icon preset, used by Settings > System to show an
/// honest platform note when the closed/pinned icon could not update in place.
#[derive(serde::Serialize)]
pub struct AppIconResult {
    pub platform: &'static str,
    pub persisted: bool,
    pub note: Option<&'static str>,
}

/// Decoded icon for `tray.rs` and Windows/Linux window icons.
pub fn current_tray_icon<R: Runtime>(app: &AppHandle<R>) -> Option<Image<'static>> {
    icon_image(app, IconId::from_u8(CURRENT.load(Ordering::SeqCst)))
}

fn icon_image<R: Runtime>(app: &AppHandle<R>, id: IconId) -> Option<Image<'static>> {
    match id.tile_png() {
        Some(bytes) => Image::from_bytes(bytes).ok().map(Image::to_owned),
        None => app.default_window_icon().cloned().map(Image::to_owned),
    }
}

const PERSISTED_ICON_FILE: &str = "app-icon";

fn persisted_icon_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|d| d.join(PERSISTED_ICON_FILE))
}

/// Write `bytes` to `path` only when missing or different, using a sibling temp
/// file + rename so concurrent readers (like KWin / Plasma loading an icon PNG
/// or `kbuildsycoca6` parsing a `.desktop` file on launch) never observe a
/// truncated 0-byte file (#1011). Returns `Ok(true)` iff the file changed.
fn write_bytes_if_changed_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<bool> {
    if std::fs::read(path).ok().as_deref() == Some(bytes) {
        return Ok(false);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp = path.with_file_name(format!(".pn-tmp-{}-{file_name}", std::process::id()));
    if let Err(err) = std::fs::write(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(true)
}

fn save_persisted_icon<R: Runtime>(app: &AppHandle<R>, preset: IconId) {
    let Some(path) = persisted_icon_path(app) else {
        return;
    };
    if preset == IconId::Default {
        let _ = std::fs::remove_file(path);
    } else {
        let _ = write_bytes_if_changed_atomic(&path, preset.slug().as_bytes());
    }
}

/// Apply the last chosen custom icon before the main window is shown so X11 /
/// XWayland and the tray start with the custom icon immediately instead of
/// racing with the frontend's async `startAppIcon()` call (#1011).
pub fn restore_window_icon<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let Some(path) = persisted_icon_path(app) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Some(preset) = IconId::parse(raw.trim()) else {
        return;
    };
    if preset == IconId::Default {
        return;
    }
    CURRENT.store(preset as u8, Ordering::SeqCst);
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    if let Some(img) = icon_image(app, preset) {
        let _ = window.set_icon(img);
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    let _ = window;
}

/// Apply one bundled app icon preset to the running app, tray, and OS launcher
/// metadata. Restricted to the `main` window.
#[tauri::command(async)]
pub fn set_app_icon(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<AppIconResult, String> {
    if window.label() != "main" {
        return Err("Only the main window may change the app icon.".to_owned());
    }
    let preset = IconId::parse(&id).ok_or_else(|| "Unknown app icon preset.".to_owned())?;
    CURRENT.store(preset as u8, Ordering::SeqCst);
    save_persisted_icon(&app, preset);

    #[cfg(target_os = "macos")]
    let res = macos::apply(&app, preset)?;

    #[cfg(target_os = "windows")]
    let res = windows_icon::apply(&app, preset)?;

    #[cfg(target_os = "linux")]
    let res = linux::apply(&app, preset)?;

    crate::tray::update_icon(&app);
    Ok(res)
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::mpsc;

    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::NSString;
    use tauri::AppHandle;

    use super::{AppIconResult, IconId};

    fn ns_image_from_png(bytes: &[u8]) -> Option<Retained<AnyObject>> {
        let data_cls = AnyClass::get(c"NSData")?;
        let img_cls = AnyClass::get(c"NSImage")?;
        // SAFETY: `bytes` is valid for `bytes.len()` bytes; `dataWithBytes:length:`
        // copies the buffer into a new NSData object, and `initWithData:` decodes
        // a valid PNG into an owned NSImage.
        unsafe {
            let data: Option<Retained<AnyObject>> = msg_send![
                data_cls,
                dataWithBytes: bytes.as_ptr().cast::<c_void>(),
                length: bytes.len()
            ];
            let data = data?;
            let alloc: *mut AnyObject = msg_send![img_cls, alloc];
            if alloc.is_null() {
                return None;
            }
            let raw: *mut AnyObject = msg_send![alloc, initWithData: &*data];
            Retained::from_raw(raw)
        }
    }

    pub fn apply(app: &AppHandle, preset: IconId) -> Result<AppIconResult, String> {
        let png = preset.mac_png();
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let outcome = apply_on_main(png);
            let _ = tx.send(outcome);
        })
        .map_err(|e| e.to_string())?;
        rx.recv().map_err(|_| "Could not update the macOS app icon.".to_owned())?
    }

    fn apply_on_main(png: Option<&'static [u8]>) -> Result<AppIconResult, String> {
        let app_cls = AnyClass::get(c"NSApplication").ok_or("NSApplication unavailable")?;
        let ns_app: Retained<AnyObject> = unsafe { msg_send![app_cls, sharedApplication] };

        let image = match png {
            Some(bytes) => Some(ns_image_from_png(bytes).ok_or("Could not decode icon image.")?),
            None => None,
        };
        let img_ptr: *const AnyObject = image
            .as_deref()
            .map_or(ptr::null(), std::ptr::from_ref);

        // Live Dock and Cmd+Tab icon. Passing nil restores the bundle default.
        unsafe {
            let _: () = msg_send![&*ns_app, setApplicationIconImage: img_ptr];
        }

        // Persistent Finder / Dock / Spotlight custom icon on our own `.app` bundle.
        // Skipped when running unbundled (`tauri dev` bare binary) so we never
        // stamp a custom icon onto `target/debug/`.
        let bundle_path = AnyClass::get(c"NSBundle").and_then(|cls| unsafe {
            let main: Option<Retained<AnyObject>> = msg_send![cls, mainBundle];
            let path: Option<Retained<NSString>> = msg_send![&*main?, bundlePath];
            path
        });

        let Some(bundle_path) = bundle_path else {
            return Ok(AppIconResult {
                platform: "macos",
                persisted: false,
                note: Some("unbundled"),
            });
        };
        if !bundle_path.to_string().ends_with(".app") {
            return Ok(AppIconResult {
                platform: "macos",
                persisted: false,
                note: Some("unbundled"),
            });
        }

        let persisted = AnyClass::get(c"NSWorkspace").is_some_and(|cls| unsafe {
            let ws: Retained<AnyObject> = msg_send![cls, sharedWorkspace];
            let ok: Bool = msg_send![&*ws, setIcon: img_ptr, forFile: &*bundle_path, options: 0usize];
            ok.as_bool()
        });

        Ok(AppIconResult {
            platform: "macos",
            persisted,
            note: if persisted { None } else { Some("bundle_readonly") },
        })
    }
}

#[cfg(target_os = "windows")]
mod windows_icon {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    use tauri::{AppHandle, Manager};
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{
        IShellLinkW, SHChangeNotify, ShellLink, SHCNE_ASSOCCHANGED, SHCNF_IDLIST,
    };

    use super::{icon_image, same_exe_name, AppIconResult, IconId};

    fn wide_nul(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn collect_lnk_files(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
                {
                    out.push(path);
                }
            } else if depth > 0 && path.is_dir() {
                collect_lnk_files(&path, depth - 1, out);
            }
        }
    }

    fn shortcut_candidates() -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let base = PathBuf::from(appdata);
            collect_lnk_files(&base.join(r"Microsoft\Windows\Start Menu\Programs"), 2, &mut out);
            collect_lnk_files(
                &base.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
                0,
                &mut out,
            );
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            collect_lnk_files(&PathBuf::from(profile).join("Desktop"), 0, &mut out);
        }
        out
    }

    fn update_shortcut(lnk: &Path, exe_name: &str, icon_path: &Path) -> bool {
        // SAFETY: COM is initialized on this thread by the caller; all wide
        // string buffers stay alive for the duration of each Win32 call.
        unsafe {
            let Ok(link): Result<IShellLinkW, _> =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            else {
                return false;
            };
            let Ok(persist) = link.cast::<IPersistFile>() else {
                return false;
            };
            let lnk_w = wide_nul(lnk.as_os_str());
            if persist.Load(PCWSTR(lnk_w.as_ptr()), STGM_READWRITE).is_err() {
                return false;
            }
            let mut target_buf = vec![0u16; 1024];
            if link
                .GetPath(&mut target_buf, std::ptr::null_mut(), 0)
                .is_err()
            {
                return false;
            }
            let end = target_buf
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(target_buf.len());
            let target = String::from_utf16_lossy(&target_buf[..end]);
            if !same_exe_name(&target, exe_name) {
                return false;
            }
            let icon_w = wide_nul(icon_path.as_os_str());
            if link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0).is_err() {
                return false;
            }
            persist.Save(PCWSTR::null(), true).is_ok()
        }
    }

    pub fn apply(app: &AppHandle, preset: IconId) -> Result<AppIconResult, String> {
        // Update every open window (title bar, Alt-Tab, active taskbar button).
        if let Some(img) = icon_image(app, preset) {
            for win in app.webview_windows().values() {
                let _ = win.set_icon(img.clone());
            }
        }

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_name = exe
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("privacynotes.exe")
            .to_owned();

        let icon_path = match preset.win_ico() {
            Some(ico_bytes) => {
                let dir = app
                    .path()
                    .app_local_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("icons");
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let file = dir.join(format!("{}.ico", preset.slug()));
                std::fs::write(&file, ico_bytes).map_err(|e| e.to_string())?;
                file
            }
            None => exe.clone(),
        };

        // Update matching Start Menu, Desktop, and pinned Taskbar `.lnk` files.
        let mut updated = 0usize;
        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let should_uninit = hr.is_ok();
            for lnk in shortcut_candidates() {
                if update_shortcut(&lnk, &exe_name, &icon_path) {
                    updated += 1;
                }
            }
            if updated > 0 {
                SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
            }
            if should_uninit {
                CoUninitialize();
            }
        }

        Ok(AppIconResult {
            platform: "windows",
            persisted: updated > 0,
            note: Some(if updated > 0 {
                "windows_pinned"
            } else {
                "no_shortcuts"
            }),
        })
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use tauri::{AppHandle, Manager};

    use super::{
        desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
        has_icon_marker, icon_image, replace_desktop_icon_only, write_bytes_if_changed_atomic,
        AppIconResult, IconId, DESKTOP_ICON_MARKER,
    };

    const SYSTEM_DESKTOP: &str = "/usr/share/applications/PrivacyNotes.desktop";
    const DESKTOP_ID: &str = "PrivacyNotes.desktop";
    const MARKDOWN_DESKTOP_ID: &str = "privacynotes-markdown.desktop";
    const DEFAULT_TILE_PNG: &[u8] = include_bytes!("../icons/128x128@2x.png");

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
    /// manager icon lookup (#1011).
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

    pub fn apply(app: &AppHandle, preset: IconId) -> Result<AppIconResult, String> {
        if let Some(img) = icon_image(app, preset) {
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

        match preset.tile_png() {
            Some(png_bytes) => {
                let (icon_path, changed) = write_icon_png(&data_dir, preset.slug(), png_bytes)?;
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
        // icon (#1011).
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
}

/// Marker line placed at the top of a `.desktop` override we created so
/// restoring `Default` knows it is safe to remove our override over `/usr/share`.
#[cfg(any(target_os = "linux", test))]
const DESKTOP_ICON_MARKER: &str = "# Managed by PrivacyNotes app icon";

#[cfg(any(target_os = "linux", test))]
fn has_icon_marker(text: &str) -> bool {
    text.lines().any(|l| l.trim() == DESKTOP_ICON_MARKER)
}

/// Replace `Icon=` inside `[Desktop Entry]` (or append it if missing). When
/// `add_marker` is true, also ensure `DESKTOP_ICON_MARKER` is on line 1 so
/// restoring `Default` knows it is safe to remove our override over `/usr/share`.
#[cfg(any(target_os = "linux", test))]
fn rewrite_desktop_key(source: &str, key: &str, value: &str, add_marker: bool) -> String {
    let prefix = format!("{key}=");
    let mut out = Vec::new();
    let mut seen_marker = false;
    let mut in_entry = false;
    let mut replaced = false;

    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed == DESKTOP_ICON_MARKER {
            seen_marker = true;
            out.push(line.to_owned());
            continue;
        }
        if trimmed.starts_with('[') {
            if in_entry && !replaced {
                out.push(format!("{prefix}{value}"));
                replaced = true;
            }
            in_entry = trimmed == "[Desktop Entry]";
            out.push(line.to_owned());
            continue;
        }
        if in_entry && trimmed.starts_with(&prefix) {
            out.push(format!("{prefix}{value}"));
            replaced = true;
            continue;
        }
        out.push(line.to_owned());
    }
    if in_entry && !replaced {
        out.push(format!("{prefix}{value}"));
    }
    if add_marker && !seen_marker {
        out.insert(0, DESKTOP_ICON_MARKER.to_owned());
    }
    let mut body = out.join("\n");
    body.push('\n');
    body
}

/// Replace `Icon=` inside `[Desktop Entry]` (or append it if missing) and mark
/// the file as managed by PrivacyNotes app icon.
#[cfg(any(target_os = "linux", test))]
fn desktop_entry_with_icon(source: &str, icon_value: &str) -> String {
    rewrite_desktop_key(source, "Icon", icon_value, true)
}

/// Replace `Icon=` inside `[Desktop Entry]` without adding our marker line
/// (used for third-party launcher entries such as Gear Lever / AppImageLauncher).
#[cfg(any(target_os = "linux", test))]
fn replace_desktop_icon_only(source: &str, icon_value: &str) -> String {
    rewrite_desktop_key(source, "Icon", icon_value, false)
}

/// Replace `Exec=` inside `[Desktop Entry]` on an already-managed entry so an
/// AppImage move or update does not leave a stale path behind.
#[cfg(any(target_os = "linux", test))]
fn desktop_entry_with_exec(source: &str, exec_line: &str) -> String {
    rewrite_desktop_key(source, "Exec", exec_line, false)
}

/// Tokenize a Desktop Entry `Exec=` value (double quotes, single quotes from
/// Python's `shlex.quote` as used by Gear Lever, backslash escapes, and `%%`).
#[cfg(any(target_os = "linux", test))]
fn split_exec_tokens(exec_value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = exec_value.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_whitespace() {
            chars.next();
            continue;
        }
        let mut tok = String::new();
        while let Some(&ch) = chars.peek() {
            if ch.is_ascii_whitespace() {
                break;
            }
            match ch {
                '"' => {
                    chars.next();
                    while let Some(inner) = chars.next() {
                        match inner {
                            '\\' => {
                                if let Some(esc) = chars.next() {
                                    tok.push(esc);
                                }
                            }
                            '"' => break,
                            _ => tok.push(inner),
                        }
                    }
                }
                '\'' => {
                    chars.next();
                    for inner in chars.by_ref() {
                        if inner == '\'' {
                            break;
                        }
                        tok.push(inner);
                    }
                }
                '\\' => {
                    chars.next();
                    if let Some(esc) = chars.next() {
                        tok.push(esc);
                    }
                }
                _ => {
                    chars.next();
                    tok.push(ch);
                }
            }
        }
        if !tok.is_empty() {
            tokens.push(tok.replace("%%", "%"));
        }
    }
    tokens
}

#[cfg(any(target_os = "linux", test))]
fn is_env_assignment(token: &str) -> bool {
    let Some((name, _)) = token.split_once('=') else {
        return false;
    };
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Extract the executable path from a Desktop Entry `Exec=` value, unwrapping
/// any leading `env [FLAGS] [VAR=VAL ...]`, single/double quotes (Gear Lever),
/// and `\\` / `\"` / `%%` escapes.
#[cfg(any(target_os = "linux", test))]
fn parse_exec_executable(exec_value: &str) -> Option<String> {
    let tokens = split_exec_tokens(exec_value);
    let mut iter = tokens.into_iter().peekable();
    let first = iter.peek()?.as_str();
    if first == "env" || first.ends_with("/env") {
        iter.next();
        while let Some(tok) = iter.peek() {
            if tok == "--" {
                iter.next();
                break;
            }
            if tok == "-u" || tok == "--unset" || tok == "-C" || tok == "--chdir" {
                iter.next();
                let _ = iter.next();
                continue;
            }
            if tok.starts_with('-') || is_env_assignment(tok) {
                iter.next();
                continue;
            }
            break;
        }
    } else {
        while iter.peek().is_some_and(|t| is_env_assignment(t)) {
            iter.next();
        }
    }
    iter.next()
}

#[cfg(any(target_os = "linux", test))]
fn path_matches_appimage(candidate: &str, appimage_path: &str) -> bool {
    if candidate == appimage_path {
        return true;
    }
    match (
        std::fs::canonicalize(candidate),
        std::fs::canonicalize(appimage_path),
    ) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// True when a visible `.desktop` file's `[Desktop Entry]` `TryExec=` or `Exec=`
/// points at `appimage_path`. Skips `NoDisplay=true` entries (like
/// `privacynotes-handler.desktop`).
#[cfg(any(target_os = "linux", test))]
fn desktop_targets_appimage(source: &str, appimage_path: &str) -> bool {
    let mut in_entry = false;
    let mut exec_bin: Option<String> = None;
    let mut try_exec: Option<String> = None;
    let mut no_display = false;
    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_entry = trimmed == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        if let Some(val) = trimmed.strip_prefix("NoDisplay=") {
            if val.trim().eq_ignore_ascii_case("true") {
                no_display = true;
            }
        } else if let Some(val) = trimmed.strip_prefix("Exec=") {
            exec_bin = parse_exec_executable(val);
        } else if let Some(val) = trimmed.strip_prefix("TryExec=") {
            let t = val.trim();
            if !t.is_empty() {
                try_exec = Some(t.to_owned());
            }
        }
    }
    if no_display {
        return false;
    }
    try_exec
        .as_deref()
        .is_some_and(|p| path_matches_appimage(p, appimage_path))
        || exec_bin
            .as_deref()
            .is_some_and(|p| path_matches_appimage(p, appimage_path))
}

/// Case-insensitive filename match so Windows shortcut updates only ever touch
/// `.lnk` files targeting our own executable.
#[cfg(any(target_os = "windows", test))]
fn same_exe_name(target_path: &str, expected_exe_name: &str) -> bool {
    let target_name = target_path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("");
    !target_name.is_empty() && target_name.eq_ignore_ascii_case(expected_exe_name)
}

#[cfg(test)]
mod tests {
    use super::{
        desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
        has_icon_marker, parse_exec_executable, replace_desktop_icon_only, same_exe_name,
        write_bytes_if_changed_atomic, IconId, DESKTOP_ICON_MARKER,
    };
    use tauri::image::Image;

    const ALL_SLUGS: [&str; 10] = [
        "default",
        "dark",
        "tinted",
        "liquid",
        "note-boy",
        "plain-page",
        "calculator",
        "journal",
        "archive",
        "minimal-fold",
    ];

    #[test]
    fn parses_exact_allowlist_and_refuses_unknown_or_paths() {
        for slug in ALL_SLUGS {
            let id = IconId::parse(slug).expect(slug);
            assert_eq!(id.slug(), slug);
        }
        for bad in ["", "DEFAULT", "../icon", "/etc/passwd", "plain-page.png", "custom"] {
            assert!(IconId::parse(bad).is_none(), "{bad} should be rejected");
        }
    }

    #[test]
    fn every_non_default_tile_png_decodes_cleanly() {
        for slug in ALL_SLUGS {
            let id = IconId::parse(slug).unwrap();
            match id {
                IconId::Default => assert!(id.tile_png().is_none()),
                other => {
                    let bytes = other.tile_png().expect(slug);
                    let img = Image::from_bytes(bytes).expect(slug);
                    assert_eq!(img.width(), 256, "{slug}");
                    assert_eq!(img.height(), 256, "{slug}");
                }
            }
        }
    }

    #[test]
    fn rewrites_linux_desktop_icon_without_touching_other_sections() {
        let src = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=privacynotes %F\nIcon=privacynotes\nStartupWMClass=privacynotes\n\n[Desktop Action New]\nIcon=other\n";
        let updated = desktop_entry_with_icon(src, "/home/u/.local/share/icons/calc.png");
        assert!(has_icon_marker(&updated));
        assert!(updated.contains("Icon=/home/u/.local/share/icons/calc.png\n"));
        // Action section icon must stay untouched.
        assert!(updated.contains("[Desktop Action New]\nIcon=other\n"));
        assert_eq!(updated.matches(DESKTOP_ICON_MARKER).count(), 1);
    }

    #[test]
    fn inserts_icon_line_when_desktop_entry_had_none() {
        let src = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\n";
        let updated = desktop_entry_with_icon(src, "/tmp/a.png");
        assert!(updated.contains("Icon=/tmp/a.png\n"));
    }

    #[test]
    fn windows_shortcut_matcher_only_matches_our_exe() {
        assert!(same_exe_name(
            r"C:\Users\alice\AppData\Local\PrivacyNotes\privacynotes.exe",
            "privacynotes.exe",
        ));
        assert!(same_exe_name(
            r"C:\Users\alice\pn\PrivacyNotes.EXE",
            "privacynotes.exe",
        ));
        assert!(!same_exe_name(r"C:\Windows\System32\calc.exe", "privacynotes.exe"));
        assert!(!same_exe_name("", "privacynotes.exe"));
    }

    #[test]
    fn atomic_write_skips_when_unchanged_and_cleans_up_temp() {
        let dir = std::env::temp_dir().join(format!("pn-icon-atomic-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("PrivacyNotes.desktop");
        assert!(write_bytes_if_changed_atomic(&file, b"hello").unwrap());
        assert!(!write_bytes_if_changed_atomic(&file, b"hello").unwrap());
        assert!(write_bytes_if_changed_atomic(&file, b"world").unwrap());
        assert_eq!(std::fs::read(&file).unwrap(), b"world");
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["PrivacyNotes.desktop"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn matches_third_party_appimage_launchers_and_skips_nodisplay_handlers() {
        let appimage = "/home/u/AppImages/PrivacyNotes 0.864.AppImage";
        let gear_lever = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=\"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" %U\nIcon=/home/u/AppImages/.icons/privacynotes.png\nStartupWMClass=privacynotes\n";
        assert!(desktop_targets_appimage(gear_lever, appimage));

        let unquoted = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=/home/u/AppImages/privacynotes.appimage %U\n";
        assert!(desktop_targets_appimage(unquoted, "/home/u/AppImages/privacynotes.appimage"));

        let escaped_pct = "[Desktop Entry]\nType=Application\nExec=\"/home/u/PrivacyNotes%%20arm64.AppImage\" %F\n";
        assert_eq!(
            parse_exec_executable("\"/home/u/PrivacyNotes%%20arm64.AppImage\" %F").as_deref(),
            Some("/home/u/PrivacyNotes%20arm64.AppImage")
        );
        assert!(desktop_targets_appimage(escaped_pct, "/home/u/PrivacyNotes%20arm64.AppImage"));

        // Gear Lever with env vars and Python shlex single-quoted path.
        let gear_lever_env = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=env DESKTOPINTEGRATION=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 '/home/u/AppImages/PrivacyNotes 0.864.AppImage' %F\nIcon=/home/u/AppImages/.icons/privacynotes.png\n";
        assert!(desktop_targets_appimage(gear_lever_env, appimage));

        let usr_env_flags = "[Desktop Entry]\nType=Application\nExec=/usr/bin/env -u FOO BAR=1 \"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" --flag\n";
        assert!(desktop_targets_appimage(usr_env_flags, appimage));

        // TryExec match even when Exec uses an external wrapper.
        let try_exec = "[Desktop Entry]\nType=Application\nTryExec=/home/u/AppImages/PrivacyNotes 0.864.AppImage\nExec=/usr/bin/gamemoderun /home/u/AppImages/PrivacyNotes\\ 0.864.AppImage\n";
        assert!(desktop_targets_appimage(try_exec, appimage));

        // Scheme handler has NoDisplay=true and must not be treated as a launcher.
        let handler = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nNoDisplay=true\nExec=\"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" %u\n";
        assert!(!desktop_targets_appimage(handler, appimage));

        // Replacing Icon= on a third-party entry keeps it unmarked.
        let updated = replace_desktop_icon_only(gear_lever, "/home/u/.local/share/icons/calc.png");
        assert!(!has_icon_marker(&updated));
        assert!(updated.contains("Icon=/home/u/.local/share/icons/calc.png\n"));

        // Updating Exec= on a managed entry preserves the marker and Icon=.
        let managed = desktop_entry_with_icon(unquoted, "/tmp/calc.png");
        let moved = desktop_entry_with_exec(&managed, "\"/home/u/new.AppImage\" %F");
        assert!(has_icon_marker(&moved));
        assert!(moved.contains("Exec=\"/home/u/new.AppImage\" %F\n"));
        assert!(moved.contains("Icon=/tmp/calc.png\n"));
    }
}
