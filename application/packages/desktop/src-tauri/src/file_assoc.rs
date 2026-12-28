//! Registration is separate from a default. Only a user action may request
//! a change. Windows reserves that choice for Settings, macOS can prompt,
//! and Linux needs an installed handler for the exact MIME type.

use std::sync::LazyLock;
use tauri::utils::config::{BundleTypeRole, FileAssociation};

// Tauri omits fileAssociations from the runtime Config, and the Windows
// overlay clears them to keep the installer from setting defaults.
static VIEWERS: LazyLock<Vec<FileAssociation>> = LazyLock::new(|| {
    let config: tauri::Config = serde_json::from_str(include_str!("../tauri.conf.json"))
        .expect("compiled Tauri configuration");
    let mut types = config.bundle.file_associations.unwrap_or_default();
    types.retain(|a| a.role == BundleTypeRole::Viewer);
    types
});

pub(crate) fn is_viewer_extension(ext: &std::ffi::OsStr) -> bool {
    VIEWERS.iter().any(|a| a.ext.iter().any(|e| ext.eq_ignore_ascii_case(&e.0)))
}

// Only canonical names from the bundled Viewer list can reach a platform
// call. Aliases still open, but share their primary extension's setting.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(try_from = "String")]
pub struct ViewerKind(&'static FileAssociation);

impl TryFrom<String> for ViewerKind {
    type Error = &'static str;

    fn try_from(name: String) -> Result<Self, Self::Error> {
        VIEWERS.iter()
            .find(|a| a.ext.first().is_some_and(|ext| ext.0 == name))
            .map(Self)
            .ok_or("Unknown viewer type")
    }
}

#[derive(serde::Serialize)]
pub struct AssocStatus {
    // A web bundle must distinguish a viewer answer from an older binary
    // that silently ignored the kind argument and reported plain text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    pub platform: &'static str,
    pub settable: bool,
    /// "ours", "other", "none" or "unknown".
    pub owner: &'static str,
    pub other_name: Option<String>,
    // Finder can skip a change when we already hold only the Editor role.
    pub finder_only: bool,
}

impl AssocStatus {
    fn new(owner: &'static str, other_name: Option<String>) -> Self {
        Self {
            kind: None,
            platform: PLATFORM,
            settable: SETTABLE,
            owner,
            other_name,
            finder_only: false,
        }
    }
}

#[cfg(target_os = "macos")]
const PLATFORM: &str = "macos";
#[cfg(target_os = "windows")]
const PLATFORM: &str = "windows";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const PLATFORM: &str = "linux";

/// Windows is the one platform where the user, and only the user, may change
/// this. See the module header.
const SETTABLE: bool = !cfg!(target_os = "windows");

/// Who opens Markdown files right now.
pub fn status(app: &tauri::AppHandle) -> AssocStatus {
    #[cfg(target_os = "macos")]
    return apple::status(app, apple::MARKDOWN_UTI);
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        return windows_assoc::status(windows_assoc::EXT_MD);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    return linux::status(app, MARKDOWN_MIMES[0]);
}

pub fn claim(app: &tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return apple::claim(app, apple::MARKDOWN_UTI);
    #[cfg(target_os = "windows")]
    {
        let _ = app;
        Err("Windows does not allow an app to set its own file associations.".to_owned())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    return linux::claim(app, &MARKDOWN_MIMES);
}

// Linux text/plain includes logs, configuration files and files without
// extensions, so a .txt default would silently cover unrelated types.
pub fn text_status(app: &tauri::AppHandle, kind: Option<ViewerKind>) -> Option<AssocStatus> {
    #[cfg(target_os = "macos")]
    let mut status = apple::status(app, apple::content_type(kind)?);
    #[cfg(target_os = "windows")]
    let mut status = {
        let _ = app;
        windows_assoc::text_status(kind)
    };
    #[cfg(target_os = "linux")]
    let mut status = match kind {
        Some(viewer) => linux::status(app, linux::viewer_mime(viewer)?),
        None => AssocStatus { settable: false, ..linux::status(app, "text/plain") },
    };
    status.kind = kind.and_then(|k| k.0.ext.first()).map(|e| e.0.as_str());
    Some(status)
}

pub fn text_claim(app: &tauri::AppHandle, kind: Option<ViewerKind>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return apple::claim(app, apple::content_type(kind).ok_or("Unavailable file type")?);
    #[cfg(target_os = "windows")]
    {
        let _ = (app, kind);
        Err("Windows does not allow an app to set its own file associations.".to_owned())
    }
    #[cfg(target_os = "linux")]
    {
        let mime = kind.and_then(linux::viewer_mime).ok_or("Unavailable file type")?;
        linux::claim(app, &[mime])
    }
}

/// Open the OS screen where the user can set this themselves. Windows only:
/// it is the only platform that needs it, because it is the only one where we
/// cannot do the job.
pub fn open_os_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    return windows_assoc::open_default_apps_settings();
    #[cfg(not(target_os = "windows"))]
    Err("Only Windows needs the system settings detour.".to_owned())
}

/// Escape one executable path for a double-quoted `Exec=` argument of a Linux
/// desktop entry, or refuse a path the format cannot carry.
///
/// Not inside the Linux module, and not behind its `cfg`: it is pure string
/// work that decides what lands in a file, so it is testable on whatever
/// machine the tests run on.
///
/// The Desktop Entry spec asks for two things, and skipping either produces an
/// entry the launcher silently rejects while `xdg-mime` still reports success -
/// so `claim()` would return Ok and the interface would state that Markdown
/// files open with this app over a handler that opens nothing.
///
/// 1. A literal `%` must be doubled, because `%` introduces a field code.
///    `~/Downloads/PrivacyNotes%20arm64.AppImage` is the case that matters:
///    browsers hand out percent-encoded filenames routinely, and `%20` reads as
///    the unknown field code `%2` followed by `0`, which invalidates the whole
///    `Exec` line.
/// 2. Inside a quoted argument, `"`, backtick, `$` and backslash must each be
///    preceded by a backslash.
///
/// The string-value parser consumes one escaping layer before Exec tokenization,
/// so every backslash in the quoted argument must itself be doubled.
///
/// A newline gets no escape, because the format has none: a desktop entry is
/// line-oriented, so a path carrying one would end the `Exec` line and start
/// whatever follows as another key. The answer is to refuse the path, which is
/// why this returns an Option. A path reaches here from the `APPIMAGE`
/// environment variable or from `current_exe`, so an attacker needs to be
/// setting this process's environment already; the refusal is here because the
/// writer cannot express the alternative, not because the caller is untrusted.
/// See `escape_tests`.
#[cfg(any(test, not(any(target_os = "macos", target_os = "windows"))))]
pub(crate) fn escape_exec_arg(path: &str) -> Option<String> {
    if path.contains(['\n', '\r', '\0']) {
        return None;
    }
    let mut out = String::with_capacity(path.len() + 8);
    for ch in path.chars() {
        match ch {
            '\\' => out.push_str(r"\\\\"),
            '"' | '`' | '$' => {
                out.push_str(r"\\");
                out.push(ch);
            }
            '\t' => out.push_str(r"\t"),
            '%' => out.push_str("%%"),
            _ => out.push(ch),
        }
    }
    Some(out)
}

/// macOS: LaunchServices, bound with raw `extern "C"` and `msg_send!` rather
/// than the `objc2-app-kit` / `objc2-uniform-type-identifiers` bindings so that
/// no new package enters Cargo.lock - the same trade `biometric.rs` makes for
/// LAContext, and for the same reason.
#[cfg(target_os = "macos")]
mod apple {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;

    use super::AssocStatus;

    /// `kLSRolesAll` from LSConstants.h. A double-click in Finder opens the
    /// handler of this role, and Get Info > Change All writes it. A claim of
    /// the Editor role alone leaves the double-click with whichever app holds
    /// All, while Finder's "Open With" menu labels us "(default)".
    const LS_ROLES_ALL: u32 = 0xFFFF_FFFF;
    /// `kLSRolesEditor` (0x4). Read only, to find a Mac where an Editor-role
    /// claim already names us: there a claim of All is skipped without a
    /// dialog and still returns 0.
    const LS_ROLES_EDITOR: u32 = 0x0000_0004;

    /// The established UTI for Markdown, declared by every Markdown editor on
    /// the platform and known to the system since macOS 13 as `UTType.markdown`.
    ///
    /// Deliberately NOT a type of our own: Markdown is not our format, and an
    /// app-specific UTI would set the default for a type nothing else uses.
    /// Tauri's own `extension_to_uti` has no `md` mapping at all, which is why
    /// `contentTypes` is spelled out in tauri.conf.json - without it the bundle
    /// claims only `public.plain-text` and LaunchServices refuses to make us the
    /// handler for a type we never declared.
    ///
    /// Covers `.md` and `.markdown`. `.mdown` and `.mkd` resolve to dynamic
    /// UTIs on most systems, so they stay openable through
    /// `CFBundleTypeExtensions` but cannot have a default set - which is why the
    /// UI says "Markdown files" and never enumerates four extensions.
    pub const MARKDOWN_UTI: &str = "net.daringfireball.markdown";
    /// The type of `.txt`, and of every text file with no extension of its
    /// own (README, LICENSE), which is why the Text row says so.
    const PLAIN_TEXT_UTI: &str = "public.plain-text";

    // An imported type may lose to another declaration. A claim for our
    // identifier would then succeed without changing what Finder opens.
    pub fn content_type(kind: Option<super::ViewerKind>) -> Option<&'static str> {
        let Some(kind) = kind else { return Some(PLAIN_TEXT_UTI) };
        let declared = kind.0.content_types.as_ref()?.first()?;
        for ext in &kind.0.ext {
            let tag = NSString::from_str(&ext.0);
            // SAFETY: both strings outlive this call. Create returns a nullable
            // +1 CFStringRef, toll-free bridged to NSString.
            let actual = unsafe {
                Retained::from_raw(UTTypeCreatePreferredIdentifierForTag(
                    kUTTagClassFilenameExtension, &*tag, std::ptr::null(),
                ))
            }?;
            if !actual.to_string().eq_ignore_ascii_case(declared) {
                return None;
            }
        }
        Some(declared)
    }

    #[link(name = "CoreServices", kind = "framework")]
    extern "C" {
        static kUTTagClassFilenameExtension: *const NSString;
        fn UTTypeCreatePreferredIdentifierForTag(
            class: *const NSString,
            tag: *const NSString,
            conforms_to: *const NSString,
        ) -> *mut NSString;
        /// Returns the bundle id of the default handler, +1 retained (it is a
        /// `Copy` function), or null when nothing is registered.
        fn LSCopyDefaultRoleHandlerForContentType(
            content_type: *const NSString,
            role: u32,
        ) -> *mut NSString;
        /// `noErr` (0) on success.
        fn LSSetDefaultRoleHandlerForContentType(
            content_type: *const NSString,
            role: u32,
            handler_bundle_id: *const NSString,
        ) -> i32;
    }

    /// Default handler's bundle id for `role`, or None when the type has none.
    fn current_handler(uti: &str, role: u32) -> Option<Retained<NSString>> {
        let uti = NSString::from_str(uti);
        // SAFETY: `uti` outlives the call, and the result is a +1 reference that
        // `Retained::from_raw` takes ownership of - matching the Core Foundation
        // Copy rule, so this neither leaks nor over-releases.
        unsafe {
            let raw = LSCopyDefaultRoleHandlerForContentType(&*uti, role);
            Retained::from_raw(raw)
        }
    }

    /// Best-effort human name for a bundle id ("md.obsidian" -> "Obsidian").
    ///
    /// Off the main thread on purpose: `NSWorkspace` documents its shared
    /// instance as thread-safe and this is a lookup rather than UI, so a
    /// main-thread hop on every window focus would buy nothing. It is also the
    /// only cosmetic call in this module - every failure path returns None and
    /// the UI falls back to "another app", so being wrong here costs a word.
    fn display_name(bundle_id: &NSString) -> Option<String> {
        let class = AnyClass::get(c"NSWorkspace")?;
        // SAFETY: NSWorkspace.sharedWorkspace is a public AppKit class method documented as thread-safe.
        let workspace: Retained<AnyObject> = unsafe { msg_send![class, sharedWorkspace] };
        // SAFETY: workspace is a live NSWorkspace and bundle_id is a valid NSString; return is nullable.
        let url: Option<Retained<AnyObject>> =
            unsafe { msg_send![&*workspace, URLForApplicationWithBundleIdentifier: bundle_id] };
        // Both returns are typed Option because both are declared nullable in the
        // SDK - `lastPathComponent` included, which is easy to miss because it
        // never IS null for a file URL LaunchServices just handed us. Typing a
        // nullable return as a bare `Retained` is how a cosmetic lookup turns into
        // a crash on the one machine where the assumption does not hold.
        // SAFETY: url is a live NSURL and lastPathComponent returns a nullable NSString.
        let last: Option<Retained<NSString>> = unsafe { msg_send![&*url?, lastPathComponent] };
        let name = last?.to_string();
        Some(name.strip_suffix(".app").unwrap_or(&name).to_owned())
    }

    pub fn status(app: &tauri::AppHandle, uti: &str) -> AssocStatus {
        // Bundle ids are case-insensitive to LaunchServices, so the comparison
        // has to be too - otherwise a differently-cased registration reads as
        // "some other app" and the UI offers to fix what is already right.
        let ours = |h: &NSString| h.to_string().eq_ignore_ascii_case(&app.config().identifier);
        let Some(handler) = current_handler(uti, LS_ROLES_ALL) else {
            return AssocStatus::new("none", None);
        };
        if ours(&handler) {
            return AssocStatus::new("ours", None);
        }
        let mut status = AssocStatus::new("other", display_name(&handler));
        status.finder_only = matches!(uti, MARKDOWN_UTI | PLAIN_TEXT_UTI)
            && current_handler(uti, LS_ROLES_EDITOR).is_some_and(|h| ours(&h));
        status
    }

    pub fn claim(app: &tauri::AppHandle, uti: &str) -> Result<(), String> {
        let uti = NSString::from_str(uti);
        let bundle_id = NSString::from_str(&app.config().identifier);
        let _front = crate::gate::opener();
        // SAFETY: both strings outlive the call and the function copies what it
        // needs. It returns an OSStatus rather than writing through a pointer.
        // The call returns as soon as macOS shows its confirmation dialog, and
        // returns 0 whether the person accepts or declines, so 0 is not proof.
        // The frontend re-reads when the window gets focus back.
        let os_status =
            unsafe { LSSetDefaultRoleHandlerForContentType(&*uti, LS_ROLES_ALL, &*bundle_id) };
        if os_status == 0 {
            return Ok(());
        }
        // The overwhelmingly likely cause is an unbundled binary: `tauri dev`
        // runs the bare executable with no Info.plist, so LaunchServices has
        // never seen an app with this bundle id claiming Markdown. Say that,
        // because the alternative is a user staring at a bare error code for a
        // build that was never going to work.
        Err(format!(
            "macOS refused to change the default app (OSStatus {os_status}). \
             This needs a bundled, launched copy of the app."
        ))
    }
}

