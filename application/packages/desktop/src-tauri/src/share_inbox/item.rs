use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use super::Dir;

use serde::{Deserialize, Serialize};

pub(super) const ITEM_FILE: &str = "item.json";
pub(super) const PAYLOAD_FILE: &str = "payload";
// Shares can arrive before unlock.
pub(super) const MAX_PAYLOAD_BYTES: u64 = 100 * 1000 * 1000;
const READ_BYTES: u64 = 1024 * 1024;
const MAX_ITEM_JSON_BYTES: u64 = 2 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 500_000;
pub(super) const MAX_URL_CHARS: usize = 8_192;
const MAX_SHORT_CHARS: usize = 1_000;
const MAX_FOLDER_ID_CHARS: usize = 100;
const MAX_TAGS: usize = 20;
pub(super) const MAX_TAG_CHARS: usize = 100;

#[derive(Deserialize, Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskDestination {
    kind: String,
    space_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
}

pub(super) fn valid_space(space: &str) -> bool {
    matches!(space, "personal" | "work" | "s1" | "s2" | "s3" | "s4")
}

impl TaskDestination {
    pub(super) fn valid(&self) -> bool {
        valid_space(&self.space_id)
            && match self.kind.as_str() {
                "inbox" => self.id.is_none(),
                "list" | "document" => self.id.as_deref().is_some_and(is_uuid),
                _ => false,
            }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    v: u32,
    kind: String,
    created: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    journal_day: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped_unreadable: Option<bool>,
    url: Option<String>,
    title: Option<String>,
    text: Option<String>,
    name: Option<String>,
    mime: Option<String>,
    target: Option<String>,
    group: Option<String>,
    task_list_id: Option<String>,
    task_destination: Option<serde_json::Value>,
    folder_id: Option<String>,
    tags: Option<Vec<String>>,
    clip_pictures: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareApproval {
    target: String,
    title: Option<String>,
    text: Option<String>,
    group: Option<String>,
    task_list_id: Option<String>,
    task_destination: Option<serde_json::Value>,
    folder_id: Option<String>,
    tags: Option<Vec<String>>,
    clip_pictures: Option<bool>,
    link: Option<bool>,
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
    pub journal_day: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped_unreadable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annotation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_list_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_destination: Option<TaskDestination>,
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
pub(super) fn read_capped(dir: &Dir, name: &str, cap: u64, slice: Option<(u64, &str)>) -> Capped {
    let Ok(meta) = dir.regular(name) else { return Capped::Unreadable };
    let Some(meta) = meta else { return Capped::Invalid };
    if meta.len > cap { return Capped::Invalid; }
    let Ok(mut file) = dir.read(name) else { return Capped::Unreadable };
    let Ok(opened) = file.metadata() else { return Capped::Unreadable };
    if !opened.is_file() || opened.len() != meta.len { return Capped::Invalid; }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.dev() != meta.dev || opened.ino() != meta.ino { return Capped::Invalid; }
    }
    if let Some((offset, revision)) = slice {
        if meta.revision != revision || offset >= meta.len { return Capped::Invalid; }
        let mut bytes = vec![0; READ_BYTES.min(meta.len - offset) as usize];
        if file.seek(SeekFrom::Start(offset)).is_err() || file.read_exact(&mut bytes).is_err() {
            return Capped::Unreadable;
        }
        let Ok(Some(after)) = dir.regular(name) else { return Capped::Unreadable };
        return if after.revision == revision { Capped::Bytes(bytes) } else { Capped::Invalid };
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
pub(super) fn read_item(dir: &Dir, id: &str) -> ItemRead {
    match read_capped(dir, ITEM_FILE, MAX_ITEM_JSON_BYTES, None) {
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

fn parse_item(dir: &Dir, id: &str, bytes: &[u8]) -> Option<SharedItem> {
    let raw: RawItem = serde_json::from_slice(bytes).ok()?;
    if raw.v != 1 {
        return None;
    }
    let task_destination = raw.task_destination.as_ref()
        .filter(|_| raw.target.as_deref() == Some("task") && matches!(raw.kind.as_str(), "text" | "url")
            && raw.task_list_id.is_none())
        .and_then(|v| serde_json::from_value::<TaskDestination>(v.clone()).ok())
        .filter(TaskDestination::valid);
    let new_task = task_destination.as_ref().is_some_and(|d| d.kind != "document");
    let empty_tags = raw.tags.as_ref().is_some_and(Vec::is_empty);
    let tags = sanitize_tags(raw.tags, MAX_TAGS, MAX_TAG_CHARS);
    let base = SharedItem {
        id: id.to_string(),
        kind: "text",
        created: raw.created.unwrap_or(0),
        journal_day: raw.journal_day.as_ref().and_then(serde_json::Value::as_str)
            .filter(|day| raw.target.as_deref() == Some("journal") && crate::health_sync::parse_iso_day(day).is_some())
            .map(str::to_owned),
        skipped_name: file_name(raw.skipped_name),
        skipped_unreadable: raw.skipped_unreadable,
        url: None,
        title: None,
        text: None,
        annotation: None,
        name: None,
        mime: None,
        size: None,
        revision: None,
        target: None,
        group: None,
        task_list_id: None,
        task_destination,
        folder_id: None,
        tags: None,
        clip_pictures: None,
    };
    match raw.kind.as_str() {
        "url" | "text" => {
            let target = if raw.kind == "url" {
                parse_target_for_url(raw.target.as_deref())
            } else {
                parse_target_for_text(raw.target.as_deref())
            };
            let item = SharedItem {
                title: capped(raw.title, MAX_SHORT_CHARS),
                target,
                task_list_id: raw.task_list_id.filter(|id| target == Some("task") && is_uuid(id)),
                folder_id: (new_task || !matches!(target, Some("task" | "journal")))
                    .then(|| valid_folder_id(raw.folder_id))
                    .flatten(),
                tags: (new_task || target != Some("task")).then_some(tags).flatten(),
                clip_pictures: (target == Some("clip")).then_some(raw.clip_pictures).flatten(),
                ..base
            };
            if raw.kind == "text" {
                let text = if target == Some("note") && item.title.is_some() && raw.text.as_deref() == Some("") {
                    String::new()
                } else {
                    capped(raw.text, MAX_TEXT_CHARS)?
                };
                return Some(SharedItem { text: Some(text), ..item });
            }
            match web_url(raw.url.clone()) {
                Some(url) => Some(SharedItem {
                    kind: "url",
                    url: Some(url),
                    text: capped(raw.text, MAX_TEXT_CHARS),
                    ..item
                }),
                // Android accepts any `^https?://\S+$` link. The share sheet already reported
                // it saved, so keep long or unparseable addresses as text and refuse other schemes.
                None if raw.url.as_deref().is_some_and(|u| {
                    let u = u.trim_start().as_bytes();
                    u.get(..7).is_some_and(|h| h.eq_ignore_ascii_case(b"http://"))
                        || u.get(..8).is_some_and(|h| h.eq_ignore_ascii_case(b"https://"))
                }) => Some(SharedItem {
                    text: Some(capped(raw.url, MAX_TEXT_CHARS)?),
                    annotation: capped(raw.text, MAX_TEXT_CHARS),
                    ..item
                }),
                None => None,
            }
        }
        "oversize" | "unreadable" => Some(SharedItem {
            kind: if raw.kind == "unreadable" { "unreadable" } else { "oversize" },
            name: Some(file_name(raw.name).unwrap_or_else(|| "file".to_string())),
            ..base
        }),
        "file" => {
            let file = dir.regular(PAYLOAD_FILE).ok()??;
            if file.len == 0 || file.len > MAX_PAYLOAD_BYTES {
                return None;
            }
            let target = parse_target_for_file(raw.target.as_deref());
            let grouped = matches!(target, Some("note" | "journal"));
            let group = grouped
                .then(|| raw.group.as_deref().filter(|g| is_uuid(g)).map(str::to_string))
                .flatten();
            let folder_id = if target == Some("files") && raw.folder_id.as_deref() == Some("") {
                Some(String::new())
            } else {
                (target != Some("journal")).then(|| valid_folder_id(raw.folder_id)).flatten()
            };
            let tags = if target == Some("files") && empty_tags { Some(Vec::new()) } else { tags };
            Some(SharedItem {
                kind: "file",
                name: Some(file_name(raw.name).unwrap_or_else(|| "file".to_string())),
                mime: capped(raw.mime, MAX_SHORT_CHARS),
                size: Some(file.len),
                revision: Some(file.revision),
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

/// Update the waiting item itself so a restart offers the same fields and
/// removal also clears them. Never recreate a folder after a concurrent clear.
pub(super) fn approve_in(inbox: &Path, id: &str, approval: ShareApproval) -> Result<(), String> {
    if !is_uuid(id) {
        return Err("bad_id".into());
    }
    let dir = Dir::open(inbox).and_then(|root| root.child(id)).map_err(|_| "missing")?;
    let Capped::Bytes(bytes) = read_capped(&dir, ITEM_FILE, MAX_ITEM_JSON_BYTES, None) else {
        return Err("unreadable".into());
    };
    let mut raw: RawItem = serde_json::from_slice(&bytes).map_err(|_| "bad_item")?;
    // The sheet can promote a text-only address to a link. Its address
    // still comes from the queue, including a long URL kept as text.
    if raw.kind == "text" && approval.link == Some(true) {
        raw.kind = "url".into();
        raw.url = raw.text.take();
    }
    raw.target = Some(approval.target);
    raw.title = approval.title;
    raw.text = approval.text;
    raw.group = approval.group;
    raw.task_list_id = approval.task_list_id;
    raw.task_destination = approval.task_destination;
    raw.folder_id = approval.folder_id;
    raw.tags = approval.tags;
    raw.clip_pictures = approval.clip_pictures;
    let bytes = serde_json::to_vec(&raw).map_err(|_| "bad_item")?;
    if bytes.len() as u64 > MAX_ITEM_JSON_BYTES {
        return Err("too_large".into());
    }
    // Refuse a rewrite that the normal reader would drop or truncate.
    let saved = parse_item(&dir, id, &bytes).ok_or("bad_item")?;
    let text = if raw.kind == "url" && saved.kind == "text" { saved.annotation } else { saved.text };
    let destination = saved.task_destination.map(serde_json::to_value).transpose().map_err(|_| "bad_item")?;
    if destination != raw.task_destination || saved.target != raw.target.as_deref() || saved.title != raw.title || text != raw.text
        || saved.group != raw.group || saved.folder_id != raw.folder_id || saved.tags != raw.tags
        || saved.task_list_id != raw.task_list_id || saved.clip_pictures != raw.clip_pictures
    {
        return Err("bad_approval".into());
    }
    dir.replace(ITEM_FILE, &bytes).map_err(|_| "not_written".to_string())
}
