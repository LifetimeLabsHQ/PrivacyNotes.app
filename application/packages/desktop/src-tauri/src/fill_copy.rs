//! Phone Autofill & Passkeys commands and sealed outbox reader. The `fill_*`
//! commands run on iOS and Android only and refuse any caller but the main
//! window (`main_only`). Outbox reads need UUID names and regular files
//! (no symlinks, checked by dev/ino).
#![cfg_attr(not(mobile), allow(dead_code))]

#[cfg(any(target_os = "ios", test))]
use std::io::Read;
#[cfg(any(target_os = "ios", test))]
use std::path::Path;
#[cfg(any(target_os = "ios", test))]
use std::path::PathBuf;
#[cfg(any(target_os = "ios", test))]
use std::time::{Duration, SystemTime};

#[cfg(any(target_os = "ios", test))]
use serde::Deserialize;
use serde::Serialize;

#[cfg(target_os = "ios")]
const APP_GROUP: &str = "group.app.privacynotes";

#[cfg(any(target_os = "ios", test))]
const MAX_OUTBOX_BYTES: u64 = 512 * 1024;
const MAX_OUTBOX_FILES: usize = 500;
/// The largest Credential Exchange document that crosses IPC either way.
const MAX_CXP_JSON_BYTES: usize = 8 * 1024 * 1024;
#[cfg(any(target_os = "ios", test))]
const STALE_TMP: Duration = Duration::from_secs(60 * 60);

#[cfg(any(target_os = "ios", test))]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOutboxFile {
    v: u32,
    id: String,
    kind: String,
    payload: String,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OutboxSummary {
    pub id: String,
    pub kind: String,
    pub bytes: u64,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OutboxEntry {
    pub id: String,
    pub kind: String,
    pub payload: String,
}

/// Canonical 36-character UUID check (zero byte slicing).
pub fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

fn is_valid_account(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(any(target_os = "ios", test))]
enum CappedRead {
    Bytes(Vec<u8>),
    Invalid,
    Unreadable,
}

#[cfg(any(target_os = "ios", test))]
fn read_capped_regular(path: &Path, cap: u64) -> CappedRead {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return CappedRead::Unreadable;
    };
    if !meta.is_file() || meta.len() > cap {
        return CappedRead::Invalid;
    }
    let Ok(file) = std::fs::File::open(path) else {
        return CappedRead::Unreadable;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let Ok(opened) = file.metadata() else {
            return CappedRead::Unreadable;
        };
        if opened.dev() != meta.dev() || opened.ino() != meta.ino() {
            return CappedRead::Invalid;
        }
    }
    let mut bytes = Vec::new();
    if file.take(cap + 1).read_to_end(&mut bytes).is_err() {
        return CappedRead::Unreadable;
    }
    if bytes.len() as u64 > cap {
        return CappedRead::Invalid;
    }
    CappedRead::Bytes(bytes)
}

#[cfg(any(target_os = "ios", test))]
fn parse_outbox(expected_id: &str, bytes: &[u8]) -> Option<OutboxEntry> {
    let raw: RawOutboxFile = serde_json::from_slice(bytes).ok()?;
    if raw.v != 1 {
        return None;
    }
    if !raw.id.eq_ignore_ascii_case(expected_id) {
        return None;
    }
    if !matches!(raw.kind.as_str(), "login" | "loginedit") {
        return None;
    }
    if raw.payload.is_empty() {
        return None;
    }
    Some(OutboxEntry {
        id: expected_id.to_ascii_lowercase(),
        kind: raw.kind,
        payload: raw.payload,
    })
}

