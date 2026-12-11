//! Alternative app icons (Settings > System, GitHub #977, #1154).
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
//!   - **iOS**: `UIApplication.shared.setAlternateIconName(_:completionHandler:)`
//!     switches among pre-bundled `AppIcon-<slug>.appiconset` assets declared in
//!     `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES`. `get_app_icon` reads
//!     `UIApplication.shared.alternateIconName` directly.
//!   - **Android**: handled directly in `MainActivity.kt` (`window.__pnAppIcon`)
//!     via `<activity-alias>` switching.
//!
//! Bundled presets use a fixed allowlist; desktop shipped theme icons
//! (`theme:<12char>`) accept base64 PNGs rendered from the web bundle's own SVGs,
//! decode and check exact dimensions, re-encode clean RGBA PNGs with zero
//! ancillary chunks, and write only to fixed managed paths. Only the `main`
//! window may invoke the commands.

#[cfg(any(desktop, test))]
mod codec;
#[cfg(any(target_os = "linux", test))]
mod desktop_entry;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows_icon;

#[cfg(any(desktop, test))]
use std::path::{Path, PathBuf};
#[cfg(any(desktop, test))]
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::image::Image;
use tauri::{AppHandle, WebviewWindow};
#[cfg(any(desktop, test))]
use tauri::{Manager, Runtime};
#[cfg(target_os = "windows")]
use self::codec::build_windows_ico_from_tile_png;
#[cfg(desktop)]
use self::codec::{decode_and_reencode_png, validate_and_reencode_png_bytes};

/// Preset IDs shared with `packages/web/src/appIcon.ts` and
/// `packages/desktop/scripts/make-alt-icons.py`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum IconId {
    Default = 0,
    BrandBlue = 1,
    Dark = 2,
    Tinted = 3,
    Liquid = 4,
    NoteBoy = 5,
    PlainPage = 6,
    MinimalFold = 7,
    Journal = 8,
    Weather = 9,
    Utilities = 10,
    Camera = 11,
}

