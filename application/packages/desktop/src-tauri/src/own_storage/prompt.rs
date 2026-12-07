//! The windows that ask the person (own-storage.md, PR 4, rules 1, 2, 12 and
//! 15): their words, and the native window that shows them on each platform.
//!
//! The words name the storage as the pin holds it: the host in punycode, the
//! folder in its stored encoded form, the host of the host-name style with the
//! bucket in front, the host before the folder. A window for a new storage
//! names the old one beside it, the kind included, from the pin in use or,
//! after a removal, from the kind, host and port the device kept (rule 15).
//!
//! Every window here is native and the app's own, never a Tauri window, so no
//! web view is in it (rule 12): on Windows one the app draws in its own look
//! (prompt_win.rs), on Linux a GTK dialog, on Android a sheet of the
//! biometric-key plugin, on macOS an app-modal NSAlert, and on iOS a modal
//! UIAlertController. Each is modal to the main window. A window that only
//! asks Yes or No (a change of the URL style, rule 2) is the same window with
//! no field.

#[cfg(target_os = "windows")]
#[path = "prompt_win.rs"]
mod window;

use super::flow::Last;
use super::pin::{Pin, RestorePin, Style, Target};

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

/// The restore's window (S6): the storage it will read, with no account, since
/// the restore finds the account's folder itself, and the field for its
/// secret. It says first that the app only reads from this storage. Where the
/// kind or the server differs from the storage this device used, a row names
/// that one, and a change of kind says so first, as in the window of a new pin
/// (rule 15): a script could otherwise get a typed S3 secret sent to its own
/// server as a WebDAV password.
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

/// Linux: a modal GTK dialog with the main window as its transient parent,
/// on the main thread, where GTK lives, drawn in the app's look and light or
/// dark as the app is: the heading, the line, the storage as rows, the field
/// and a button that says what it does. The Yes or No is the same dialog with
/// no field. Paste works in its password field.
#[cfg(target_os = "linux")]
mod platform {
    use super::{Ask, Kind, Reply, NOTE, TITLE};

