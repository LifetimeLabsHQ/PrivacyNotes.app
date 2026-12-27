//! Items shared in through the system share sheet, written by the iOS share
//! extension (renamed into place, so a bare UUID folder is complete) or by
//! MainActivity.kt, and drained only after sign-in and app lock. Everything read
//! is untrusted: kinds are a closed set, lengths capped, a link http(s), an id a
//! UUID before it joins a path, a file regular (never a link) and within its cap.
#![cfg_attr(not(mobile), allow(dead_code))]

pub(crate) mod catalog;
mod item;
pub(crate) mod directory;
use directory::Dir;

use std::path::{Path, PathBuf};
use std::time::Duration;
#[cfg(test)]
use std::time::SystemTime;

pub use self::catalog::ShareCatalogInput;
pub use self::item::{ShareApproval, SharedItem};
#[cfg(test)]
use self::catalog::{CATALOG_FILE, CLIP_PICTURES_FILE, LAST_PICK_FILE, META_DIR};
use self::item::{is_uuid, read_capped, read_item, Capped, ItemRead, MAX_PAYLOAD_BYTES, PAYLOAD_FILE};

/// The app group the iOS app and its share extension both belong to. The
/// extension's Swift source and both entitlements files carry the same string.
#[cfg(target_os = "ios")]
const APP_GROUP: &str = "group.app.privacynotes";

/// Beside the inbox, never in it: `list_in` would delete it as an invalid item.
/// ShareViewController.swift reads the same names.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
const LIMIT_FILE: &str = "ShareLimit";
/// A `.tmp-` folder older than this was abandoned by an extension that was
/// stopped mid-copy, and is deleted.
const STALE_TMP: Duration = Duration::from_secs(60 * 60);

struct Scan {
    dir: Dir,
    stream: directory::Stream,
}

pub fn list_in(inbox: &Path) -> Vec<SharedItem> {
    list_page(inbox, &mut None).0
}

// Keep the stream, not a numeric offset. A drain can remove or retain any
// subset of the preceding page. See lists_a_bounded_batch_without_removing_the_rest.
fn list_page(inbox: &Path, cursor: &mut Option<Scan>) -> (Vec<SharedItem>, bool) {
    const MAX_SCAN: usize = 512;
    let first = cursor.is_none();
    let mut scan = match cursor.take() {
        Some(scan) => scan,
        None => {
            let Ok(dir) = Dir::open(inbox) else { return (Vec::new(), false) };
            let Ok(stream) = directory::Stream::open(&dir) else { return (Vec::new(), false) };
            Scan { dir, stream }
        }
    };
    let Ok(names) = scan.stream.next_names(MAX_SCAN) else { return (Vec::new(), false) };
    let more = names.len() == MAX_SCAN;
    let complete = first && !more;
    let dir = &scan.dir;
    let mut items = Vec::new();
    let mut temps = Vec::new();
    for id in names {
        if id.starts_with(".tmp-") {
            temps.push(id);
        } else if is_uuid(&id) {
            let read = match dir.child(&id) {
                Ok(child) => read_item(&child, &id),
                Err(e) if e.kind() == std::io::ErrorKind::NotADirectory => ItemRead::Invalid,
                Err(_) => ItemRead::Unreadable,
            };
            match read {
                ItemRead::Item(item) => items.push(*item),
                ItemRead::Unreadable => {}
                ItemRead::Invalid => { let _ = dir.remove(&id); }
            }
        }
    }
    // A partial scan cannot rule out a fresh sibling from the same share.
    if complete && temps.iter().all(|name| {
        dir.old(name) && dir.child(name).is_ok_and(|tmp| tmp.names(MAX_SCAN + 1)
            .is_ok_and(|files| files.len() <= MAX_SCAN && files.iter().all(|f| tmp.old(f))))
    }) {
        for name in temps { let _ = dir.remove(&name); }
    }
    items.sort_by(|a, b| a.created.cmp(&b.created).then_with(|| a.id.cmp(&b.id)));
    if more { *cursor = Some(scan); }
    (items, more)
}

pub fn read_in(inbox: &Path, id: &str, offset: u64, revision: &str) -> Result<Vec<u8>, String> {
    if !is_uuid(id) {
        return Err("bad_id".into());
    }
    let dir = Dir::open(inbox).and_then(|root| root.child(id)).map_err(|_| "missing")?;
    match read_capped(&dir, PAYLOAD_FILE, MAX_PAYLOAD_BYTES, Some((offset, revision))) {
        Capped::Bytes(bytes) => Ok(bytes),
        Capped::Invalid => Err("bad_payload".into()),
        Capped::Unreadable => Err("unreadable".into()),
    }
}

pub fn remove_in(inbox: &Path, id: &str) -> Result<(), String> {
    if !is_uuid(id) {
        return Err("bad_id".into());
    }
    match Dir::open(inbox).and_then(|root| root.remove(id)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("not_removed".into()),
    }
}

