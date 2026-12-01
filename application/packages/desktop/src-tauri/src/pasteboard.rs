//! The pictures of the web archive that Safari puts on the pasteboard.
//!
//! A copy of a page selection in Safari writes a web archive
//! (`com.apple.webarchive`) that holds the bytes of every picture in it. The
//! web view hands the page the pasted HTML with each picture as its `https:`
//! address, and the page policy keeps the page off other hosts, so those
//! bytes are reachable only from here. The command takes no argument: it
//! answers from the pasteboard alone and fetches nothing, so a caller cannot
//! point it anywhere.
//!
//! Bound with `msg_send!` rather than the `objc2-app-kit` / `objc2-ui-kit`
//! bindings, so no new package enters Cargo.lock - the same trade
//! `file_assoc.rs` and `biometric.rs` make.
//!
//! Spec: docs/internal/specs/paste-pictures.md (section 3.4)

use std::sync::atomic::AtomicU64;
use serde::Serialize;

/// Maximum secret length accepted by `pasteboard_copy_secret` (256 KiB).
const MAX_SECRET_BYTES: usize = 256 * 1024;
/// Maximum auto-clear delay in seconds (1 hour). `0` copies without scheduling a clear.
const MAX_CLEAR_AFTER_SECS: u64 = 3600;
/// Monotonic generation counter so a newer secret copy supersedes an older clear timer.
#[cfg_attr(any(target_os = "ios", target_os = "android"), allow(dead_code))]
static COPY_GEN: AtomicU64 = AtomicU64::new(0);

fn validate_secret_copy(text: &str, clear_after_secs: u64) -> Result<u64, String> {
    if text.len() > MAX_SECRET_BYTES {
        return Err("secret too large for clipboard".into());
    }
    Ok(clear_after_secs.min(MAX_CLEAR_AFTER_SECS))
}

/// One picture of the archive. `data` is base64, because the page receives a
/// JSON answer.
#[derive(Serialize)]
pub struct ArchivePicture {
    url: String,
    mime: String,
    data: String,
}

/// A count, the largest per-file cap of any tier, and a total well under what
/// a phone holds comfortably: the base64 answer and its decode are copies too.
/// Safari's archive holds display-size pictures, so the total loses nothing.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_PICTURES: usize = 30;
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_PICTURE_BYTES: usize = 50 * 1000 * 1000;
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_TOTAL_BYTES: usize = 40 * 1000 * 1000;
/// The archive itself is parsed whole by Foundation, so it is refused above
/// this size before any parse, and only this many entries are looked at.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_ARCHIVE_BYTES: usize = 60 * 1000 * 1000;
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_ENTRIES: usize = 500;
/// Longer strings are not an address or a type we can use.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
const MAX_STRING_BYTES: usize = 16 * 1024;

/// Write a vault secret to the OS clipboard with concealed/sensitive flags so
/// clipboard managers and OS clipboard history ignore it, and auto-clear after
/// `clear_after_secs` seconds (if > 0) only if nothing else replaced it.
///
/// Android handles this directly through `MainActivity.ClipboardBridge` so it
/// can attach `EXTRA_IS_SENSITIVE` and sweep on `onResume` without extra JNI.
#[tauri::command]
pub async fn pasteboard_copy_secret(
    #[allow(unused_variables)] app: tauri::AppHandle,
    text: String,
    clear_after_secs: u64,
) -> Result<(), String> {
    let secs = validate_secret_copy(&text, clear_after_secs)?;
    #[cfg(target_os = "macos")]
    {
        apple::copy_secret_macos(&text, secs)
    }
    #[cfg(target_os = "ios")]
    {
        apple::copy_secret_ios(&text, secs)
    }
    #[cfg(target_os = "windows")]
    {
        win::copy_secret(&text, secs)
    }
    #[cfg(target_os = "linux")]
    {
        linux::copy_secret(app, text, secs)
    }
    #[cfg(target_os = "android")]
    {
        let _ = (text, secs);
        Ok(())
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "ios",
        target_os = "windows",
        target_os = "linux",
        target_os = "android"
    )))]
    {
        let _ = (text, secs);
        Err("unsupported platform".into())
    }
}