/// The two MIME types a Markdown file can arrive as. `text/markdown` is the
/// registered one (RFC 7763) and what shared-mime-info globs `*.md`,
/// `*.mkd` and `*.markdown` to; `text/x-markdown` is the legacy spelling
/// still emitted by older desktops. Both are claimed, and `text/plain` very
/// deliberately is NOT - taking the default for all plain text would make
/// us the editor for every README, log and config file on the machine.
#[cfg(any(target_os = "linux", test))]
const MARKDOWN_MIMES: [&str; 2] = ["text/markdown", "text/x-markdown"];

#[cfg(any(target_os = "linux", test))]
pub(crate) fn markdown_entry(path: &str) -> Result<String, String> {
    let escaped = escape_exec_arg(path).ok_or_else(|| {
        "This build's own path cannot be written into a desktop entry.".to_owned()
    })?;
    Ok(format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=PrivacyNotes\n\
         Exec=\"{}\" %F\n\
         Icon=privacynotes\n\
         Terminal=false\n\
         Categories=Office;TextEditor;\n\
         MimeType={};\n",
        escaped,
        handler_mimes(),
    ))
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn handler_mimes() -> String {
    MARKDOWN_MIMES.into_iter()
        .chain(VIEWERS.iter().filter_map(|a| a.mime_type.as_deref()))
        .collect::<Vec<_>>()
        .join(";")
}