impl IconId {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "default" => Some(Self::Default),
            "brand-blue" => Some(Self::BrandBlue),
            "dark" => Some(Self::Dark),
            "tinted" => Some(Self::Tinted),
            "liquid" => Some(Self::Liquid),
            "note-boy" => Some(Self::NoteBoy),
            "plain-page" => Some(Self::PlainPage),
            "minimal-fold" => Some(Self::MinimalFold),
            "journal" => Some(Self::Journal),
            "weather" => Some(Self::Weather),
            "utilities" => Some(Self::Utilities),
            "camera" => Some(Self::Camera),
            _ => None,
        }
    }

    pub fn slug(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::BrandBlue => "brand-blue",
            Self::Dark => "dark",
            Self::Tinted => "tinted",
            Self::Liquid => "liquid",
            Self::NoteBoy => "note-boy",
            Self::PlainPage => "plain-page",
            Self::MinimalFold => "minimal-fold",
            Self::Journal => "journal",
            Self::Weather => "weather",
            Self::Utilities => "utilities",
            Self::Camera => "camera",
        }
    }

    /// Alternate app icon asset name in `gen/apple/Assets.xcassets` for iOS
    /// `UIApplication.setAlternateIconName(_:)`. `None` restores `AppIcon`.
    #[cfg(any(target_os = "ios", test))]
    pub fn ios_asset_name(self) -> Option<&'static str> {
        match self {
            Self::Default => None,
            Self::BrandBlue => Some("AppIcon-brand-blue"),
            Self::Dark => Some("AppIcon-dark"),
            Self::Tinted => Some("AppIcon-tinted"),
            Self::Liquid => Some("AppIcon-liquid"),
            Self::NoteBoy => Some("AppIcon-note-boy"),
            Self::PlainPage => Some("AppIcon-plain-page"),
            Self::MinimalFold => Some("AppIcon-minimal-fold"),
            Self::Journal => Some("AppIcon-journal"),
            Self::Weather => Some("AppIcon-weather"),
            Self::Utilities => Some("AppIcon-utilities"),
            Self::Camera => Some("AppIcon-camera"),
        }
    }

    /// Map `UIApplication.shared.alternateIconName` back to its preset ID.
    #[cfg(any(target_os = "ios", test))]
    pub fn from_ios_asset_name(name: &str) -> Option<Self> {
        let slug = name.strip_prefix("AppIcon-")?;
        Self::parse(slug).filter(|id| *id != Self::Default)
    }

    /// 256x256 rounded tile PNG bytes for tray icons, Windows/Linux windows,
    /// and Linux `.desktop` icons. None for `Default` and `BrandBlue` (both
    /// use the bundle's built-in Brand Blue icon on non-macOS surfaces).
    #[cfg(desktop)]
    fn tile_png(self) -> Option<&'static [u8]> {
        match self {
            Self::Default | Self::BrandBlue => None,
            Self::Dark => Some(include_bytes!("../icons/alt/tile/dark.png")),
            Self::Tinted => Some(include_bytes!("../icons/alt/tile/tinted.png")),
            Self::Liquid => Some(include_bytes!("../icons/alt/tile/liquid.png")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/tile/note-boy.png")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/tile/plain-page.png")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/tile/minimal-fold.png")),
            Self::Journal => Some(include_bytes!("../icons/alt/tile/journal.png")),
            Self::Weather => Some(include_bytes!("../icons/alt/tile/weather.png")),
            Self::Utilities => Some(include_bytes!("../icons/alt/tile/utilities.png")),
            Self::Camera => Some(include_bytes!("../icons/alt/tile/camera.png")),
        }
    }

    /// 512x512 macOS squircle PNG bytes (Apple 824px grid + soft shadow).
    /// None for `Default` so macOS renders the bundle's adaptive `Assets.car`;
    /// `BrandBlue` supplies the explicit Brand Blue squircle so it stays blue
    /// even when macOS Dark/Tinted/Clear icons are active.
    #[cfg(target_os = "macos")]
    fn mac_png(self) -> Option<&'static [u8]> {
        match self {
            Self::Default => None,
            Self::BrandBlue => Some(include_bytes!("../icons/alt/mac/brand-blue.png")),
            Self::Dark => Some(include_bytes!("../icons/alt/mac/dark.png")),
            Self::Tinted => Some(include_bytes!("../icons/alt/mac/tinted.png")),
            Self::Liquid => Some(include_bytes!("../icons/alt/mac/liquid.png")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/mac/note-boy.png")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/mac/plain-page.png")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/mac/minimal-fold.png")),
            Self::Journal => Some(include_bytes!("../icons/alt/mac/journal.png")),
            Self::Weather => Some(include_bytes!("../icons/alt/mac/weather.png")),
            Self::Utilities => Some(include_bytes!("../icons/alt/mac/utilities.png")),
            Self::Camera => Some(include_bytes!("../icons/alt/mac/camera.png")),
        }
    }

    /// Multi-resolution Windows ICO bytes for Start Menu / Desktop shortcuts.
    #[cfg(target_os = "windows")]
    fn win_ico(self) -> Option<&'static [u8]> {
        match self {
            Self::Default | Self::BrandBlue => None,
            Self::Dark => Some(include_bytes!("../icons/alt/win/dark.ico")),
            Self::Tinted => Some(include_bytes!("../icons/alt/win/tinted.ico")),
            Self::Liquid => Some(include_bytes!("../icons/alt/win/liquid.ico")),
            Self::NoteBoy => Some(include_bytes!("../icons/alt/win/note-boy.ico")),
            Self::PlainPage => Some(include_bytes!("../icons/alt/win/plain-page.ico")),
            Self::MinimalFold => Some(include_bytes!("../icons/alt/win/minimal-fold.ico")),
            Self::Journal => Some(include_bytes!("../icons/alt/win/journal.ico")),
            Self::Weather => Some(include_bytes!("../icons/alt/win/weather.ico")),
            Self::Utilities => Some(include_bytes!("../icons/alt/win/utilities.ico")),
            Self::Camera => Some(include_bytes!("../icons/alt/win/camera.ico")),
        }
    }
}

