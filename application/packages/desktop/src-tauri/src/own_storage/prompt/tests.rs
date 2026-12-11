#![cfg(test)]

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
