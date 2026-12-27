//! The pictures of the Safari web archive (`com.apple.webarchive`) on the
//! pasteboard, reachable only from here because the page policy keeps the page
//! off other hosts. The command takes no argument and fetches nothing, so a
//! caller cannot point it anywhere. Bound with `msg_send!`, so no new package
//! enters Cargo.lock.

use std::sync::atomic::AtomicU64;
use serde::Serialize;

/// Maximum secret length accepted by `pasteboard_copy_secret` (256 KiB).
const MAX_SECRET_BYTES: usize = 256 * 1024;
/// Maximum auto-clear delay in seconds (1 hour). `0` copies without scheduling a clear.
const MAX_CLEAR_AFTER_SECS: u64 = 3600;
/// Monotonic generation counter so a newer secret copy supersedes an older clear timer.
#[cfg_attr(any(target_os = "ios", target_os = "android"), allow(dead_code))]
static COPY_GEN: AtomicU64 = AtomicU64::new(0);

/// The clipboard mark a secret was written under: the macOS `changeCount` or
/// the Windows clipboard sequence number. Another write changes it.
#[cfg(target_os = "macos")]
type ClipMark = isize;
#[cfg(target_os = "windows")]
type ClipMark = u32;

#[cfg(any(target_os = "macos", target_os = "windows"))]
struct PendingClear {
    retired: u64,
    owner: Option<u64>,
    generation: u64,
    mark: Option<ClipMark>,
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
static PENDING_CLEAR: std::sync::Mutex<PendingClear> = std::sync::Mutex::new(PendingClear {
    retired: 0, owner: None, generation: 0, mark: None,
});

// Native IDs survive a page reload. The page must know its ID before sending any timed write.
#[tauri::command]
pub fn pasteboard_begin_secret_session() -> u64 {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        COPY_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    { 0 }
}

/// Check after dispatch to the window thread: a wipe can beat a queued write.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn record_copy(seconds: u64, session: Option<u64>, write: impl FnOnce() -> Result<ClipMark, String>) -> Result<u64, String> {
    let mut slot = PENDING_CLEAR.lock().unwrap_or_else(|e| e.into_inner());
    if session.is_some_and(|id| id <= slot.retired || id < slot.owner.unwrap_or(0)) {
        return Err("clipboard write cancelled".into());
    }
    let mark = write()?;
    if session != slot.owner {
        slot.retired = slot.retired.max(slot.owner.unwrap_or(0));
    }
    slot.owner = session;
    slot.generation = COPY_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    slot.mark = (seconds > 0).then_some(mark);
    Ok(slot.generation)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn try_clear(gen: Option<u64>, clear: impl FnOnce(ClipMark) -> Option<bool>) -> bool {
    clear_matching(gen, None, clear)
}

/// A busy clipboard (None) keeps the mark for the timer or quit. See a_wipe_retires_queued_writes_and_only_takes_its_own_timed_mark.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn clear_matching(gen: Option<u64>, session: Option<u64>, clear: impl FnOnce(ClipMark) -> Option<bool>) -> bool {
    let mut slot = PENDING_CLEAR.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(id) = session {
        slot.retired = slot.retired.max(id);
        if slot.owner != Some(id) { return false; }
    }
    if gen.is_some_and(|want| want != slot.generation) { return false; }
    let Some(cleared) = slot.mark.and_then(clear) else { return false };
    slot.mark = None;
    cleared
}

#[cfg(any(target_os = "windows", all(test, target_os = "macos")))]
fn retry_open(mut open: impl FnMut() -> bool) -> bool {
    for delay in [0, 5, 10, 20, 40] {
        if delay != 0 { std::thread::sleep(std::time::Duration::from_millis(delay)); }
        if open() { return true; }
    }
    false
}

