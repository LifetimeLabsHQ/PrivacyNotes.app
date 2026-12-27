use std::fs;
use std::path::Path;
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

#[cfg(any(windows, test))]
fn local_pipe(endpoint: &str) -> bool {
    endpoint.strip_prefix(r"\\.\pipe\app.privacynotes.bridge.").is_some_and(super::protocol::is_lower_hex_32)
}

#[test]
fn only_generated_pipe_names_are_local() {
    let name = format!(r"\\.\pipe\app.privacynotes.bridge.{}", "ab".repeat(16));
    assert!(local_pipe(&name));
    assert!(!local_pipe(&name.to_uppercase()));
    assert!(!local_pipe(&format!("{name}0")));
    assert!(!local_pipe("other"));
}

#[cfg(unix)]
fn expected_socket(endpoint: &str, socket_path: &Path) -> bool {
    Path::new(endpoint) == socket_path
}

#[cfg(unix)]
#[test]
fn only_the_expected_socket_is_probed() {
    let local = Path::new("app/bridge.sock");
    assert!(expected_socket("app/bridge.sock", local));
    assert!(!expected_socket("other/bridge.sock", local));
}

async fn keep_pointer(endpoint: &str, key: &[u8; 32]) -> bool {
    #[cfg(unix)]
    {
        let Ok(Ok(stream)) = tokio::time::timeout(Duration::from_secs(2), tokio::net::UnixStream::connect(endpoint)).await else {
            return false;
        };
        probe_stream(stream, key).await
    }
    #[cfg(windows)]
    {
        use windows::Win32::Storage::FileSystem::{SECURITY_ANONYMOUS, SECURITY_SQOS_PRESENT};
        let name = endpoint.to_owned();
        let open = tokio::task::spawn_blocking(move || {
            let result = tokio::net::windows::named_pipe::ClientOptions::new()
                .security_qos_flags(SECURITY_SQOS_PRESENT.0 | SECURITY_ANONYMOUS.0)
                .open(name);
            match result {
                Ok(client) if super::win_pipe::owned_by_user(&client) => Ok(client),
                Ok(_) => Err(std::io::ErrorKind::PermissionDenied),
                Err(e) => Err(e.kind()),
            }
        });
        let Ok(Ok(result)) = tokio::time::timeout(Duration::from_secs(2), open).await else {
            return true;
        };
        match result {
            Ok(client) => probe_stream(client, key).await,
            // An older elevated app can have a group owner. Leave its pointer
            // alone without sending a hello. A later start retries the probe.
            Err(kind) => kind != std::io::ErrorKind::NotFound,
        }
    }
}

fn parse_pointer_file(path: &Path, #[cfg(unix)] socket_path: &Path) -> Option<(String, [u8; 32])> {
    let pf: PointerFile = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    #[cfg(unix)]
    if !expected_socket(&pf.endpoint, socket_path) {
        return None;
    }
    if pf.v != PROTOCOL_VERSION || pf.endpoint.is_empty() || pf.key.len() != 64 {
        return None;
    }
    #[cfg(windows)]
    if !local_pipe(&pf.endpoint) {
        return None;
    }
    let decoded = hex_decode(&pf.key)?;
    let key: [u8; 32] = decoded.try_into().ok()?;
    Some((pf.endpoint, key))
}

/// Probe an existing `bridge.json` (and on Unix, an old socket file).
/// Returns `Ok(())` when stale files were cleaned up or absent, or
/// `Err("already_running")` for a live listener or an inconclusive Windows open.
pub(super) async fn probe_and_clean_stale(pointer_path: &Path, #[cfg(unix)] socket_path: &Path) -> Result<(), String> {
    if pointer_path.exists() {
        #[cfg(unix)]
        let pointer = parse_pointer_file(pointer_path, socket_path);
        #[cfg(windows)]
        let pointer = parse_pointer_file(pointer_path);
        if let Some((endpoint, key)) = pointer {
            if keep_pointer(&endpoint, &key).await {
                return Err("already_running".to_owned());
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
    #[cfg(unix)]
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};

    let parent = pointer_path.parent().ok_or_else(|| "bad_path".to_owned())?;
    #[cfg(unix)]
    {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|e| format!("dir_create: {e}"))?;
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }
    #[cfg(windows)]
    fs::create_dir_all(parent).map_err(|e| format!("dir_create: {e}"))?;

    let rand = random_bytes::<8>()?;
    let tmp = parent.join(format!(".bridge.{}.tmp", hex_encode(&rand)));
    let body = serde_json::to_string(&PointerFile {
        v: PROTOCOL_VERSION,
        endpoint: endpoint.to_owned(),
        key: hex_encode(key),
    })
    .map_err(|e| format!("json: {e}"))?;
    #[cfg(unix)]
    {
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
    }
    #[cfg(windows)]
    {
        fs::write(&tmp, body.as_bytes()).map_err(|e| format!("write: {e}"))?;
        // Windows fs::rename fails if destination exists; remove old pointer first.
        let _ = fs::remove_file(pointer_path);
    }
    fs::rename(&tmp, pointer_path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("rename: {e}")
    })
}