    pub fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        let (tx, rx) = std::sync::mpsc::channel();
        let dark = super::app_dark(window);
        let (window, ask) = (window.clone(), ask.clone());
        app.run_on_main_thread(move || {
            let _ = tx.send(dialog(&window, &ask, dark));
        })
        .map_err(|_| "failed")?;
        rx.recv().map_err(|_| "failed")?
    }

    /// The app's colours (packages/web/src/index.css), for one dialog name each.
    fn css() -> String {
        let one = |name: &str, c: [&str; 10]| {
            let [bg, text, soft, muted, card, card_line, line, focus, primary, warn] = c;
            format!(
                "#{name} {{ background-color: {bg}; }}
                 #{name} .pn-title {{ color: {text}; font-size: 18px; font-weight: 600; }}
                 #{name} .pn-lead {{ color: {soft}; font-size: 13px; }}
                 #{name} .pn-sub {{ color: {muted}; font-size: 12px; }}
                 #{name} .pn-mark {{ background-color: {primary}; color: #FFFFFF; border-radius: 5px; font-weight: bold; font-size: 11px; min-width: 18px; min-height: 18px; }}
                 #{name} .pn-warn {{ background-color: alpha({warn}, 0.12); border: 1px solid alpha({warn}, 0.4); border-radius: 8px; }}
                 #{name} .pn-warn label {{ color: {warn}; font-size: 12.5px; }}
                 #{name} .pn-rows {{ background-color: {card}; border: 1px solid {card_line}; border-radius: 8px; }}
                 #{name} .pn-key {{ color: {muted}; font-size: 12.5px; }}
                 #{name} .pn-value {{ color: {text}; font-size: 12.5px; font-weight: 600; }}
                 #{name} .pn-mono {{ font-family: monospace; font-weight: 500; }}
                 #{name} separator.pn-sep {{ background-color: {card_line}; min-height: 1px; }}
                 #{name} .pn-label {{ color: {soft}; font-size: 12.5px; font-weight: 600; }}
                 #{name} .pn-note {{ color: {muted}; font-size: 11.5px; }}
                 #{name} entry.pn-entry {{ background-image: none; background-color: {bg}; color: {text}; border: 1px solid {line}; border-radius: 8px; padding: 8px 10px; box-shadow: none; }}
                 #{name} entry.pn-entry:focus {{ border-color: {focus}; }}
                 #{name} button.pn-cancel {{ background-image: none; background-color: {bg}; color: {text}; border: 1px solid {line}; border-radius: 8px; padding: 6px 16px; box-shadow: none; text-shadow: none; }}
                 #{name} button.pn-ok {{ background-image: none; background-color: {primary}; color: #FFFFFF; border: none; border-radius: 8px; padding: 6px 18px; box-shadow: none; text-shadow: none; }}
                 #{name} button.pn-ok:disabled {{ background-color: {line}; color: {muted}; }}
                 #{name} button:focus {{ outline-color: {focus}; }}\n"
            )
        };
        one("pn-storage-prompt-light", ["#FFFFFF", "#0A0A0A", "#404040", "#6A6A6A", "#F7F8FA", "#E7E9EE", "#D4D4D4", "#1E40AF", "#1E40AF", "#B45309"])
            + &one("pn-storage-prompt-dark", ["#2A2725", "#D9D4CC", "#BDB6AC", "#958E84", "#22201E", "#3A3632", "#4A4642", "#4A90D9", "#3D78B4", "#FFB900"])
    }

    fn dialog(window: &tauri::WebviewWindow, ask: &Ask, dark: bool) -> Result<Reply, &'static str> {
        use gtk::prelude::*;
        static STYLED: std::sync::Once = std::sync::Once::new();
        let parent = window.gtk_window().map_err(|_| "failed")?;
        STYLED.call_once(|| {
            let provider = gtk::CssProvider::new();
            if provider.load_from_data(css().as_bytes()).is_ok() {
                if let Some(screen) = gtk::gdk::Screen::default() {
                    gtk::StyleContext::add_provider_for_screen(&screen, &provider, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
                }
            }
        });
        let secret = ask.kind == Kind::Secret;
        let dialog = gtk::Dialog::new();
        dialog.set_title(ask.heading);
        dialog.set_transient_for(Some(&parent));
        dialog.set_modal(true);
        dialog.set_destroy_with_parent(true);
        dialog.set_resizable(false);
        dialog.set_widget_name(if dark { "pn-storage-prompt-dark" } else { "pn-storage-prompt-light" });
        let class = |w: &gtk::Widget, name: &str| w.style_context().add_class(name);
        let words = |text: &str, name: &str| {
            let l = gtk::Label::new(Some(text));
            l.set_xalign(0.0);
            l.set_line_wrap(true);
            // A long host or folder has no spaces to break at.
            l.set_line_wrap_mode(gtk::pango::WrapMode::WordChar);
            l.set_max_width_chars(48);
            class(l.upcast_ref(), name);
            l
        };
        let content = gtk::Box::new(gtk::Orientation::Vertical, 0);
        content.set_margin_start(22);
        content.set_margin_end(22);
        content.set_margin_top(18);
        content.set_margin_bottom(20);
        let header = gtk::Box::new(gtk::Orientation::Horizontal, 8);
        let mark = gtk::Label::new(Some("P"));
        class(mark.upcast_ref(), "pn-mark");
        header.pack_start(&mark, false, false, 0);
        header.pack_start(&words(TITLE, "pn-sub"), false, false, 0);
        content.pack_start(&header, false, false, 0);
        let title = words(ask.heading, "pn-title");
        title.set_margin_top(12);
        content.pack_start(&title, false, false, 0);
        let lead = words(&ask.lead, "pn-lead");
        lead.set_margin_top(4);
        content.pack_start(&lead, false, false, 0);
        if let Some(warning) = ask.warning {
            let warn = gtk::EventBox::new();
            class(warn.upcast_ref(), "pn-warn");
            warn.set_margin_top(12);
            let w = words(warning, "pn-warn-text");
            w.set_margin_start(10);
            w.set_margin_end(10);
            w.set_margin_top(8);
            w.set_margin_bottom(8);
            warn.add(&w);
            content.pack_start(&warn, false, false, 0);
        }
        // The storage as it will be reached: a row each, a line between.
        let card = gtk::EventBox::new();
        class(card.upcast_ref(), "pn-rows");
        card.set_margin_top(12);
        let grid = gtk::Grid::new();
        grid.set_column_spacing(10);
        grid.set_margin_start(12);
        grid.set_margin_end(12);
        grid.set_margin_top(4);
        grid.set_margin_bottom(4);
        let mut y = 0;
        for (i, (label, value)) in ask.rows.iter().enumerate() {
            if i > 0 {
                let sep = gtk::Separator::new(gtk::Orientation::Horizontal);
                class(sep.upcast_ref(), "pn-sep");
                grid.attach(&sep, 0, y, 2, 1);
                y += 1;
            }
            let k = words(label, "pn-key");
            k.set_width_chars(10);
            k.set_valign(gtk::Align::Start);
            let v = words(value, "pn-value");
            if matches!(*label, "Access key" | "Account") {
                class(v.upcast_ref(), "pn-mono");
            }
            v.set_selectable(true);
            v.set_hexpand(true);
            for w in [&k, &v] {
                w.set_margin_top(7);
                w.set_margin_bottom(7);
            }
            grid.attach(&k, 0, y, 1, 1);
            grid.attach(&v, 1, y, 1, 1);
            y += 1;
        }
        card.add(&grid);
        content.pack_start(&card, false, false, 0);
        let entry = gtk::Entry::new();
        entry.set_visibility(false);
        entry.set_input_purpose(gtk::InputPurpose::Password);
        class(entry.upcast_ref(), "pn-entry");
        if secret {
            let label = words(ask.field, "pn-label");
            label.set_margin_top(14);
            content.pack_start(&label, false, false, 0);
            entry.set_margin_top(6);
            content.pack_start(&entry, false, false, 0);
            let note = words(ask.note.unwrap_or(NOTE), "pn-note");
            note.set_margin_top(8);
            content.pack_start(&note, false, false, 0);
        }
        let buttons = gtk::Box::new(gtk::Orientation::Horizontal, 8);
        buttons.set_halign(gtk::Align::End);
        buttons.set_margin_top(18);
        let cancel = gtk::Button::with_label("Cancel");
        class(cancel.upcast_ref(), "pn-cancel");
        let ok = gtk::Button::with_label(ask.action);
        class(ok.upcast_ref(), "pn-ok");
        // An empty field confirms nothing.
        ok.set_sensitive(!secret);
        buttons.pack_start(&cancel, false, false, 0);
        buttons.pack_start(&ok, false, false, 0);
        content.pack_start(&buttons, false, false, 0);
        dialog.content_area().pack_start(&content, true, true, 0);
        {
            let ok = ok.clone();
            entry.connect_changed(move |e| ok.set_sensitive(!e.text().is_empty()));
        }
        {
            let d = dialog.clone();
            cancel.connect_clicked(move |_| d.response(gtk::ResponseType::Cancel));
        }
        {
            let d = dialog.clone();
            ok.connect_clicked(move |_| d.response(gtk::ResponseType::Ok));
        }
        {
            let d = dialog.clone();
            entry.connect_activate(move |e| {
                if !e.text().is_empty() {
                    d.response(gtk::ResponseType::Ok);
                }
            });
        }
        dialog.show_all();
        if secret {
            entry.grab_focus();
        } else {
            ok.grab_focus();
        }
        let response = dialog.run();
        let text = entry.text().to_string();
        entry.set_text("");
        unsafe { dialog.destroy() };
        Ok(match (response == gtk::ResponseType::Ok, secret) {
            (true, true) if !text.is_empty() => Reply::Secret(text),
            (true, false) => Reply::Yes,
            _ => Reply::Cancel,
        })
    }
}

