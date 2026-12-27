//! The windows that ask the person: their words, and the native window that
//! shows them on each platform. The words name the storage as the pin holds
//! it (host in punycode, folder in its stored encoded form). A window for a
//! new storage names the old one beside it, from the pin in use or, after a
//! removal, from the kind, host and port the device kept. Every window is
//! native and the app's own, never a Tauri window: no web view is in it.

#[cfg(target_os = "windows")]
#[path = "prompt_win.rs"]
mod window;
#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
use self::android as platform;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "ios")]
use self::ios as platform;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use self::linux as platform;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use self::macos as platform;
use super::{flow::Last, pin::{Pin, RestorePin, Style, Target}};

/// What a window asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A field for the secret, below the words.
    Secret,
    /// Yes or No.
    Confirm,
}

/// What a window shows (rule 1), in parts every platform lays out the same
/// way: a heading, one line that says what to do, a warning where the kind of
/// storage changes, the storage it will reach as labelled rows, the field, and
/// a button that says what it does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ask {
    pub kind: Kind,
    pub heading: &'static str,
    pub lead: String,
    pub warning: Option<&'static str>,
    /// The storage as it will be reached: label and value, a row each.
    pub rows: Vec<(&'static str, String)>,
    /// The label of the secret field; empty for a Yes or No.
    pub field: &'static str,
    /// The button that answers Yes.
    pub action: &'static str,
    /// The line under the field; None is the platform's own (the secret stays on the device).
    pub note: Option<&'static str>,
}

/// The line under the restore's field: the secret is held for that restore only, in memory.
pub const RESTORE_NOTE: &str = "Held in memory for this restore only. PrivacyNotes never receives it.";