#[cfg(target_os = "linux")]
mod linux {
    use std::path::PathBuf;
    use std::process::Command;

    use gtk::gio::{self, prelude::AppInfoExt};
    use super::{AssocStatus, ViewerKind};

    // Never claim a fallback like text/plain or application/json when the
    // host lacks a dedicated glob, e.g. a backup opened with a loose AppImage.
    pub fn viewer_mime(kind: ViewerKind) -> Option<&'static str> {
        let mime = kind.0.mime_type.as_deref()?;
        for ext in &kind.0.ext {
            // Ubuntu lists both JSON and JSON Schema for *.json. GIO can
            // mark the match uncertain even when it chose the declared MIME.
            let (actual, _) = gio::content_type_guess(Some(format!("file.{}", ext.0)), None);
            if !gio::content_type_equals(actual.as_str(), mime) {
                return None;
            }
        }
        Some(mime)
    }

    /// `~/.local/share/applications`, where a per-user handler belongs.
    fn user_applications_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
        use tauri::Manager;
        Some(app.path().data_dir().ok()?.join("applications"))
    }

    fn stale_handler(app: &tauri::AppHandle, id: &str) -> bool {
        use tauri::Manager;
        let (Some(path), Some(dir)) = (app.env().appimage, user_applications_dir(app)) else { return false };
        match std::fs::read_to_string(dir.join(id)) {
            Ok(body) => crate::app_icon::desktop_entry::needs_repair(&body, &path.to_string_lossy(),
                |p| matches!(std::path::Path::new(p).try_exists(), Ok(false))),
            Err(e) => id == "privacynotes-markdown.desktop" && e.kind() == std::io::ErrorKind::NotFound,
        }
    }

    /// The desktop file id `xdg-mime` should point at, and whether we have to
    /// write it ourselves first.
    ///
    /// Two install shapes, and they differ in whether the system already has a
    /// desktop entry for us:
    ///   - **deb / rpm** install `PrivacyNotes.desktop` (the name our own
    ///     metainfo declares as `launchable`). Target that, so the machine ends
    ///     up with one entry rather than a duplicate in the application menu.
    ///   - **AppImage or a loose binary** install nothing at all, because an
    ///     AppImage is a single file no desktop environment ever indexes. Those
    ///     need an entry of our own.
    fn desktop_target(app: &tauri::AppHandle) -> (String, bool) {
        let packaged = "PrivacyNotes.desktop";
        let system_paths = [
            PathBuf::from("/usr/share/applications").join(packaged),
            PathBuf::from("/usr/local/share/applications").join(packaged),
        ];
        let user_path = user_applications_dir(app).map(|d| d.join(packaged));
        let exists = system_paths.iter().any(|p| p.exists())
            || user_path.as_ref().is_some_and(|p| p.exists());
        if exists && !stale_handler(app, packaged) {
            return (packaged.to_owned(), false);
        }
        ("privacynotes-markdown.desktop".to_owned(), true)
    }

    // Settings can show many formats at once. GIO resolves the installed
    // handler and its display name without a subprocess for each row.
    pub fn status(app: &tauri::AppHandle, mime: &str) -> AssocStatus {
        let Some(handler) = gio::AppInfo::default_for_type(mime, false) else {
            return AssocStatus::new("none", None);
        };
        match handler.id().as_deref() {
            Some(id @ ("PrivacyNotes.desktop" | "privacynotes-markdown.desktop" | "PrivacyNotes-AppImage.desktop")) => {
                if stale_handler(app, id) { return AssocStatus::new("unknown", None); }
                AssocStatus::new("ours", None)
            }
            _ => AssocStatus::new("other", Some(handler.display_name().to_string())),
        }
    }

    pub fn claim(app: &tauri::AppHandle, mimes: &[&str]) -> Result<(), String> {
        let (id, needs_writing) = desktop_target(app);
        if needs_writing {
            write_handler_desktop_file(app, &id)?;
        }
        let mut args = vec!["default", id.as_str()];
        args.extend_from_slice(mimes);
        let _dialog = crate::gate::dialog();
        let status = Command::new("xdg-mime")
            .args(&args)
            .status()
            .map_err(|e| format!("xdg-mime could not be run: {e}"))?;
        if !status.success() {
            return Err("xdg-mime refused to change the default app.".to_owned());
        }
        Ok(())
    }

    /// Write a desktop entry for install shapes that have none.
    ///
    /// `%F` is the load-bearing character: a desktop entry whose `Exec` carries
    /// no field code is launched with NO arguments, so the file the user
    /// double-clicked never reaches argv and the app opens empty.
    ///
    /// `NoDisplay` is deliberately absent, unlike the deep-link plugin's
    /// scheme-handler file: this entry is a real Markdown editor the user chose,
    /// and it has to appear in a file manager's "Open with" list.
    fn write_handler_desktop_file(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
        use tauri::Manager;
        let dir = user_applications_dir(app)
            .ok_or_else(|| "No user data directory to write a desktop entry into.".to_owned())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // An AppImage's own path, not the extracted binary inside it: the
        // extracted path lives in a temporary mount that is gone by the time
        // anyone double-clicks a file.
        let exec = match app.env().appimage {
            Some(path) => PathBuf::from(path),
            None => std::env::current_exe().map_err(|e| e.to_string())?,
        };
        let body = super::markdown_entry(&exec.to_string_lossy())?;
        std::fs::write(dir.join(id), body).map_err(|e| e.to_string())?;
        // Without this the entry exists and no file manager knows it does.
        // A missing tool is not fatal: xdg-mime below still writes mimeapps.list.
        let _ = Command::new("update-desktop-database").arg(&dir).status();
        Ok(())
    }
}