/// Android: a sheet of the app's own from the bottom of the activity, in the
/// biometric-key plugin, which no capability grants to the web view: the same
/// parts as on the desktop, light or dark as the app is (the page's bars
/// bridge tells the plugin). The Yes or No is the same sheet with no field.
#[cfg(target_os = "android")]
mod platform {
    use super::{Ask, Kind, Reply};
    use tauri_plugin_biometric_key::{BiometricKeyExt, PromptWords};

    /// The line under the field, on a phone.
    const NOTE: &str = "Stays on this phone. PrivacyNotes never receives it.";

    pub fn ask(app: &tauri::AppHandle, _window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        let words = PromptWords {
            title: ask.heading,
            lead: &ask.lead,
            warning: ask.warning.unwrap_or(""),
            labels: ask.rows.iter().map(|(label, _)| *label).collect(),
            values: ask.rows.iter().map(|(_, value)| value.as_str()).collect(),
            field: ask.field,
            note: ask.note.unwrap_or(NOTE),
            action: ask.action,
        };
        // Another activity is in front of the app (a picker, Settings): no prompt behind it.
        let code = |c: String| if c == "busy" { "busy" } else { "failed" };
        if ask.kind == Kind::Confirm {
            return app.biometric_key().confirm_prompt(&words).map(|yes| if yes { Reply::Yes } else { Reply::Cancel }).map_err(code);
        }
        match app.biometric_key().secret_prompt(&words) {
            Ok(Some(secret)) => Ok(Reply::Secret(secret)),
            Ok(None) => Ok(Reply::Cancel),
            Err(c) => Err(code(c)),
        }
    }
}

/// macOS: an app-modal alert, with a secure text field for secrets and the
/// action's own button for Yes/No, run on the main thread, light or dark as
/// the app is.
#[cfg(target_os = "macos")]
mod platform {
    use super::{Ask, Kind, Reply, NOTE, TITLE};
    use objc2::msg_send;
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

    /// `NSAlertFirstButtonReturn`: the first button added (`ask.action`).
    const FIRST_BUTTON: isize = 1000;
    /// `NSAlertStyleInformational` (1) and `NSAlertStyleCritical` (2).
    const STYLE_INFORMATIONAL: usize = 1;
    const STYLE_CRITICAL: usize = 2;

    pub(super) static MENU: std::sync::OnceLock<tauri::menu::Menu<tauri::Wry>> = std::sync::OnceLock::new();

    pub(super) fn informative_text(ask: &Ask) -> String {
        match ask.kind {
            Kind::Secret => format!("{}\n\n{}", ask.text(), ask.note.unwrap_or(NOTE)),
            Kind::Confirm => ask.text(),
        }
    }

    pub fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        // The menu the app built at start, back in place: none of its items
        // takes a key a script chose while the alert is open, and Edit > Paste
        // stays bound to Cmd+V for the secure text field.
        if let Some(menu) = MENU.get() {
            let _ = app.set_menu(menu.clone());
        }
        let dark = super::app_dark(window);
        let (tx, rx) = std::sync::mpsc::channel();
        let ask = ask.clone();
        app.run_on_main_thread(move || {
            let _ = tx.send(alert(&ask, dark));
        })
        .map_err(|_| "failed")?;
        rx.recv().map_err(|_| "failed")?
    }

    fn alert(ask: &Ask, dark: bool) -> Result<Reply, &'static str> {
        let alert_class = AnyClass::get(c"NSAlert").ok_or("failed")?;
        let secret_kind = ask.kind == Kind::Secret;
        unsafe {
            let alert: Retained<AnyObject> = msg_send![alert_class, new];
            let style = if ask.warning.is_some() { STYLE_CRITICAL } else { STYLE_INFORMATIONAL };
            let _: () = msg_send![&*alert, setAlertStyle: style];
            let _: () = msg_send![&*alert, setMessageText: &*NSString::from_str(ask.heading)];
            let _: () = msg_send![&*alert, setInformativeText: &*NSString::from_str(&informative_text(ask))];
            let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*NSString::from_str(ask.action)];
            let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*NSString::from_str("Cancel")];
            let field = if secret_kind {
                let field_class = AnyClass::get(c"NSSecureTextField").ok_or("failed")?;
                let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(340.0, 24.0));
                let field: Allocated<AnyObject> = msg_send![field_class, alloc];
                let field: Retained<AnyObject> = msg_send![field, initWithFrame: frame];
                let _: () = msg_send![&*field, setPlaceholderString: &*NSString::from_str(ask.field)];
                let _: () = msg_send![&*field, setUsesSingleLineMode: Bool::YES];
                let _: () = msg_send![&*alert, setAccessoryView: &*field];
                Some(field)
            } else {
                None
            };
            let _: () = msg_send![&*alert, layout];
            let window: *mut AnyObject = msg_send![&*alert, window];
            if !window.is_null() {
                let _: () = msg_send![window, setTitle: &*NSString::from_str(TITLE)];
                if let Some(app_class) = AnyClass::get(c"NSAppearance") {
                    let name = if dark { "NSAppearanceNameDarkAqua" } else { "NSAppearanceNameAqua" };
                    let appearance: Option<Retained<AnyObject>> =
                        msg_send![app_class, appearanceNamed: &*NSString::from_str(name)];
                    if let Some(appearance) = appearance {
                        let _: () = msg_send![window, setAppearance: &*appearance];
                    }
                }
                if let Some(field) = &field {
                    let _: () = msg_send![window, setInitialFirstResponder: &**field];
                    let _: Bool = msg_send![window, makeFirstResponder: &**field];
                }
            }
            let response: isize = msg_send![&*alert, runModal];
            if let Some(field) = field {
                let value: Retained<NSString> = msg_send![&*field, stringValue];
                let secret = value.to_string();
                let _: () = msg_send![&*field, setStringValue: &*NSString::from_str("")];
                Ok(if response == FIRST_BUTTON && !secret.is_empty() { Reply::Secret(secret) } else { Reply::Cancel })
            } else {
                Ok(if response == FIRST_BUTTON { Reply::Yes } else { Reply::Cancel })
            }
        }
    }
}