impl Ask {
    /// The whole window as plain lines: the warning, the line, a line per row
    /// (the macOS alert and message box, which take one text).
    #[cfg(any(test, not(any(target_os = "windows", target_os = "linux", target_os = "android"))))]
    pub fn text(&self) -> String {
        let mut lines: Vec<String> = self.warning.iter().map(|w| w.to_string()).collect();
        lines.push(self.lead.clone());
        lines.extend(self.rows.iter().map(|(label, value)| format!("{label}: {value}")));
        lines.join("\n")
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn informative_text(ask: &Ask) -> String {
    match ask.kind {
        Kind::Secret => format!("{}\n\n{}", ask.text(), ask.note.unwrap_or(NOTE)),
        Kind::Confirm => ask.text(),
    }
}

// No Debug: a reply can hold the secret.
#[derive(PartialEq, Eq)]
pub enum Reply {
    Secret(String),
    Yes,
    Cancel,
}

/// The storage the device used before, for the window of a new one.
pub enum Before<'a> {
    None,
    Pin(&'a Pin),
    Last(&'a Last),
}

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
pub const TITLE: &str = "PrivacyNotes";

/// The line under the field.
#[cfg_attr(target_os = "android", allow(dead_code))]
pub const NOTE: &str = "Stays on this device. PrivacyNotes never receives it.";

/// The line above the rows where the kind of storage changes.
pub const KIND_WARNING: &str = "The kind of storage changes. Only go on if you started this yourself.";

/// The app's own theme, as the page last painted its shell (0 light, 1 dark, 2
/// not told yet): the windows here take light or dark from it, not from the
/// system, which can differ from the app.
#[cfg(desktop)]
static APP_THEME: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(2);

/// The page's shell colour on a theme change (`set_title_bar_colors`). Only
/// light or dark is taken from it, never the colour itself, so a script
/// cannot make a window's words unreadable.
#[cfg(desktop)]
pub fn note_app_theme(surface: [u8; 3]) {
    let [r, g, b] = surface.map(u32::from);
    let dark = r * 299 + g * 587 + b * 114 < 128_000;
    APP_THEME.store(u8::from(dark), std::sync::atomic::Ordering::Relaxed);
}

/// Dark when the app is; the window's own theme until the page has said.
#[cfg(desktop)]
fn app_dark(window: &tauri::WebviewWindow) -> bool {
    match APP_THEME.load(std::sync::atomic::Ordering::Relaxed) {
        0 => false,
        1 => true,
        _ => matches!(window.theme(), Ok(tauri::Theme::Dark)),
    }
}

/// `d17e43…1a85`: enough of the Account ID to tell two accounts apart.
pub fn short_account(account: &str) -> String {
    match (account.get(..6), account.get(account.len().saturating_sub(4)..)) {
        (Some(head), Some(tail)) if account.len() > 12 => format!("{head}\u{2026}{tail}"),
        _ => account.to_string(),
    }
}

fn capital(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// The host a request goes to: with the bucket in front for the host-name style.
pub fn request_host(pin: &Pin) -> String {
    match &pin.target {
        Target::S3 { bucket, style: Style::Host, .. } => format!("{bucket}.{}", pin.authority()),
        _ => pin.authority(),
    }
}

fn kind_name(pin: &Pin) -> &'static str {
    pin.target_kind().name()
}

/// The longest folder a window shows whole; a longer one keeps its start and
/// its end, so the window stays short.
const MAX_FOLDER_SHOWN: usize = 200;

/// `text` whole up to `max` characters; past that its first `head` and its
/// end, with an ellipsis between.
fn cut(text: &str, max: usize, head: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max {
        return text.to_string();
    }
    let start: String = chars.iter().take(head).collect();
    let end: String = chars.iter().skip(chars.len() - (max - head - 1)).collect();
    format!("{start}\u{2026}{end}")
}

fn shown_folder(folder: &str) -> String {
    cut(folder, MAX_FOLDER_SHOWN, 120)
}

fn shown_user(user: &str) -> String {
    cut(user, 64, 40)
}

/// The storage the device used before, short: it is there to compare with.
fn describe_old(pin: &Pin) -> String {
    match &pin.target {
        Target::S3 { bucket, key_id, .. } => format!("bucket {bucket} at {}, key {}", cut(&request_host(pin), 80, 50), cut(key_id, 40, 24)),
        Target::Webdav { folder, user } => format!("{}, folder {}, as user {}", cut(&pin.authority(), 80, 50), cut(folder, 48, 24), cut(user, 32, 20)),
    }
}

/// The storage before with its kind, beside one of another kind or server.
fn kind_and_old(old: &Pin) -> String {
    format!("{}: {}", kind_name(old), describe_old(old))
}

/// What the device kept of its last pin after a removal, with its kind.
fn kind_and_last(last: &Last) -> String {
    format!("{}: {}", last.kind.name(), cut(&last.authority(), 80, 50))
}

/// The storage as it will be reached, a row each. The server is never cut:
/// it is what the person checks.
fn rows_of(pin: &Pin) -> Vec<(&'static str, String)> {
    let account = ("Account", short_account(&pin.account));
    match &pin.target {
        Target::S3 { bucket, key_id, .. } => vec![("Server", request_host(pin)), ("Bucket", bucket.clone()), ("Access key", key_id.clone()), account],
        Target::Webdav { folder, user } => vec![("Server", pin.authority()), ("Folder", shown_folder(folder)), ("User", shown_user(user)), account],
    }
}

fn field(pin: &Pin) -> &'static str {
    match pin.target {
        Target::S3 { .. } => "Secret access key",
        Target::Webdav { .. } => "Password",
    }
}

fn connect_line(pin: &Pin) -> &'static str {
    match pin.target {
        Target::S3 { .. } => "Paste your secret access key to connect this storage.",
        Target::Webdav { .. } => "Type your password to connect this folder.",
    }
}

fn switch_line(pin: &Pin) -> &'static str {
    match pin.target {
        Target::S3 { .. } => "Paste its secret access key to switch.",
        Target::Webdav { .. } => "Type its password to switch.",
    }
}

