//! Items shared in through the system share sheet, written by the iOS share
//! extension (renamed into place, so a bare UUID folder is complete) or by
//! MainActivity.kt, and drained only after sign-in and app lock. Everything read
//! is untrusted: kinds are a closed set, lengths capped, a link http(s), an id a
//! UUID before it joins a path, a file regular (never a link) and within its cap.
#![cfg_attr(not(mobile), allow(dead_code))]

mod catalog;
mod item;

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub use self::catalog::ShareCatalogInput;
pub use self::item::SharedItem;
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

/// Every complete item in `inbox`, oldest first. An invalid item is deleted on
/// the way, and so are the `.tmp-` folders a copier abandoned; while any of
/// them is younger than `STALE_TMP` a share is still being written and all of
/// them are left alone.
pub fn list_in(inbox: &Path) -> Vec<SharedItem> {
    let Ok(entries) = std::fs::read_dir(inbox) else { return Vec::new() };
    let mut items = Vec::new();
    let mut temps = Vec::new();
    for entry in entries.flatten() {
        let Some(id) = entry.file_name().to_str().map(str::to_string) else { continue };
        let path = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if !is_uuid(&id) {
            if id.starts_with(".tmp-") && kind.is_dir() {
                temps.push(path);
            }
            continue;
        }
        let read = if kind.is_dir() { read_item(&path, &id) } else { ItemRead::Invalid };
        match read {
            ItemRead::Item(item) => items.push(*item),
            ItemRead::Unreadable => {}
            ItemRead::Invalid => {
                let _ = if kind.is_dir() { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) };
            }
        }
    }
    // A share of several files stages each one in a temp folder of its own
    // and renames them together at the end, so while any temp folder is
    // fresh a share is still copying and every finished one belongs to it.
    // Only when all of them are stale were they abandoned.
    if temps.iter().all(|p| is_stale(p)) {
        for path in temps {
            let _ = std::fs::remove_dir_all(&path);
        }
    }
    items.sort_by(|a, b| a.created.cmp(&b.created).then_with(|| a.id.cmp(&b.id)));
    items
}

/// A temp folder is abandoned when neither it nor any entry directly inside
/// it changed for `STALE_TMP`. The Android copier streams the payload into
/// the folder without touching the folder itself, so the folder's own time
/// alone would delete a slow copy under it. An entry whose time cannot be
/// read counts as fresh.
fn is_stale(path: &Path) -> bool {
    let old = |p: &Path| {
        std::fs::symlink_metadata(p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok())
            .is_some_and(|age| age > STALE_TMP)
    };
    if !old(path) {
        return false;
    }
    let Ok(entries) = std::fs::read_dir(path) else { return false };
    entries.flatten().all(|e| old(&e.path()))
}

pub fn read_in(inbox: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !is_uuid(id) {
        return Err("bad_id".into());
    }
    let dir = inbox.join(id);
    if !std::fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir()) {
        return Err("missing".into());
    }
    match read_capped(&dir.join(PAYLOAD_FILE), MAX_PAYLOAD_BYTES) {
        Capped::Bytes(bytes) => Ok(bytes),
        Capped::Invalid => Err("bad_payload".into()),
        Capped::Unreadable => Err("unreadable".into()),
    }
}

pub fn remove_in(inbox: &Path, id: &str) -> Result<(), String> {
    if !is_uuid(id) {
        return Err("bad_id".into());
    }
    match std::fs::remove_dir_all(inbox.join(id)) {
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
    match std::fs::read_dir(inbox) {
        Ok(entries) => {
            for entry in entries {
                let Ok(entry) = entry else {
                    failed = true;
                    continue;
                };
                let path = entry.path();
                let res = match entry.file_type() {
                    Ok(kind) if kind.is_dir() => std::fs::remove_dir_all(&path),
                    Ok(_) => std::fs::remove_file(&path),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(_) => {
                        failed = true;
                        continue;
                    }
                };
                if res.is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound) {
                    failed = true;
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => failed = true,
    }
    if let Some(dir) = group {
        for name in [LIMIT_FILE, ".share-limit.tmp"] {
            if std::fs::remove_file(dir.join(name))
                .is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound)
            {
                failed = true;
            }
        }
        let meta_dir = dir.join(META_DIR);
        for name in [
            CATALOG_FILE,
            ".share-catalog.tmp",
            LAST_PICK_FILE,
            ".share-last-pick.tmp",
            CLIP_PICTURES_FILE,
            ".share-clip-pictures.tmp",
        ] {
            if std::fs::remove_file(meta_dir.join(name))
                .is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound)
            {
                failed = true;
            }
        }
    }
    if failed { Err("not_cleared".into()) } else { Ok(()) }
}

#[cfg(target_os = "ios")]
fn group_dir() -> Option<PathBuf> {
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

#[tauri::command]
pub fn share_inbox_list(app: tauri::AppHandle) -> Vec<SharedItem> {
    inbox_dir(&app).map(|d| list_in(&d)).unwrap_or_default()
}

#[tauri::command]
pub fn share_inbox_read(app: tauri::AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let dir = inbox_dir(&app).ok_or("no_inbox")?;
    read_in(&dir, &id).map(tauri::ipc::Response::new)
}

/// The signed-in account's per-file limit, written where the iOS share
/// extension reads it, so a file the app would refuse is refused in the share
/// sheet with the reason instead of after a "Saved". A number, never content:
/// it tells the extension nothing about the notes. Clamped to the largest
/// limit the app grants. Android needs none: its share opens the app, whose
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
        let tmp = dir.join(".share-limit.tmp");
        std::fs::write(&tmp, limit_text(bytes)).map_err(|_| "not_written".to_string())?;
        std::fs::rename(&tmp, dir.join(LIMIT_FILE)).map_err(|_| "not_written".to_string())?;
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
pub fn share_inbox_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    remove_in(&inbox_dir(&app).ok_or("no_inbox")?, &id)
}

#[tauri::command]
pub fn share_inbox_clear(app: tauri::AppHandle) -> Result<(), String> {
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