/// The menu the app built at start, for the alert (lib.rs, macOS).
#[cfg(target_os = "macos")]
pub fn keep_menu(menu: tauri::menu::Menu<tauri::Wry>) {
    let _ = platform::MENU.set(menu);
}

/// iOS: a modal UIAlertController presented on the app's root view controller,
/// with a secure text field for secrets and the action's own button for Yes/No,
/// matching the app's light or dark theme from WKWebView.themeColor. Refuses
/// with "busy" if another modal controller is already in front.
#[cfg(target_os = "ios")]
mod platform {
    use super::{Ask, Kind, Reply, NOTE};
    use block2::{Block, RcBlock};
    use objc2::msg_send;
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::sel;
    use objc2_foundation::NSString;
    use std::sync::{mpsc, Arc, Mutex};

    /// `UIAlertControllerStyleAlert` (1).
    const STYLE_ALERT: isize = 1;
    /// `UIAlertActionStyleDefault` (0), `Cancel` (1), `Destructive` (2).
    const ACTION_DEFAULT: isize = 0;
    const ACTION_CANCEL: isize = 1;
    const ACTION_DESTRUCTIVE: isize = 2;
    /// `UIUserInterfaceStyleUnspecified` (0), `Light` (1), `Dark` (2).
    const UI_STYLE_UNSPECIFIED: isize = 0;
    const UI_STYLE_LIGHT: isize = 1;
    const UI_STYLE_DARK: isize = 2;
    /// Text-field constants: no autocapitalization (0), no autocorrection/spellcheck/smart quotes/dashes (1),
    /// clear button while editing (1).
    const AUTOCAP_NONE: isize = 0;
    const TEXT_TRAIT_NO: isize = 1;
    const CLEAR_WHILE_EDITING: isize = 1;

    pub(super) fn informative_text(ask: &Ask) -> String {
        match ask.kind {
            Kind::Secret => format!("{}\n\n{}", ask.text(), ask.note.unwrap_or(NOTE)),
            Kind::Confirm => ask.text(),
        }
    }

    /// Take light or dark from `WKWebView.themeColor` (painted on every theme
    /// change by `theme.ts`), never the raw color itself, falling back to the
    /// system appearance when unavailable.
    unsafe fn override_style(webview: *mut AnyObject) -> isize {
        if webview.is_null() {
            return UI_STYLE_UNSPECIFIED;
        }
        let has_theme_color: Bool = msg_send![webview, respondsToSelector: sel!(themeColor)];
        if !has_theme_color.as_bool() {
            return UI_STYLE_UNSPECIFIED;
        }
        let color: *mut AnyObject = msg_send![webview, themeColor];
        if color.is_null() {
            return UI_STYLE_UNSPECIFIED;
        }
        let (mut r, mut g, mut b, mut a) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let ok: Bool = msg_send![
            color,
            getRed: &mut r as *mut f64,
            green: &mut g as *mut f64,
            blue: &mut b as *mut f64,
            alpha: &mut a as *mut f64,
        ];
        if !ok.as_bool() {
            return UI_STYLE_UNSPECIFIED;
        }
        if r * 0.299 + g * 0.587 + b * 0.114 < 0.5 {
            UI_STYLE_DARK
        } else {
            UI_STYLE_LIGHT
        }
    }