/// `async` so the read runs off the main thread: iOS can hold the read until
/// the reader answers its "Allow Paste" question.
#[tauri::command]
pub async fn pasteboard_pictures() -> Vec<ArchivePicture> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        apple::read()
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        Vec::new()
    }
}

#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple {
    use std::ffi::{c_char, c_void, CStr};

    use objc2::msg_send;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;

    use super::{
        base64, ArchivePicture, MAX_ARCHIVE_BYTES, MAX_ENTRIES, MAX_PICTURES, MAX_PICTURE_BYTES,
        MAX_STRING_BYTES, MAX_TOTAL_BYTES,
    };

    /// The modern type, then the name older WebKit writes.
    const TYPES: [&str; 2] = ["com.apple.webarchive", "Apple Web Archive pasteboard type"];

    pub fn read() -> Vec<ArchivePicture> {
        autoreleasepool(|_| archive_data().map(|data| parse(&data)).unwrap_or_default())
    }

    fn one_item_array(item: &AnyObject) -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"NSArray")?;
        unsafe { msg_send![class, arrayWithObject: item] }
    }

    /// The types are checked first with a call that reads no content, so a
    /// paste with no archive never touches the pasteboard data.
    #[cfg(target_os = "macos")]
    fn archive_data() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"NSPasteboard")?;
        let board: Option<Retained<AnyObject>> = unsafe { msg_send![class, generalPasteboard] };
        let board = board?;
        for name in TYPES {
            let ty = NSString::from_str(name);
            let list = one_item_array(&ty)?;
            let found: Option<Retained<AnyObject>> =
                unsafe { msg_send![&*board, availableTypeFromArray: &*list] };
            if found.is_none() {
                continue;
            }
            let data: Option<Retained<AnyObject>> = unsafe { msg_send![&*board, dataForType: &*ty] };
            if data.is_some() {
                return data;
            }
        }
        None
    }

    #[cfg(target_os = "ios")]
    fn archive_data() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"UIPasteboard")?;
        let board: Option<Retained<AnyObject>> = unsafe { msg_send![class, generalPasteboard] };
        let board = board?;
        for name in TYPES {
            let ty = NSString::from_str(name);
            let list = one_item_array(&ty)?;
            let has: bool = unsafe { msg_send![&*board, containsPasteboardTypes: &*list] };
            if !has {
                continue;
            }
            let data: Option<Retained<AnyObject>> =
                unsafe { msg_send![&*board, dataForPasteboardType: &*ty] };
            if data.is_some() {
                return data;
            }
        }
        None
    }

    fn is_kind(obj: &AnyObject, class_name: &CStr) -> bool {
        let Some(class) = AnyClass::get(class_name) else { return false };
        unsafe { msg_send![obj, isKindOfClass: class] }
    }

    fn value(dict: &AnyObject, key: &str) -> Option<Retained<AnyObject>> {
        let key = NSString::from_str(key);
        unsafe { msg_send![dict, objectForKey: &*key] }
    }

    fn string(obj: &AnyObject) -> Option<String> {
        if !is_kind(obj, c"NSString") {
            return None;
        }
        let len: usize = unsafe { msg_send![obj, length] };
        if len > MAX_STRING_BYTES {
            return None;
        }
        let raw: *const c_char = unsafe { msg_send![obj, UTF8String] };
        if raw.is_null() {
            return None;
        }
        Some(unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned())
    }

    fn bytes(obj: &AnyObject) -> Option<Vec<u8>> {
        if !is_kind(obj, c"NSData") {
            return None;
        }
        let len: usize = unsafe { msg_send![obj, length] };
        if len == 0 || len > MAX_PICTURE_BYTES {
            return None;
        }
        let ptr: *const c_void = unsafe { msg_send![obj, bytes] };
        if ptr.is_null() {
            return None;
        }
        Some(unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), len) }.to_vec())
    }

    fn parse(data: &AnyObject) -> Vec<ArchivePicture> {
        let mut out = Vec::new();
        if !is_kind(data, c"NSData") {
            return out;
        }
        let archive_len: usize = unsafe { msg_send![data, length] };
        if archive_len == 0 || archive_len > MAX_ARCHIVE_BYTES {
            return out;
        }
        let Some(class) = AnyClass::get(c"NSPropertyListSerialization") else { return out };
        let plist: Option<Retained<AnyObject>> = unsafe {
            msg_send![
                class,
                propertyListWithData: data,
                options: 0usize,
                format: std::ptr::null_mut::<usize>(),
                error: std::ptr::null_mut::<*mut AnyObject>()
            ]
        };
        let Some(plist) = plist else { return out };
        if !is_kind(&plist, c"NSDictionary") {
            return out;
        }
        let Some(resources) = value(&plist, "WebSubresources") else { return out };
        if !is_kind(&resources, c"NSArray") {
            return out;
        }
        let count: usize = unsafe { msg_send![&*resources, count] };
        let mut total = 0usize;
        for i in 0..count.min(MAX_ENTRIES) {
            if out.len() >= MAX_PICTURES {
                break;
            }
            let item: Option<Retained<AnyObject>> = unsafe { msg_send![&*resources, objectAtIndex: i] };
            let Some(item) = item else { continue };
            if !is_kind(&item, c"NSDictionary") {
                continue;
            }
            let mime = value(&item, "WebResourceMIMEType").and_then(|m| string(&m)).unwrap_or_default();
            if !mime.starts_with("image/") {
                continue;
            }
            let Some(url) = value(&item, "WebResourceURL").and_then(|u| string(&u)) else { continue };
            let Some(raw) = value(&item, "WebResourceData").and_then(|d| bytes(&d)) else { continue };
            total += raw.len();
            if total > MAX_TOTAL_BYTES {
                break;
            }
            out.push(ArchivePicture { url, mime, data: base64(&raw) });
        }
        out
    }

    /// macOS: write UTF-8 text alongside `org.nspasteboard.ConcealedType` and
    /// `org.nspasteboard.TransientType` so clipboard managers (Maccy, Raycast,
    /// Alfred, Universal Clipboard) ignore secrets. Auto-clear checks the
    /// monotonic `changeCount` without ever reading back clipboard contents.
    #[cfg(target_os = "macos")]
    pub fn copy_secret_macos(text: &str, clear_after_secs: u64) -> Result<(), String> {
        let gen = super::COPY_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let saved_count = write_macos_concealed(text)?;
        if clear_after_secs > 0 {
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(clear_after_secs)).await;
                if super::COPY_GEN.load(std::sync::atomic::Ordering::SeqCst) != gen {
                    return;
                }
                clear_macos_if_unchanged(saved_count);
            });
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    pub(super) fn write_macos_concealed(text: &str) -> Result<isize, String> {
        autoreleasepool(|_| {
            let pb_class = AnyClass::get(c"NSPasteboard").ok_or("NSPasteboard unavailable")?;
            let board: Option<Retained<AnyObject>> = unsafe { msg_send![pb_class, generalPasteboard] };
            let board = board.ok_or("generalPasteboard unavailable")?;
            let _: isize = unsafe { msg_send![&*board, clearContents] };

            let ns_text = NSString::from_str(text);
            let ty_text = NSString::from_str("public.utf8-plain-text");
            let ok: bool = unsafe { msg_send![&*board, setString: &*ns_text, forType: &*ty_text] };
            if !ok {
                return Err("pasteboard write failed".into());
            }

            if let Some(data_class) = AnyClass::get(c"NSData") {
                let empty: Option<Retained<AnyObject>> = unsafe { msg_send![data_class, data] };
                if let Some(empty) = empty {
                    for marker in ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"] {
                        let ty = NSString::from_str(marker);
                        let _: bool = unsafe { msg_send![&*board, setData: &*empty, forType: &*ty] };
                    }
                }
            }
            let count: isize = unsafe { msg_send![&*board, changeCount] };
            Ok(count)
        })
    }

    #[cfg(target_os = "macos")]
    pub(super) fn clear_macos_if_unchanged(saved_count: isize) -> bool {
        autoreleasepool(|_| {
            let Some(pb_class) = AnyClass::get(c"NSPasteboard") else { return false };
            let board: Option<Retained<AnyObject>> = unsafe { msg_send![pb_class, generalPasteboard] };
            let Some(board) = board else { return false };
            let current: isize = unsafe { msg_send![&*board, changeCount] };
            if current == saved_count {
                let _: isize = unsafe { msg_send![&*board, clearContents] };
                return true;
            }
            false
        })
    }

    /// iOS: write via `setItems:options:` with `UIPasteboardOptionLocalOnly`
    /// (blocks Handoff / Universal Clipboard) and, when `clear_after_secs > 0`,
    /// `UIPasteboardOptionExpirationDate` so iOS expires the secret natively
    /// even if the app is backgrounded or terminated, with zero paste prompts.
    #[cfg(target_os = "ios")]
    pub fn copy_secret_ios(text: &str, clear_after_secs: u64) -> Result<(), String> {
        #[link(name = "UIKit", kind = "framework")]
        extern "C" {
            static UIPasteboardOptionLocalOnly: *const AnyObject;
            static UIPasteboardOptionExpirationDate: *const AnyObject;
        }
        autoreleasepool(|_| {
            let pb_class = AnyClass::get(c"UIPasteboard").ok_or("UIPasteboard unavailable")?;
            let board: Option<Retained<AnyObject>> = unsafe { msg_send![pb_class, generalPasteboard] };
            let board = board.ok_or("generalPasteboard unavailable")?;

            let ns_text = NSString::from_str(text);
            let uti_text = NSString::from_str("public.utf8-plain-text");
            let dict_class = AnyClass::get(c"NSDictionary").ok_or("NSDictionary unavailable")?;
            let item: Option<Retained<AnyObject>> = unsafe {
                msg_send![dict_class, dictionaryWithObject: &*ns_text, forKey: &*uti_text]
            };
            let item = item.ok_or("failed to build pasteboard item")?;
            let items = one_item_array(&item).ok_or("failed to build pasteboard items array")?;

            let mut_dict_class = AnyClass::get(c"NSMutableDictionary").ok_or("NSMutableDictionary unavailable")?;
            let options: Option<Retained<AnyObject>> = unsafe { msg_send![mut_dict_class, dictionary] };
            let options = options.ok_or("failed to build pasteboard options")?;

            let local_key = unsafe { UIPasteboardOptionLocalOnly };
            if !local_key.is_null() {
                if let Some(num_class) = AnyClass::get(c"NSNumber") {
                    let yes: Option<Retained<AnyObject>> = unsafe { msg_send![num_class, numberWithBool: true] };
                    if let Some(yes) = yes {
                        let _: () = unsafe { msg_send![&*options, setObject: &*yes, forKey: local_key] };
                    }
                }
            }

            if clear_after_secs > 0 {
                let exp_key = unsafe { UIPasteboardOptionExpirationDate };
                if !exp_key.is_null() {
                    if let Some(date_class) = AnyClass::get(c"NSDate") {
                        let date: Option<Retained<AnyObject>> = unsafe {
                            msg_send![date_class, dateWithTimeIntervalSinceNow: clear_after_secs as f64]
                        };
                        if let Some(date) = date {
                            let _: () = unsafe { msg_send![&*options, setObject: &*date, forKey: exp_key] };
                        }
                    }
                }
            }

            let _: () = unsafe { msg_send![&*board, setItems: &*items, options: &*options] };
            Ok(())
        })
    }
}