/// Windows reserves default changes for the user in Settings.
#[cfg(target_os = "windows")]
mod windows_assoc {
    use windows::core::{w, PCWSTR, PWSTR};
    use windows::Win32::UI::Shell::{
        AssocQueryStringW, ShellExecuteW, ASSOCF_INIT_IGNOREUNKNOWN, ASSOCSTR,
        ASSOCSTR_EXECUTABLE, ASSOCSTR_FRIENDLYAPPNAME,
    };
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    use super::AssocStatus;

    pub const EXT_MD: PCWSTR = w!(".md");
    const VERB: PCWSTR = w!("open");

    // Windows can assign different apps to .yaml and .yml.
    pub fn text_status(kind: Option<super::ViewerKind>) -> AssocStatus {
        let Some(kind) = kind else { return status(w!(".txt")) };
        let mut statuses = kind.0.ext.iter().map(|ext| {
            let wide = windows::core::HSTRING::from(format!(".{}", ext.0));
            status(PCWSTR(wide.as_ptr()))
        });
        let Some(first) = statuses.next() else { return AssocStatus::new("unknown", None) };
        if statuses.any(|s| s.owner != first.owner || s.other_name != first.other_name) {
            return AssocStatus::new("unknown", None);
        }
        first
    }

    /// Deep link straight to our own page in Settings, rather than the generic
    /// Default apps list. Only resolves because the NSIS hook writes
    /// `HKCU\Software\RegisteredApplications` - Tauri's installer does not, and
    /// without that key Windows silently falls back to the top of the list.
    /// `registeredAppUser` and not `registeredAppMachine` because the installer
    /// runs in `currentUser` mode.
    const DEFAULT_APPS_URI: PCWSTR = w!("ms-settings:defaultapps?registeredAppUser=PrivacyNotes");

