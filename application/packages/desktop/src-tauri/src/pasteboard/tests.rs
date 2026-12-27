#[cfg(target_os = "macos")]
pub(super) fn isolated_pasteboard() -> Option<objc2::rc::Retained<objc2::runtime::AnyObject>> {
    use objc2::{msg_send, rc::Retained, runtime::{AnyClass, AnyObject}};

    // Use a fresh, named board per test thread. The general pasteboard
    // belongs to the person running the suite.
    struct Board(Retained<AnyObject>);
    impl Drop for Board {
        fn drop(&mut self) {
            // SAFETY: this thread owns the uniquely named NSPasteboard.
            unsafe { let _: () = msg_send![&*self.0, releaseGlobally]; }
        }
    }
    fn create() -> Option<Board> {
        let class = AnyClass::get(c"NSPasteboard")?;
        // SAFETY: pasteboardWithUniqueName creates a new NSPasteboard.
        let pb: Option<Retained<AnyObject>> = unsafe { msg_send![class, pasteboardWithUniqueName] };
        pb.map(Board)
    }
    thread_local! {
        static PRIVATE: Option<Board> = create();
    }
    PRIVATE.with(|board| board.as_ref().map(|b| b.0.clone()))
}

use super::{base64, validate_secret_copy, MAX_CLEAR_AFTER_SECS, MAX_SECRET_BYTES};

#[test]
fn base64_matches_the_standard_alphabet_and_padding() {
    assert_eq!(base64(b""), "");
    assert_eq!(base64(b"f"), "Zg==");
    assert_eq!(base64(b"fo"), "Zm8=");
    assert_eq!(base64(b"foo"), "Zm9v");
    assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    assert_eq!(base64(&[0xff, 0xfe, 0x00]), "//4A");
}

#[test]
fn secret_copy_bounds_clamp_timeout_and_reject_oversized_text() {
    assert_eq!(validate_secret_copy("hunter2", 0).unwrap(), 0);
    assert_eq!(validate_secret_copy("hunter2", 30).unwrap(), 30);
    assert_eq!(validate_secret_copy("hunter2", 99_999).unwrap(), MAX_CLEAR_AFTER_SECS);
    let huge = "a".repeat(MAX_SECRET_BYTES + 1);
    assert!(validate_secret_copy(&huge, 30).is_err());
}

/// The tests below write the real pasteboard and share the owed clear.
#[cfg(target_os = "macos")]
static BOARD: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(target_os = "macos")]
fn board() -> std::sync::MutexGuard<'static, ()> {
    BOARD.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[test]