fn part_name(part: &str) -> &'static str {
    match part {
        "account" => "account",
        "host" => "host",
        "port" => "port",
        "bucket" => "bucket",
        "region" => "region",
        "style" => "address style",
        "key" => "key",
        "folder" => "folder",
        "user" => "user name",
        _ => "storage",
    }
}

/// "The key changes." / "The host and the bucket change."
fn what_changes(parts: &[&str]) -> String {
    let names: Vec<String> = parts.iter().map(|p| format!("the {}", part_name(p))).collect();
    match names.as_slice() {
        [] => String::new(),
        [one] => format!("{} changes.", capital(one)),
        [rest @ .., last] => format!("{} and {last} change.", capital(&rest.join(", "))),
    }
}

/// Rule 1's window: the storage it will reach, and the field for its secret.
/// A window for another storage than the one before names that one in a
/// "Replaces" row, and says first when the kind changes.
pub fn for_pin(pin: &Pin, before: Before<'_>) -> Ask {
    let first = || Ask { kind: Kind::Secret, heading: "Connect your storage", lead: connect_line(pin).into(), warning: None, rows: rows_of(pin), field: field(pin), action: "Connect", note: None };
    let change = |lead: String, warning: Option<&'static str>, replaces: String| {
        let mut rows = rows_of(pin);
        rows.push(("Replaces", replaces));
        Ask { kind: Kind::Secret, heading: "Change your storage", lead, warning, rows, field: field(pin), action: "Switch", note: None }
    };
    let kinds = |old: &str| format!("{old} to {}. {}", kind_name(pin), switch_line(pin));
    match before {
        Before::None => first(),
        Before::Pin(old) if old == pin => first(),
        Before::Pin(old) if old.target_kind() != pin.target_kind() => change(kinds(kind_name(old)), Some(KIND_WARNING), kind_and_old(old)),
        Before::Pin(old) => change(format!("{} {}", what_changes(&pin.changes_from(old)), switch_line(pin)), None, describe_old(old)),
        Before::Last(last) if last.kind == pin.target_kind() && last.host == pin.host && last.port == pin.port => first(),
        Before::Last(last) if last.kind != pin.target_kind() => change(kinds(last.kind.name()), Some(KIND_WARNING), kind_and_last(last)),
        Before::Last(last) => change(switch_line(pin).into(), None, kind_and_last(last)),
    }
}

/// Rule 2's window: the same storage with the other URL style. The secret
/// typed in the first window is kept, so this one only asks Yes or No.
pub fn for_style(pin: &Pin) -> Ask {
    let lead = match &pin.target {
        Target::S3 { style: Style::Host, .. } => "Your storage answers with the bucket in the host name. The secret you typed is kept.",
        _ => "Your storage answers with the bucket in the path. The secret you typed is kept.",
    };
    Ask { kind: Kind::Confirm, heading: "Use the other address?", lead: lead.into(), warning: None, rows: rows_of(pin), field: "", action: "Use it", note: None }
}

/// Rule 15's window: the secret alone, for the storage in use.
pub fn for_secret(pin: &Pin) -> Ask {
    let lead = match pin.target {
        Target::S3 { .. } => "Paste your secret access key again.",
        Target::Webdav { .. } => "Type your password again.",
    };
    Ask { kind: Kind::Secret, heading: "Enter your storage secret", lead: lead.into(), warning: None, rows: rows_of(pin), field: field(pin), action: "Save", note: None }
}

/// The row of the restore's window that names the storage this device used.
const USED_ROW: &str = "This device used";

