use std::fs;
use std::path::Path;
#[cfg(unix)]
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::protocol::{hex_decode, hex_encode, probe_stream, random_bytes};
use super::PROTOCOL_VERSION;

#[derive(Debug, Serialize, Deserialize)]
struct PointerFile {
    v: u32,
    endpoint: String,
    key: String,
}

async fn probe_endpoint(endpoint: &str, key: &[u8; 32]) -> bool {
    #[cfg(unix)]
    {
        let Ok(Ok(stream)) = tokio::time::timeout(Duration::from_secs(2), tokio::net::UnixStream::connect(endpoint)).await else {
            return false;
        };
        probe_stream(stream, key).await
    }
    #[cfg(windows)]
    {
        let Ok(client) = tokio::net::windows::named_pipe::ClientOptions::new().open(endpoint) else {
            return false;
        };
        probe_stream(client, key).await
    }
}

fn parse_pointer_file(path: &Path) -> Option<(String, [u8; 32])> {
    let raw = fs::read_to_string(path).ok()?;
    let pf: PointerFile = serde_json::from_str(&raw).ok()?;
    if pf.v != PROTOCOL_VERSION || pf.endpoint.is_empty() || pf.key.len() != 64 {
        return None;
    }
    let decoded = hex_decode(&pf.key)?;
    let key: [u8; 32] = decoded.try_into().ok()?;
    Some((pf.endpoint, key))
}

/// Probe an existing `bridge.json` (and on Unix, an old socket file).
/// Returns `Ok(())` when stale files were cleaned up or absent, or
/// `Err("already_running")` when another live copy proved it holds the key.
pub(super) async fn probe_and_clean_stale(pointer_path: &Path, #[cfg(unix)] socket_path: &Path) -> Result<(), String> {
    if pointer_path.exists() {
        if let Some((endpoint, key)) = parse_pointer_file(pointer_path) {
            if probe_endpoint(&endpoint, &key).await {
                return Err("already_running".to_owned());
            }
            // Remove the stale socket only if it matches our expected socket path.
            #[cfg(unix)]
            if Path::new(&endpoint) == socket_path {
                let _ = fs::remove_file(socket_path);
            }
        }
        let _ = fs::remove_file(pointer_path);
    }
    #[cfg(unix)]
    if socket_path.exists() {
        // No live pointer proved ownership; safe to unlink leftover socket file.
        let _ = fs::remove_file(socket_path);
    }
    Ok(())
}

/// Atomically write `bridge.json` (mode 0600 in a 0700 folder on Unix).
pub(super) fn write_pointer_file(pointer_path: &Path, endpoint: &str, key: &[u8; 32]) -> Result<(), String> {
    let parent = pointer_path.parent().ok_or_else(|| "bad_path".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|e| format!("dir_create: {e}"))?;
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        let rand = random_bytes::<8>()?;
        let tmp = parent.join(format!(".bridge.{}.tmp", hex_encode(&rand)));
        let body = serde_json::to_string(&PointerFile {
            v: PROTOCOL_VERSION,
            endpoint: endpoint.to_owned(),
            key: hex_encode(key),
        })
        .map_err(|e| format!("json: {e}"))?;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| format!("write: {e}"))?;
        std::io::Write::write_all(&mut f, body.as_bytes()).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("write: {e}")
        })?;
        drop(f);
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        fs::rename(&tmp, pointer_path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("rename: {e}")
        })?;
    }
    #[cfg(windows)]
    {
        fs::create_dir_all(parent).map_err(|e| format!("dir_create: {e}"))?;
        let rand = random_bytes::<8>()?;
        let tmp = parent.join(format!(".bridge.{}.tmp", hex_encode(&rand)));
        let body = serde_json::to_string(&PointerFile {
            v: PROTOCOL_VERSION,
            endpoint: endpoint.to_owned(),
            key: hex_encode(key),
        })
        .map_err(|e| format!("json: {e}"))?;
        fs::write(&tmp, body.as_bytes()).map_err(|e| format!("write: {e}"))?;
        // Windows fs::rename fails if destination exists; remove old pointer first.
        let _ = fs::remove_file(pointer_path);
        fs::rename(&tmp, pointer_path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("rename: {e}")
        })?;
    }
    Ok(())
}