/// Removes every waiting and staged entry inside `inbox` while keeping `inbox`
/// itself (so its iOS file-protection and backup-exclusion marks stay), and
/// removes `ShareLimit` beside it when `group` is given.
pub fn clear_in(inbox: &Path, group: Option<&Path>) -> Result<(), String> {
    let mut failed = false;
    match Dir::open(inbox).and_then(|dir| Ok((dir.names(usize::MAX)?, dir))) {
        Ok((names, dir)) => {
            for name in names {
                failed |= removal_failed(dir.remove(&name));
            }
        }
        Err(e) => failed = e.kind() != std::io::ErrorKind::NotFound,
    }
    if let Some(path) = group {
        if let Ok(dir) = Dir::open(path) {
            for name in [LIMIT_FILE, ".share-limit.tmp"] {
                failed |= removal_failed(dir.unlink(name, false));
            }
            failed |= dir.clear_staging().is_err();
            failed |= catalog::write_catalog_in(path, None).is_err();
        } else {
            failed = true;
        }
    }
    if failed { Err("not_cleared".into()) } else { Ok(()) }
}

pub(crate) fn removal_failed(result: std::io::Result<()>) -> bool {
    result.is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound)
}

#[cfg(target_os = "ios")]
pub(crate) fn group_dir() -> Option<PathBuf> {
    use objc2_foundation::{NSFileManager, NSString};
    let url = NSFileManager::defaultManager()
        .containerURLForSecurityApplicationGroupIdentifier(&NSString::from_str(APP_GROUP))?;
    Some(PathBuf::from(url.path()?.to_string()))
}

/// The inbox folder on this platform, or `None` where nothing writes one.
#[cfg(target_os = "ios")]
fn inbox_dir(_app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(group_dir()?.join("ShareInbox"))
}

/// The activity's data folder, which is where MainActivity.kt writes.
#[cfg(target_os = "android")]
fn inbox_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    Some(app.path().app_data_dir().ok()?.join("ShareInbox"))
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
fn inbox_dir(_app: &tauri::AppHandle) -> Option<PathBuf> {
    None
}

static SCAN: std::sync::Mutex<Option<Scan>> = std::sync::Mutex::new(None);

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum InboxList {
    Items(Vec<SharedItem>),
    Page { items: Vec<SharedItem>, more: bool },
}

#[tauri::command]
pub async fn share_inbox_list(app: tauri::AppHandle, continuation: Option<bool>) -> InboxList {
    let Some(dir) = inbox_dir(&app) else { return InboxList::Items(Vec::new()) };
    let Some(next) = continuation else { return InboxList::Items(list_in(&dir)) };
    let mut scan = SCAN.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if !next { *scan = None; }
    if next && scan.is_none() { return InboxList::Items(Vec::new()); }
    let (items, more) = list_page(&dir, &mut scan);
    InboxList::Page { items, more }
}

#[tauri::command]
pub async fn share_inbox_read(
    app: tauri::AppHandle, id: String, offset: u64, revision: String,
) -> Result<tauri::ipc::Response, String> {
    let dir = inbox_dir(&app).ok_or("no_inbox")?;
    read_in(&dir, &id, offset, &revision).map(tauri::ipc::Response::new)
}

/// The signed-in account's per-file limit, written where the iOS share
/// extension reads it, so a file the app would refuse is refused in the share
/// sheet with the reason instead of after a "Saved". A number, never content:
/// it tells the extension nothing about the notes. Clamped to the share
/// inbox cap. Android needs none: its share opens the app, whose
/// upload window names the limit at once.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn limit_text(bytes: u64) -> String {
    bytes.clamp(1, MAX_PAYLOAD_BYTES).to_string()
}

#[tauri::command]
pub fn share_limit_set(bytes: u64) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let dir = group_dir().ok_or("no_group")?;
        Dir::open(&dir).and_then(|root| root.replace(LIMIT_FILE, limit_text(bytes).as_bytes()))
            .map_err(|_| "not_written")?;
    }
    #[cfg(not(target_os = "ios"))]
    let _ = bytes;
    Ok(())
}

/// Writes or clears the signed-in account's non-PIN organizer metadata (task
/// list titles, Pro folder names, and tags) under `ShareMeta/ShareCatalog.json`
/// for the iOS share extension. Passing `None` clears the catalog (called when
/// App Lock is enabled, on the Lock app button, or on sign-out). Android needs none because its share
/// sheet runs inside the unlocked app.
#[tauri::command]
pub fn share_catalog_set(catalog: Option<ShareCatalogInput>) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let dir = group_dir().ok_or("no_group")?;
        catalog::write_catalog_in(&dir, catalog)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = catalog;
        Ok(())
    }
}

#[tauri::command]
pub fn share_inbox_approve(app: tauri::AppHandle, id: String, approval: ShareApproval) -> Result<(), String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        item::approve_in(&inbox_dir(&app).ok_or("no_inbox")?, &id, approval)
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = (app, id, approval);
        Err("no_approval".into())
    }
}

#[tauri::command]
pub fn share_inbox_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    remove_in(&inbox_dir(&app).ok_or("no_inbox")?, &id)
}

#[tauri::command]
pub fn share_inbox_clear(app: tauri::AppHandle) -> Result<(), String> {
    *SCAN.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        let group = group_dir().ok_or("no_group")?;
        clear_in(&group.join("ShareInbox"), Some(&group))
    }
    #[cfg(target_os = "android")]
    {
        clear_in(&inbox_dir(&app).ok_or("no_inbox")?, None)
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