    /// One `AssocQueryStringW` call. Called twice: once for the executable path
    /// (to decide whether the owner is us) and once for the friendly name (to
    /// say who it is otherwise).
    ///
    /// An unclaimed extension resolves through Unknown to OpenWith.exe.
    /// Ignore it so the picker itself never appears as the current editor.
    fn assoc_string(ext: PCWSTR, kind: ASSOCSTR) -> Option<String> {
        let mut len: u32 = 0;
        // First call sizes the buffer: with a null `pszOut` the function writes the
        // required character count (including the terminator) into `pcchOut` and
        // returns a non-success HRESULT to say so. The return value is therefore
        // deliberately ignored and only the length is trusted.
        // SAFETY: ext and VERB are live NUL-terminated wide strings; a null output buffer queries the required char count into len.
        unsafe {
            let _ = AssocQueryStringW(ASSOCF_INIT_IGNOREUNKNOWN, kind, ext, VERB, None, &mut len);
        }
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        // `is_err()` rather than `.ok()?`: this returns a bare HRESULT, not a
        // windows_core::Result, so `?` here would be trying to lift a Result into
        // this function's Option.
        // SAFETY: buf has len u16 elements allocated from the sizing call above and receives the NUL-terminated result.
        let hr = unsafe {
            AssocQueryStringW(
                ASSOCF_INIT_IGNOREUNKNOWN,
                kind,
                ext,
                VERB,
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
            )
        };
        if hr.is_err() {
            return None;
        }
        // `len` comes back including the terminating NUL; trim at the first one
        // rather than trusting the count, which differs between Windows builds.
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..end]);
        (!s.is_empty()).then_some(s)
    }

    pub fn status(ext: PCWSTR) -> AssocStatus {
        let Some(exe) = assoc_string(ext, ASSOCSTR_EXECUTABLE) else {
            // No handler at all. Windows shows "How do you want to open this
            // file?" in this state, which is the "none" case exactly.
            return AssocStatus::new("none", None);
        };
        // Windows hands back an unpredictable mix of short and long paths and
        // arbitrary casing, so compare case-insensitively and accept a
        // filename match: a full-path comparison against `current_exe` fails
        // for a per-user install reached through a different path spelling.
        let ours = std::env::current_exe()
            .ok()
            .and_then(|p| p.file_name().map(|f| f.to_string_lossy().to_lowercase()));
        let owner_file = std::path::Path::new(&exe)
            .file_name()
            .map(|f| f.to_string_lossy().to_lowercase());
        if let (Some(a), Some(b)) = (&ours, &owner_file) {
            if a == b {
                return AssocStatus::new("ours", None);
            }
        }
        AssocStatus::new("other", assoc_string(ext, ASSOCSTR_FRIENDLYAPPNAME))
    }

    /// Open Settings on our Default apps page. The user makes the change; we
    /// only get them to the right screen.
    pub fn open_default_apps_settings() -> Result<(), String> {
        // SAFETY: a null hwnd is documented and correct for a shell verb with no
        // parent window. The return is a pseudo-HINSTANCE where any value <= 32
        // is a failure code, which is the whole of its error protocol.
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                DEFAULT_APPS_URI,
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if result.0 as usize <= 32 {
            return Err("Windows could not open the Default apps settings page.".to_owned());
        }
        Ok(())
    }
}

