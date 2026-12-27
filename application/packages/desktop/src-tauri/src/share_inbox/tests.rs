#![cfg(test)]

use super::catalog::{write_catalog_in, ShareCatalogFolder, ShareCatalogTaskList};
use super::item::{ITEM_FILE, MAX_URL_CHARS};
use super::*;

const A: &str = "0A1B2C3D-0000-4000-8000-000000000001";
const B: &str = "0a1b2c3d-0000-4000-8000-000000000002";

/// One folder per test: the tests run in parallel.
fn inbox() -> PathBuf {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("pn-share-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn put(inbox: &Path, id: &str, json: &str, payload: Option<&[u8]>) {
    let d = inbox.join(id);
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join(ITEM_FILE), json).unwrap();
    if let Some(p) = payload {
        std::fs::write(d.join(PAYLOAD_FILE), p).unwrap();
    }
}

#[test]
fn reads_each_kind_oldest_first() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"url","created":2,"url":"https://example.com/a","title":" A page "}"#, None);
    put(&dir, B, r#"{"v":1,"kind":"file","created":1,"name":"../../x/photo.jpg","mime":"image/jpeg"}"#, Some(b"jpg"));
    let items = list_in(&dir);
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].kind, "file");
    assert_eq!(items[0].name.as_deref(), Some("photo.jpg"));
    assert_eq!(items[0].size, Some(3));
    assert_eq!(items[1].url.as_deref(), Some("https://example.com/a"));
    assert_eq!(items[1].title.as_deref(), Some("A page"));
    assert_eq!(read_in(&dir, B, 0, items[0].revision.as_deref().unwrap()).unwrap(), b"jpg");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn deletes_what_it_cannot_use() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"url","url":"javascript:alert(1)"}"#, None);
    put(&dir, B, r#"{"v":1,"kind":"file","name":"empty.bin"}"#, None);
    let c = "0a1b2c3d-0000-4000-8000-000000000003";
    put(&dir, c, r#"{"v":2,"kind":"text","text":"from the future"}"#, None);
    assert!(list_in(&dir).is_empty());
    assert!(!dir.join(A).exists() && !dir.join(B).exists() && !dir.join(c).exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Beta issue 176: a web link the Rust side cannot take as a link is
/// kept as a text note, not deleted after the sheet said Saved.
#[test]
fn keeps_a_web_link_it_cannot_parse_as_text() {
    let dir = inbox();
    let long = format!("https://example.org/{}", "a".repeat(MAX_URL_CHARS));
    put(&dir, A, &format!(r#"{{"v":1,"kind":"url","url":"{long}"}}"#), None);
    put(&dir, B, r#"{"v":1,"kind":"url","url":"http://[broken"}"#, None);
    let items = list_in(&dir);
    assert_eq!(items.len(), 2);
    assert!(items.iter().all(|i| i.kind == "text" && i.url.is_none()));
    assert!(items.iter().any(|i| i.text.as_deref() == Some(long.as_str())));
    assert!(items.iter().any(|i| i.text.as_deref() == Some("http://[broken")));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn keeps_long_link_annotation_and_clip_choice_separate() {
    let dir = inbox();
    let long = format!("https://example.org/{}", "a".repeat(MAX_URL_CHARS));
    let raw = serde_json::json!({
        "v": 1, "kind": "url", "target": "clip", "url": long,
        "text": "Read tonight", "clipPictures": false
    });
    put(&dir, A, &raw.to_string(), None);
    let saved = serde_json::to_value(&list_in(&dir)[0]).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(saved["kind"], "text");
    assert_eq!(saved["text"], long);
    assert_eq!(saved["annotation"], "Read tonight");
    assert_eq!(saved["target"], "clip");
    assert_eq!(saved["clipPictures"], false);
}

#[test]
fn leaves_an_item_still_being_written() {
    let dir = inbox();
    let tmp = format!(".tmp-{A}");
    put(&dir, &tmp, r#"{"v":1,"kind":"text","text":"half"}"#, None);
    assert!(list_in(&dir).is_empty());
    assert!(dir.join(&tmp).exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_id_is_never_a_path() {
    let dir = inbox();
    assert_eq!(read_in(&dir, "../item.json", 0, ""), Err("bad_id".into()));
    assert!(!is_uuid("0A1B2C3D-0000-4000-8000-00000000000/"));
    std::fs::create_dir_all(dir.join("keep")).unwrap();
    assert_eq!(remove_in(&dir, "keep"), Err("bad_id".into()));
    assert!(dir.join("keep").exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn never_reads_through_a_link() {
    let dir = inbox();
    let outside = dir.join("outside.json");
    std::fs::write(&outside, r#"{"v":1,"kind":"text","text":"secret"}"#).unwrap();
    std::fs::create_dir_all(dir.join(A)).unwrap();
    std::os::unix::fs::symlink(&outside, dir.join(A).join(ITEM_FILE)).unwrap();
    assert!(list_in(&dir).is_empty());
    assert!(!dir.join(A).exists());
    std::fs::create_dir_all(dir.join(B)).unwrap();
    std::fs::write(dir.join(B).join(ITEM_FILE), r#"{"v":1,"kind":"file"}"#).unwrap();
    std::os::unix::fs::symlink(&outside, dir.join(B).join(PAYLOAD_FILE)).unwrap();
    assert_eq!(read_in(&dir, B, 0, ""), Err("bad_payload".into()));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn keeps_a_fresh_temp_folder_and_drops_an_old_one() {
    let dir = inbox();
    let fresh = dir.join(format!(".tmp-{A}"));
    std::fs::create_dir_all(&fresh).unwrap();
    list_in(&dir);
    assert!(fresh.exists());
    std::fs::remove_dir_all(&fresh).unwrap();
    let old = dir.join(format!(".tmp-{B}"));
    std::fs::create_dir_all(&old).unwrap();
    let past = SystemTime::now() - STALE_TMP - Duration::from_secs(60);
    std::fs::File::open(&old).unwrap().set_modified(past).unwrap();
    list_in(&dir);
    assert!(!old.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn keeps_an_old_temp_folder_whose_payload_is_still_being_written() {
    // The Android copier streams the payload into the folder and never
    // touches the folder itself, so a copy that runs past the limit has an
    // old folder and a fresh file.
    let dir = inbox();
    let slow = dir.join(format!(".tmp-{A}"));
    std::fs::create_dir_all(&slow).unwrap();
    std::fs::write(slow.join(PAYLOAD_FILE), b"partial").unwrap();
    let past = SystemTime::now() - STALE_TMP - Duration::from_secs(60);
    std::fs::File::open(&slow).unwrap().set_modified(past).unwrap();
    list_in(&dir);
    assert!(slow.join(PAYLOAD_FILE).exists());
    std::fs::File::open(slow.join(PAYLOAD_FILE)).unwrap().set_modified(past).unwrap();
    std::fs::File::open(&slow).unwrap().set_modified(past).unwrap();
    list_in(&dir);
    assert!(!slow.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn keeps_the_finished_folders_of_a_share_that_is_still_copying() {
    // A share of several files stages each file in its own temp folder
    // and renames them all at the end, so a finished folder waits while a
    // later file copies, however long that takes.
    let dir = inbox();
    let past = SystemTime::now() - STALE_TMP - Duration::from_secs(60);
    let done = dir.join(format!(".tmp-{A}"));
    std::fs::create_dir_all(&done).unwrap();
    std::fs::write(done.join(PAYLOAD_FILE), b"first").unwrap();
    std::fs::File::open(done.join(PAYLOAD_FILE)).unwrap().set_modified(past).unwrap();
    std::fs::File::open(&done).unwrap().set_modified(past).unwrap();
    let copying = dir.join(format!(".tmp-{B}"));
    std::fs::create_dir_all(&copying).unwrap();
    std::fs::write(copying.join(PAYLOAD_FILE), b"second").unwrap();
    list_in(&dir);
    assert!(done.join(PAYLOAD_FILE).exists());
    std::fs::File::open(copying.join(PAYLOAD_FILE)).unwrap().set_modified(past).unwrap();
    std::fs::File::open(&copying).unwrap().set_modified(past).unwrap();
    list_in(&dir);
    assert!(!done.exists() && !copying.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_limit_is_a_plain_number_within_the_share_cap() {
    assert_eq!(limit_text(5_000_000), "5000000");
    assert_eq!(limit_text(0), "1");
    assert_eq!(limit_text(5_000_000_000), "100000000");
    assert_eq!(limit_text(u64::MAX), MAX_PAYLOAD_BYTES.to_string());
}

#[test]
fn blank_text_is_not_an_item() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"   "}"#, None);
    assert!(list_in(&dir).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn reads_photo_note_fields_and_drops_untrusted_values() {
    let dir = inbox();
    let group = "0a1b2c3d-0000-4000-8000-000000000099";
    put(
        &dir,
        A,
        &format!(
            r#"{{"v":1,"kind":"file","created":1,"name":"pic.jpg","mime":"image/jpeg","target":"note","group":"{group}","title":" Receipt ","text":" Lunch "}}"#
        ),
        Some(b"jpg"),
    );
    put(
        &dir,
        B,
        r#"{"v":1,"kind":"file","created":2,"name":"doc.pdf","mime":"application/pdf","target":"other","group":"../escape","title":"Ignored","text":"Ignored"}"#,
        Some(b"pdf"),
    );
    let items = list_in(&dir);
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].target, Some("note"));
    assert_eq!(items[0].group.as_deref(), Some(group));
    assert_eq!(items[0].title.as_deref(), Some("Receipt"));
    assert_eq!(items[0].text.as_deref(), Some("Lunch"));
    assert_eq!(items[1].target, None);
    assert_eq!(items[1].group, None);
    assert_eq!(items[1].title, None);
    assert_eq!(items[1].text, None);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn clears_waiting_items_staged_folders_and_limit_while_keeping_inbox_dir() {
    let group = inbox();
    let dir = group.join("ShareInbox");
    std::fs::create_dir_all(&dir).unwrap();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"secret"}"#, None);
    put(&dir, &format!(".tmp-{B}"), r#"{"v":1,"kind":"file"}"#, Some(b"bytes"));
    std::fs::write(group.join(LIMIT_FILE), "5000000").unwrap();
    std::fs::write(group.join(".share-limit.tmp"), "50000000").unwrap();
    let meta = group.join(META_DIR);
    std::fs::create_dir_all(&meta).unwrap();
    let staging = ".share-0123456789abcdef0123456789abcdef.tmp";
    std::fs::write(group.join(staging), "50000000").unwrap();
    std::fs::write(meta.join(staging), "{}").unwrap();
    std::fs::write(meta.join(".share-other.tmp"), "other").unwrap();
    std::fs::write(meta.join(CATALOG_FILE), "{}").unwrap();
    std::fs::write(meta.join(".share-catalog.tmp"), "{}").unwrap();
    std::fs::write(meta.join(LAST_PICK_FILE), A).unwrap();
    std::fs::write(meta.join(".share-last-pick.tmp"), B).unwrap();
    std::fs::write(meta.join(CLIP_PICTURES_FILE), "0").unwrap();
    std::fs::write(meta.join(".share-clip-pictures.tmp"), "1").unwrap();

    clear_in(&dir, Some(&group)).unwrap();

    assert!(dir.is_dir());
    assert!(list_in(&dir).is_empty());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    assert!(!group.join(LIMIT_FILE).exists());
    assert!(!group.join(".share-limit.tmp").exists());
    assert!(!group.join(staging).exists());
    assert!(!meta.join(staging).exists());
    assert!(meta.join(".share-other.tmp").exists());
    assert!(!meta.join(CATALOG_FILE).exists());
    assert!(!meta.join(".share-catalog.tmp").exists());
    assert!(!meta.join(LAST_PICK_FILE).exists());
    assert!(!meta.join(".share-last-pick.tmp").exists());
    assert!(!meta.join(CLIP_PICTURES_FILE).exists());
    assert!(!meta.join(".share-clip-pictures.tmp").exists());
    // Clearing when ShareInbox has not been created yet succeeds without creating it.
    let missing = group.join("MissingInbox");
    clear_in(&missing, Some(&group)).unwrap();
    assert!(!missing.exists());
    std::fs::remove_dir_all(&group).unwrap();
}

#[test]
fn reads_unified_targets_task_list_folder_and_tags_and_drops_invalid_values() {
    let dir = inbox();
    let list_id = "0a1b2c3d-0000-4000-8000-000000000077";
    let c = "0a1b2c3d-0000-4000-8000-000000000003";
    put(
        &dir,
        A,
        &format!(
            r#"{{"v":1,"kind":"url","created":1,"url":"https://example.com/flight","title":"Flight","target":"task","taskListId":"{list_id}","folderId":"work_1","tags":["travel"],"clipPictures":false}}"#
        ),
        None,
    );
    put(
        &dir,
        B,
        r#"{"v":1,"kind":"url","created":2,"url":"https://example.com/read","title":"Guide","text":"Check section 2","target":"clip","clipPictures":false,"taskListId":"not-a-uuid","folderId":"fld_123","tags":["  reading ","reading","","web"]}"#,
        None,
    );
    put(
        &dir,
        c,
        r#"{"v":1,"kind":"text","created":3,"title":"Snippet","text":"Hello world","target":"journal","folderId":"../bad","tags":["daily"],"clipPictures":false}"#,
        None,
    );
    let items = list_in(&dir);
    assert_eq!(items.len(), 3);
    // Task target keeps taskListId, drops folderId, tags, and clipPictures.
    assert_eq!(items[0].target, Some("task"));
    assert_eq!(items[0].task_list_id.as_deref(), Some(list_id));
    assert_eq!(items[0].folder_id, None);
    assert_eq!(items[0].tags, None);
    assert_eq!(items[0].clip_pictures, None);
    // Clip target keeps clipPictures, folderId, deduped tags, title & note text; drops taskListId.
    assert_eq!(items[1].target, Some("clip"));
    assert_eq!(items[1].clip_pictures, Some(false));
    assert_eq!(items[1].task_list_id, None);
    assert_eq!(items[1].folder_id.as_deref(), Some("fld_123"));
    assert_eq!(items[1].text.as_deref(), Some("Check section 2"));
    assert_eq!(items[1].tags.as_deref(), Some(&["reading".to_string(), "web".to_string()][..]));
    // Journal target drops folderId and clipPictures, keeps tags.
    assert_eq!(items[2].target, Some("journal"));
    assert_eq!(items[2].folder_id, None);
    assert_eq!(items[2].clip_pictures, None);
    assert_eq!(items[2].tags.as_deref(), Some(&["daily".to_string()][..]));
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Reads the backup-exclusion mark the way iOS backup does, through a new
/// NSURL so no cached resource value answers.
#[cfg(target_os = "macos")]
fn excluded_from_backup(path: &Path) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::rc::Retained;
    use objc2_foundation::{NSNumber, NSString, NSURL, NSURLIsExcludedFromBackupKey};
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path.to_str().unwrap()), true);
    let mut value: Option<Retained<AnyObject>> = None;
    // SAFETY: url is a live file NSURL and value is a valid out-pointer for NSURLIsExcludedFromBackupKey.
    unsafe { url.getResourceValue_forKey_error(&mut value, NSURLIsExcludedFromBackupKey) }.unwrap();
    value.and_then(|v| v.downcast::<NSNumber>().ok()).is_some_and(|n| n.boolValue())
}

// The app usually makes ShareMeta itself, with the first
// catalog write, and BackupExclusion.m marks it only at the next activation.
// The write must mark the folder it makes, so no backup between the two
// carries the names.
#[cfg(target_os = "macos")]
#[test]
fn marks_share_meta_out_of_backups_when_the_catalog_creates_it() {
    let group = inbox();
    assert!(!group.join(META_DIR).exists());
    write_catalog_in(
        &group,
        Some(ShareCatalogInput {
            folders_unlocked: false,
            task_lists: vec![],
            folders: vec![],
            tags: vec!["home".into()],
            clip_pictures: None,
        }),
    )
    .unwrap();
    assert!(group.join(META_DIR).join(CATALOG_FILE).exists());
    assert!(excluded_from_backup(&group.join(META_DIR)));
}

#[test]
fn writes_sanitized_share_catalog_and_clears_it_when_none() {
    let group = inbox();
    let valid_task_id = "0a1b2c3d-0000-4000-8000-000000000088";
    write_catalog_in(
        &group,
        Some(ShareCatalogInput {
            folders_unlocked: true,
            task_lists: vec![
                ShareCatalogTaskList { task_destination: None, id: valid_task_id.into(), title: " Work ".into() },
                ShareCatalogTaskList { task_destination: None, id: "not-a-uuid".into(), title: "Bad".into() },
                ShareCatalogTaskList { task_destination: None, id: valid_task_id.into(), title: "Duplicate".into() },
            ],
            folders: vec![
                ShareCatalogFolder { id: "fld_1".into(), name: " Projects ".into(), space_id: Some("work".into()) },
                ShareCatalogFolder { id: "fld_2".into(), name: "Old".into(), space_id: Some("s5".into()) },
                ShareCatalogFolder { id: "../escape".into(), name: "Bad".into(), space_id: None },
            ],
            tags: vec![" urgent ".into(), "urgent".into(), " ".into(), "home".into()],
            clip_pictures: Some(false),
        }),
    )
    .unwrap();
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(group.join(META_DIR).join(CATALOG_FILE)).unwrap())
            .unwrap();
    assert_eq!(saved["v"], 1);
    assert_eq!(saved["foldersUnlocked"], true);
    assert_eq!(saved["taskLists"].as_array().unwrap().len(), 1);
    assert_eq!(saved["taskLists"][0]["id"], valid_task_id);
    assert_eq!(saved["taskLists"][0]["title"], "Work");
    assert_eq!(saved["folders"].as_array().unwrap().len(), 2);
    assert_eq!(saved["folders"][0]["spaceId"], "work");
    assert!(saved["folders"][1].get("spaceId").is_none());
    assert_eq!(saved["folders"][0]["id"], "fld_1");
    assert_eq!(saved["tags"], serde_json::json!(["urgent", "home"]));
    assert_eq!(saved["clipPictures"], false);

    // When folders are locked (free plan), folders list is omitted.
    write_catalog_in(
        &group,
        Some(ShareCatalogInput {
            folders_unlocked: false,
            task_lists: vec![],
            folders: vec![ShareCatalogFolder { id: "fld_1".into(), name: "Projects".into(), space_id: None }],
            tags: vec![],
            clip_pictures: None,
        }),
    )
    .unwrap();
    let free: serde_json::Value =
        serde_json::from_slice(&std::fs::read(group.join(META_DIR).join(CATALOG_FILE)).unwrap())
            .unwrap();
    assert_eq!(free["foldersUnlocked"], false);
    assert_eq!(free["folders"].as_array().unwrap().len(), 0);
    assert!(free.get("clipPictures").is_none());

    // Clearing removes ShareCatalog.json, ShareLastPick, and ShareClipPictures.
    std::fs::write(group.join(META_DIR).join(LAST_PICK_FILE), valid_task_id).unwrap();
    std::fs::write(group.join(META_DIR).join(CLIP_PICTURES_FILE), "0").unwrap();
    write_catalog_in(&group, None).unwrap();
    assert!(!group.join(META_DIR).join(CATALOG_FILE).exists());
    assert!(!group.join(META_DIR).join(LAST_PICK_FILE).exists());
    assert!(!group.join(META_DIR).join(CLIP_PICTURES_FILE).exists());
    std::fs::remove_dir_all(&group).unwrap();
}

#[test]
fn keeps_approved_fields_on_the_queued_photo_until_removal() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"file","created":123,"name":"photo.jpg","mime":"image/jpeg"}"#, Some(b"jpg"));
    let input = serde_json::json!({
        "target": "note", "group": A, "title": "Receipt", "text": "Lunch",
        "folderId": "food", "tags": ["meal"]
    });
    item::approve_in(&dir, A, serde_json::from_value(input).unwrap()).unwrap();
    let saved = list_in(&dir).pop().unwrap();
    assert_eq!(saved.title.as_deref(), Some("Receipt"));
    assert_eq!(saved.text.as_deref(), Some("Lunch"));
    assert_eq!(saved.target, Some("note"));
    assert_eq!(saved.group.as_deref(), Some(A));
    assert_eq!(saved.created, 123);
    assert_eq!(saved.folder_id.as_deref(), Some("food"));
    assert_eq!(saved.tags.unwrap(), ["meal"]);
    assert_eq!(read_in(&dir, A, 0, saved.revision.as_deref().unwrap()).unwrap(), b"jpg");
    remove_in(&dir, A).unwrap();
    assert!(list_in(&dir).is_empty());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn refused_approval_keeps_previous_fields_and_never_recreates_a_removed_item() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"Original"}"#, None);
    let approval = |title: &str| serde_json::from_value(serde_json::json!({
        "target": "note", "text": "Edited", "title": title
    })).unwrap();
    assert!(item::approve_in(&dir, A, approval(&"x".repeat(1001))).is_err());
    assert_eq!(list_in(&dir)[0].text.as_deref(), Some("Original"));
    remove_in(&dir, A).unwrap();
    assert!(item::approve_in(&dir, A, approval("Reminder")).is_err());
    assert!(!dir.join(A).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn keeps_the_address_when_approving_a_clip_with_an_edited_caption() {
    let dir = inbox();
    let long = format!("https://example.org/{}", "a".repeat(MAX_URL_CHARS));
    let raw = serde_json::json!({ "v": 1, "kind": "text", "text": long });
    put(&dir, A, &raw.to_string(), None);
    let choice = serde_json::json!({
        "target": "clip", "title": "Guide", "text": "Read later", "clipPictures": false, "link": true
    });
    item::approve_in(&dir, A, serde_json::from_value(choice).unwrap()).unwrap();
    let saved = list_in(&dir).pop().unwrap();
    assert_eq!(saved.text.as_deref(), Some(long.as_str()));
    assert_eq!(saved.annotation.as_deref(), Some("Read later"));
    assert_eq!(saved.clip_pictures, Some(false));
    assert_eq!(saved.target, Some("clip"));
    clear_in(&dir, None).unwrap();
    assert!(list_in(&dir).is_empty());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
#[cfg(unix)]
fn requires_real_inbox_and_metadata_directories() {
    use std::os::unix::fs::symlink;
    let group = inbox();
    let files = group.join("files");
    put(&files, A, r#"{"v":1,"kind":"file","name":"day.txt"}"#, Some(b"day"));
    let alias = group.join("ShareInbox");
    symlink(&files, &alias).unwrap();
    symlink(&files, group.join(META_DIR)).unwrap();
    let catalog = serde_json::from_str("{}").unwrap();
    assert!(list_in(&alias).is_empty());
    assert!(read_in(&alias, A, 0, "").is_err());
    assert!(remove_in(&alias, A).is_err());
    assert!(clear_in(&alias, Some(&group)).is_err());
    assert!(write_catalog_in(&group, Some(catalog)).is_err());
    assert!(!files.join(CATALOG_FILE).exists());
    let revision = list_in(&files).pop().unwrap().revision.unwrap();
    assert_eq!(read_in(&files, A, 0, &revision).unwrap(), b"day");
    std::fs::remove_dir_all(group).unwrap();
}

#[test]
fn lists_a_bounded_batch_without_removing_the_rest() {
    let dir = inbox();
    for i in 0..513 {
        let id = format!("0A1B2C3D-0000-4000-8000-{i:012}");
        put(&dir, &id, r#"{"v":1,"kind":"text","text":"Lunch"}"#, None);
    }
    let mut scan = None;
    let (mut items, more) = list_page(&dir, &mut scan);
    assert!(more);
    assert_eq!(items.len(), 512);
    let (rest, more) = list_page(&dir, &mut scan);
    assert!(!more);
    items.extend(rest);
    assert_eq!(items.iter().map(|item| &item.id).collect::<std::collections::HashSet<_>>().len(), 513);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 513);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn catalog_does_not_reuse_a_staging_name() {
    let group = inbox();
    let meta = group.join(META_DIR);
    std::fs::create_dir(&meta).unwrap();
    let old = meta.join(".share-catalog.tmp");
    std::fs::write(&old, b"unfinished").unwrap();
    write_catalog_in(&group, Some(serde_json::from_str("{}").unwrap())).unwrap();
    assert_eq!(std::fs::read(&old).unwrap(), b"unfinished");
    assert!(meta.join(CATALOG_FILE).is_file());
    std::fs::remove_dir_all(group).unwrap();
}

#[test]
fn journal_day_is_optional_and_validated_without_losing_the_share() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","created":1,"text":"Bread","target":"journal","journalDay":"2026-12-12"}"#, None);
    put(&dir, B, r#"{"v":1,"kind":"text","created":2,"text":"Milk","target":"journal","journalDay":"2026-02-29"}"#, None);
    let items = serde_json::to_value(list_in(&dir)).unwrap();
    assert_eq!(items[0]["journalDay"], "2026-12-12");
    assert!(items[1].get("journalDay").is_none());
    assert_eq!(items[1]["text"], "Milk");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn preserves_title_only_and_intentional_empty_filing_on_retry() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"Selection"}"#, None);
    put(&dir, B, r#"{"v":1,"kind":"file","name":"trip.pdf"}"#, Some(b"trip"));
    for (id, json) in [(A, r#"{"target":"note","text":"","title":"Title"}"#),
                       (B, r#"{"target":"files","folderId":"","tags":[]}"#)] {
        item::approve_in(&dir, id, serde_json::from_str(json).unwrap()).unwrap();
    }
    let rows = list_in(&dir);
    assert_eq!(rows[0].text.as_deref(), Some(""));
    assert_eq!(rows[1].folder_id.as_deref(), Some(""));
    assert_eq!(rows[1].tags, Some(Vec::new()));
    let folder_only = serde_json::from_str(r#"{"target":"files","folderId":""}"#).unwrap();
    item::approve_in(&dir, B, folder_only).unwrap();
    let rows = list_in(&dir);
    assert_eq!(rows[1].folder_id.as_deref(), Some(""));
    assert_eq!(rows[1].tags, None);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn oversized_file_is_a_notice_without_a_payload() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"oversize","name":"movie.mp4"}"#, None);
    let rows = list_in(&dir);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].kind, "oversize");
    assert_eq!(rows[0].name.as_deref(), Some("movie.mp4"));
    assert!(read_in(&dir, A, 0, "").is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_size_notice_can_share_the_last_slot_with_text() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"Lunch","skippedName":"summer.mov"}"#, None);
    let row = serde_json::to_value(&list_in(&dir)[0]).unwrap();
    assert_eq!(row["text"], "Lunch");
    assert_eq!(row["skippedName"], "summer.mov");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn an_unreadable_file_is_not_reported_as_oversized_or_saved() {
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"unreadable","name":"some/path/trip.mov"}"#, None);
    put(&dir, B, r#"{"v":1,"kind":"text","text":"Lunch","skippedName":"summer.mov","skippedUnreadable":true}"#, None);
    let rows = list_in(&dir);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].kind, "unreadable");
    assert_eq!(rows[0].name.as_deref(), Some("trip.mov"));
    let row = serde_json::to_value(&rows[1]).unwrap();
    assert_eq!(row["skippedUnreadable"], true);
    assert_eq!(row["text"], "Lunch");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_legacy_payload_reads_in_bounded_slices_and_refuses_stale_or_invalid_ranges() {
    use std::io::{Seek, SeekFrom, Write};
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"file","name":"movie.mp4"}"#, Some(b"first"));
    let path = dir.join(A).join(PAYLOAD_FILE);
    let frame = 1024 * 1024;
    let mut file = std::fs::File::options().write(true).open(&path).unwrap();
    for size in [50_000_000, 100_000_000] {
        file.set_len(size).unwrap();
        file.seek(SeekFrom::End(-4)).unwrap();
        file.write_all(b"tail").unwrap();
        let row = list_in(&dir).pop().unwrap();
        let revision = row.revision.unwrap();
        for offset in (0..size).step_by(frame) {
            let bytes = read_in(&dir, A, offset, &revision).unwrap();
            assert_eq!(bytes.len(), frame.min((size - offset) as usize));
            if offset == 0 { assert_eq!(&bytes[..5], b"first"); }
            if offset + bytes.len() as u64 == size { assert!(bytes.ends_with(b"tail")); }
        }
        for offset in [size, u64::MAX] { assert!(read_in(&dir, A, offset, &revision).is_err()); }
    }
    let revision = list_in(&dir).pop().unwrap().revision.unwrap();
    std::fs::rename(&path, dir.join(A).join("old")).unwrap();
    let replacement = std::fs::File::create(&path).unwrap();
    replacement.set_len(MAX_PAYLOAD_BYTES).unwrap();
    assert!(read_in(&dir, A, frame as u64, &revision).is_err());
    let revision = list_in(&dir).pop().unwrap().revision.unwrap();
    replacement.set_len(MAX_PAYLOAD_BYTES + 1).unwrap();
    assert!(read_in(&dir, A, 0, &revision).is_err());
    assert!(list_in(&dir).is_empty());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn typed_task_choices_keep_the_space_separate_from_an_item_id() {
    use serde_json::{from_value, json, to_value};
    let dir = inbox();
    put(&dir, A, r#"{"v":1,"kind":"text","text":"Original","target":"task"}"#, None);
    assert!(list_in(&dir)[0].task_destination.is_none());
    let inbox = json!({"kind": "inbox", "spaceId": "work"});
    let list = json!({"kind": "list", "spaceId": "s1", "id": B});
    let doc = json!({"kind": "document", "spaceId": "personal", "id": B});
    let approve = |d: serde_json::Value| {
        let mut value = json!({"target":"task", "taskDestination":d, "text":"Edited"});
        if value["taskDestination"]["kind"] != "document" {
            value["folderId"] = json!("work_1");
            value["tags"] = json!(["trip"]);
        }
        item::approve_in(&dir, A, from_value(value).unwrap())
    };
    for target in [&inbox, &list, &doc] {
        approve(target.clone()).unwrap();
        let read = to_value(&list_in(&dir)[0]).unwrap();
        assert_eq!(read["id"], A);
        assert_eq!(&read["taskDestination"], target);
        assert!(read["taskListId"].is_null());
        assert_eq!(read["tags"].is_null(), target == &doc);
        assert_eq!(read["folderId"].is_null(), target == &doc);
    }
    for invalid in [
        json!({"kind":"inbox", "spaceId":"work", "id":B}),
        json!({"kind":"inbox", "spaceId":"future"}),
        json!({"kind":"list", "spaceId":"s1", "id":"virtual"}),
        json!({"kind":"document", "id":B}),
        json!({"kind":"other", "spaceId":"work"}),
    ] {
        assert!(approve(invalid).is_err());
        assert_eq!(to_value(&list_in(&dir)[0]).unwrap()["taskDestination"], doc);
    }
    let input = json!({"foldersUnlocked":false, "taskLists":[
        {"title":"Work", "taskDestination":inbox},
        {"title":"Repeated", "taskDestination":inbox},
        {"title":"Trip", "taskDestination":list},
        {"title":"Invalid", "taskDestination":{"kind":"inbox","spaceId":"other"}},
        {"title":"Ambiguous", "id":B,"taskDestination":doc}
    ]});
    write_catalog_in(&dir, Some(from_value(input).unwrap())).unwrap();
    let catalog: serde_json::Value = serde_json::from_slice(
        &std::fs::read(dir.join(META_DIR).join(CATALOG_FILE)).unwrap()
    ).unwrap();
    assert_eq!(catalog["taskLists"].as_array().unwrap().len(), 2);
    assert_eq!(catalog["taskLists"][0]["taskDestination"], inbox);
    assert!(catalog["taskLists"][0].get("id").is_none());
    assert_eq!(catalog["taskLists"][1]["taskDestination"], list);
    std::fs::remove_dir_all(dir).unwrap();
}