/// At quit, clear a copied secret whose timed clear has not run yet, if the
/// clipboard still holds it. The timer lives in this process, so without this
/// a quit inside the timeout leaves the secret behind on macOS and Windows
/// (Linux drops its copy at quit: no `store()`). Returns whether it cleared.
#[cfg_attr(any(target_os = "ios", target_os = "android"), allow(dead_code))]
pub fn clear_pending_secret_at_quit() -> bool {
    clear_pending_secret(None)
}

// Synchronous dispatch keeps Windows clears on the window thread.
#[tauri::command]
pub fn pasteboard_clear_pending_secret(session: u64) {
    clear_pending_secret(Some(session));
}

fn clear_pending_secret(session: Option<u64>) -> bool {
    #[cfg(target_os = "macos")]
    {
        clear_matching(None, session, |mark| Some(apple::clear_macos_if_unchanged(mark)))
    }
    #[cfg(target_os = "windows")]
    {
        clear_matching(None, session, win::clear_if_unchanged)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = session;
        false
    }
}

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

/// Write a vault secret to the OS clipboard with concealed/sensitive flags (on
/// Linux the `x-kde-passwordManagerHint` target) so clipboard managers and OS
/// history ignore it; auto-clear after `clear_after_secs` seconds (if > 0) only
/// if nothing else replaced it. On macOS and Windows a quit before that runs the
/// same clear (`clear_pending_secret_at_quit`). Android does this in
/// `MainActivity.ClipboardBridge`, which also retries an overdue clear on focus.
#[tauri::command]
pub async fn pasteboard_copy_secret(
    #[allow(unused_variables)] app: tauri::AppHandle,
    text: String,
    clear_after_secs: u64,
    session: Option<u64>,
) -> Result<(), String> {
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = session;
    let secs = validate_secret_copy(&text, clear_after_secs)?;
    #[cfg(target_os = "macos")]
    {
        apple::copy_secret_macos(&text, secs, session)
    }
    #[cfg(target_os = "ios")]
    {
        apple::copy_secret_ios(&text, secs)
    }
    #[cfg(target_os = "windows")]
    {
        win::copy_secret(app, text, secs, session).await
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
        // SAFETY: NSArray is a valid Foundation class and arrayWithObject: takes a non-null AnyObject.
        unsafe { msg_send![class, arrayWithObject: item] }
    }

    /// The types are checked first with a call that reads no content, so a
    /// paste with no archive never touches the pasteboard data.
    #[cfg(target_os = "macos")]
    fn archive_data() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"NSPasteboard")?;
        // SAFETY: NSPasteboard.generalPasteboard is a public AppKit class method returning a nullable pasteboard.
        let board: Option<Retained<AnyObject>> = unsafe { msg_send![class, generalPasteboard] };
        let board = board?;
        for name in TYPES {
            let ty = NSString::from_str(name);
            let list = one_item_array(&ty)?;
            // SAFETY: board is a live NSPasteboard and list is a valid NSArray of NSString type identifiers.
            let found: Option<Retained<AnyObject>> =
                unsafe { msg_send![&*board, availableTypeFromArray: &*list] };
            if found.is_none() {
                continue;
            }
            // SAFETY: board is a live NSPasteboard and ty is a valid NSString type identifier.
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
        // SAFETY: UIPasteboard.generalPasteboard is a public UIKit class method returning a nullable pasteboard.
        let board: Option<Retained<AnyObject>> = unsafe { msg_send![class, generalPasteboard] };
        let board = board?;
        for name in TYPES {
            let ty = NSString::from_str(name);
            let list = one_item_array(&ty)?;
            // SAFETY: board is a live UIPasteboard and list is a valid NSArray of NSString type identifiers.
            let has: bool = unsafe { msg_send![&*board, containsPasteboardTypes: &*list] };
            if !has {
                continue;
            }
            // SAFETY: board is a live UIPasteboard and ty is a valid NSString type identifier.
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
        // SAFETY: obj is a live Objective-C object and class is a valid AnyClass.
        unsafe { msg_send![obj, isKindOfClass: class] }
    }

    fn value(dict: &AnyObject, key: &str) -> Option<Retained<AnyObject>> {
        let key = NSString::from_str(key);
        // SAFETY: dict was checked with isKindOfClass:NSDictionary and key is a live NSString.
        unsafe { msg_send![dict, objectForKey: &*key] }
    }

    fn string(obj: &AnyObject) -> Option<String> {
        if !is_kind(obj, c"NSString") {
            return None;
        }
        // SAFETY: obj was checked with isKindOfClass:NSString; length returns UTF-16 code unit count.
        let len: usize = unsafe { msg_send![obj, length] };
        if len > MAX_STRING_BYTES {
            return None;
        }
        // SAFETY: obj is an NSString inside an autoreleasepool; UTF8String returns a NUL-terminated pointer or null.
        let raw: *const c_char = unsafe { msg_send![obj, UTF8String] };
        if raw.is_null() {
            return None;
        }
        // SAFETY: raw was checked non-null and points to a NUL-terminated UTF-8 string alive for this autoreleasepool.
        Some(unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned())
    }

    fn bytes(obj: &AnyObject) -> Option<Vec<u8>> {
        if !is_kind(obj, c"NSData") {
            return None;
        }
        // SAFETY: obj was checked with isKindOfClass:NSData; length returns its byte count.
        let len: usize = unsafe { msg_send![obj, length] };
        if len == 0 || len > MAX_PICTURE_BYTES {
            return None;
        }
        // SAFETY: obj is a live NSData; bytes returns a pointer to len bytes or null.
        let ptr: *const c_void = unsafe { msg_send![obj, bytes] };
        if ptr.is_null() {
            return None;
        }
        // SAFETY: ptr is non-null and valid for len bytes owned by obj for the duration of to_vec().
        Some(unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), len) }.to_vec())
    }

    fn parse(data: &AnyObject) -> Vec<ArchivePicture> {
        let mut out = Vec::new();
        if !is_kind(data, c"NSData") {
            return out;
        }
        // SAFETY: data was checked with isKindOfClass:NSData; length returns its byte count.
        let archive_len: usize = unsafe { msg_send![data, length] };
        if archive_len == 0 || archive_len > MAX_ARCHIVE_BYTES {
            return out;
        }
        let Some(class) = AnyClass::get(c"NSPropertyListSerialization") else { return out };
        // SAFETY: data is a live NSData and null format/error out-pointers are documented by NSPropertyListSerialization.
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
        // SAFETY: resources was checked with isKindOfClass:NSArray; count returns its element count.
        let count: usize = unsafe { msg_send![&*resources, count] };
        let mut total = 0usize;
        for i in 0..count.min(MAX_ENTRIES) {
            if out.len() >= MAX_PICTURES {
                break;
            }
            // SAFETY: resources is an NSArray and i < count is strictly within bounds.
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
    /// Alfred) can ignore secrets. Auto-clear checks the
    /// monotonic `changeCount` without ever reading back clipboard contents.
    #[cfg(target_os = "macos")]
    pub fn copy_secret_macos(text: &str, clear_after_secs: u64, session: Option<u64>) -> Result<(), String> {
        let gen = super::record_copy(clear_after_secs, session, || write_macos_concealed(text))?;
        if clear_after_secs > 0 {
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(clear_after_secs)).await;
                super::try_clear(Some(gen), |mark| Some(clear_macos_if_unchanged(mark)));
            });
        }
        Ok(())
    }

    #[cfg(all(target_os = "macos", test))]
    use super::tests::isolated_pasteboard as secret_board;

    #[cfg(all(target_os = "macos", not(test)))]
    fn secret_board() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"NSPasteboard")?;
        // SAFETY: NSPasteboard.generalPasteboard returns a nullable pasteboard.
        unsafe { msg_send![class, generalPasteboard] }
    }

    #[cfg(target_os = "macos")]
    pub(super) fn write_macos_concealed(text: &str) -> Result<isize, String> {
        autoreleasepool(|_| {
            let board = secret_board().ok_or("generalPasteboard unavailable")?;
            let (item, options) = secret_item(text)?;
            let items = one_item_array(&item).ok_or("pasteboard write failed")?;
            // SAFETY: AppKit takes NSPasteboardContentsCurrentHostOnly and a live array of prepared items.
            let ok: bool = unsafe {
                let _: isize = msg_send![&*board, prepareForNewContentsWithOptions: options];
                msg_send![&*board, writeObjects: &*items]
            };
            if !ok { return Err("pasteboard write failed".into()); }
            // SAFETY: board is a live NSPasteboard and changeCount returns an isize.
            let count: isize = unsafe { msg_send![&*board, changeCount] };
            Ok(count)
        })
    }

    #[cfg(target_os = "macos")]
    pub(super) fn secret_item(text: &str) -> Result<(Retained<AnyObject>, usize), String> {
        const CURRENT_HOST_ONLY: usize = 1;
        let item_class = AnyClass::get(c"NSPasteboardItem").ok_or("pasteboard item unavailable")?;
        let data_class = AnyClass::get(c"NSData").ok_or("pasteboard data unavailable")?;
        // SAFETY: the item stays private until all three types are set. AppKit copies their values.
        unsafe {
            let item: Retained<AnyObject> = msg_send![item_class, new];
            let empty: Retained<AnyObject> = msg_send![data_class, data];
            for marker in ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"] {
                let ty = NSString::from_str(marker);
                let ok: bool = msg_send![&*item, setData: &*empty, forType: &*ty];
                if !ok { return Err("pasteboard marker failed".into()); }
            }
            let ty = NSString::from_str("public.utf8-plain-text");
            let ok: bool = msg_send![&*item, setString: &*NSString::from_str(text), forType: &*ty];
            if !ok { return Err("pasteboard write failed".into()); }
            Ok((item, CURRENT_HOST_ONLY))
        }
    }

    #[cfg(target_os = "macos")]
    pub(super) fn clear_macos_if_unchanged(saved_count: isize) -> bool {
        autoreleasepool(|_| {
            let Some(board) = secret_board() else { return false };
            // SAFETY: board is a live NSPasteboard and changeCount returns an isize.
            let current: isize = unsafe { msg_send![&*board, changeCount] };
            if current == saved_count {
                // SAFETY: board is a live NSPasteboard and clearContents returns an isize.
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
            // SAFETY: UIPasteboard.generalPasteboard is a public UIKit class method.
            let board: Option<Retained<AnyObject>> = unsafe { msg_send![pb_class, generalPasteboard] };
            let board = board.ok_or("generalPasteboard unavailable")?;

            let ns_text = NSString::from_str(text);
            let uti_text = NSString::from_str("public.utf8-plain-text");
            let dict_class = AnyClass::get(c"NSDictionary").ok_or("NSDictionary unavailable")?;
            // SAFETY: NSDictionary is a valid class and ns_text/uti_text are live NSStrings.
            let item: Option<Retained<AnyObject>> = unsafe {
                msg_send![dict_class, dictionaryWithObject: &*ns_text, forKey: &*uti_text]
            };
            let item = item.ok_or("failed to build pasteboard item")?;
            let items = one_item_array(&item).ok_or("failed to build pasteboard items array")?;

            let mut_dict_class = AnyClass::get(c"NSMutableDictionary").ok_or("NSMutableDictionary unavailable")?;
            // SAFETY: NSMutableDictionary.dictionary returns a new autoreleased mutable dictionary.
            let options: Option<Retained<AnyObject>> = unsafe { msg_send![mut_dict_class, dictionary] };
            let options = options.ok_or("failed to build pasteboard options")?;

            // SAFETY: UIPasteboardOptionLocalOnly is an immutable UIKit framework constant pointer.
            let local_key = unsafe { UIPasteboardOptionLocalOnly };
            if !local_key.is_null() {
                if let Some(num_class) = AnyClass::get(c"NSNumber") {
                    // SAFETY: NSNumber.numberWithBool: takes a bool and returns a valid NSNumber.
                    let yes: Option<Retained<AnyObject>> = unsafe { msg_send![num_class, numberWithBool: true] };
                    if let Some(yes) = yes {
                        // SAFETY: options is a live NSMutableDictionary, yes is a live NSNumber, and local_key was checked non-null.
                        let _: () = unsafe { msg_send![&*options, setObject: &*yes, forKey: local_key] };
                    }
                }
            }

            if clear_after_secs > 0 {
                // SAFETY: UIPasteboardOptionExpirationDate is an immutable UIKit framework constant pointer.
                let exp_key = unsafe { UIPasteboardOptionExpirationDate };
                if !exp_key.is_null() {
                    if let Some(date_class) = AnyClass::get(c"NSDate") {
                        // SAFETY: NSDate.dateWithTimeIntervalSinceNow: takes an f64 and returns a valid NSDate.
                        let date: Option<Retained<AnyObject>> = unsafe {
                            msg_send![date_class, dateWithTimeIntervalSinceNow: clear_after_secs as f64]
                        };
                        if let Some(date) = date {
                            // SAFETY: options is a live NSMutableDictionary, date is a live NSDate, and exp_key was checked non-null.
                            let _: () = unsafe { msg_send![&*options, setObject: &*date, forKey: exp_key] };
                        }
                    }
                }
            }

            // SAFETY: board is a live UIPasteboard, items is a valid NSArray of item dicts, and options is a valid NSDictionary.
            let _: () = unsafe { msg_send![&*board, setItems: &*items, options: &*options] };
            Ok(())
        })
    }
}

