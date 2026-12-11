use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub(super) const ITEM_FILE: &str = "item.json";
pub(super) const PAYLOAD_FILE: &str = "payload";
/// The largest per-file limit the app grants (the storage add-on); the app's
/// own check names the lower limits to the user. The extension holds the same cap.
pub(super) const MAX_PAYLOAD_BYTES: u64 = 100 * 1000 * 1000;
const MAX_ITEM_JSON_BYTES: u64 = 2 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 500_000;
pub(super) const MAX_URL_CHARS: usize = 8_192;
const MAX_SHORT_CHARS: usize = 1_000;
const MAX_FOLDER_ID_CHARS: usize = 100;
const MAX_TAGS: usize = 20;
pub(super) const MAX_TAG_CHARS: usize = 100;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    v: u32,
    kind: String,
    created: Option<u64>,
    url: Option<String>,
    title: Option<String>,
    text: Option<String>,
    name: Option<String>,
    mime: Option<String>,
    target: Option<String>,
    group: Option<String>,
    task_list_id: Option<String>,
    folder_id: Option<String>,
    tags: Option<Vec<String>>,
    clip_pictures: Option<bool>,
}

/// One item, as the frontend receives it. A `file` carries no bytes here: the
/// frontend reads them with `share_inbox_read` when it stores the file.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedItem {
    pub id: String,
    pub kind: &'static str,
    pub created: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_list_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip_pictures: Option<bool>,
}

/// A UUID in its canonical text form, either case. The only shape of name
/// that is ever joined onto the inbox path.
pub(super) fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

pub(super) fn valid_folder_id(s: Option<String>) -> Option<String> {
    let s = s?.trim().to_string();
    if s.is_empty() || s.len() > MAX_FOLDER_ID_CHARS {
        return None;
    }
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        .then_some(s)
}

pub(super) fn sanitize_tags(tags: Option<Vec<String>>, max_count: usize, max_len: usize) -> Option<Vec<String>> {
    let mut out = Vec::new();
    for raw in tags? {
        if out.len() >= max_count {
            break;
        }
        let cleaned: String = raw.trim().chars().take(max_len).collect();
        let cleaned = cleaned.trim().to_string();
        if !cleaned.is_empty() && !out.contains(&cleaned) {
            out.push(cleaned);
        }
    }
    (!out.is_empty()).then_some(out)
}

pub(super) fn capped(s: Option<String>, max: usize) -> Option<String> {
    let s = s?.trim().to_string();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(max).collect())
}

fn web_url(s: Option<String>) -> Option<String> {
    let s = s?.trim().to_string();
    if s.chars().count() > MAX_URL_CHARS {
        return None;
    }
    let url = tauri::Url::parse(&s).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

/// A file name with no directory part, so it can only ever name the file.
fn file_name(s: Option<String>) -> Option<String> {
    let s = capped(s, MAX_SHORT_CHARS)?;
    let last = s.rsplit(['/', '\\']).next().unwrap_or("").trim();
    (!last.is_empty() && last != "." && last != "..").then(|| last.to_string())
}

pub(super) enum Capped {
    Bytes(Vec<u8>),
    /// Not a regular file, a link, or over the cap: never usable.
    Invalid,
    /// Missing or unreadable now, for example while file protection holds it.
    Unreadable,
}

/// Reads a regular file, never through a link, and never more than `cap`
/// bytes, so a file that grows after the size check is still refused.
pub(super) fn read_capped(path: &Path, cap: u64) -> Capped {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return Capped::Unreadable };
    if !meta.is_file() || meta.len() > cap {
        return Capped::Invalid;
    }
    let Ok(file) = std::fs::File::open(path) else { return Capped::Unreadable };
    // The path was checked, then opened: refuse it when what was opened is not
    // the file that was checked, which is how a link swapped in between shows.
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let Ok(opened) = file.metadata() else { return Capped::Unreadable };
        if opened.dev() != meta.dev() || opened.ino() != meta.ino() {
            return Capped::Invalid;
        }
    }
    let mut bytes = Vec::new();
    if file.take(cap + 1).read_to_end(&mut bytes).is_err() {
        return Capped::Unreadable;
    }
    if bytes.len() as u64 > cap {
        return Capped::Invalid;
    }
    Capped::Bytes(bytes)
}

pub(super) enum ItemRead {
    Item(Box<SharedItem>),
    Invalid,
    Unreadable,
}

/// Read and validate one item folder.
pub(super) fn read_item(dir: &Path, id: &str) -> ItemRead {
    match read_capped(&dir.join(ITEM_FILE), MAX_ITEM_JSON_BYTES) {
        Capped::Bytes(bytes) => parse_item(dir, id, &bytes).map_or(ItemRead::Invalid, |item| ItemRead::Item(Box::new(item))),
        Capped::Invalid => ItemRead::Invalid,
        Capped::Unreadable => ItemRead::Unreadable,
    }
}

fn parse_target_for_url(raw: Option<&str>) -> Option<&'static str> {
    match raw? {
        "bookmark" => Some("bookmark"),
        "clip" => Some("clip"),
        "note" => Some("note"),
        "task" => Some("task"),
        "journal" => Some("journal"),
        _ => None,
    }
}