/// Strict parser for shipped theme icon IDs (`theme:<12 lowercase ASCII alnum>`).
/// Matches the permanent 12-char IDs in `communityThemes.ts` / `teamThemes.ts`,
/// preventing path separators, dots, or arbitrary filenames from reaching disk.
fn parse_theme_icon_id(raw: &str) -> Option<&str> {
    let slug = raw.strip_prefix("theme:")?;
    if slug.len() == 12
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        Some(slug)
    } else {
        None
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum IconSelection {
    Preset(IconId),
    Theme(String),
}

impl IconSelection {
    fn parse(raw: &str) -> Option<Self> {
        if let Some(preset) = IconId::parse(raw) {
            return Some(Self::Preset(preset));
        }
        parse_theme_icon_id(raw).map(|slug| Self::Theme(slug.to_owned()))
    }

    #[cfg(any(desktop, test))]
    fn persisted_value(&self) -> String {
        match self {
            Self::Preset(id) => id.slug().to_owned(),
            Self::Theme(slug) => format!("theme:{slug}"),
        }
    }
}

#[cfg(any(desktop, test))]
enum ActiveIcon {
    Preset(IconId),
    ThemePng(Vec<u8>),
}

#[cfg(any(desktop, test))]
static CURRENT: Mutex<ActiveIcon> = Mutex::new(ActiveIcon::Preset(IconId::Default));

#[cfg(any(desktop, test))]
const MAX_TILE_PNG_BYTES: usize = 512 * 1024;
#[cfg(target_os = "macos")]
const MAX_MAC_PNG_BYTES: usize = 1024 * 1024;
#[cfg(any(desktop, test))]
const MISSING_CACHE_ERR: &str = "missing_cache";

/// Outcome of applying an icon preset, used by Settings > System to show an
/// honest platform note when the closed/pinned icon could not update in place.
#[derive(serde::Serialize)]
pub struct AppIconResult {
    pub platform: &'static str,
    pub persisted: bool,
    pub note: Option<&'static str>,
}

/// Decoded icon for `tray.rs` and Windows/Linux window icons.
#[cfg(desktop)]
pub fn current_tray_icon<R: Runtime>(app: &AppHandle<R>) -> Option<Image<'static>> {
    let guard = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
    match &*guard {
        ActiveIcon::Preset(id) => icon_image(app, *id),
        ActiveIcon::ThemePng(bytes) => Image::from_bytes(bytes).ok().map(Image::to_owned),
    }
}

#[cfg(desktop)]
fn icon_image<R: Runtime>(app: &AppHandle<R>, id: IconId) -> Option<Image<'static>> {
    match id.tile_png() {
        Some(bytes) => Image::from_bytes(bytes).ok().map(Image::to_owned),
        None => app.default_window_icon().cloned().map(Image::to_owned),
    }
}

#[cfg(any(desktop, test))]
const PERSISTED_ICON_FILE: &str = "app-icon";

#[cfg(any(desktop, test))]
fn persisted_icon_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|d| d.join(PERSISTED_ICON_FILE))
}

#[cfg(any(desktop, test))]
fn icons_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|d| d.join("icons"))
}

#[cfg(any(desktop, test))]
fn theme_tile_cache_path(dir: &Path, slug: &str) -> PathBuf {
    dir.join(format!("theme-{slug}.png"))
}

#[cfg(target_os = "macos")]
fn theme_mac_cache_path(dir: &Path, slug: &str) -> PathBuf {
    dir.join(format!("theme-{slug}-mac.png"))
}