#[cfg(target_os = "windows")]
mod win {
    use std::ptr::copy_nonoverlapping;
    use std::sync::atomic::Ordering;

    use windows::core::w;
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard,
        RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    const CF_UNICODETEXT: u32 = 13;

    unsafe fn set_global_bytes(format: u32, bytes: &[u8]) -> Result<(), String> {
        let hmem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, bytes.len())
            .map_err(|e| format!("GlobalAlloc failed: {e}"))?;
        let ptr = GlobalLock(hmem);
        if ptr.is_null() {
            let _ = GlobalFree(Some(hmem));
            return Err("GlobalLock failed".into());
        }
        copy_nonoverlapping(bytes.as_ptr(), ptr.cast::<u8>(), bytes.len());
        let _ = GlobalUnlock(hmem);
        if SetClipboardData(format, Some(HANDLE(hmem.0))).is_err() {
            let _ = GlobalFree(Some(hmem));
            return Err("SetClipboardData failed".into());
        }
        Ok(())
    }

    pub fn copy_secret(text: &str, clear_after_secs: u64) -> Result<(), String> {
        let gen = super::COPY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let utf16: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let utf16_bytes = unsafe {
            std::slice::from_raw_parts(utf16.as_ptr().cast::<u8>(), utf16.len() * 2)
        };
        let saved_seq = unsafe {
            OpenClipboard(None).map_err(|e| format!("OpenClipboard failed: {e}"))?;
            let res = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| format!("EmptyClipboard failed: {e}"))?;
                set_global_bytes(CF_UNICODETEXT, utf16_bytes)?;
                let excl = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
                if excl != 0 {
                    let _ = set_global_bytes(excl, &0u32.to_ne_bytes());
                }
                let no_hist = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
                if no_hist != 0 {
                    let _ = set_global_bytes(no_hist, &0u32.to_ne_bytes());
                }
                let no_cloud = RegisterClipboardFormatW(w!("CanUploadToCloudClipboard"));
                if no_cloud != 0 {
                    let _ = set_global_bytes(no_cloud, &0u32.to_ne_bytes());
                }
                Ok(())
            })();
            let _ = CloseClipboard();
            res?;
            GetClipboardSequenceNumber()
        };

        if clear_after_secs > 0 {
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(clear_after_secs)).await;
                if super::COPY_GEN.load(Ordering::SeqCst) != gen {
                    return;
                }
                unsafe {
                    if GetClipboardSequenceNumber() == saved_seq && OpenClipboard(None).is_ok() {
                        if GetClipboardSequenceNumber() == saved_seq {
                            let _ = EmptyClipboard();
                        }
                        let _ = CloseClipboard();
                    }
                }
            });
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::sync::atomic::Ordering;
    use sha2::{Digest, Sha256};

    pub fn copy_secret(app: tauri::AppHandle, text: String, clear_after_secs: u64) -> Result<(), String> {
        let gen = super::COPY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let expected_hash: [u8; 32] = Sha256::digest(text.as_bytes()).into();
        let (tx, rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
        app.run_on_main_thread(move || {
            let cb = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            cb.set_text(&text);
            cb.store();
            let _ = tx.send(Ok(()));
        })
        .map_err(|e| format!("main thread dispatch failed: {e}"))?;
        rx.recv().map_err(|_| "clipboard write cancelled".to_string())??;

        if clear_after_secs > 0 {
            let app_clear = app.clone();
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(clear_after_secs)).await;
                if super::COPY_GEN.load(Ordering::SeqCst) != gen {
                    return;
                }
                let _ = app_clear.run_on_main_thread(move || {
                    let cb = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
                    cb.request_text(move |cb_inner, current| {
                        if super::COPY_GEN.load(Ordering::SeqCst) != gen {
                            return;
                        }
                        if let Some(s) = current {
                            let got: [u8; 32] = Sha256::digest(s.as_bytes()).into();
                            if got == expected_hash {
                                cb_inner.set_text("");
                                cb_inner.clear();
                            }
                        }
                    });
                });
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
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

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_concealed_copy_clears_only_when_change_count_matches() {
        let count = super::apple::write_macos_concealed("pn-test-secret").unwrap();
        // Mismatched count simulates another app replacing the clipboard: must not clear.
        assert!(!super::apple::clear_macos_if_unchanged(count - 1));
        // Matching count clears cleanly.
        assert!(super::apple::clear_macos_if_unchanged(count));
        // Second call sees a new changeCount after clearContents and does nothing.
        assert!(!super::apple::clear_macos_if_unchanged(count));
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
}
