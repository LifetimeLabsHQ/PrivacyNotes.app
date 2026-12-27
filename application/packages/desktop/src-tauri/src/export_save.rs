//! A Save As dialog grants its destination alone. Rust owns the private
//! sibling until the producer has finished, even for a multi-chunk export.

use ring::rand::{SecureRandom, SystemRandom};
use same_file::Handle;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

struct Export {
    target: PathBuf,
    stage: PathBuf,
    handle: Handle,
}

impl Export {
    fn begin(path: &Path, allowed: impl Fn(&Path) -> bool) -> io::Result<Self> {
        let refused = || io::Error::from(ErrorKind::PermissionDenied);
        if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) || !allowed(path) {
            return Err(refused());
        }
        match path.symlink_metadata() {
            Ok(meta) if meta.is_file() && !meta.permissions().readonly() => {}
            Ok(_) => return Err(refused()),
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let mut random = [0; 16];
        SystemRandom::new().fill(&mut random).map_err(|_| refused())?;
        let stage = path.with_file_name(format!(".pn-export-{:032x}.tmp", u128::from_be_bytes(random)));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let handle = Handle::from_file(options.open(&stage)?)?;
        Ok(Self {
            target: path.to_owned(),
            stage,
            handle,
        })
    }

    fn owns_stage(&self) -> bool {
        self.stage.symlink_metadata().is_ok_and(|m| m.is_file()) && Handle::from_path(&self.stage).is_ok_and(|h| h == self.handle)
    }

    fn append(&self, data: &[u8]) -> io::Result<()> {
        self.handle.as_file().write_all(data)
    }

    fn finish(self, bytes: u64) -> io::Result<()> {
        let file = self.handle.as_file();
        file.sync_all()?;
        if file.metadata()?.len() != bytes || !self.owns_stage() {
            return Err(ErrorKind::InvalidData.into());
        }
        fs::rename(&self.stage, &self.target)
    }
}

impl Drop for Export {
    fn drop(&mut self) {
        if self.owns_stage() {
            let _ = fs::remove_file(&self.stage);
        }
    }
}

impl tauri::Resource for Export {}

type Chunk<'a> = (u32, std::borrow::Cow<'a, [u8]>);

fn export_chunk<'a>(body: &'a tauri::ipc::InvokeBody, header: Option<&str>) -> Result<Option<Chunk<'a>>, &'static str> {
    use std::borrow::Cow;
    use tauri::ipc::InvokeBody;

    let bytes = match body {
        InvokeBody::Raw(bytes) => Cow::Borrowed(bytes.as_slice()),
        // Tauri's postMessage fallback serializes a binary chunk as a byte array.
        InvokeBody::Json(serde_json::Value::Array(values)) => Cow::Owned(
            values
                .iter()
                .map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()).ok_or("bad-chunk"))
                .collect::<Result<Vec<_>, _>>()?,
        ),
        InvokeBody::Json(_) => return Ok(None),
    };
    let id = header.and_then(|s| s.parse().ok()).ok_or("bad-id")?;
    Ok(Some((id, bytes)))
}