/// Remove cached `theme-*` icon files for previously chosen themes so browsing
/// dozens of themes does not accumulate unused files on disk.
#[cfg(any(desktop, test))]
fn prune_stale_theme_icons(dir: &Path, keep_slug: Option<&str>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let keep_prefix = keep_slug.map(|s| format!("theme-{s}"));
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if !name_str.starts_with("theme-") {
            continue;
        }
        let keep = keep_prefix.as_deref().is_some_and(|p| {
            name_str == format!("{p}.png")
                || name_str == format!("{p}-mac.png")
                || name_str == format!("{p}.ico")
        });
        if !keep {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Write `bytes` to `path` only when missing or different, using a sibling temp
/// file + rename so concurrent readers (like KWin / Plasma loading an icon PNG
/// or `kbuildsycoca6` parsing a `.desktop` file on launch) never observe a
/// truncated 0-byte file (#1011). Returns `Ok(true)` iff the file changed.
#[cfg(any(desktop, test))]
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

#[cfg(any(desktop, test))]
fn save_persisted_selection<R: Runtime>(app: &AppHandle<R>, selection: &IconSelection) {
    let Some(path) = persisted_icon_path(app) else {
        return;
    };
    if matches!(selection, IconSelection::Preset(IconId::Default)) {
        let _ = std::fs::remove_file(path);
    } else {
        let value = selection.persisted_value();
        let _ = write_bytes_if_changed_atomic(&path, value.as_bytes());
    }
}

/// Apply the last chosen custom icon before the main window is shown so X11 /
/// XWayland and the tray start with the custom icon immediately instead of
/// racing with the frontend's async `startAppIcon()` call (#1011).
#[cfg(desktop)]
pub fn restore_window_icon<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let Some(path) = persisted_icon_path(app) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Some(selection) = IconSelection::parse(raw.trim()) else {
        return;
    };
    match selection {
        IconSelection::Preset(IconId::Default) => {}
        IconSelection::Preset(preset) => {
            *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = ActiveIcon::Preset(preset);
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            if let Some(img) = icon_image(app, preset) {
                let _ = window.set_icon(img);
            }
            #[cfg(not(any(target_os = "linux", target_os = "windows")))]
            let _ = window;
        }
        IconSelection::Theme(slug) => {
            let Some(cache_dir) = icons_cache_dir(app) else {
                return;
            };
            let Ok(bytes) = std::fs::read(theme_tile_cache_path(&cache_dir, &slug)) else {
                return;
            };
            let Ok(img) = Image::from_bytes(&bytes) else {
                return;
            };
            if img.width() != 256 || img.height() != 256 {
                return;
            }
            let owned = img.to_owned();
            *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = ActiveIcon::ThemePng(bytes);
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                let _ = window.set_icon(owned);
            }
            #[cfg(not(any(target_os = "linux", target_os = "windows")))]
            let _ = (window, owned);
        }
    }
}

/// Read the OS-level active app icon preset slug. On iOS this queries
/// `UIApplication.shared.alternateIconName` so the picker stays synced with
/// UIKit even after local storage is cleared. Restricted to `main`.
#[tauri::command(async)]
pub fn get_app_icon(app: AppHandle, window: WebviewWindow) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Only the main window may read the app icon.".to_owned());
    }
    #[cfg(target_os = "ios")]
    {
        ios::current(&app)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Ok(IconId::Default.slug().to_owned())
    }
}