#[cfg(test)]
mod escape_tests {
    use super::escape_exec_arg;

    #[test]
    fn doubles_a_percent_so_a_field_code_is_not_invented() {
        assert_eq!(
            escape_exec_arg("/home/a/PrivacyNotes%20arm64.AppImage").unwrap(),
            "/home/a/PrivacyNotes%%20arm64.AppImage",
        );
    }

    #[test]
    fn escapes_what_a_quoted_argument_reserves() {
        assert_eq!(escape_exec_arg(r#"/a/"b"/c"#).unwrap(), r#"/a/\\"b\\"/c"#);
        assert_eq!(escape_exec_arg("/a/$b/c").unwrap(), "/a/\\\\$b/c");
        assert_eq!(escape_exec_arg("/a/`b`/c").unwrap(), "/a/\\\\`b\\\\`/c");
    }

    #[test]
    fn escapes_the_backslash_before_it_counts_percents() {
        // The documented ordering: a backslash this inserts must not be seen by
        // the percent pass.
        assert_eq!(escape_exec_arg(r"/a\%b").unwrap(), r"/a\\\\%%b");
    }

    #[test]
    fn only_bundled_viewer_names_select_a_default() {
        use super::{ViewerKind, VIEWERS};
        assert!(!VIEWERS.is_empty());
        for viewer in VIEWERS.iter() {
            let name = &viewer.ext[0].0;
            let kind: ViewerKind = serde_json::from_value(serde_json::json!(name)).unwrap();
            assert_eq!(kind.0, viewer);
            assert_eq!(viewer.infer_content_types().len(), 1);
            assert!(viewer.mime_type.is_some());
        }
        for invalid in ["", "md", "txt", "yml", "PDF", "text/plain", "public.json", "/tmp/a.pdf"] {
            assert!(serde_json::from_value::<ViewerKind>(serde_json::json!(invalid)).is_err());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn finder_recognizes_pdf_and_plain_text() {
        let pdf = super::ViewerKind::try_from("pdf".to_owned()).unwrap();
        assert_eq!(super::apple::content_type(Some(pdf)), Some("com.adobe.pdf"));
        assert_eq!(super::apple::content_type(None), Some("public.plain-text"));
    }

    #[test]
    fn appimage_advertises_each_viewer_without_claiming_plain_text() {
        let entry = super::markdown_entry("/Apps/PrivacyNotes.AppImage").unwrap();
        assert!(entry.contains(" %F\n"));
        assert!(!entry.contains("text/plain"));
        for viewer in super::VIEWERS.iter() {
            assert!(entry.contains(&format!(";{};", viewer.mime_type.as_ref().unwrap())));
        }
    }

    #[test]
    fn refuses_a_newline_rather_than_opening_a_new_key() {
        // A desktop entry is line-oriented, so a path carrying a newline would
        // end the Exec line and start whatever follows as another key. There is
        // no escape for it in the format.
        assert!(escape_exec_arg("/tmp/a\nExec=/bin/sh\n.AppImage").is_none());
        assert!(escape_exec_arg("/tmp/a\rb.AppImage").is_none());
        assert!(escape_exec_arg("/tmp/ordinary.AppImage").is_some());
    }
}