// EmptyClipboard can synchronously notify the previous owner. Dispatch before
// taking the lock so the HWND thread never waits on a worker that needs it.
#[cfg(any(target_os = "windows", all(test, target_os = "macos")))]
fn queue_windows_copy(
    dispatch: impl FnOnce(Box<dyn FnOnce() + Send>) -> Result<(), ()>,
    seconds: u64,
    session: Option<u64>,
    write: impl FnOnce() -> Result<ClipMark, String> + Send + 'static,
) -> Result<tokio::sync::oneshot::Receiver<Result<u64, String>>, String> {
    let (send, reply) = tokio::sync::oneshot::channel();
    dispatch(Box::new(move || {
        if !send.is_closed() {
            let _ = send.send(record_copy(seconds, session, write));
        }
    })).map_err(|_| "clipboard write cancelled")?;
    Ok(reply)
}

// EmptyClipboard assigns ownership to the window passed to OpenClipboard.
// Keep the sequence paired with this write until all formats are published.
#[cfg(any(target_os = "windows", all(test, target_os = "macos")))]
fn publish_windows<T: Copy>(
    owner: T, mut open: impl FnMut(T) -> bool, write: impl FnOnce() -> Result<(), String>,
    mut flag: impl FnMut(&'static str), sequence: impl FnOnce() -> u32, close: impl FnOnce(),
) -> Result<u32, String> {
    if !retry_open(|| open(owner)) { return Err("clipboard-busy".into()); }
    let result = write().map(|()| {
        for name in ["ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"] {
            flag(name);
        }
        sequence()
    });
    close();
    result
}

#[cfg(target_os = "windows")]
mod win {
    use std::ptr::copy_nonoverlapping;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND};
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

    pub async fn copy_secret(app: tauri::AppHandle, text: String, seconds: u64, session: Option<u64>) -> Result<(), String> {
        use tauri::Manager;
        let main = app.clone();
        let reply = super::queue_windows_copy(
            |job| app.run_on_main_thread(job).map_err(|_| ()), seconds, session,
            move || {
                let window = main.get_webview_window("main").ok_or("window unavailable")?;
                let owner = window.hwnd().map_err(|_| "window unavailable")?;
                write_secret(owner, &text)
            },
        )?;
        let gen = reply.await.map_err(|_| "clipboard write cancelled")??;
        if seconds > 0 {
            tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(seconds)).await;
                let _ = app.run_on_main_thread(move || {
                    super::try_clear(Some(gen), clear_if_unchanged);
                });
            });
        }
        Ok(())
    }

    fn write_secret(owner: HWND, text: &str) -> Result<u32, String> {
        let utf16: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: utf16 is a contiguous initialized Vec of u16, safely viewable as utf16.len() * 2 bytes.
        let utf16_bytes = unsafe {
            std::slice::from_raw_parts(utf16.as_ptr().cast::<u8>(), utf16.len() * 2)
        };
        // SAFETY: the main window supplies the owner. All bytes live through the copy and
        // publish_windows closes every successful open, including on a failed write.
        unsafe {
            super::publish_windows(
                owner, |hwnd| OpenClipboard(Some(hwnd)).is_ok(),
                || {
                    EmptyClipboard().map_err(|e| format!("EmptyClipboard failed: {e}"))?;
                    set_global_bytes(CF_UNICODETEXT, utf16_bytes)
                },
                |name| {
                    let format = RegisterClipboardFormatW(&HSTRING::from(name));
                    if format != 0 { let _ = set_global_bytes(format, &0u32.to_ne_bytes()); }
                },
                || GetClipboardSequenceNumber(), || { let _ = CloseClipboard(); },
            )
        }
    }

    /// Empty the clipboard only if its sequence number is still the one the
    /// secret was written under. Returns whether it emptied it.
    pub(super) fn clear_if_unchanged(saved_seq: u32) -> Option<bool> {
        // SAFETY: GetClipboardSequenceNumber is safe anytime; CloseClipboard runs whenever OpenClipboard succeeds.
        unsafe {
            if GetClipboardSequenceNumber() != saved_seq { return Some(false); }
            if !super::retry_open(|| OpenClipboard(None).is_ok()) { return (GetClipboardSequenceNumber() != saved_seq).then_some(false); }
            let result = if GetClipboardSequenceNumber() != saved_seq {
                Some(false)
            } else {
                EmptyClipboard().ok().map(|_| true)
            };
            let _ = CloseClipboard();
            result
        }
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::sync::atomic::Ordering;
    use sha2::{Digest, Sha256};

    /// The targets a secret is offered as: text (`info` 0), plus the hint that
    /// KDE Klipper and other Linux clipboard managers skip when it reads
    /// `secret` (`info` 1).
    pub(super) const SECRET_TARGETS: [(&str, u32); 7] = [
        ("UTF8_STRING", 0),
        ("COMPOUND_TEXT", 0),
        ("text/plain;charset=utf-8", 0),
        ("text/plain", 0),
        ("STRING", 0),
        ("TEXT", 0),
        ("x-kde-passwordManagerHint", 1),
    ];

    /// No `store()`: a secret is not handed to a clipboard persistence manager,
    /// so on X11 with a clipboard manager it no longer survives quitting the
    /// app. The closure owns the text until the selection is replaced or cleared.
    pub(super) fn write_secret(cb: &gtk::Clipboard, text: String) -> bool {
        let targets: Vec<_> = SECRET_TARGETS
            .iter()
            .map(|&(name, info)| gtk::TargetEntry::new(name, gtk::TargetFlags::empty(), info))
            .collect();
        cb.set_with_data(&targets, move |_, sel, info| {
            if info == 1 {
                sel.set(&sel.target(), 8, b"secret");
            } else {
                sel.set_text(&text);
            }
        })
    }

    pub fn copy_secret(app: tauri::AppHandle, text: String, clear_after_secs: u64) -> Result<(), String> {
        let gen = super::COPY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let expected_hash: [u8; 32] = Sha256::digest(text.as_bytes()).into();
        let (tx, rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
        app.run_on_main_thread(move || {
            let cb = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            let written = write_secret(&cb, text);
            let _ = tx.send(if written { Ok(()) } else { Err("clipboard write failed".into()) });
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
mod tests;