    /// The host view controller for the main window. Refuses with `"busy"` when
    /// another modal sheet or system controller is already presented over it.
    unsafe fn host_vc(webview: *mut AnyObject) -> Result<Retained<AnyObject>, &'static str> {
        let mut window: *mut AnyObject = if webview.is_null() {
            std::ptr::null_mut()
        } else {
            msg_send![webview, window]
        };
        if window.is_null() {
            let app_class = AnyClass::get(c"UIApplication").ok_or("failed")?;
            let app: Retained<AnyObject> = msg_send![app_class, sharedApplication];
            window = msg_send![&*app, keyWindow];
            if window.is_null() {
                let windows: *mut AnyObject = msg_send![&*app, windows];
                if !windows.is_null() {
                    window = msg_send![windows, firstObject];
                }
            }
        }
        if window.is_null() {
            return Err("failed");
        }
        let root: *mut AnyObject = msg_send![window, rootViewController];
        if root.is_null() {
            return Err("failed");
        }
        let presented: *mut AnyObject = msg_send![root, presentedViewController];
        if !presented.is_null() {
            return Err("busy");
        }
        Retained::retain(root).ok_or("failed")
    }

    unsafe fn take_and_clear_secret(alert: &AnyObject) -> String {
        let fields: *mut AnyObject = msg_send![alert, textFields];
        if fields.is_null() {
            return String::new();
        }
        let field: *mut AnyObject = msg_send![fields, firstObject];
        if field.is_null() {
            return String::new();
        }
        let value: Option<Retained<NSString>> = msg_send![field, text];
        let secret = value.map(|s| s.to_string()).unwrap_or_default();
        let _: () = msg_send![field, setText: &*NSString::from_str("")];
        secret
    }

    pub fn ask(_app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
        let (tx, rx) = mpsc::channel();
        let ask = ask.clone();
        window
            .with_webview(move |webview| unsafe {
                let wv = webview.inner() as *mut AnyObject;
                if let Err(code) = present(wv, &ask, tx.clone()) {
                    let _ = tx.send(Err(code));
                }
            })
            .map_err(|_| "failed")?;
        rx.recv().map_err(|_| "failed")?
    }

    unsafe fn present(
        webview: *mut AnyObject,
        ask: &Ask,
        tx: mpsc::Sender<Result<Reply, &'static str>>,
    ) -> Result<(), &'static str> {
        let host = host_vc(webview)?;
        let alert_class = AnyClass::get(c"UIAlertController").ok_or("failed")?;
        let action_class = AnyClass::get(c"UIAlertAction").ok_or("failed")?;

        let alert: Retained<AnyObject> = msg_send![
            alert_class,
            alertControllerWithTitle: &*NSString::from_str(ask.heading),
            message: &*NSString::from_str(&informative_text(ask)),
            preferredStyle: STYLE_ALERT,
        ];
        let style = override_style(webview);
        if style != UI_STYLE_UNSPECIFIED {
            let _: () = msg_send![&*alert, setOverrideUserInterfaceStyle: style];
        }

        let secret_kind = ask.kind == Kind::Secret;
        if secret_kind {
            let placeholder = ask.field;
            let configure = RcBlock::new(move |field: *mut AnyObject| {
                if field.is_null() {
                    return;
                }
                let _: () = msg_send![field, setSecureTextEntry: Bool::YES];
                let _: () = msg_send![field, setPlaceholder: &*NSString::from_str(placeholder)];
                let _: () = msg_send![field, setAutocorrectionType: TEXT_TRAIT_NO];
                let _: () = msg_send![field, setAutocapitalizationType: AUTOCAP_NONE];
                let _: () = msg_send![field, setSpellCheckingType: TEXT_TRAIT_NO];
                let _: () = msg_send![field, setSmartQuotesType: TEXT_TRAIT_NO];
                let _: () = msg_send![field, setSmartDashesType: TEXT_TRAIT_NO];
                let _: () = msg_send![field, setClearButtonMode: CLEAR_WHILE_EDITING];
            });
            let _: () = msg_send![&*alert, addTextFieldWithConfigurationHandler: &*configure];
        }

        let slot = Arc::new(Mutex::new(Some(tx)));
        // Weak reference prevents a retain cycle between the alert, its actions, and these closures.
        let weak_cancel = Weak::from_retained(&alert);
        let cancel_slot = Arc::clone(&slot);
        let cancel_block = RcBlock::new(move |_action: *mut AnyObject| {
            if secret_kind {
                if let Some(a) = weak_cancel.load() {
                    let _ = take_and_clear_secret(&a);
                }
            }
            if let Some(sender) = cancel_slot.lock().ok().and_then(|mut g| g.take()) {
                let _ = sender.send(Ok(Reply::Cancel));
            }
        });
        let cancel_action: Retained<AnyObject> = msg_send![
            action_class,
            actionWithTitle: &*NSString::from_str("Cancel"),
            style: ACTION_CANCEL,
            handler: &*cancel_block,
        ];
        let _: () = msg_send![&*alert, addAction: &*cancel_action];

        let weak_ok = Weak::from_retained(&alert);
        let ok_slot = Arc::clone(&slot);
        let ok_block = RcBlock::new(move |_action: *mut AnyObject| {
            let reply = if secret_kind {
                let secret = weak_ok.load().map(|a| take_and_clear_secret(&a)).unwrap_or_default();
                if secret.is_empty() { Reply::Cancel } else { Reply::Secret(secret) }
            } else {
                Reply::Yes
            };
            if let Some(sender) = ok_slot.lock().ok().and_then(|mut g| g.take()) {
                let _ = sender.send(Ok(reply));
            }
        });
        let ok_style = if ask.warning.is_some() { ACTION_DESTRUCTIVE } else { ACTION_DEFAULT };
        let ok_action: Retained<AnyObject> = msg_send![
            action_class,
            actionWithTitle: &*NSString::from_str(ask.action),
            style: ok_style,
            handler: &*ok_block,
        ];
        let _: () = msg_send![&*alert, addAction: &*ok_action];
        if ask.warning.is_none() {
            let _: () = msg_send![&*alert, setPreferredAction: &*ok_action];
        }

        let no_completion: Option<&Block<dyn Fn()>> = None;
        let _: () = msg_send![
            &*host,
            presentViewController: &*alert,
            animated: Bool::YES,
            completion: no_completion,
        ];
        Ok(())
    }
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
mod tests {
    use super::*;
    use crate::own_storage::pin::PinRequest;
    use crate::own_storage::pin::StorageKind;

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";

    fn s3(endpoint: &str, style: Style, key: &str) -> Pin {
        Pin::parse(&PinRequest::S3 { account: ACCOUNT.into(), endpoint: endpoint.into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style, key_id: key.into() }).unwrap()
    }

