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
use base64::Engine as _;
#[cfg(any(desktop, test))]
use std::path::{Path, PathBuf};
#[cfg(any(desktop, test))]
use std::sync::Mutex;
#[cfg(any(desktop, test))]
use tauri::image::Image;
use tauri::{AppHandle, WebviewWindow};
#[cfg(any(desktop, test))]
use tauri::{Manager, Runtime};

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
#[cfg(any(target_os = "macos", test))]
const MAX_MAC_PNG_BYTES: usize = 1024 * 1024;
#[cfg(any(desktop, test))]
const MISSING_CACHE_ERR: &str = "missing_cache";

#[cfg(any(desktop, test))]
fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Invalid icon dimensions.".to_owned())?;
    if rgba.len() != expected {
        return Err("Invalid icon pixel buffer.".to_owned());
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| "Could not encode icon image.".to_owned())?;
        writer
            .write_image_data(rgba)
            .map_err(|_| "Could not encode icon image.".to_owned())?;
    }
    Ok(out)
}

#[cfg(any(desktop, test))]
fn validate_and_reencode_png_bytes(raw: &[u8], expected_side: u32) -> Result<Vec<u8>, String> {
    let img = Image::from_bytes(raw).map_err(|_| "Invalid icon image.".to_owned())?;
    if img.width() != expected_side || img.height() != expected_side {
        return Err("Icon image has unexpected dimensions.".to_owned());
    }
    encode_rgba_png(img.rgba(), expected_side, expected_side)
}

#[cfg(any(desktop, test))]
fn decode_and_reencode_png(
    b64: &str,
    expected_side: u32,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let b64_cap = max_bytes / 3 * 4 + 16;
    if b64.len() > b64_cap {
        return Err("Icon image is too large.".to_owned());
    }
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|_| "Invalid icon image encoding.".to_owned())?;
    if raw.len() > max_bytes {
        return Err("Icon image is too large.".to_owned());
    }
    validate_and_reencode_png_bytes(&raw, expected_side)
}

/// Box-filter downsample a square RGBA image (`src_side` >= `dst_side`) for
/// multi-size Windows ICO generation.
#[cfg(any(target_os = "windows", test))]
fn downsample_rgba_square(src: &[u8], src_side: u32, dst_side: u32) -> Vec<u8> {
    if src_side == dst_side {
        return src.to_vec();
    }
    let s = src_side as usize;
    let d = dst_side as usize;
    let mut out = vec![0u8; d * d * 4];
    for dy in 0..d {
        let y0 = dy * s / d;
        let y1 = ((dy + 1) * s / d).max(y0 + 1).min(s);
        for dx in 0..d {
            let x0 = dx * s / d;
            let x1 = ((dx + 1) * s / d).max(x0 + 1).min(s);
            let mut r = 0u64;
            let mut g = 0u64;
            let mut b = 0u64;
            let mut a = 0u64;
            let mut count = 0u64;
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = (sy * s + sx) * 4;
                    let alpha = u64::from(src[i + 3]);
                    // Premultiplied average prevents dark fringes around transparent corners.
                    r += u64::from(src[i]) * alpha;
                    g += u64::from(src[i + 1]) * alpha;
                    b += u64::from(src[i + 2]) * alpha;
                    a += alpha;
                    count += 1;
                }
            }
            let o = (dy * d + dx) * 4;
            let avg_a = (a + count / 2) / count;
            out[o + 3] = avg_a.min(255) as u8;
            if a > 0 {
                out[o] = ((r + a / 2) / a).min(255) as u8;
                out[o + 1] = ((g + a / 2) / a).min(255) as u8;
                out[o + 2] = ((b + a / 2) / a).min(255) as u8;
            }
        }
    }
    out
}

/// Build a multi-resolution Windows ICO (Vista+ PNG-in-ICO frames) from a
/// validated 256x256 RGBA tile PNG.
#[cfg(any(target_os = "windows", test))]
fn build_windows_ico_from_tile_png(tile_png: &[u8]) -> Result<Vec<u8>, String> {
    let img = Image::from_bytes(tile_png).map_err(|_| "Invalid tile PNG.".to_owned())?;
    if img.width() != 256 || img.height() != 256 {
        return Err("Tile PNG must be 256x256.".to_owned());
    }
    const SIZES: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];
    let mut frames: Vec<(u32, Vec<u8>)> = Vec::with_capacity(SIZES.len());
    for size in SIZES {
        let png_bytes = if size == 256 {
            tile_png.to_vec()
        } else {
            let scaled = downsample_rgba_square(img.rgba(), 256, size);
            encode_rgba_png(&scaled, size, size)?
        };
        frames.push((size, png_bytes));
    }
    let count = frames.len() as u16;
    let header_len = 6 + frames.len() * 16;
    let payload_len: usize = frames.iter().map(|(_, b)| b.len()).sum();
    let mut ico = Vec::with_capacity(header_len + payload_len);
    // ICONDIR: reserved (0), type (1 = ICO), image count
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&count.to_le_bytes());
    let mut offset = header_len as u32;
    for (size, bytes) in &frames {
        let dim = if *size >= 256 { 0u8 } else { *size as u8 };
        let len = u32::try_from(bytes.len()).map_err(|_| "ICO frame too large.".to_owned())?;
        ico.push(dim); // width (0 = 256)
        ico.push(dim); // height (0 = 256)
        ico.push(0); // color palette
        ico.push(0); // reserved
        ico.extend_from_slice(&1u16.to_le_bytes()); // color planes
        ico.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
        ico.extend_from_slice(&len.to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset = offset
            .checked_add(len)
            .ok_or_else(|| "ICO payload overflow.".to_owned())?;
    }
    for (_, bytes) in frames {
        ico.extend_from_slice(&bytes);
    }
    Ok(ico)
}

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