#[tauri::command(async)]
pub fn save_export<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    window: tauri::WebviewWindow<R>,
    deny: tauri::ipc::CommandScope<crate::opened_file::DenyPath>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<u32>, String> {
    use crate::opened_file::{deny_scope, in_fs_scope};
    use tauri::{ipc::InvokeBody, Manager};

    crate::backup_dest::main_only(&window)?;
    let fail = |e: io::Error| e.to_string();
    let id = request.headers().get("x-export-id").and_then(|h| h.to_str().ok());
    if let Some((id, bytes)) = export_chunk(request.body(), id)? {
        let export = window.resources_table().get::<Export>(id).map_err(|_| "bad-id")?;
        export.append(&bytes).map_err(fail)?;
    } else if let InvokeBody::Json(args) = request.body() {
        if let Some(path) = args.get("path").and_then(|v| v.as_str()) {
            let denied = deny_scope(&app, &deny).ok_or("forbidden path")?;
            let export = Export::begin(Path::new(path), |p| in_fs_scope(&app, p) && !denied.is_forbidden(p)).map_err(fail)?;
            return Ok(Some(window.resources_table().add(export)));
        }
        let id = args
            .get("id")
            .and_then(|v| v.as_u64())
            .and_then(|n| u32::try_from(n).ok())
            .ok_or("bad-id")?;
        let export = window.resources_table().take::<Export>(id).map_err(|_| "bad-id")?;
        // Abort drops the resource. A commit must own the only handle,
        // so a chunk still in flight cannot append after the rename.
        if let Some(bytes) = args.get("bytes").and_then(|v| v.as_u64()) {
            std::sync::Arc::try_unwrap(export)
                .map_err(|_| "busy")?
                .finish(bytes)
                .map_err(fail)?;
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_chunks_reach_the_picked_file_through_the_command() {
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
        use tauri_plugin_fs::FsExt;

        let dir = std::env::temp_dir().join(format!("pn-ipc-export-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("picked.zip");
        fs::write(&target, b"previous").unwrap();
        let app = mock_builder()
            .plugin(tauri_plugin_fs::init())
            .invoke_handler(tauri::generate_handler![save_export])
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        app.fs_scope().allow_file(&target).unwrap();
        let send = |body, id: Option<u32>| {
            let mut request = tauri::webview::InvokeRequest {
                cmd: "save_export".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body,
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            };
            if let Some(id) = id {
                request.headers.insert("x-export-id", id.to_string().parse().unwrap());
            }
            get_ipc_response(&window, request)
        };
        let id = send(InvokeBody::Json(serde_json::json!({"path": target})), None)
            .unwrap().deserialize::<u32>().unwrap();
        assert!(send(InvokeBody::Json(serde_json::json!([1, 256])), Some(id)).is_err());
        send(InvokeBody::Json(serde_json::json!([0, 1, 255])), Some(id)).unwrap();
        send(InvokeBody::Raw(vec![42]), Some(id)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"previous");
        send(InvokeBody::Json(serde_json::json!({"id": id, "bytes": 4})), None).unwrap();
        assert_eq!(fs::read(&target).unwrap(), [0, 1, 255, 42]);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn command_accepts_raw_and_post_message_bytes_only_for_a_valid_resource_id() {
        use tauri::ipc::InvokeBody;
        let raw = InvokeBody::Raw(vec![0, 127, 255]);
        let json = InvokeBody::Json(serde_json::json!([0, 127, 255]));
        for body in [&raw, &json] {
            let (id, data) = export_chunk(body, Some("42")).unwrap().unwrap();
            assert_eq!(id, 42);
            assert_eq!(&*data, &[0, 127, 255]);
            assert!(export_chunk(body, None).is_err());
            assert!(export_chunk(body, Some("oops")).is_err());
        }
        for invalid in ["[-1]", "[256]", "[1.5]", r#"[0,"1"]"#, "[null]", "[[1]]", "[true]"] {
            let data = InvokeBody::Json(serde_json::from_str(invalid).unwrap());
            assert!(export_chunk(&data, Some("42")).is_err());
        }
        let commit = InvokeBody::Json(serde_json::json!({"id": 42, "bytes": 3}));
        assert!(export_chunk(&commit, None).unwrap().is_none());
    }

    #[test]
    fn only_a_complete_export_replaces_the_target() {
        let dir = std::env::temp_dir().join(format!("pn-export-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("backup.zip");
        fs::write(&target, b"original").unwrap();
        let start = || Export::begin(&target, |p| p == target).unwrap();
        assert!(Export::begin(&target, |_| false).is_err());
        let cancelled = start();
        cancelled.append(b"part").unwrap();
        drop(cancelled);
        let short = start();
        short.append(b"part").unwrap();
        assert!(short.finish(8).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        assert_eq!(fs::read(&target).unwrap(), b"original");
        let complete = start();
        complete.append(b"all").unwrap();
        complete.append(b" done").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"original");
        complete.finish(8).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"all done");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_rename_discards_only_the_created_file() {
        let dir = std::env::temp_dir().join(format!("pn-rename-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("new.zip");
        let export = Export::begin(&target, |_| true).unwrap();
        export.append(b"new").unwrap();
        fs::create_dir(&target).unwrap();
        assert!(export.finish(3).is_err());
        assert!(target.is_dir());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