#[cfg(any(target_os = "ios", test))]
pub fn list_outbox_in(dir: &Path) -> Result<Vec<OutboxSummary>, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("io".to_owned()),
    };
    let mut files = Vec::new();
    let now = SystemTime::now();
    for entry in entries {
        let entry = entry.map_err(|_| "io".to_owned())?;
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        let path = entry.path();
        if name_str.starts_with(".tmp-") {
            if let Ok(meta) = std::fs::symlink_metadata(&path) {
                let stale = meta
                    .modified()
                    .ok()
                    .and_then(|t| now.duration_since(t).ok())
                    .is_some_and(|age| age > STALE_TMP);
                if stale && meta.is_file() {
                    let _ = std::fs::remove_file(&path);
                }
            }
            continue;
        }
        let Some(stem) = name_str.strip_suffix(".json") else {
            continue;
        };
        if !is_uuid(stem) {
            continue;
        }
        let meta = entry.metadata().map_err(|_| "io".to_owned())?;
        if meta.is_file() {
            files.push((meta.modified().map_err(|_| "io".to_owned())?, stem.to_owned(), path));
        }
    }
    // Older rows have no proof-bound sequence. Apply the cap after ordering them.
    files.sort_unstable();
    let mut out = Vec::new();
    for (_, stem, path) in files {
        match read_capped_regular(&path, MAX_OUTBOX_BYTES) {
            CappedRead::Bytes(bytes) => {
                if let Some(parsed) = parse_outbox(&stem, &bytes) {
                    out.push(OutboxSummary {
                        id: parsed.id,
                        kind: parsed.kind,
                        bytes: bytes.len() as u64,
                    });
                    if out.len() >= MAX_OUTBOX_FILES {
                        break;
                    }
                }
            }
            CappedRead::Invalid => {}
            CappedRead::Unreadable => return Err("io".to_owned()),
        }
    }
    Ok(out)
}

#[cfg(any(target_os = "ios", test))]
pub fn read_outbox_in(dir: &Path, id: &str) -> Result<OutboxEntry, String> {
    let lower = id.to_ascii_lowercase();
    if !is_uuid(&lower) {
        return Err("bad-id".to_owned());
    }
    let path = dir.join(format!("{lower}.json"));
    match read_capped_regular(&path, MAX_OUTBOX_BYTES) {
        CappedRead::Bytes(bytes) => parse_outbox(&lower, &bytes).ok_or_else(|| "invalid".to_owned()),
        CappedRead::Invalid => Err("invalid".to_owned()),
        CappedRead::Unreadable => Err("gone".to_owned()),
    }
}

#[cfg(any(target_os = "ios", test))]
pub fn remove_outbox_in(
    outbox_dir: &Path,
    pending_path: Option<&Path>,
    id: &str,
    clear_pending: bool,
) -> Result<(), String> {
    let lower = id.to_ascii_lowercase();
    if !is_uuid(&lower) {
        return Err("bad-id".to_owned());
    }
    let path = outbox_dir.join(format!("{lower}.json"));
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_file() || meta.file_type().is_symlink() {
            let _ = std::fs::remove_file(&path);
        }
    }
    if clear_pending {
        if let Some(pending) = pending_path {
            let _ = std::fs::remove_file(pending);
        }
    }
    Ok(())
}

#[cfg(mobile)]
fn main_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("not-main".to_owned())
    }
}

#[cfg(target_os = "ios")]
fn group_dir() -> Option<PathBuf> {
    use objc2_foundation::{NSFileManager, NSString};
    let url = NSFileManager::defaultManager()
        .containerURLForSecurityApplicationGroupIdentifier(&NSString::from_str(APP_GROUP))?;
    Some(PathBuf::from(url.path()?.to_string()))
}