/// The restore's window: the storage it will read, with no account, and the
/// field for its secret. It says first that the app only reads from it. Where
/// the kind or the server differs from the one this device used, a row names
/// that one, and a change of kind says so first: a script could otherwise get
/// a typed S3 secret sent to its own server as a WebDAV password.
pub fn for_restore(pin: &RestorePin, before: Before<'_>) -> Ask {
    let kind = ("Kind", pin.target_kind().name().to_string());
    let (lead, mut rows, field) = match &pin.target {
        Target::S3 { bucket, style, key_id, .. } => {
            // The host a request goes to: with the bucket in front for the host-name style.
            let server = match style {
                Style::Host => format!("{bucket}.{}", pin.authority()),
                Style::Path => pin.authority(),
            };
            (
                "PrivacyNotes only reads from this storage. Paste its secret access key to restore your notes.",
                vec![kind, ("Server", server), ("Bucket", bucket.clone()), ("Access key", key_id.clone())],
                "Secret access key",
            )
        }
        Target::Webdav { folder, user } => (
            "PrivacyNotes only reads from this folder. Type its password to restore your notes.",
            vec![kind, ("Server", pin.authority()), ("Folder", shown_folder(folder)), ("User", shown_user(user))],
            "Password",
        ),
    };
    let (warning, used) = match before {
        Before::Pin(old) if old.target_kind() != pin.target_kind() => (Some(KIND_WARNING), Some(kind_and_old(old))),
        Before::Pin(old) if old.host != pin.host || old.port != pin.port => (None, Some(describe_old(old))),
        Before::Last(last) if last.kind != pin.target_kind() => (Some(KIND_WARNING), Some(kind_and_last(last))),
        Before::Last(last) if last.host != pin.host || last.port != pin.port => (None, Some(kind_and_last(last))),
        _ => (None, None),
    };
    rows.extend(used.map(|used| (USED_ROW, used)));
    Ask { kind: Kind::Secret, heading: "Restore from your storage", lead: lead.into(), warning, rows, field, action: "Restore", note: Some(RESTORE_NOTE) }
}

/// Near the end of a restore's two hours (S6): the same storage, as the same rows, and a Yes or No to go
/// on reading from it. No field: the secret is still held, and the window can take none.
pub fn for_restore_continue(pin: &RestorePin) -> Ask {
    let first = for_restore(pin, Before::None);
    let lead = match pin.target {
        Target::S3 { .. } => "The restore is still running. Go on reading from this storage?",
        Target::Webdav { .. } => "The restore is still running. Go on reading from this folder?",
    };
    Ask { kind: Kind::Confirm, heading: first.heading, lead: lead.into(), warning: None, rows: first.rows, field: "", action: "Go on", note: None }
}

/// Show `ask` over the main window and wait for the person. Blocks: call it
/// off the main thread and off the async workers.
pub fn show(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
    platform::ask(app, window, ask)
}

/// The dialog plugin's Yes or No, where the platform has no window of the app's own yet.
#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios")))]
fn confirm(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    let builder = app.dialog().message(ask.text()).title(TITLE).buttons(MessageDialogButtons::OkCancel);
    // A phone's message box is over the activity already; it takes no parent.
    #[cfg(desktop)]
    let builder = builder.parent(window);
    #[cfg(not(desktop))]
    let _ = window;
    Ok(if builder.blocking_show() { Reply::Yes } else { Reply::Cancel })
}

/// Windows: the window of the app's own (prompt_win.rs), owned by the main
/// window, light or dark as the app is.
#[cfg(target_os = "windows")]
mod platform {
    use super::{Ask, Reply};

    pub fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        let owner = window.hwnd().map_err(|_| "failed")?;
        let on_main = |job: Box<dyn FnOnce() + Send>| app.run_on_main_thread(job).is_ok();
        super::window::ask(owner, super::app_dark(window), ask, &on_main)
    }
}

/// The menu the app built at start, for the alert (lib.rs, macOS).
#[cfg(target_os = "macos")]
pub fn keep_menu(menu: tauri::menu::Menu<tauri::Wry>) {
    let _ = platform::MENU.set(menu);
}

/// Fallback for platforms with no native prompt yet.
#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "android", target_os = "macos", target_os = "ios")))]
mod platform {
    use super::{Ask, Kind, Reply};

    pub fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        match ask.kind {
            Kind::Confirm => super::confirm(app, window, ask),
            Kind::Secret => Err("unsupported"),
        }
    }
}

#[cfg(test)]
mod tests;
