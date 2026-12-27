//! Mobile OS widgets, dynamic app icon shortcuts, and Blind Drop commands.
//!
//! Single-writer `WidgetMeta/` snapshots and append-only `WidgetOutbox/` entries
//! shared with iOS WidgetKit and Android. Rust validates shape and bounds; JS owns filtering.

#![cfg_attr(not(mobile), allow(dead_code))]

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::health_sync::parse_iso_day;
#[cfg(any(target_os = "ios", target_os = "macos"))]
use crate::share_inbox::catalog::exclude_from_backup;
#[cfg(target_os = "ios")]
use crate::share_inbox::catalog::protect_complete_ios;
use crate::share_inbox::directory::Dir;
use crate::share_inbox::removal_failed;

const META_DIR: &str = "WidgetMeta";
const OUTBOX_DIR: &str = "WidgetOutbox";
const SESSION_FILE: &str = "WidgetSession.json";
const SNAPSHOT_FILE: &str = "WidgetSnapshot.json";
const STAGING_PREFIX: &str = ".widget-";

const MAX_SNAPSHOT_BYTES: usize = 32 * 1024;
const MAX_OUTBOX_FILE_BYTES: u64 = 16 * 1024;
const MAX_OUTBOX_FILES: usize = 64;
const MAX_TASKS: usize = 8;
const MAX_SHORTCUTS: usize = 4;

const MAX_SNAPSHOT_TITLE_BYTES: usize = 240;
const MAX_DUE_LABEL_BYTES: usize = 48;
const MAX_ISO_TS_BYTES: usize = 48;
const MAX_EXCERPT_BYTES: usize = 1200;
const MAX_SHORTCUT_TITLE_BYTES: usize = 80;

const MAX_DROP_TITLE_UTF16: usize = 200;
const MAX_DROP_TITLE_BYTES: usize = 300;
const MAX_DROP_TEXT_BYTES: usize = 4000;

fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    b.iter().enumerate().all(|(i, &c)| match i {
        8 | 13 | 18 | 23 => c == b'-',
        _ => c.is_ascii_hexdigit(),
    })
}

fn is_hex12(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 12 && b.iter().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_note_task_id(s: &str, note_id: &str, line_hash: &str) -> bool {
    let mut parts = s.split(':');
    let Some(lhs) = parts.next() else {
        return false;
    };
    let Some(rhs) = parts.next() else {
        return false;
    };
    parts.next().is_none() && lhs == note_id && rhs == line_hash
}

fn is_valid_iso_ts(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_ISO_TS_BYTES
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b':' | b'.' | b'+'))
}

fn strip_controls(s: &str, allow_newlines: bool) -> String {
    s.chars()
        .filter(|&c| {
            if c == '\0' {
                return false;
            }
            if allow_newlines && matches!(c, '\n' | '\t') {
                return true;
            }
            !c.is_control()
        })
        .collect()
}

fn truncate_utf8_bytes(s: &str, max_bytes: usize) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        if out.len() + ch.len_utf8() > max_bytes {
            break;
        }
        out.push(ch);
    }
    out
}

fn clean_single_line(s: &str, max_bytes: usize) -> Option<String> {
    let cleaned = strip_controls(s, false);
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(truncate_utf8_bytes(trimmed, max_bytes))
}