/// Apply one bundled app icon preset or (desktop only) shipped theme icon
/// (`theme:<12char>`) to the running app, tray, and OS launcher metadata.
/// Restricted to `main`.
#[tauri::command(async)]
pub fn set_app_icon(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    tile_png: Option<String>,
    mac_png: Option<String>,
) -> Result<AppIconResult, String> {
    if window.label() != "main" {
        return Err("Only the main window may change the app icon.".to_owned());
    }
    let selection =
        IconSelection::parse(&id).ok_or_else(|| "Unknown app icon preset.".to_owned())?;

    #[cfg(target_os = "ios")]
    {
        let _ = (tile_png, mac_png);
        match selection {
            IconSelection::Preset(preset) => ios::apply(&app, preset.ios_asset_name()),
            IconSelection::Theme(_) => Err("Theme icons are only available on desktop.".to_owned()),
        }
    }

    #[cfg(target_os = "android")]
    {
        let _ = (app, selection, tile_png, mac_png);
        Err("Android app icons switch through MainActivity.".to_owned())
    }

    #[cfg(desktop)]
    match &selection {
        IconSelection::Preset(preset) => {
            let preset = *preset;
            #[cfg(target_os = "macos")]
            let res = macos::apply(&app, preset.mac_png().map(|b| b.to_vec()))?;

            #[cfg(target_os = "windows")]
            let res = windows_icon::apply(
                &app,
                preset.slug(),
                icon_image(&app, preset),
                preset.win_ico().map(|b| b.to_vec()),
            )?;

            #[cfg(target_os = "linux")]
            let res = linux::apply(
                &app,
                preset.slug(),
                icon_image(&app, preset),
                preset.tile_png(),
            )?;

            *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = ActiveIcon::Preset(preset);
            save_persisted_selection(&app, &selection);
            if let Some(dir) = icons_cache_dir(&app) {
                prune_stale_theme_icons(&dir, None);
            }
            crate::tray::update_icon(&app);
            Ok(res)
        }
        IconSelection::Theme(slug) => {
            let cache_dir = icons_cache_dir(&app)
                .ok_or_else(|| "No local data directory available.".to_owned())?;
            let tile_path = theme_tile_cache_path(&cache_dir, slug);
            let tile_bytes = match tile_png {
                Some(b64) => {
                    let clean = decode_and_reencode_png(&b64, 256, MAX_TILE_PNG_BYTES)?;
                    write_bytes_if_changed_atomic(&tile_path, &clean)
                        .map_err(|e| e.to_string())?;
                    clean
                }
                None => {
                    let cached = std::fs::read(&tile_path)
                        .map_err(|_| MISSING_CACHE_ERR.to_owned())?;
                    validate_and_reencode_png_bytes(&cached, 256)
                        .map_err(|_| MISSING_CACHE_ERR.to_owned())?
                }
            };

            #[cfg(not(target_os = "macos"))]
            let _ = mac_png;

            #[cfg(target_os = "macos")]
            let res = {
                let mac_path = theme_mac_cache_path(&cache_dir, slug);
                let mac_bytes = match mac_png {
                    Some(b64) => {
                        let clean = decode_and_reencode_png(&b64, 512, MAX_MAC_PNG_BYTES)?;
                        write_bytes_if_changed_atomic(&mac_path, &clean)
                            .map_err(|e| e.to_string())?;
                        clean
                    }
                    None => {
                        let cached = std::fs::read(&mac_path)
                            .map_err(|_| MISSING_CACHE_ERR.to_owned())?;
                        validate_and_reencode_png_bytes(&cached, 512)
                            .map_err(|_| MISSING_CACHE_ERR.to_owned())?
                    }
                };
                macos::apply(&app, Some(mac_bytes))?
            };

            #[cfg(target_os = "windows")]
            let res = {
                let img = Image::from_bytes(&tile_bytes).ok().map(Image::to_owned);
                let ico_bytes = build_windows_ico_from_tile_png(&tile_bytes)?;
                let file_slug = format!("theme-{slug}");
                windows_icon::apply(&app, &file_slug, img, Some(ico_bytes))?
            };

            #[cfg(target_os = "linux")]
            let res = {
                let img = Image::from_bytes(&tile_bytes).ok().map(Image::to_owned);
                let file_slug = format!("theme-{slug}");
                linux::apply(&app, &file_slug, img, Some(tile_bytes.as_slice()))?
            };

            *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = ActiveIcon::ThemePng(tile_bytes);
            save_persisted_selection(&app, &selection);
            prune_stale_theme_icons(&cache_dir, Some(slug));
            crate::tray::update_icon(&app);
            Ok(res)
        }
    }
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
mod tests;