#[cfg(target_os = "ios")]
mod ios {
    use std::ptr;
    use std::sync::{mpsc, Arc, Mutex};

    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::{NSError, NSString};
    use tauri::AppHandle;

    use super::{AppIconResult, IconId};

    pub fn current(app: &AppHandle) -> Result<String, String> {
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let outcome = current_on_main();
            let _ = tx.send(outcome);
        })
        .map_err(|e| e.to_string())?;
        rx.recv()
            .map_err(|_| "Could not read the iOS app icon.".to_owned())?
    }

    fn current_on_main() -> Result<String, String> {
        let app_cls = AnyClass::get(c"UIApplication").ok_or("UIApplication unavailable")?;
        // SAFETY: UIApplication.sharedApplication.alternateIconName is a public
        // UIKit property accessed on the main thread.
        let name: Option<Retained<NSString>> = unsafe {
            let ui_app: Retained<AnyObject> = msg_send![app_cls, sharedApplication];
            msg_send![&*ui_app, alternateIconName]
        };
        let Some(ns) = name else {
            return Ok(IconId::Default.slug().to_owned());
        };
        let raw = ns.to_string();
        let slug = IconId::from_ios_asset_name(&raw)
            .map(IconId::slug)
            .unwrap_or(IconId::Default.slug());
        Ok(slug.to_owned())
    }

    pub fn apply(app: &AppHandle, asset_name: Option<&'static str>) -> Result<AppIconResult, String> {
        let (tx, rx) = mpsc::channel();
        let sender = Arc::new(Mutex::new(Some(tx)));
        app.run_on_main_thread(move || {
            let Some(app_cls) = AnyClass::get(c"UIApplication") else {
                if let Some(tx) = sender.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    let _ = tx.send(Err("UIApplication unavailable".to_owned()));
                }
                return;
            };
            // SAFETY: UIApplication.sharedApplication, supportsAlternateIcons, and
            // setAlternateIconName:completionHandler: are public UIKit APIs called
            // on the main thread; UIKit retains the completion block until done.
            unsafe {
                let ui_app: Retained<AnyObject> = msg_send![app_cls, sharedApplication];
                let supported: Bool = msg_send![&*ui_app, supportsAlternateIcons];
                if !supported.as_bool() {
                    if let Some(tx) = sender.lock().unwrap_or_else(|e| e.into_inner()).take() {
                        let _ = tx.send(Err(
                            "Alternate app icons are not supported on this device.".to_owned(),
                        ));
                    }
                    return;
                }
                let ns_name = asset_name.map(NSString::from_str);
                let name_ptr: *const NSString = ns_name
                    .as_deref()
                    .map_or(ptr::null(), std::ptr::from_ref);
                let reply_sender = Arc::clone(&sender);
                let block = RcBlock::new(move |err: *mut NSError| {
                    let outcome = if err.is_null() {
                        Ok(AppIconResult {
                            platform: "ios",
                            persisted: true,
                            note: None,
                        })
                    } else {
                        Err("Could not update the iOS app icon.".to_owned())
                    };
                    if let Some(tx) = reply_sender.lock().unwrap_or_else(|e| e.into_inner()).take()
                    {
                        let _ = tx.send(outcome);
                    }
                });
                let _: () = msg_send![
                    &*ui_app,
                    setAlternateIconName: name_ptr,
                    completionHandler: &*block
                ];
            }
        })
        .map_err(|e| e.to_string())?;
        rx.recv()
            .map_err(|_| "Could not update the iOS app icon.".to_owned())?
    }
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

    use super::AppIconResult;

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

    pub fn apply(app: &AppHandle, png: Option<Vec<u8>>) -> Result<AppIconResult, String> {
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let outcome = apply_on_main(png.as_deref());
            let _ = tx.send(outcome);
        })
        .map_err(|e| e.to_string())?;
        rx.recv().map_err(|_| "Could not update the macOS app icon.".to_owned())?
    }

    fn apply_on_main(png: Option<&[u8]>) -> Result<AppIconResult, String> {
        let app_cls = AnyClass::get(c"NSApplication").ok_or("NSApplication unavailable")?;
        let ns_app: Retained<AnyObject> = unsafe { msg_send![app_cls, sharedApplication] };

        let image = match png {
            Some(bytes) => Some(ns_image_from_png(bytes).ok_or("Could not decode icon image.")?),
            None => None,
        };
        let img_ptr: *const AnyObject = image
            .as_deref()
            .map_or(ptr::null(), std::ptr::from_ref);

        // Persistent Finder / Dock / Spotlight custom icon on our own `.app` bundle.
        // Update the bundle metadata before `setApplicationIconImage:` so clearing
        // back to `Default` removes `Icon\r` on disk before AppKit asks the Dock
        // to restore the bundle's own icon. Skipped when running unbundled
        // (`tauri dev` bare binary) so we never stamp a custom icon onto
        // `target/debug/`.
        let bundle_path = AnyClass::get(c"NSBundle")
            .and_then(|cls| unsafe {
                let main: Option<Retained<AnyObject>> = msg_send![cls, mainBundle];
                let path: Option<Retained<NSString>> = msg_send![&*main?, bundlePath];
                path
            })
            .filter(|p| p.to_string().ends_with(".app"));

        let persisted = bundle_path.as_deref().is_some_and(|path| {
            AnyClass::get(c"NSWorkspace").is_some_and(|cls| unsafe {
                let ws: Retained<AnyObject> = msg_send![cls, sharedWorkspace];
                let ok: Bool =
                    msg_send![&*ws, setIcon: img_ptr, forFile: path, options: 0usize];
                ok.as_bool()
            })
        });

        // Live Dock and Cmd+Tab icon. Passing nil restores the bundle default.
        unsafe {
            let _: () = msg_send![&*ns_app, setApplicationIconImage: img_ptr];
        }

        if bundle_path.is_none() {
            return Ok(AppIconResult {
                platform: "macos",
                persisted: false,
                note: Some("unbundled"),
            });
        }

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

    use tauri::image::Image;
    use tauri::{AppHandle, Manager};
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{
        IShellLinkW, SHChangeNotify, ShellLink, SHCNE_ASSOCCHANGED, SHCNF_IDLIST,
    };

    use super::{same_exe_name, write_bytes_if_changed_atomic, AppIconResult};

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

    pub fn apply(
        app: &AppHandle,
        file_slug: &str,
        window_img: Option<Image<'static>>,
        ico_bytes: Option<Vec<u8>>,
    ) -> Result<AppIconResult, String> {
        // Update every open window (title bar, Alt-Tab, active taskbar button).
        if let Some(img) = window_img {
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

        let icon_path = match ico_bytes {
            Some(bytes) => {
                let dir = app
                    .path()
                    .app_local_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("icons");
                let file = dir.join(format!("{file_slug}.ico"));
                write_bytes_if_changed_atomic(&file, &bytes).map_err(|e| e.to_string())?;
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

    use tauri::image::Image;
    use tauri::{AppHandle, Manager};

    use super::{
        desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
        has_icon_marker, replace_desktop_icon_only, write_bytes_if_changed_atomic,
        AppIconResult, DESKTOP_ICON_MARKER,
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

    pub fn apply(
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
        build_windows_ico_from_tile_png, decode_and_reencode_png, desktop_entry_with_exec,
        desktop_entry_with_icon, desktop_targets_appimage, encode_rgba_png, has_icon_marker,
        parse_exec_executable, parse_theme_icon_id, prune_stale_theme_icons,
        replace_desktop_icon_only, same_exe_name, write_bytes_if_changed_atomic, IconId,
        IconSelection, DESKTOP_ICON_MARKER, MAX_TILE_PNG_BYTES,
    };
    use base64::Engine as _;
    use tauri::image::Image;

    const ALL_SLUGS: [&str; 12] = [
        "default",
        "brand-blue",
        "dark",
        "tinted",
        "liquid",
        "note-boy",
        "plain-page",
        "minimal-fold",
        "journal",
        "weather",
        "utilities",
        "camera",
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
                IconId::Default | IconId::BrandBlue => assert!(id.tile_png().is_none()),
                other => {
                    let bytes = other.tile_png().expect(slug);
                    let img = Image::from_bytes(bytes).expect(slug);
                    assert_eq!(img.width(), 256, "{slug}");
                    assert_eq!(img.height(), 256, "{slug}");
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn every_non_default_mac_png_decodes_cleanly() {
        for slug in ALL_SLUGS {
            let id = IconId::parse(slug).unwrap();
            match id {
                IconId::Default => assert!(id.mac_png().is_none()),
                other => {
                    let bytes = other.mac_png().expect(slug);
                    let img = Image::from_bytes(bytes).expect(slug);
                    assert_eq!(img.width(), 512, "{slug}");
                    assert_eq!(img.height(), 512, "{slug}");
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

    #[test]
    fn parses_theme_icon_ids_strictly_and_rejects_traversal() {
        assert_eq!(parse_theme_icon_id("theme:darthvader00"), Some("darthvader00"));
        assert_eq!(parse_theme_icon_id("theme:dracula00000"), Some("dracula00000"));
        assert_eq!(
            IconSelection::parse("theme:koipond00000"),
            Some(IconSelection::Theme("koipond00000".to_owned()))
        );
        for bad in [
            "theme:",
            "theme:short",
            "theme:toolongid1234",
            "theme:DarthVader00",
            "theme:../etc/passw",
            "theme:darth-vader0",
            "theme:darth_vader0",
            "theme:darth/vader0",
            "darthvader00",
        ] {
            assert!(parse_theme_icon_id(bad).is_none(), "{bad} should be rejected");
            assert!(IconSelection::parse(bad).is_none(), "{bad} should be rejected");
        }
    }

    #[test]
    fn decodes_reencodes_png_checks_dimensions_and_builds_windows_ico() {
        let rgba_256 = vec![0x42u8; 256 * 256 * 4];
        let tile = encode_rgba_png(&rgba_256, 256, 256).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(&tile);

        let clean = decode_and_reencode_png(&b64, 256, MAX_TILE_PNG_BYTES).unwrap();
        let decoded = Image::from_bytes(&clean).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (256, 256));

        // Wrong dimensions and bad base64/bytes must fail.
        assert!(decode_and_reencode_png(&b64, 512, MAX_TILE_PNG_BYTES).is_err());
        assert!(decode_and_reencode_png("not!base64!", 256, MAX_TILE_PNG_BYTES).is_err());
        let bad_png = base64::engine::general_purpose::STANDARD.encode(b"not a png");
        assert!(decode_and_reencode_png(&bad_png, 256, MAX_TILE_PNG_BYTES).is_err());

        // Windows multi-res ICO contains 7 valid PNG frames (16..256).
        let ico = build_windows_ico_from_tile_png(&clean).unwrap();
        assert_eq!(&ico[0..6], &[0, 0, 1, 0, 7, 0]);
        let expected_sizes: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];
        for (idx, &size) in expected_sizes.iter().enumerate() {
            let entry = &ico[6 + idx * 16..6 + (idx + 1) * 16];
            let dim = if size == 256 { 0u8 } else { size as u8 };
            assert_eq!(entry[0], dim);
            assert_eq!(entry[1], dim);
            let len = u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
            let offset = u32::from_le_bytes(entry[12..16].try_into().unwrap()) as usize;
            let frame = Image::from_bytes(&ico[offset..offset + len]).unwrap();
            assert_eq!((frame.width(), frame.height()), (size, size));
        }
    }

    #[test]
    fn prunes_stale_theme_icons_without_touching_presets_or_active_theme() {
        let dir = std::env::temp_dir().join(format!("pn-icon-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in [
            "dark.ico",
            "theme-oldtheme0000.png",
            "theme-oldtheme0000-mac.png",
            "theme-oldtheme0000.ico",
            "theme-koipond00000.png",
            "theme-koipond00000-mac.png",
            "theme-koipond00000.ico",
        ] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        prune_stale_theme_icons(&dir, Some("koipond00000"));
        let mut names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                "dark.ico",
                "theme-koipond00000-mac.png",
                "theme-koipond00000.ico",
                "theme-koipond00000.png",
            ]
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn maps_every_preset_to_and_from_its_ios_asset_name() {
        assert_eq!(IconId::Default.ios_asset_name(), None);
        assert_eq!(IconId::from_ios_asset_name("AppIcon"), None);
        assert_eq!(IconId::from_ios_asset_name("AppIcon-default"), None);
        assert_eq!(IconId::from_ios_asset_name("Unknown"), None);

        let all = [
            IconId::BrandBlue,
            IconId::Dark,
            IconId::Tinted,
            IconId::Liquid,
            IconId::NoteBoy,
            IconId::PlainPage,
            IconId::MinimalFold,
            IconId::Journal,
            IconId::Weather,
            IconId::Utilities,
            IconId::Camera,
        ];
        for id in all {
            let asset = id.ios_asset_name().expect("non-default preset needs iOS asset");
            assert_eq!(asset, format!("AppIcon-{}", id.slug()));
            assert_eq!(IconId::from_ios_asset_name(asset), Some(id));
        }
    }
}
