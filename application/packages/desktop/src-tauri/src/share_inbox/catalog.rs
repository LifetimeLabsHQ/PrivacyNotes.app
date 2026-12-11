use std::path::Path;

use serde::{Deserialize, Serialize};

use super::item::{capped, is_uuid, sanitize_tags, valid_folder_id, MAX_TAG_CHARS};

/// Non-sensitive organizer metadata (non-PIN task list titles, folder names,
/// tags) mirrored for the iOS share extension while App Lock is off, plus the
/// extension's last-picked task list ID. Kept in a sibling directory marked
/// complete-protection and excluded from device backups, never inside
/// `ShareInbox`. Cleared on sign-out, account switch, wipe, and when App Lock
/// is turned on.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub(super) const META_DIR: &str = "ShareMeta";
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub(super) const CATALOG_FILE: &str = "ShareCatalog.json";
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub(super) const LAST_PICK_FILE: &str = "ShareLastPick";
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub(super) const CLIP_PICTURES_FILE: &str = "ShareClipPictures";
const MAX_CATALOG_TASK_LISTS: usize = 100;
const MAX_CATALOG_FOLDERS: usize = 150;
const MAX_CATALOG_TAGS: usize = 100;
const MAX_CATALOG_LABEL_CHARS: usize = 120;

#[derive(Deserialize, Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShareCatalogTaskList {
    pub id: String,
    pub title: String,
}

#[derive(Deserialize, Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShareCatalogFolder {
    pub id: String,
    pub name: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShareCatalogInput {
    #[serde(default)]
    pub folders_unlocked: bool,
    #[serde(default)]
    pub task_lists: Vec<ShareCatalogTaskList>,
    #[serde(default)]
    pub folders: Vec<ShareCatalogFolder>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub clip_pictures: Option<bool>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ShareCatalogFile {
    v: u32,
    folders_unlocked: bool,
    task_lists: Vec<ShareCatalogTaskList>,
    folders: Vec<ShareCatalogFolder>,
    tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    clip_pictures: Option<bool>,
}

fn sanitize_catalog(input: ShareCatalogInput) -> ShareCatalogFile {
    let mut task_lists = Vec::new();
    for item in input.task_lists {
        if task_lists.len() >= MAX_CATALOG_TASK_LISTS {
            break;
        }
        let id = item.id.trim().to_string();
        let Some(title) = capped(Some(item.title), MAX_CATALOG_LABEL_CHARS) else {
            continue;
        };
        if is_uuid(&id) && !task_lists.iter().any(|t: &ShareCatalogTaskList| t.id == id) {
            task_lists.push(ShareCatalogTaskList { id, title });
        }
    }
    let mut folders = Vec::new();
    if input.folders_unlocked {
        for item in input.folders {
            if folders.len() >= MAX_CATALOG_FOLDERS {
                break;
            }
            let Some(id) = valid_folder_id(Some(item.id)) else {
                continue;
            };
            let Some(name) = capped(Some(item.name), MAX_CATALOG_LABEL_CHARS) else {
                continue;
            };
            if !folders.iter().any(|f: &ShareCatalogFolder| f.id == id) {
                folders.push(ShareCatalogFolder { id, name });
            }
        }
    }
    let tags = sanitize_tags(Some(input.tags), MAX_CATALOG_TAGS, MAX_TAG_CHARS).unwrap_or_default();
    ShareCatalogFile {
        v: 1,
        folders_unlocked: input.folders_unlocked,
        task_lists,
        folders,
        tags,
        clip_pictures: input.clip_pictures,
    }
}

/// Applies iOS complete data protection (NSFileProtectionComplete = class A)
/// directly to a file or directory descriptor so metadata is encrypted by the
/// OS hardware key while the phone is locked.
#[cfg(target_os = "ios")]
fn protect_complete_ios(path: &Path) {
    use std::os::unix::io::AsRawFd;
    const F_SETPROTECTIONCLASS: std::ffi::c_int = 64;
    const PROTECTION_CLASS_A: std::ffi::c_int = 1;
    extern "C" {
        fn fcntl(fd: std::ffi::c_int, cmd: std::ffi::c_int, ...) -> std::ffi::c_int;
    }
    if let Ok(file) = std::fs::File::open(path) {
        // SAFETY: file.as_raw_fd() is a valid open descriptor and F_SETPROTECTIONCLASS takes a single c_int protection class.
        unsafe {
            let _ = fcntl(file.as_raw_fd(), F_SETPROTECTIONCLASS, PROTECTION_CLASS_A);
        }
    }
}

/// Keeps a folder out of iCloud and computer backups of the phone
/// (`NSURLIsExcludedFromBackupKey`). The catalog write calls it for the
/// `ShareMeta` folder it may have just made, because `BackupExclusion.m` marks
/// that folder only at load and when the app next becomes active, and a backup
/// in between would carry the names. Built on macOS too, for the tests.
#[cfg(any(target_os = "ios", target_os = "macos"))]
fn exclude_from_backup(path: &Path) {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSNumber, NSString, NSURL, NSURLIsExcludedFromBackupKey};
    let Some(path) = path.to_str() else { return };
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), true);
    let yes = NSNumber::numberWithBool(true);
    let value: &AnyObject = yes.as_ref();
    // SAFETY: the key's value is a boolean NSNumber, as Apple documents.
    let _ = unsafe { url.setResourceValue_forKey_error(Some(value), NSURLIsExcludedFromBackupKey) };
}

/// Writes or clears the iOS share extension's organizer catalog under
/// `<group>/ShareMeta/ShareCatalog.json`. Passing `None` deletes both the
/// catalog and the extension's last-picked task list ID.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub(super) fn write_catalog_in(group: &Path, catalog: Option<ShareCatalogInput>) -> Result<(), String> {
    let meta_dir = group.join(META_DIR);
    let Some(input) = catalog else {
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
                return Err("not_cleared".into());
            }
        }
        return Ok(());
    };
    std::fs::create_dir_all(&meta_dir).map_err(|_| "not_written".to_string())?;
    #[cfg(target_os = "ios")]
    protect_complete_ios(&meta_dir);
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    exclude_from_backup(&meta_dir);
    let sanitized = sanitize_catalog(input);
    let bytes = serde_json::to_vec(&sanitized).map_err(|_| "not_written".to_string())?;
    let tmp = meta_dir.join(".share-catalog.tmp");
    std::fs::write(&tmp, bytes).map_err(|_| "not_written".to_string())?;
    #[cfg(target_os = "ios")]
    protect_complete_ios(&tmp);
    std::fs::rename(&tmp, meta_dir.join(CATALOG_FILE)).map_err(|_| "not_written".to_string())?;
    Ok(())
}