#[cfg(target_os = "ios")]
fn outbox_and_pending(_app: &tauri::AppHandle) -> Option<(PathBuf, PathBuf)> {
    let g = group_dir()?;
    Some((g.join("VaultInbox"), g.join("VaultFill").join("pending.bin")))
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_status(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    account: Option<String>,
    include_chrome_status: Option<bool>,
) -> Result<tauri_plugin_phone_autofill::FillStatus, String> {
    main_only(&window)?;
    if let Some(ref acc) = account {
        if !is_valid_account(acc) {
            return Err("bad-arg".to_owned());
        }
    }
    let include_chrome = include_chrome_status.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().status(account.as_deref(), include_chrome)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_device_derive(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    account: String,
    context: String,
    peer_pub_b64: Option<String>,
    wrap_salt_b64: Option<String>,
    create_if_missing: Option<bool>,
) -> Result<tauri_plugin_phone_autofill::DeviceDeriveResult, String> {
    main_only(&window)?;
    // Only the JS-only `app.wrap` derivation context may cross Tauri IPC.
    if !is_valid_account(&account) || context != "app" {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().device_derive(
            &account,
            &context,
            peer_pub_b64.as_deref(),
            wrap_salt_b64.as_deref(),
            create_if_missing.unwrap_or(false),
        )
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_setup(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    args: tauri_plugin_phone_autofill::SetupArgs,
) -> Result<tauri_plugin_phone_autofill::FillStatus, String> {
    main_only(&window)?;
    if !is_valid_account(&args.account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().setup(args)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_copy_write(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    args: tauri_plugin_phone_autofill::CopyWriteArgs,
) -> Result<(), String> {
    main_only(&window)?;
    if !is_valid_account(&args.account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().copy_write(args)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_app_wrap_write(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    args: tauri_plugin_phone_autofill::AppWrapWriteArgs,
) -> Result<(), String> {
    main_only(&window)?;
    if !is_valid_account(&args.account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().app_wrap_write(args)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_secret_rewrap(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    args: tauri_plugin_phone_autofill::SecretRewrapArgs,
) -> Result<(), String> {
    main_only(&window)?;
    if !is_valid_account(&args.account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().secret_rewrap(args)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_bio_rebind(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    args: tauri_plugin_phone_autofill::BioRebindArgs,
) -> Result<bool, String> {
    main_only(&window)?;
    if !is_valid_account(&args.account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().bio_rebind(args)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_secret_drop(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    account: String,
) -> Result<(), String> {
    main_only(&window)?;
    if !is_valid_account(&account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().secret_drop(&account)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_suspend(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    account: String,
) -> Result<(), String> {
    main_only(&window)?;
    if !is_valid_account(&account) {
        return Err("bad-arg".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().suspend(&account)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_clear(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    keep_outbox: Option<bool>,
) -> Result<(), String> {
    main_only(&window)?;
    let keep = keep_outbox.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().clear(keep)
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_outbox_list(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Vec<OutboxSummary>, String> {
    main_only(&window)?;
    #[cfg(target_os = "android")]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            use tauri_plugin_phone_autofill::PhoneAutofillExt;
            let items = app.phone_autofill().outbox_list()?;
            Ok(items
                .into_iter()
                .take(MAX_OUTBOX_FILES)
                .map(|item| OutboxSummary {
                    id: item.id,
                    kind: item.kind,
                    bytes: item.bytes,
                })
                .collect())
        })
        .await
        .map_err(|_| "io".to_owned())?;
    }
    #[cfg(target_os = "ios")]
    {
        let Some((dir, _)) = outbox_and_pending(&app) else {
            return Err("io".to_owned());
        };
        tauri::async_runtime::spawn_blocking(move || list_outbox_in(&dir))
            .await
            .map_err(|_| "io".to_owned())?
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_outbox_read(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    id: String,
) -> Result<OutboxEntry, String> {
    main_only(&window)?;
    let lower = id.to_ascii_lowercase();
    if !is_uuid(&lower) {
        return Err("bad-id".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            use tauri_plugin_phone_autofill::PhoneAutofillExt;
            let item = app.phone_autofill().outbox_read(&lower)?;
            Ok(OutboxEntry {
                id: item.id,
                kind: item.kind,
                payload: item.payload,
            })
        })
        .await
        .map_err(|_| "io".to_owned())?;
    }
    #[cfg(target_os = "ios")]
    {
        let (dir, _) = outbox_and_pending(&app).ok_or_else(|| "io".to_owned())?;
        tauri::async_runtime::spawn_blocking(move || read_outbox_in(&dir, &lower))
            .await
            .map_err(|_| "io".to_owned())?
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_outbox_remove(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    id: String,
    clear_pending: Option<bool>,
) -> Result<(), String> {
    main_only(&window)?;
    let lower = id.to_ascii_lowercase();
    if !is_uuid(&lower) {
        return Err("bad-id".to_owned());
    }
    let drop_pending = clear_pending.unwrap_or(false);
    #[cfg(target_os = "android")]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            use tauri_plugin_phone_autofill::PhoneAutofillExt;
            app.phone_autofill().outbox_remove(&lower, drop_pending)
        })
        .await
        .map_err(|_| "io".to_owned())?;
    }
    #[cfg(target_os = "ios")]
    {
        let (dir, pending) = outbox_and_pending(&app).ok_or_else(|| "io".to_owned())?;
        tauri::async_runtime::spawn_blocking(move || {
            remove_outbox_in(&dir, Some(&pending), &lower, drop_pending)
        })
        .await
        .map_err(|_| "io".to_owned())?
    }
}

pub fn is_allowed_autofill_browser(pkg: &str) -> bool {
    matches!(
        pkg,
        "com.android.chrome" | "com.chrome.beta" | "com.brave.browser" | "com.vivaldi.browser"
    )
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_open_os_settings(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    browser_package: Option<String>,
) -> Result<(), String> {
    main_only(&window)?;
    let validated_pkg = match browser_package {
        Some(raw) => {
            let normalized = raw.trim().to_ascii_lowercase();
            if normalized.is_empty() {
                None
            } else if is_allowed_autofill_browser(&normalized) {
                Some(normalized)
            } else {
                return Err("bad-arg".to_owned());
            }
        }
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        let _front = crate::gate::opener();
        app.phone_autofill()
            .open_os_settings(validated_pkg.as_deref())
    })
    .await
    .map_err(|_| "io".to_owned())?
}

/// Credential Exchange: what this device can do (iOS 26+, or Android 8+ with
/// a Play services build that carries the transfer).
#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_status(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<tauri_plugin_phone_autofill::CxpStatus, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        app.phone_autofill().cxp_status()
    })
    .await
    .map_err(|_| "io".to_owned())?
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_pending_import(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<tauri_plugin_phone_autofill::CxpPending, String> {
    main_only(&window)?;
    #[cfg(target_os = "android")]
    {
        let _ = app;
        return Ok(tauri_plugin_phone_autofill::CxpPending::default());
    }
    #[cfg(target_os = "ios")]
    {
        let pending = tauri::async_runtime::spawn_blocking(move || {
            use tauri_plugin_phone_autofill::PhoneAutofillExt;
            app.phone_autofill().cxp_pending_import()
        })
        .await
        .map_err(|_| "io".to_owned())??;
        // Only a well-formed token reaches the web view.
        Ok(match pending.token {
            Some(token) if pending.has_pending && is_uuid(&token) => tauri_plugin_phone_autofill::CxpPending {
                has_pending: true,
                token: Some(token),
            },
            _ => tauri_plugin_phone_autofill::CxpPending::default(),
        })
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_consume_import(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    token: String,
) -> Result<tauri_plugin_phone_autofill::CxpImported, String> {
    main_only(&window)?;
    if !is_uuid(&token) {
        return Err("bad-arg".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        return Err("unsupported".to_owned());
    }
    #[cfg(target_os = "ios")]
    {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        let imported = app.phone_autofill().cxp_consume_import(&token).await?;
        if imported.cxf_json.len() > MAX_CXP_JSON_BYTES {
            return Err("too-large".to_owned());
        }
        Ok(imported)
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_clear_pending(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    main_only(&window)?;
    #[cfg(target_os = "android")]
    {
        let _ = app;
        return Ok(());
    }
    #[cfg(target_os = "ios")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            use tauri_plugin_phone_autofill::PhoneAutofillExt;
            app.phone_autofill().cxp_clear_pending()
        })
        .await
        .map_err(|_| "io".to_owned())?
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_export(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    cxf_json: String,
) -> Result<tauri_plugin_phone_autofill::CxpExported, String> {
    main_only(&window)?;
    if cxf_json.is_empty() {
        return Err("bad-arg".to_owned());
    }
    if cxf_json.len() > MAX_CXP_JSON_BYTES {
        return Err("too-large".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        return Err("unsupported".to_owned());
    }
    #[cfg(target_os = "ios")]
    {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        let (_beside, _front) = tauri::async_runtime::spawn_blocking(|| {
            (crate::gate::dialog(), crate::gate::opener())
        })
        .await
        .map_err(|_| "io".to_owned())?;
        app.phone_autofill().cxp_export(window.as_ref(), &cxf_json).await
    }
}

/// The transfer from another app on Android: the system's app picker, then
/// the chosen app's document, capped like every other one. iOS imports arrive
/// as a token instead (`fill_cxp_consume_import`), so there it is unsupported.
#[cfg(mobile)]
#[tauri::command]
pub async fn fill_cxp_import(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<tauri_plugin_phone_autofill::CxpImported, String> {
    main_only(&window)?;
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        return Err("unsupported".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_phone_autofill::PhoneAutofillExt;
        let (_beside, _front) = tauri::async_runtime::spawn_blocking(|| {
            (crate::gate::dialog(), crate::gate::opener())
        })
        .await
        .map_err(|_| "io".to_owned())?;
        let imported = app.phone_autofill().cxp_import().await?;
        if imported.cxf_json.len() > MAX_CXP_JSON_BYTES {
            return Err("too-large".to_owned());
        }
        if !imported.cancelled && imported.cxf_json.is_empty() {
            return Err("bad-format".to_owned());
        }
        Ok(imported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pn-fill-outbox-test-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn distinguishes_absent_and_unreadable_queues() {
        let dir = scratch_dir("unreadable");
        let path = dir.join("outbox");
        assert!(list_outbox_in(&path).unwrap().is_empty());
        std::fs::write(&path, b"sample").unwrap();
        assert!(list_outbox_in(&path).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn orders_legacy_files_by_write_time_before_uuid() {
        let dir = scratch_dir("ordered");
        let first = "99999999-9999-4999-8999-999999999999";
        let last = "11111111-1111-4111-8111-111111111111";
        for (id, seconds) in [(first, 10), (last, 20)] {
            let file = dir.join(format!("{id}.json"));
            std::fs::write(&file, format!(r#"{{"v":1,"id":"{id}","kind":"loginedit","payload":"sample"}}"#)).unwrap();
            std::fs::File::options().write(true).open(file).unwrap()
                .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(seconds)).unwrap();
        }
        let ids: Vec<_> = list_outbox_in(&dir).unwrap().into_iter().map(|row| row.id).collect();
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(ids, [first, last]);
    }

    #[test]
    fn lists_reads_and_removes_valid_outbox_items_only() {
        let dir = scratch_dir("valid");
        let id = "11111111-1111-4111-8111-111111111111";
        let body = format!(r#"{{"v":1,"id":"{id}","kind":"login","payload":"abc123"}}"#);
        std::fs::write(dir.join(format!("{id}.json")), &body).unwrap();
        // Ignored files: non-UUID, wrong extension, mismatched id, bad kind
        std::fs::write(dir.join("not-a-uuid.json"), &body).unwrap();
        std::fs::write(
            dir.join("22222222-2222-4222-8222-222222222222.json"),
            r#"{"v":1,"id":"33333333-3333-4333-8333-333333333333","kind":"login","payload":"abc"}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("44444444-4444-4444-8444-444444444444.json"),
            r#"{"v":1,"id":"44444444-4444-4444-8444-444444444444","kind":"clip","payload":"abc"}"#,
        )
        .unwrap();

        let listed = list_outbox_in(&dir).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, id);
        assert_eq!(listed[0].kind, "login");

        let entry = read_outbox_in(&dir, id).unwrap();
        assert_eq!(entry.payload, "abc123");

        let pending = dir.join("pending.bin");
        std::fs::write(&pending, b"pending-bytes").unwrap();
        remove_outbox_in(&dir, Some(&pending), id, true).unwrap();
        assert!(!dir.join(format!("{id}.json")).exists());
        assert!(!pending.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_path_traversal_symlinks_and_oversized_outbox_files() {
        let dir = scratch_dir("guards");
        assert_eq!(read_outbox_in(&dir, "../etc/passwd").unwrap_err(), "bad-id");
        assert_eq!(
            remove_outbox_in(&dir, None, "../etc/passwd", false).unwrap_err(),
            "bad-id"
        );

        // Oversized (> 512 KiB)
        let big_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        let big_payload = "A".repeat((MAX_OUTBOX_BYTES as usize) + 64);
        let big_body = format!(r#"{{"v":1,"id":"{big_id}","kind":"loginedit","payload":"{big_payload}"}}"#);
        std::fs::write(dir.join(format!("{big_id}.json")), big_body).unwrap();
        assert_eq!(read_outbox_in(&dir, big_id).unwrap_err(), "invalid");
        assert!(list_outbox_in(&dir).unwrap().is_empty());

        // Symlink refused
        #[cfg(unix)]
        {
            let target = dir.join("secret.txt");
            let sym_id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
            std::fs::write(
                &target,
                format!(r#"{{"v":1,"id":"{sym_id}","kind":"login","payload":"secret"}}"#),
            )
            .unwrap();
            std::os::unix::fs::symlink(&target, dir.join(format!("{sym_id}.json"))).unwrap();
            assert_eq!(read_outbox_in(&dir, sym_id).unwrap_err(), "invalid");
            assert!(list_outbox_in(&dir).unwrap().is_empty());
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn allows_only_known_third_party_autofill_browsers() {
        assert!(is_allowed_autofill_browser("com.android.chrome"));
        assert!(is_allowed_autofill_browser("com.chrome.beta"));
        assert!(is_allowed_autofill_browser("com.brave.browser"));
        assert!(is_allowed_autofill_browser("com.vivaldi.browser"));
        assert!(!is_allowed_autofill_browser(""));
        assert!(!is_allowed_autofill_browser("com.example.evil"));
        assert!(!is_allowed_autofill_browser("org.mozilla.firefox"));
    }
}