fn parse_target_for_text(raw: Option<&str>) -> Option<&'static str> {
    match raw? {
        "note" => Some("note"),
        "task" => Some("task"),
        "journal" => Some("journal"),
        "bookmark" => Some("bookmark"),
        _ => None,
    }
}

fn parse_target_for_file(raw: Option<&str>) -> Option<&'static str> {
    match raw? {
        "note" => Some("note"),
        "journal" => Some("journal"),
        "files" => Some("files"),
        _ => None,
    }
}

fn parse_item(dir: &Path, id: &str, bytes: &[u8]) -> Option<SharedItem> {
    let raw: RawItem = serde_json::from_slice(bytes).ok()?;
    if raw.v != 1 {
        return None;
    }
    let tags = sanitize_tags(raw.tags, MAX_TAGS, MAX_TAG_CHARS);
    let base = SharedItem {
        id: id.to_string(),
        kind: "text",
        created: raw.created.unwrap_or(0),
        url: None,
        title: None,
        text: None,
        name: None,
        mime: None,
        size: None,
        target: None,
        group: None,
        task_list_id: None,
        folder_id: None,
        tags: None,
        clip_pictures: None,
    };
    match raw.kind.as_str() {
        "url" => match web_url(raw.url.clone()) {
            Some(url) => {
                let target = parse_target_for_url(raw.target.as_deref());
                let task_list_id = (target == Some("task"))
                    .then(|| raw.task_list_id.as_deref().filter(|t| is_uuid(t)).map(str::to_string))
                    .flatten();
                let folder_id = (!matches!(target, Some("task" | "journal")))
                    .then(|| valid_folder_id(raw.folder_id))
                    .flatten();
                let clip_pictures = (target == Some("clip")).then_some(raw.clip_pictures).flatten();
                Some(SharedItem {
                    kind: "url",
                    url: Some(url),
                    title: capped(raw.title, MAX_SHORT_CHARS),
                    text: capped(raw.text, MAX_TEXT_CHARS),
                    target,
                    task_list_id,
                    folder_id,
                    tags: (target != Some("task")).then_some(tags).flatten(),
                    clip_pictures,
                    ..base
                })
            }
            // A web address the share sheet already reported as saved, too
            // long or refused by the parser (Android writes any
            // `^https?://\S+$` text as a link): kept as text, not deleted
            // (beta issue 176). Any other scheme is still refused.
            None if raw.url.as_deref().is_some_and(|u| {
                let u = u.trim_start().as_bytes();
                u.get(..7).is_some_and(|h| h.eq_ignore_ascii_case(b"http://"))
                    || u.get(..8).is_some_and(|h| h.eq_ignore_ascii_case(b"https://"))
            }) =>
            {
                let target = parse_target_for_text(raw.target.as_deref());
                let task_list_id = (target == Some("task"))
                    .then(|| raw.task_list_id.as_deref().filter(|t| is_uuid(t)).map(str::to_string))
                    .flatten();
                let folder_id = (!matches!(target, Some("task" | "journal")))
                    .then(|| valid_folder_id(raw.folder_id))
                    .flatten();
                Some(SharedItem {
                    kind: "text",
                    title: capped(raw.title, MAX_SHORT_CHARS),
                    text: Some(capped(raw.url, MAX_TEXT_CHARS)?),
                    target,
                    task_list_id,
                    folder_id,
                    tags: (target != Some("task")).then_some(tags).flatten(),
                    ..base
                })
            }
            None => None,
        },
        "text" => {
            let target = parse_target_for_text(raw.target.as_deref());
            let task_list_id = (target == Some("task"))
                .then(|| raw.task_list_id.as_deref().filter(|t| is_uuid(t)).map(str::to_string))
                .flatten();
            let folder_id = (!matches!(target, Some("task" | "journal")))
                .then(|| valid_folder_id(raw.folder_id))
                .flatten();
            Some(SharedItem {
                kind: "text",
                title: capped(raw.title, MAX_SHORT_CHARS),
                text: Some(capped(raw.text, MAX_TEXT_CHARS)?),
                target,
                task_list_id,
                folder_id,
                tags: (target != Some("task")).then_some(tags).flatten(),
                ..base
            })
        }
        "file" => {
            let meta = std::fs::symlink_metadata(dir.join(PAYLOAD_FILE)).ok()?;
            if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_PAYLOAD_BYTES {
                return None;
            }
            let target = parse_target_for_file(raw.target.as_deref());
            let grouped = matches!(target, Some("note" | "journal"));
            let group = grouped
                .then(|| raw.group.as_deref().filter(|g| is_uuid(g)).map(str::to_string))
                .flatten();
            let folder_id = (target != Some("journal"))
                .then(|| valid_folder_id(raw.folder_id))
                .flatten();
            Some(SharedItem {
                kind: "file",
                name: Some(file_name(raw.name).unwrap_or_else(|| "file".to_string())),
                mime: capped(raw.mime, MAX_SHORT_CHARS),
                size: Some(meta.len()),
                target,
                group,
                title: grouped.then(|| capped(raw.title, MAX_SHORT_CHARS)).flatten(),
                text: grouped.then(|| capped(raw.text, MAX_TEXT_CHARS)).flatten(),
                folder_id,
                tags,
                ..base
            })
        }
        _ => None,
    }
}