    fn dav(address: &str) -> Pin {
        Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: address.into(), user: "anna".into() }).unwrap()
    }

    fn row<'a>(ask: &'a Ask, label: &str) -> Option<&'a str> {
        ask.rows.iter().find(|(l, _)| *l == label).map(|(_, v)| v.as_str())
    }

    #[test]
    fn rule_1_names_the_storage_as_the_pin_holds_it_a_row_each() {
        let ask = for_pin(&s3("https://nas.example.net:9000", Style::Path, "PNTESTKEY0000001"), Before::None);
        assert_eq!((ask.kind, ask.heading, ask.action, ask.field), (Kind::Secret, "Connect your storage", "Connect", "Secret access key"));
        assert_eq!(ask.lead, "Paste your secret access key to connect this storage.");
        assert_eq!(
            ask.rows,
            vec![
                ("Server", "nas.example.net:9000".to_string()),
                ("Bucket", "privacynotes".to_string()),
                ("Access key", "PNTESTKEY0000001".to_string()),
                ("Account", "d17e43\u{2026}1a85".to_string()),
            ]
        );
        assert_eq!(ask.warning, None);
        // The host-name style names the host the requests go to.
        let ask = for_pin(&s3("https://s3.example.com", Style::Host, "PN7QK3M2H8XD4T6W"), Before::None);
        assert_eq!(row(&ask, "Server"), Some("privacynotes.s3.example.com"));
        let ask = for_pin(&dav("https://cloud.example.net/remote.php/dav/files/anna/Privacy%20Notes"), Before::None);
        assert_eq!(ask.lead, "Type your password to connect this folder.");
        assert_eq!((row(&ask, "Server"), row(&ask, "Folder"), row(&ask, "User")), (Some("cloud.example.net"), Some("/remote.php/dav/files/anna/Privacy%20Notes/"), Some("anna")));
        assert_eq!(ask.field, "Password");
        // The host as it is reached: in punycode, so a look-alike shows as what it is.
        let ask = for_pin(&dav("https://bücher.example/dav"), Before::None);
        assert_eq!(row(&ask, "Server"), Some("xn--bcher-kva.example"));
    }

    #[test]
    fn a_new_storage_says_what_changes_and_what_it_replaces() {
        let old = s3("https://nas.example.net:9000", Style::Path, "PN7QK3M2H8XD4T6W");
        let new = s3("https://nas.example.net:9000", Style::Path, "R4T9WQ6LZ2MB8YEA");
        let ask = for_pin(&new, Before::Pin(&old));
        assert_eq!((ask.heading, ask.action), ("Change your storage", "Switch"));
        assert_eq!(ask.lead, "The key changes. Paste its secret access key to switch.");
        assert_eq!(row(&ask, "Access key"), Some("R4T9WQ6LZ2MB8YEA"));
        assert_eq!(row(&ask, "Replaces"), Some("bucket privacynotes at nas.example.net:9000, key PN7QK3M2H8XD4T6W"));
        let moved = s3("https://other.example.net", Style::Path, "R4T9WQ6LZ2MB8YEA");
        assert!(for_pin(&moved, Before::Pin(&old)).lead.starts_with("The host, the port and the key change."));
        // The same storage again asks as the first time.
        assert_eq!(for_pin(&old, Before::Pin(&old)).heading, "Connect your storage");
    }

    #[test]
    fn a_change_of_kind_says_so_first() {
        let old = s3("https://nas.example.net:9000", Style::Path, "PN7QK3M2H8XD4T6W");
        let new = dav("https://c1oud.example.net/PrivacyNotes");
        let ask = for_pin(&new, Before::Pin(&old));
        assert_eq!(ask.warning, Some(KIND_WARNING));
        assert!(ask.lead.starts_with("S3 to WebDAV."), "{}", ask.lead);
        assert_eq!(row(&ask, "Replaces"), Some("S3: bucket privacynotes at nas.example.net:9000, key PN7QK3M2H8XD4T6W"));
        assert_eq!(row(&ask, "Server"), Some("c1oud.example.net"));
        // After a removal only the kind, host and port are left to compare.
        let last = Last { kind: StorageKind::S3, host: "nas.example.net".into(), port: Some(9000) };
        let ask = for_pin(&new, Before::Last(&last));
        assert_eq!((ask.warning, row(&ask, "Replaces")), (Some(KIND_WARNING), Some("S3: nas.example.net:9000")));
        let same = Last { kind: StorageKind::Webdav, host: "c1oud.example.net".into(), port: None };
        assert_eq!(for_pin(&new, Before::Last(&same)).heading, "Connect your storage");
        let moved = Last { kind: StorageKind::Webdav, host: "cloud.example.net".into(), port: None };
        let ask = for_pin(&new, Before::Last(&moved));
        assert_eq!((ask.warning, row(&ask, "Replaces")), (None, Some("WebDAV: cloud.example.net")));
    }

    #[test]
    fn the_style_window_names_the_new_host_and_takes_no_keys() {
        let ask = for_style(&s3("https://s3.example.com", Style::Host, "PN7QK3M2H8XD4T6W"));
        assert_eq!((ask.kind, ask.field, ask.action), (Kind::Confirm, "", "Use it"));
        assert_eq!(row(&ask, "Server"), Some("privacynotes.s3.example.com"));
        assert!(ask.lead.contains("the bucket in the host name") && ask.lead.ends_with("The secret you typed is kept."));
    }

    #[test]
    fn the_secret_alone_names_the_storage_in_use() {
        let ask = for_secret(&dav("https://cloud.example.net/dav"));
        assert_eq!((ask.kind, ask.heading, ask.action, ask.lead.as_str()), (Kind::Secret, "Enter your storage secret", "Save", "Type your password again."));
        assert_eq!((row(&ask, "Server"), row(&ask, "Folder"), row(&ask, "User")), (Some("cloud.example.net"), Some("/dav/"), Some("anna")));
    }

    use crate::own_storage::pin::RestoreRequest;

    #[test]
    fn the_restore_window_says_its_secret_is_held_for_the_restore_only() {
        let restore = for_restore(&RestorePin::parse(&RestoreRequest::S3 {
            endpoint: "https://s3.example.net".into(),
            bucket: "notes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "AKIAEXAMPLE".into(),
        }).unwrap(), Before::None);
        assert_eq!(restore.note, Some(RESTORE_NOTE));
        assert!(!RESTORE_NOTE.contains("Stays on this"));
        assert_eq!(for_restore_continue(&RestorePin::parse(&RestoreRequest::S3 {
            endpoint: "https://s3.example.net".into(),
            bucket: "notes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "AKIAEXAMPLE".into(),
        }).unwrap()).note, None);
    }

    #[test]
    fn the_restore_window_names_the_storage_and_no_account() {
        let s3 = |endpoint: &str, style| RestorePin::parse(&RestoreRequest::S3 { endpoint: endpoint.into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style, key_id: "PNTESTKEY0000001".into() }).unwrap();
        let ask = for_restore(&s3("https://nas.example.net:9000", Style::Path), Before::None);
        assert_eq!((ask.kind, ask.heading, ask.action, ask.field), (Kind::Secret, "Restore from your storage", "Restore", "Secret access key"));
        assert_eq!(
            ask.rows,
            vec![
                ("Kind", "S3".to_string()),
                ("Server", "nas.example.net:9000".to_string()),
                ("Bucket", "privacynotes".to_string()),
                ("Access key", "PNTESTKEY0000001".to_string()),
            ]
        );
        // It says first that the app only reads, and asks for the secret.
        assert_eq!(ask.lead, "PrivacyNotes only reads from this storage. Paste its secret access key to restore your notes.");
        assert_eq!(ask.warning, None, "no storage before it, no warning");
        // The host-name style names the host the requests go to.
        assert_eq!(row(&for_restore(&s3("https://s3.example.com", Style::Host), Before::None), "Server"), Some("privacynotes.s3.example.com"));
        let dav = RestorePin::parse(&RestoreRequest::Webdav { address: "https://bücher.example:8443/remote.php/dav/files/anna/Privacy%20Notes".into(), user: "anna".into() }).unwrap();
        let ask = for_restore(&dav, Before::None);
        assert_eq!((ask.kind, ask.heading, ask.action, ask.field), (Kind::Secret, "Restore from your storage", "Restore", "Password"));
        assert_eq!(ask.lead, "PrivacyNotes only reads from this folder. Type its password to restore your notes.");
        assert_eq!(
            ask.rows,
            vec![
                ("Kind", "WebDAV".to_string()),
                ("Server", "xn--bcher-kva.example:8443".to_string()),
                ("Folder", "/remote.php/dav/files/anna/Privacy%20Notes/".to_string()),
                ("User", "anna".to_string()),
            ]
        );
        for ask in [for_restore(&dav, Before::None), for_restore(&s3("https://nas.example.net:9000", Style::Path), Before::None)] {
            assert!(ask.rows.iter().all(|(label, _)| *label != "Account" && *label != "Replaces" && *label != USED_ROW), "no account and, with no storage before it, none named: {:?}", ask.rows);
            assert!(!ask.text().contains("Account"), "{}", ask.text());
        }
        // The longest folder and user are cut as in every window; the server shows whole.
        let long = RestorePin::parse(&RestoreRequest::Webdav { address: format!("https://{}.example:65535/{}", "z".repeat(63), "f".repeat(900)), user: "u".repeat(256) }).unwrap();
        let ask = for_restore(&long, Before::None);
        assert_eq!(row(&ask, "Server"), Some(format!("{}.example:65535", "z".repeat(63)).as_str()));
        assert!(row(&ask, "Folder").unwrap().contains('\u{2026}') && row(&ask, "User").unwrap().contains('\u{2026}'));
    }

    #[test]
    fn the_restore_window_names_the_storage_this_device_used_when_it_differs() {
        let restore_dav = |address: &str| RestorePin::parse(&RestoreRequest::Webdav { address: address.into(), user: "anna".into() }).unwrap();
        let look_alike = restore_dav("https://c1oud.example.net/PrivacyNotes");
        // An S3 pin in use, and a WebDAV restore: the warning first, and the old storage named whole.
        let old = s3("https://nas.example.net:9000", Style::Path, "PN7QK3M2H8XD4T6W");
        let ask = for_restore(&look_alike, Before::Pin(&old));
        assert_eq!(ask.warning, Some(KIND_WARNING));
        assert_eq!(row(&ask, USED_ROW), Some("S3: bucket privacynotes at nas.example.net:9000, key PN7QK3M2H8XD4T6W"));
        assert_eq!((ask.heading, ask.action, row(&ask, "Server")), ("Restore from your storage", "Restore", Some("c1oud.example.net")));
        assert!(ask.text().starts_with(KIND_WARNING), "{}", ask.text());
        // After a removal, only the kind, host and port the device kept.
        let last = Last { kind: StorageKind::S3, host: "nas.example.net".into(), port: Some(9000) };
        let ask = for_restore(&look_alike, Before::Last(&last));
        assert_eq!((ask.warning, row(&ask, USED_ROW)), (Some(KIND_WARNING), Some("S3: nas.example.net:9000")));
        // WebDAV before and WebDAV now, at another host: no warning, but the old host is named.
        let ask = for_restore(&look_alike, Before::Pin(&dav("https://cloud.example.net/PrivacyNotes")));
        assert_eq!(ask.warning, None);
        assert!(row(&ask, USED_ROW).is_some_and(|used| used.starts_with("cloud.example.net,")), "{:?}", ask.rows);
        let moved = Last { kind: StorageKind::Webdav, host: "cloud.example.net".into(), port: None };
        assert_eq!((for_restore(&look_alike, Before::Last(&moved)).warning, row(&for_restore(&look_alike, Before::Last(&moved)), USED_ROW)), (None, Some("WebDAV: cloud.example.net")));
        // The same server as before keeps today's window: a device signed out of the same account.
        let same = Last { kind: StorageKind::Webdav, host: "c1oud.example.net".into(), port: None };
        // The same host on another port is another server: the row names the old one.
        let other_port = restore_dav("https://c1oud.example.net:8443/PrivacyNotes");
        assert_eq!((for_restore(&other_port, Before::Last(&same)).warning, row(&for_restore(&other_port, Before::Last(&same)), USED_ROW)), (None, Some("WebDAV: c1oud.example.net")));
        assert!(row(&for_restore(&other_port, Before::Pin(&dav("https://c1oud.example.net/PrivacyNotes"))), USED_ROW).is_some_and(|used| used.starts_with("c1oud.example.net,")));
        assert_eq!(for_restore(&look_alike, Before::Last(&same)), for_restore(&look_alike, Before::None));
        assert_eq!(for_restore(&look_alike, Before::Pin(&dav("https://c1oud.example.net/Other"))), for_restore(&look_alike, Before::None));
        // The window that asks to go on keeps the rows of a window with nothing before it.
        assert_eq!(for_restore_continue(&look_alike).rows, for_restore(&look_alike, Before::None).rows);
    }

    #[test]
    fn the_window_that_asks_to_go_on_names_the_same_storage_and_takes_no_secret() {
        let s3 = RestorePin::parse(&RestoreRequest::S3 { endpoint: "https://s3.example.com".into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style: Style::Host, key_id: "PN7QK3M2H8XD4T6W".into() }).unwrap();
        let dav = RestorePin::parse(&RestoreRequest::Webdav { address: "https://cloud.example.net/dav".into(), user: "anna".into() }).unwrap();
        for pin in [&s3, &dav] {
            let (first, ask) = (for_restore(pin, Before::None), for_restore_continue(pin));
            // The same rows as the window that took the secret, so the person sees which storage goes on being read.
            assert_eq!(ask.rows, first.rows);
            assert_eq!((ask.kind, ask.field, ask.heading, ask.action, ask.warning), (Kind::Confirm, "", "Restore from your storage", "Go on", None));
            assert!(ask.rows.iter().all(|(label, _)| *label != "Account"));
        }
        assert_eq!(for_restore_continue(&s3).lead, "The restore is still running. Go on reading from this storage?");
        assert_eq!(for_restore_continue(&dav).lead, "The restore is still running. Go on reading from this folder?");
        assert_eq!(row(&for_restore_continue(&s3), "Server"), Some("privacynotes.s3.example.com"));
    }

    #[test]
    fn the_whole_window_as_lines_for_the_alert() {
        let old = s3("https://nas.example.net:9000", Style::Path, "PN7QK3M2H8XD4T6W");
        let ask = for_pin(&dav("https://c1oud.example.net/PrivacyNotes"), Before::Pin(&old));
        let text = ask.text();
        assert!(text.starts_with(&format!("{KIND_WARNING}\nS3 to WebDAV.")), "{text}");
        assert!(text.contains("\nServer: c1oud.example.net\nFolder: /PrivacyNotes/\nUser: anna\n"), "{text}");
    }

    #[test]
    fn a_long_folder_is_cut_in_the_middle_and_the_window_stays_short() {
        let old = Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: format!("https://cloud.example.net/{}", "a".repeat(900)), user: "anna".into() }).unwrap();
        let new = dav("https://c1oud.example.net/PrivacyNotes");
        let ask = for_pin(&new, Before::Pin(&old));
        assert!(row(&ask, "Replaces").unwrap().contains('\u{2026}'));
        assert_eq!(row(&ask, "Folder"), Some("/PrivacyNotes/"));
        assert!(ask.text().chars().count() < 600, "{}", ask.text().chars().count());
    }

    #[test]
    fn the_longest_values_fit_and_the_server_shows_whole() {
        let host = |c: char| format!("{}.{}.{}.{}.example", c.to_string().repeat(63), c.to_string().repeat(63), c.to_string().repeat(63), c.to_string().repeat(45));
        let long = |c: char| Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: format!("https://{}:65535/{}", host(c), "f".repeat(900)), user: "u".repeat(256) }).unwrap();
        let (old, new) = (long('a'), long('z'));
        for ask in [for_pin(&new, Before::Pin(&old)), for_pin(&new, Before::None), for_secret(&new)] {
            assert_eq!(row(&ask, "Server"), Some(format!("{}:65535", host('z')).as_str()), "the server whole");
            assert!(row(&ask, "Folder").unwrap().contains('\u{2026}') && row(&ask, "User").unwrap().contains('\u{2026}'));
            assert!(ask.text().chars().count() < 1200, "{}", ask.text().chars().count());
        }
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    #[test]
    fn the_apple_alert_carries_the_note_for_secrets_and_not_for_confirms() {
        let secret = for_pin(&s3("https://nas.example.net:9000", Style::Path, "PN7QK3M2H8XD4T6W"), Before::None);
        assert!(platform::informative_text(&secret).ends_with(NOTE));
        let restore = for_restore(&RestorePin::parse(&RestoreRequest::S3 {
            endpoint: "https://s3.example.net".into(),
            bucket: "notes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "AKIAEXAMPLE".into(),
        }).unwrap(), Before::None);
        assert!(platform::informative_text(&restore).ends_with(RESTORE_NOTE));
        let confirm = for_style(&s3("https://s3.example.com", Style::Host, "PN7QK3M2H8XD4T6W"));
        assert!(!platform::informative_text(&confirm).contains(NOTE));
    }

    #[cfg(desktop)]
    #[test]
    fn the_theme_comes_from_the_shell_colour_light_or_dark_only() {
        let seen = |c: [u8; 3]| {
            note_app_theme(c);
            APP_THEME.load(std::sync::atomic::Ordering::Relaxed)
        };
        // The app's light and dark shells, and two of its other themes.
        assert_eq!((seen([0xFF, 0xFF, 0xFF]), seen([0x22, 0x20, 0x1E]), seen([0xF5, 0xF0, 0xE6]), seen([0x1A, 0x18, 0x16])), (0, 1, 0, 1));
    }
}
