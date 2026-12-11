//! Linux: a modal GTK dialog with the main window as its transient parent,
//! on the main thread, where GTK lives, drawn in the app's look and light or
//! dark as the app is: the heading, the line, the storage as rows, the field
//! and a button that says what it does. The Yes or No is the same dialog with
//! no field. Paste works in its password field.

use super::{Ask, Kind, Reply, NOTE, TITLE};

pub(super) fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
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
    // SAFETY: dialog.run() has returned on the GTK main thread; dialog is destroyed once with no remaining borrows.
    unsafe { dialog.destroy() };
    Ok(match (response == gtk::ResponseType::Ok, secret) {
        (true, true) if !text.is_empty() => Reply::Secret(text),
        (true, false) => Reply::Yes,
        _ => Reply::Cancel,
    })
}