fn clean_multiline(s: &str, max_bytes: usize) -> String {
    let cleaned = strip_controls(s, true);
    truncate_utf8_bytes(cleaned.trim(), max_bytes)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSessionInput {
    pub account_epoch: String,
    pub content_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WidgetSessionFile {
    v: u32,
    account_epoch: String,
    content_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetStreakSnapshot {
    pub days: u32,
    pub week: Vec<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub week_moods: Option<Vec<Option<u8>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub today_mood: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetTaskSnapshot {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_label: Option<String>,
    pub overdue: bool,
    pub done: bool,
    pub can_quick_complete: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub occurrence: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_hash: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetPinnedNoteSnapshot {
    pub id: String,
    pub title: String,
    pub excerpt: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSnapshotInput {
    pub account_epoch: String,
    pub content_epoch: String,
    pub updated_at: u64,
    pub day: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak: Option<WidgetStreakSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tasks: Option<Vec<WidgetTaskSnapshot>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pinned_note: Option<WidgetPinnedNoteSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WidgetSnapshotFile {
    v: u32,
    account_epoch: String,
    content_epoch: String,
    updated_at: u64,
    day: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    streak: Option<WidgetStreakSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tasks: Option<Vec<WidgetTaskSnapshot>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pinned_note: Option<WidgetPinnedNoteSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetShortcutItem {
    pub kind: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLaunchAction {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WidgetOutboxEntry {
    #[serde(rename_all = "camelCase")]
    BlindDrop {
        id: String,
        created_at: u64,
        account_epoch: String,
        target: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        text: String,
        journal_day: String,
    },
    #[serde(rename_all = "camelCase")]
    Mood {
        id: String,
        created_at: u64,
        account_epoch: String,
        content_epoch: String,
        day: String,
        value: u8,
    },
    #[serde(rename_all = "camelCase")]
    TaskComplete {
        id: String,
        created_at: u64,
        account_epoch: String,
        content_epoch: String,
        task_kind: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        task_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        expected_occurrence: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        expected_updated_at: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        note_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        line_hash: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOutboxEntry {
    v: u32,
    id: Option<String>,
    kind: String,
    created_at: Option<u64>,
    account_epoch: Option<String>,
    content_epoch: Option<String>,
    target: Option<String>,
    title: Option<String>,
    text: Option<String>,
    journal_day: Option<String>,
    day: Option<String>,
    value: Option<u8>,
    task_kind: Option<String>,
    task_id: Option<String>,
    expected_occurrence: Option<u32>,
    expected_updated_at: Option<String>,
    note_id: Option<String>,
    line_hash: Option<String>,
}

fn sanitize_session(input: WidgetSessionInput) -> Result<WidgetSessionFile, String> {
    if !is_uuid(&input.account_epoch) {
        return Err("bad_epoch".to_owned());
    }
    Ok(WidgetSessionFile {
        v: 1,
        account_epoch: input.account_epoch,
        content_enabled: input.content_enabled,
    })
}

fn sanitize_snapshot(input: WidgetSnapshotInput) -> Result<WidgetSnapshotFile, String> {
    if !is_uuid(&input.account_epoch) || !is_uuid(&input.content_epoch) {
        return Err("bad_epoch".to_owned());
    }
    if parse_iso_day(&input.day).is_none() {
        return Err("bad_day".to_owned());
    }

    let streak = match input.streak {
        Some(s) => {
            if s.week.len() != 7 {
                return Err("bad_streak".to_owned());
            }
            if let Some(ref moods) = s.week_moods {
                if moods.len() != 7
                    || moods.iter().any(|m| matches!(m, Some(v) if !(1..=10).contains(v)))
                {
                    return Err("bad_mood".to_owned());
                }
            }
            if let Some(m) = s.today_mood {
                if !(1..=10).contains(&m) {
                    return Err("bad_mood".to_owned());
                }
            }
            Some(WidgetStreakSnapshot {
                days: s.days.min(100_000),
                week: s.week,
                week_moods: s.week_moods,
                today_mood: s.today_mood,
            })
        }
        None => None,
    };

    let tasks = match input.tasks {
        Some(raw_tasks) => {
            let mut clean = Vec::with_capacity(raw_tasks.len().min(MAX_TASKS));
            for task in raw_tasks.into_iter().take(MAX_TASKS) {
                let Some(title) = clean_single_line(&task.title, MAX_SNAPSHOT_TITLE_BYTES) else {
                    continue;
                };
                let due_label = task
                    .due_label
                    .as_deref()
                    .and_then(|d| clean_single_line(d, MAX_DUE_LABEL_BYTES));
                match task.kind.as_str() {
                    "standalone" => {
                        if !is_uuid(&task.id) {
                            continue;
                        }
                        let Some(ref expected_updated_at) = task.expected_updated_at else {
                            continue;
                        };
                        if !is_valid_iso_ts(expected_updated_at) {
                            continue;
                        }
                        let Some(occurrence) = task.occurrence else {
                            continue;
                        };
                        clean.push(WidgetTaskSnapshot {
                            id: task.id,
                            kind: "standalone".to_owned(),
                            title,
                            due_label,
                            overdue: task.overdue,
                            done: task.done,
                            can_quick_complete: task.can_quick_complete,
                            occurrence: Some(occurrence),
                            expected_updated_at: Some(expected_updated_at.clone()),
                            note_id: None,
                            line_hash: None,
                        });
                    }
                    "noteTask" => {
                        let Some(ref note_id) = task.note_id else {
                            continue;
                        };
                        let Some(ref line_hash) = task.line_hash else {
                            continue;
                        };
                        if !is_uuid(note_id)
                            || !is_hex12(line_hash)
                            || !is_note_task_id(&task.id, note_id, line_hash)
                        {
                            continue;
                        }
                        clean.push(WidgetTaskSnapshot {
                            id: task.id,
                            kind: "noteTask".to_owned(),
                            title,
                            due_label,
                            overdue: task.overdue,
                            done: task.done,
                            can_quick_complete: task.can_quick_complete,
                            occurrence: None,
                            expected_updated_at: None,
                            note_id: Some(note_id.clone()),
                            line_hash: Some(line_hash.clone()),
                        });
                    }
                    _ => continue,
                }
            }
            Some(clean)
        }
        None => None,
    };

    let pinned_note = match input.pinned_note {
        Some(note) => {
            if !is_uuid(&note.id) || !is_valid_iso_ts(&note.updated_at) {
                return Err("bad_pinned_note".to_owned());
            }
            let title = clean_single_line(&note.title, MAX_SNAPSHOT_TITLE_BYTES)
                .unwrap_or_default();
            let excerpt = clean_multiline(&note.excerpt, MAX_EXCERPT_BYTES);
            Some(WidgetPinnedNoteSnapshot {
                id: note.id,
                title,
                excerpt,
                updated_at: note.updated_at,
            })
        }
        None => None,
    };

    Ok(WidgetSnapshotFile {
        v: 1,
        account_epoch: input.account_epoch,
        content_epoch: input.content_epoch,
        updated_at: input.updated_at,
        day: input.day,
        streak,
        tasks,
        pinned_note,
    })
}

fn sanitize_shortcuts(shortcuts: Vec<WidgetShortcutItem>) -> Result<Vec<WidgetShortcutItem>, String> {
    if shortcuts.len() > MAX_SHORTCUTS {
        return Err("too_many_shortcuts".to_owned());
    }
    let mut clean = Vec::with_capacity(shortcuts.len());
    for item in shortcuts {
        if !matches!(item.kind.as_str(), "note" | "task" | "journal" | "voice") {
            return Err("bad_shortcut_kind".to_owned());
        }
        let Some(title) = clean_single_line(&item.title, MAX_SHORTCUT_TITLE_BYTES) else {
            return Err("bad_shortcut_title".to_owned());
        };
        if !clean
            .iter()
            .any(|existing: &WidgetShortcutItem| existing.kind == item.kind)
        {
            clean.push(WidgetShortcutItem {
                kind: item.kind,
                title,
            });
        }
    }
    Ok(clean)
}

fn sanitize_launch_action(action: WidgetLaunchAction) -> Option<WidgetLaunchAction> {
    match action.kind.as_str() {
        "note" | "task" | "journal" | "voice" | "search" | "checkIn" => Some(WidgetLaunchAction {
            kind: action.kind,
            note_id: None,
        }),
        "openNote" => {
            let note_id = action.note_id.filter(|id| is_uuid(id))?;
            Some(WidgetLaunchAction {
                kind: "openNote".to_owned(),
                note_id: Some(note_id),
            })
        }
        _ => None,
    }
}

fn parse_outbox_entry(file_uuid: &str, bytes: &[u8]) -> Option<WidgetOutboxEntry> {
    let raw: RawOutboxEntry = serde_json::from_slice(bytes).ok()?;
    if raw.v != 1 {
        return None;
    }
    if let Some(ref declared_id) = raw.id {
        if declared_id != file_uuid {
            return None;
        }
    }
    let created_at = raw.created_at?;
    let account_epoch = raw.account_epoch.filter(|s| is_uuid(s))?;

    match raw.kind.as_str() {
        "blindDrop" => {
            let target = raw.target.filter(|t| matches!(t.as_str(), "note" | "task" | "journal"))?;
            let journal_day = raw.journal_day.filter(|d| parse_iso_day(d).is_some())?;
            let text_raw = raw.text?;
            let text_clean = strip_controls(&text_raw, true);
            if text_clean.trim().is_empty() || text_clean.len() > MAX_DROP_TEXT_BYTES {
                return None;
            }
            let title = match raw.title {
                Some(t) => {
                    let t_clean = strip_controls(&t, false);
                    let t_trimmed = t_clean.trim();
                    if t_trimmed.is_empty() {
                        None
                    } else if t_trimmed.encode_utf16().count() > MAX_DROP_TITLE_UTF16
                        || t_trimmed.len() > MAX_DROP_TITLE_BYTES
                    {
                        return None;
                    } else {
                        Some(t_trimmed.to_owned())
                    }
                }
                None => None,
            };
            Some(WidgetOutboxEntry::BlindDrop {
                id: file_uuid.to_owned(),
                created_at,
                account_epoch,
                target,
                title,
                text: text_clean,
                journal_day,
            })
        }
        "mood" => {
            let content_epoch = raw.content_epoch.filter(|s| is_uuid(s))?;
            let day = raw.day.filter(|d| parse_iso_day(d).is_some())?;
            let value = raw.value.filter(|&v| (1..=10).contains(&v))?;
            Some(WidgetOutboxEntry::Mood {
                id: file_uuid.to_owned(),
                created_at,
                account_epoch,
                content_epoch,
                day,
                value,
            })
        }
        "taskComplete" => {
            let content_epoch = raw.content_epoch.filter(|s| is_uuid(s))?;
            let task_kind = raw.task_kind?;
            match task_kind.as_str() {
                "standalone" => {
                    let task_id = raw.task_id.filter(|s| is_uuid(s))?;
                    let expected_occurrence = raw.expected_occurrence?;
                    let expected_updated_at =
                        raw.expected_updated_at.filter(|s| is_valid_iso_ts(s))?;
                    Some(WidgetOutboxEntry::TaskComplete {
                        id: file_uuid.to_owned(),
                        created_at,
                        account_epoch,
                        content_epoch,
                        task_kind: "standalone".to_owned(),
                        task_id: Some(task_id),
                        expected_occurrence: Some(expected_occurrence),
                        expected_updated_at: Some(expected_updated_at),
                        note_id: None,
                        line_hash: None,
                    })
                }
                "noteTask" => {
                    let note_id = raw.note_id.filter(|s| is_uuid(s))?;
                    let line_hash = raw.line_hash.filter(|s| is_hex12(s))?;
                    Some(WidgetOutboxEntry::TaskComplete {
                        id: file_uuid.to_owned(),
                        created_at,
                        account_epoch,
                        content_epoch,
                        task_kind: "noteTask".to_owned(),
                        task_id: None,
                        expected_occurrence: None,
                        expected_updated_at: None,
                        note_id: Some(note_id),
                        line_hash: Some(line_hash),
                    })
                }
                _ => None,
            }
        }
        _ => None,
    }
}

fn ensure_dir(path: &Path) -> Result<Dir, String> {
    if let Err(e) = std::fs::create_dir(path) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err("not_written".to_owned());
        }
    }
    let dir = Dir::open(path).map_err(|_| "no_dir".to_owned())?;
    #[cfg(target_os = "ios")]
    protect_complete_ios(&dir.file).map_err(|_| "not_protected".to_owned())?;
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    exclude_from_backup(path);
    Ok(dir)
}

pub fn write_session_in(root: &Path, session: Option<WidgetSessionInput>) -> Result<(), String> {
    let meta_path = root.join(META_DIR);
    let Some(input) = session else {
        let dir = match Dir::open(&meta_path) {
            Ok(d) => d,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("not_cleared".to_owned()),
        };
        return if removal_failed(dir.unlink(SESSION_FILE, false)) {
            Err("not_cleared".to_owned())
        } else {
            Ok(())
        };
    };
    let clean = sanitize_session(input)?;
    let bytes = serde_json::to_vec(&clean).map_err(|_| "not_written".to_owned())?;
    let dir = ensure_dir(&meta_path)?;
    dir.replace_with_prefix(SESSION_FILE, &bytes, STAGING_PREFIX)
        .map_err(|_| "not_written".to_owned())
}

pub fn write_snapshot_in(root: &Path, snapshot: Option<WidgetSnapshotInput>) -> Result<(), String> {
    let meta_path = root.join(META_DIR);
    let Some(input) = snapshot else {
        let dir = match Dir::open(&meta_path) {
            Ok(d) => d,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("not_cleared".to_owned()),
        };
        let mut failed = removal_failed(dir.unlink(SNAPSHOT_FILE, false));
        failed |= dir.clear_staging_with_prefix(STAGING_PREFIX).is_err();
        return if failed {
            Err("not_cleared".to_owned())
        } else {
            Ok(())
        };
    };
    let clean = sanitize_snapshot(input)?;
    let bytes = serde_json::to_vec(&clean).map_err(|_| "not_written".to_owned())?;
    if bytes.len() > MAX_SNAPSHOT_BYTES {
        return Err("snapshot_too_large".to_owned());
    }
    let dir = ensure_dir(&meta_path)?;
    dir.replace_with_prefix(SNAPSHOT_FILE, &bytes, STAGING_PREFIX)
        .map_err(|_| "not_written".to_owned())
}

pub fn list_outbox_in(root: &Path) -> Vec<WidgetOutboxEntry> {
    let outbox_path = root.join(OUTBOX_DIR);
    let Ok(dir) = Dir::open(&outbox_path) else {
        return Vec::new();
    };
    let Ok(names) = dir.names(MAX_OUTBOX_FILES * 4) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    for name in names {
        if name.starts_with(".widget-tmp-") || name.starts_with(STAGING_PREFIX) {
            if dir.old(&name) {
                let _ = dir.remove(&name);
            }
            continue;
        }
        let Some(uuid) = name.strip_suffix(".json") else {
            let _ = dir.remove(&name);
            continue;
        };
        if !is_uuid(uuid) {
            let _ = dir.remove(&name);
            continue;
        }
        match dir.regular(&name) {
            Ok(Some(reg)) if reg.len <= MAX_OUTBOX_FILE_BYTES => {
                if let Ok(file) = dir.read(&name) {
                    let mut buf = Vec::new();
                    if file
                        .take(MAX_OUTBOX_FILE_BYTES + 1)
                        .read_to_end(&mut buf)
                        .is_ok()
                        && (buf.len() as u64) <= MAX_OUTBOX_FILE_BYTES
                    {
                        if let Some(parsed) = parse_outbox_entry(uuid, &buf) {
                            entries.push(parsed);
                            if entries.len() >= MAX_OUTBOX_FILES {
                                break;
                            }
                            continue;
                        }
                    }
                    let _ = dir.unlink(&name, false);
                }
            }
            Ok(Some(_)) | Ok(None) => {
                let _ = dir.remove(&name);
            }
            Err(_) => {}
        }
    }
    entries.sort_by(|a, b| {
        outbox_sort_key(a).cmp(&outbox_sort_key(b))
    });
    entries
}

fn outbox_sort_key(entry: &WidgetOutboxEntry) -> (u64, &str) {
    match entry {
        WidgetOutboxEntry::BlindDrop { created_at, id, .. }
        | WidgetOutboxEntry::Mood { created_at, id, .. }
        | WidgetOutboxEntry::TaskComplete { created_at, id, .. } => (*created_at, id.as_str()),
    }
}

pub fn remove_outbox_in(root: &Path, id: &str) -> Result<(), String> {
    if !is_uuid(id) {
        return Err("bad_id".to_owned());
    }
    let outbox_path = root.join(OUTBOX_DIR);
    let dir = match Dir::open(&outbox_path) {
        Ok(d) => d,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("not_removed".to_owned()),
    };
    let file_name = format!("{id}.json");
    if removal_failed(dir.unlink(&file_name, false)) {
        Err("not_removed".to_owned())
    } else {
        Ok(())
    }
}

pub fn clear_all_in(root: &Path) -> Result<(), String> {
    let mut failed = false;
    let outbox_path = root.join(OUTBOX_DIR);
    match Dir::open(&outbox_path) {
        Ok(dir) => match dir.names(usize::MAX) {
            Ok(names) => {
                for name in names {
                    failed |= removal_failed(dir.remove(&name));
                }
            }
            Err(_) => failed = true,
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => failed = true,
    }
    let meta_path = root.join(META_DIR);
    match Dir::open(&meta_path) {
        Ok(dir) => {
            failed |= removal_failed(dir.unlink(SNAPSHOT_FILE, false));
            failed |= removal_failed(dir.unlink(SESSION_FILE, false));
            failed |= dir.clear_staging_with_prefix(STAGING_PREFIX).is_err();
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => failed = true,
    }
    if failed {
        Err("not_cleared".to_owned())
    } else {
        Ok(())
    }
}

#[cfg(target_os = "ios")]
fn widget_root(_app: &tauri::AppHandle) -> Option<PathBuf> {
    crate::share_inbox::group_dir()
}

#[cfg(target_os = "android")]
fn widget_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    app.path().app_data_dir().ok()
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
fn widget_root(_app: &tauri::AppHandle) -> Option<PathBuf> {
    None
}

fn should_reload_after_write(clearing: bool, result: &Result<(), String>) -> bool {
    clearing || result.is_ok()
}

#[cfg(any(target_os = "ios", target_os = "android"))]
fn reload_native_widgets(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(plugin) = app.try_state::<tauri_plugin_mobile_widgets::MobileWidgets<tauri::Wry>>() {
        let _ = plugin.reload_widgets();
    }
}

#[cfg(any(target_os = "ios", target_os = "android"))]
fn run_and_reload(
    app: &tauri::AppHandle,
    clearing: bool,
    op: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let Some(root) = widget_root(app) else {
        if clearing {
            reload_native_widgets(app);
        }
        return Err("no_root".to_owned());
    };
    let res = op(&root);
    if should_reload_after_write(clearing, &res) {
        reload_native_widgets(app);
    }
    res
}

#[tauri::command]
pub async fn widget_session_set(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    session: Option<WidgetSessionInput>,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            let clearing = session.is_none();
            run_and_reload(&app, clearing, |root| write_session_in(root, session))
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, session);
        Ok(())
    }
}

#[tauri::command]
pub async fn widget_snapshot_set(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    snapshot: Option<WidgetSnapshotInput>,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            let clearing = snapshot.is_none();
            run_and_reload(&app, clearing, |root| write_snapshot_in(root, snapshot))
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, snapshot);
        Ok(())
    }
}

#[tauri::command]
pub async fn widget_outbox_list(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<WidgetOutboxEntry>, String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            let Some(root) = widget_root(&app) else {
                return Ok(Vec::new());
            };
            Ok(list_outbox_in(&root))
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn widget_outbox_remove(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            run_and_reload(&app, false, |root| remove_outbox_in(root, &id))
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, id);
        Ok(())
    }
}

#[tauri::command]
pub async fn widget_outbox_clear(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || run_and_reload(&app, true, clear_all_in)).await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
pub async fn widget_take_action(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<WidgetLaunchAction>, String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            use tauri::Manager;
            let Some(plugin) =
                app.try_state::<tauri_plugin_mobile_widgets::MobileWidgets<tauri::Wry>>()
            else {
                return Ok(None);
            };
            let raw = plugin.take_action()?;
            Ok(raw.and_then(|a| {
                sanitize_launch_action(WidgetLaunchAction {
                    kind: a.kind,
                    note_id: a.note_id,
                })
            }))
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub async fn widget_shortcuts_set(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    shortcuts: Vec<WidgetShortcutItem>,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    let clean = sanitize_shortcuts(shortcuts)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::backup_dest::blocking(move || {
            use tauri::Manager;
            let Some(plugin) =
                app.try_state::<tauri_plugin_mobile_widgets::MobileWidgets<tauri::Wry>>()
            else {
                return Ok(());
            };
            let mapped: Vec<tauri_plugin_mobile_widgets::WidgetShortcutItem> = clean
                .into_iter()
                .map(|s| tauri_plugin_mobile_widgets::WidgetShortcutItem {
                    kind: s.kind,
                    title: s.title,
                })
                .collect();
            plugin.set_shortcuts(&mapped)
        })
        .await
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, clean);
        Ok(())
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod reload_tests {
    use super::should_reload_after_write;

    #[test]
    fn clear_always_triggers_native_reload_even_on_partial_error() {
        assert!(should_reload_after_write(true, &Ok(())));
        assert!(should_reload_after_write(true, &Err("not_cleared".to_owned())));
        assert!(should_reload_after_write(false, &Ok(())));
        assert!(!should_reload_after_write(false, &Err("not_written".to_owned())));
    }
}