fn a_windows_write_uses_its_owner_and_marks_the_copy_before_close() {
    use std::cell::Cell;
    let attempts = Cell::new(0);
    let closed = Cell::new(false);
    let mut flags = Vec::new();
    let result = super::publish_windows(
        42, |owner| {
            assert_eq!(owner, 42);
            attempts.set(attempts.get() + 1);
            attempts.get() == 2
        },
        || Ok(()), |flag| flags.push(flag),
        || { assert!(!closed.get()); 73 }, || closed.set(true),
    );
    assert_eq!(result, Ok(73));
    assert!(closed.get());
    assert_eq!(flags, ["ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"]);
    let busy = super::publish_windows(42, |_| false, || panic!(), |_| panic!(), || panic!(), || panic!());
    assert_eq!(busy.unwrap_err(), "clipboard-busy");
    closed.set(false);
    let failed = super::publish_windows(
        42, |_| true, || Err("write".into()), |_| panic!(), || panic!(), || closed.set(true),
    );
    assert!(failed.is_err() && closed.get());
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[test]
fn windows_shutdown_can_clear_before_a_queued_timer_runs() {
    #[cfg(target_os = "macos")]
    let _board = board();
    super::record_copy(30, None, || Ok(44)).unwrap();
    let owner = std::thread::current().id();
    let (tx, rx) = std::sync::mpsc::channel();
    let reply = std::thread::spawn(move || super::queue_windows_copy(
        |job| tx.send(job).map_err(|_| ()), 30, None,
        move || { assert_eq!(owner, std::thread::current().id()); Ok(45) },
    )).join().unwrap().unwrap();
    let job = rx.recv().unwrap();
    assert!(super::PENDING_CLEAR.try_lock().is_ok());
    assert!(super::try_clear(None, |mark| Some(mark == 44)));
    job();
    let generation = reply.blocking_recv().unwrap().unwrap();
    let timer = || super::try_clear(Some(generation), |_| panic!());
    assert!(super::try_clear(None, |mark| Some(mark == 45)));
    assert!(!timer());
    assert!(super::queue_windows_copy(|_| Err(()), 30, None, || panic!()).is_err());
    let dropped = super::queue_windows_copy(|_| Ok(()), 30, None, || panic!()).unwrap();
    assert!(dropped.blocking_recv().is_err());
    let (tx, rx) = std::sync::mpsc::channel();
    let canceled = super::queue_windows_copy(|job| tx.send(job).map_err(|_| ()), 30, None, || panic!()).unwrap();
    drop(canceled);
    rx.recv().unwrap()();
    assert!(!super::try_clear(None, |_| panic!()));
}

#[cfg(target_os = "macos")]
#[test]
fn a_busy_clear_remains_due_and_a_write_owns_the_slot_until_recorded() {
    let _board = board();
    let gen = super::record_copy(30, None, || {
        assert!(super::PENDING_CLEAR.try_lock().is_err());
        Ok(45)
    }).unwrap();
    assert!(!super::try_clear(Some(gen), |_| None));
    assert!(super::try_clear(None, |mark| Some(mark == 45)));
    assert!(!super::try_clear(None, |_| Some(true)));
    let mut attempts = 0;
    assert!(super::retry_open(|| { attempts += 1; attempts == 3 }));
    assert_eq!(attempts, 3);
    assert!(!super::retry_open(|| false));
}

#[cfg(target_os = "macos")]
#[test]
fn a_wipe_retires_queued_writes_and_only_takes_its_own_timed_mark() {
    let _board = board();
    let start = || Some(super::pasteboard_begin_secret_session());
    let old = start();
    super::record_copy(30, old, || Ok(10)).unwrap();
    assert!(super::clear_matching(None, old, |mark| Some(mark == 10)));
    assert!(super::record_copy(30, old, || panic!()).is_err());
    let next = start();
    let unused = start();
    super::record_copy(30, next, || Ok(11)).unwrap();
    assert!(!super::clear_matching(None, old, |_| panic!()));
    assert!(super::clear_matching(None, next, |mark| Some(mark == 11)));
    let last = start();
    super::record_copy(30, last, || Ok(12)).unwrap();
    assert!(super::record_copy(30, unused, || panic!()).is_err());
    super::record_copy(0, last, || Ok(13)).unwrap();
    assert!(!super::clear_matching(None, last, |_| panic!()));
    let queued = start();
    assert!(!super::clear_matching(None, queued, |_| panic!()));
    assert!(super::record_copy(30, queued, || panic!()).is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn the_owed_clear_is_taken_once_and_only_by_its_own_copy() {
    let _board = board();
    let old = super::record_copy(30, None, || Ok(10)).unwrap();
    let new = super::record_copy(30, None, || Ok(11)).unwrap();
    assert!(!super::try_clear(Some(old), |_| panic!()));
    assert!(super::record_copy(30, None, || Err("busy".into())).is_err());
    assert!(super::try_clear(Some(new), |mark| Some(mark == 11)));
    assert!(!super::try_clear(None, |_| panic!()));
    super::record_copy(30, None, || Ok(12)).unwrap();
    super::record_copy(0, None, || Ok(13)).unwrap();
    assert!(!super::try_clear(None, |_| panic!()));
}

#[cfg(target_os = "macos")]
#[test]
fn macos_quit_clears_a_pending_secret_only_while_the_clipboard_holds_it() {
    let _board = board();
    let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    rt.block_on(quit_clear_cases());
}

#[cfg(target_os = "macos")]
async fn quit_clear_cases() {
    let count = || super::apple::write_macos_concealed("pn-test-probe").unwrap();

    // A secret still waiting for its timed clear is cleared at quit, once.
    super::apple::copy_secret_macos("pn-test-secret", 3600, None).unwrap();
    assert!(super::clear_pending_secret_at_quit());
    assert!(!super::clear_pending_secret_at_quit());

    // Something else was copied after the secret: quit leaves it alone.
    super::apple::copy_secret_macos("pn-test-secret", 3600, None).unwrap();
    let other = count();
    assert!(!super::clear_pending_secret_at_quit());
    assert!(!super::apple::clear_macos_if_unchanged(other - 1));
    assert!(super::apple::clear_macos_if_unchanged(other), "the other copy was cleared");

    // A copy that asked for no clear, or one that replaced a timed copy, is not cleared.
    super::apple::copy_secret_macos("pn-test-secret", 0, None).unwrap();
    assert!(!super::clear_pending_secret_at_quit());
    super::apple::copy_secret_macos("pn-test-secret", 3600, None).unwrap();
    super::apple::copy_secret_macos("pn-test-secret", 0, None).unwrap();
    assert!(!super::clear_pending_secret_at_quit());

    // The timed clear ran first: nothing is owed at quit.
    super::apple::copy_secret_macos("pn-test-secret", 1, None).unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    assert!(!super::clear_pending_secret_at_quit());
    let after = count();
    assert!(super::apple::clear_macos_if_unchanged(after));
}

#[cfg(target_os = "macos")]
#[test]
fn a_secret_item_is_complete_before_publication() {
    use objc2::{msg_send, rc::autoreleasepool, runtime::AnyObject};
    use objc2_foundation::NSString;
    autoreleasepool(|_| {
        let (item, options) = super::apple::secret_item("sample").unwrap();
        assert_eq!(options, 1);
        for kind in ["public.utf8-plain-text", "org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"] {
            // SAFETY: item is an unpublished NSPasteboardItem and the type is a live NSString.
            let data: *mut AnyObject = unsafe { msg_send![&*item, dataForType: &*NSString::from_str(kind)] };
            assert!(!data.is_null(), "{kind}");
        }
    });
}

#[cfg(target_os = "macos")]
#[test]
fn macos_concealed_copy_clears_only_when_change_count_matches() {
    let _board = board();
    let count = super::apple::write_macos_concealed("pn-test-secret").unwrap();
    // Mismatched count simulates another app replacing the clipboard: must not clear.
    assert!(!super::apple::clear_macos_if_unchanged(count - 1));
    // Matching count clears cleanly.
    assert!(super::apple::clear_macos_if_unchanged(count));
    // Second call sees a new changeCount after clearContents and does nothing.
    assert!(!super::apple::clear_macos_if_unchanged(count));
}

#[cfg(target_os = "linux")]
#[test]
fn linux_secret_targets_offer_text_and_the_kde_password_hint() {
    let targets = super::linux::SECRET_TARGETS;
    assert!(targets.contains(&("x-kde-passwordManagerHint", 1)));
    assert!(targets.contains(&("UTF8_STRING", 0)));
    assert_eq!(targets.iter().filter(|(_, info)| *info == 1).count(), 1);
}

/// Needs an X display:
/// `GDK_BACKEND=x11 xvfb-run -a cargo test --lib pasteboard -- --ignored`.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs an X display for a real GTK clipboard"]
fn linux_secret_copy_offers_the_kde_password_hint() {
    gtk::init().unwrap();
    let cb = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
    assert!(super::linux::write_secret(&cb, "pn-test-secret".into()));
    let targets: Vec<String> =
        cb.wait_for_targets().unwrap_or_default().iter().map(|a| a.name().to_string()).collect();
    assert!(targets.iter().any(|t| t == "x-kde-passwordManagerHint"), "targets: {targets:?}");
    assert!(targets.iter().any(|t| t == "COMPOUND_TEXT"), "targets: {targets:?}");
    let hint = cb.wait_for_contents(&gtk::gdk::Atom::intern("x-kde-passwordManagerHint"));
    assert_eq!(hint.map(|d| d.data()).as_deref(), Some(&b"secret"[..]));
    assert_eq!(cb.wait_for_text().as_deref(), Some("pn-test-secret"));
    cb.clear();
    assert_eq!(cb.wait_for_text(), None);
}

/// Manual: copy text and a picture in Safari on this Mac, then run
/// `cargo test --lib pasteboard -- --ignored --nocapture`.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "reads the real pasteboard after a Safari copy"]
fn reads_the_safari_archive_on_this_mac() {
    let pictures = super::apple::read();
    for p in &pictures {
        println!("{} {} {} base64 chars", p.url, p.mime, p.data.len());
    }
    assert!(!pictures.is_empty(), "no picture in the pasteboard's web archive");
}
