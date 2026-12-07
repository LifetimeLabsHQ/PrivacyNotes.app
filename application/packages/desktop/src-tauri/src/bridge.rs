//! Local desktop bridge for `privacynotes` CLI and MCP (GitHub #1035).
//!
//! Rust is transport and gate only: it binds a per-user local endpoint (a Unix
//! domain socket on macOS/Linux, a per-start named pipe with a current-user
//! DACL on Windows), authenticates each single-request connection with a
//! per-start HMAC-SHA256 key, queues validated requests for the `main` web view
//! to pull via `bridge_take`, and returns the web view's reply via
//! `bridge_reply`. All policy and note data live in the web view host.
//!
//! Spec: docs/internal/specs/cli-local-access.md (section 4)

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{oneshot, Notify, Semaphore};

/// Protocol version spoken by this bridge. Spec: docs/internal/specs/cli-local-access.md (4.3)
pub const PROTOCOL_VERSION: u32 = 1;
/// Max UTF-8 line length in bytes (request or reply): 16 MiB.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
/// Max concurrent client connections; a 9th is closed immediately.
pub const MAX_CONNECTIONS: usize = 8;
/// Timeout for each client line (hello, request).
pub const CLIENT_LINE_TIMEOUT: Duration = Duration::from_secs(5);
/// Timeout from request line received to web view reply.
pub const REPLY_TIMEOUT: Duration = Duration::from_secs(30);
/// Consecutive reply timeouts (outside storage prompt hold) that stop the listener.
pub const MAX_CONSECUTIVE_TIMEOUTS: u32 = 3;

const EVENT_PENDING: &str = "pn-bridge-pending";
const EVENT_STOPPED: &str = "pn-bridge-stopped";
const POINTER_FILE: &str = "bridge.json";
#[cfg(unix)]
const SOCKET_FILE: &str = "bridge.sock";

/// What `bridge_take` returns to the `main` web view for each waiting request.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BridgeRequestItem {
    pub id: String,
    pub method: String,
    pub params: serde_json::Value,
    pub client: Option<String>,
    pub deadline_ms: u64,
}

#[derive(Debug, Serialize, Deserialize)]
struct PointerFile {
    v: u32,
    endpoint: String,
    key: String,
}

#[derive(Debug, Deserialize)]
struct HelloLine {
    v: u32,
    cn: String,
}

#[derive(Debug, Deserialize)]
struct RequestBody {
    method: String,
    #[serde(default)]
    params: serde_json::Value,
    #[serde(default)]
    client: Option<String>,
}

/// Configurable limits for unit tests (production uses the spec constants).
#[derive(Clone, Copy, Debug)]
struct Config {
    max_line_bytes: usize,
    max_connections: usize,
    client_line_timeout: Duration,
    reply_timeout: Duration,
    max_consecutive_timeouts: u32,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            max_line_bytes: MAX_LINE_BYTES,
            max_connections: MAX_CONNECTIONS,
            client_line_timeout: CLIENT_LINE_TIMEOUT,
            reply_timeout: REPLY_TIMEOUT,
            max_consecutive_timeouts: MAX_CONSECUTIVE_TIMEOUTS,
        }
    }
}

struct PendingEntry {
    item: BridgeRequestItem,
    tx: oneshot::Sender<String>,
}

struct CoreState {
    /// Requests queued for `take()`, not yet handed to the host.
    waiting: VecDeque<PendingEntry>,
    /// Requests handed to the host, waiting for `reply()` or timeout.
    taken: HashMap<String, oneshot::Sender<String>>,
    /// Consecutive timeouts not caused by an open storage prompt.
    consecutive_timeouts: u32,
    /// Closed when the listener stops (rejects new queues, drops waiting & taken).
    stopped: bool,
}

/// Transport-independent core for one listener generation, directly unit-testable.
struct BridgeCore {
    key: [u8; 32],
    #[cfg_attr(unix, allow(dead_code))]
    endpoint: String,
    pointer_path: PathBuf,
    #[cfg(unix)]
    socket_path: PathBuf,
    cfg: Config,
    sem: Arc<Semaphore>,
    stop_notify: Arc<Notify>,
    stopped_flag: AtomicBool,
    next_id: AtomicU64,
    state: Mutex<CoreState>,
    on_pending: Arc<dyn Fn() + Send + Sync>,
    on_auto_stopped: Arc<dyn Fn() + Send + Sync>,
    is_gate_open: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl BridgeCore {
    #[allow(clippy::too_many_arguments)]
    fn new(
        key: [u8; 32],
        endpoint: String,
        pointer_path: PathBuf,
        #[cfg(unix)] socket_path: PathBuf,
        cfg: Config,
        on_pending: Arc<dyn Fn() + Send + Sync>,
        on_auto_stopped: Arc<dyn Fn() + Send + Sync>,
        is_gate_open: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            key,
            endpoint,
            pointer_path,
            #[cfg(unix)]
            socket_path,
            cfg,
            sem: Arc::new(Semaphore::new(cfg.max_connections)),
            stop_notify: Arc::new(Notify::new()),
            stopped_flag: AtomicBool::new(false),
            next_id: AtomicU64::new(1),
            state: Mutex::new(CoreState {
                waiting: VecDeque::new(),
                taken: HashMap::new(),
                consecutive_timeouts: 0,
                stopped: false,
            }),
            on_pending,
            on_auto_stopped,
            is_gate_open,
        })
    }

    fn lock_state(&self) -> MutexGuard<'_, CoreState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_stopped(&self) -> bool {
        self.stopped_flag.load(Ordering::SeqCst)
    }

    /// Stop this listener generation, drop all waiting and taken channels (which
    /// closes client connections without a line 4), and delete its pointer/socket.
    fn stop(&self) -> bool {
        let first = !self.stopped_flag.swap(true, Ordering::SeqCst);
        {
            let mut s = self.lock_state();
            s.stopped = true;
            s.waiting.clear();
            s.taken.clear();
        }
        self.stop_notify.notify_waiters();
        if first {
            let _ = fs::remove_file(&self.pointer_path);
            #[cfg(unix)]
            let _ = fs::remove_file(&self.socket_path);
        }
        first
    }

    fn enqueue(&self, method: String, params: serde_json::Value, client: Option<String>) -> Option<(String, oneshot::Receiver<String>)> {
        let mut s = self.lock_state();
        if s.stopped {
            return None;
        }
        let seq = self.next_id.fetch_add(1, Ordering::Relaxed);
        let id = format!("req-{seq}");
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let deadline_ms = now_ms.saturating_add(self.cfg.reply_timeout.as_millis() as u64);
        let (tx, rx) = oneshot::channel();
        s.waiting.push_back(PendingEntry {
            item: BridgeRequestItem {
                id: id.clone(),
                method,
                params,
                client,
                deadline_ms,
            },
            tx,
        });
        drop(s);
        (self.on_pending)();
        Some((id, rx))
    }

    fn take(&self) -> Vec<BridgeRequestItem> {
        let mut s = self.lock_state();
        if s.stopped {
            return Vec::new();
        }
        let mut out = Vec::with_capacity(s.waiting.len());
        while let Some(entry) = s.waiting.pop_front() {
            let id = entry.item.id.clone();
            out.push(entry.item);
            s.taken.insert(id, entry.tx);
        }
        out
    }

    fn reply(&self, id: &str, json: String) {
        let tx = {
            let mut s = self.lock_state();
            if s.stopped {
                return;
            }
            // Also check waiting in case of unusual ordering, though normal flow takes first.
            let found = s.taken.remove(id);
            if found.is_some() {
                s.consecutive_timeouts = 0;
            }
            found
        };
        if let Some(tx) = tx {
            let _ = tx.send(json);
        }
    }

    /// Forget a timed-out request id and update consecutive timeout count.
    /// Returns true if the 3-timeout stop threshold was reached.
    fn record_timeout(&self, id: &str, gate_was_open: bool) -> bool {
        let should_stop = {
            let mut s = self.lock_state();
            s.taken.remove(id);
            if let Some(pos) = s.waiting.iter().position(|e| e.item.id == id) {
                s.waiting.remove(pos);
            }
            if s.stopped {
                return false;
            }
            if !gate_was_open {
                s.consecutive_timeouts = s.consecutive_timeouts.saturating_add(1);
            }
            s.consecutive_timeouts >= self.cfg.max_consecutive_timeouts
        };
        if should_stop {
            if self.stop() {
                (self.on_auto_stopped)();
            }
            return true;
        }
        false
    }
}

/// Global active listener generation, if running.
static ACTIVE: Mutex<Option<Arc<BridgeCore>>> = Mutex::new(None);
/// Serializes launch stale-cleanup, `bridge_start`, and `bridge_stop` so a
/// concurrent start/stop or late launch probe can never remove a live socket.
static LIFECYCLE_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();

fn lock_active() -> MutexGuard<'static, Option<Arc<BridgeCore>>> {
    ACTIVE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn lifecycle_lock() -> &'static tokio::sync::Mutex<()> {
    LIFECYCLE_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode(s: &str) -> Option<Vec<u8>> {
    let bytes = s.as_bytes();
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for &[h, l] in bytes.as_chunks::<2>().0 {
        let hi = hex_nibble(h)?;
        let lo = hex_nibble(l)?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn is_lower_hex_32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    SystemRandom::new()
        .fill(&mut buf)
        .map_err(|_| "random_failed".to_owned())?;
    Ok(buf)
}

fn hmac_tag(key: &[u8; 32], parts: &[&[u8]]) -> hmac::Tag {
    let k = hmac::Key::new(hmac::HMAC_SHA256, key);
    let mut ctx = hmac::Context::with_key(&k);
    for p in parts {
        ctx.update(p);
    }
    ctx.sign()
}

fn verify_hmac(key: &[u8; 32], parts: &[&[u8]], mac: &[u8]) -> bool {
    // Stream all parts without cloning a 16 MiB buffer, then compare the 32-byte
    // tag in constant time via ring's audited double-HMAC verification.
    let tag = hmac_tag(key, parts);
    let k = hmac::Key::new(hmac::HMAC_SHA256, key);
    let expected = hmac::sign(&k, tag.as_ref());
    hmac::verify(&k, mac, expected.as_ref()).is_ok()
}

fn server_proof(key: &[u8; 32], cn: &str, sn: &str) -> String {
    let tag = hmac_tag(key, &[b"srv", cn.as_bytes(), sn.as_bytes()]);
    hex_encode(tag.as_ref())
}

fn verify_request_mac(key: &[u8; 32], sn: &str, request_json: &str, mac_hex: &str) -> bool {
    if mac_hex.len() != 64 {
        return false;
    }
    let Some(mac) = hex_decode(mac_hex) else {
        return false;
    };
    verify_hmac(key, &[b"req", sn.as_bytes(), request_json.as_bytes()], &mac)
}

enum ReadLineOutcome {
    Line(String),
    Eof,
    TooLarge,
    InvalidUtf8,
    Io,
    Timeout,
}

/// Read one `\n`-terminated UTF-8 line up to `max_bytes` within `timeout`.
/// Stops immediately past `max_bytes` so a hostile client cannot exhaust RAM.
async fn read_bounded_line<R: AsyncRead + Unpin>(
    reader: &mut BufReader<R>,
    max_bytes: usize,
    timeout: Duration,
) -> ReadLineOutcome {
    let fut = async {
        let mut buf: Vec<u8> = Vec::new();
        loop {
            let chunk = match reader.fill_buf().await {
                Ok(c) => c,
                Err(_) => return ReadLineOutcome::Io,
            };
            if chunk.is_empty() {
                if buf.is_empty() {
                    return ReadLineOutcome::Eof;
                }
                break;
            }
            if let Some(nl) = chunk.iter().position(|&b| b == b'\n') {
                let take = nl;
                if buf.len().saturating_add(take) > max_bytes {
                    reader.consume(nl + 1);
                    return ReadLineOutcome::TooLarge;
                }
                buf.extend_from_slice(&chunk[..take]);
                reader.consume(nl + 1);
                break;
            }
            let len = chunk.len();
            if buf.len().saturating_add(len) > max_bytes {
                return ReadLineOutcome::TooLarge;
            }
            buf.extend_from_slice(chunk);
            reader.consume(len);
        }
        if buf.last() == Some(&b'\r') {
            buf.pop();
        }
        match String::from_utf8(buf) {
            Ok(s) => ReadLineOutcome::Line(s),
            Err(_) => ReadLineOutcome::InvalidUtf8,
        }
    };
    match tokio::time::timeout(timeout, fut).await {
        Ok(res) => res,
        Err(_) => ReadLineOutcome::Timeout,
    }
}

async fn write_line<W: AsyncWrite + Unpin>(writer: &mut W, line: &str) -> io::Result<()> {
    writer.write_all(line.as_bytes()).await?;
    writer.write_all(b"\n").await?;
    writer.flush().await
}

/// Handle one accepted connection per protocol 4.3.
async fn handle_connection<S: AsyncRead + AsyncWrite + Unpin>(core: Arc<BridgeCore>, stream: S) {
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);

    // Step 1: C -> S {"v":1,"cn":"<32 hex>"}
    let hello_line = match read_bounded_line(&mut reader, 4096, core.cfg.client_line_timeout).await {
        ReadLineOutcome::Line(l) => l,
        ReadLineOutcome::TooLarge => {
            let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"too_large"}}"#).await;
            return;
        }
        _ => return,
    };
    let Ok(hello) = serde_json::from_str::<HelloLine>(&hello_line) else {
        return;
    };
    if hello.v != PROTOCOL_VERSION {
        let msg = format!(r#"{{"error":"unsupported","min":{PROTOCOL_VERSION},"max":{PROTOCOL_VERSION}}}"#);
        let _ = write_line(&mut write_half, &msg).await;
        return;
    }
    if !is_lower_hex_32(&hello.cn) {
        return;
    }

    // Step 2: S -> C {"sn":"<32 hex>","proof":"<64 hex>"}
    let Ok(sn_bytes) = random_bytes::<16>() else {
        return;
    };
    let sn = hex_encode(&sn_bytes);
    let proof = server_proof(&core.key, &hello.cn, &sn);
    let server_hello = format!(r#"{{"sn":"{sn}","proof":"{proof}"}}"#);
    if write_line(&mut write_half, &server_hello).await.is_err() {
        return;
    }

    // Step 3: C -> S <64-hex MAC> <request JSON>
    // Allow 65 bytes of MAC+space prefix plus MAX_LINE_BYTES of JSON payload.
    let max_line3 = core.cfg.max_line_bytes.saturating_add(65);
    let req_line = match read_bounded_line(&mut reader, max_line3, core.cfg.client_line_timeout).await {
        ReadLineOutcome::Line(l) => l,
        ReadLineOutcome::TooLarge => {
            let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"too_large"}}"#).await;
            return;
        }
        _ => return,
    };
    let Some((mac_hex, req_json)) = req_line.split_once(' ') else {
        return;
    };
    if req_json.len() > core.cfg.max_line_bytes {
        let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"too_large"}}"#).await;
        return;
    }
    if !verify_request_mac(&core.key, &sn, req_json, mac_hex) {
        return;
    }
    let Ok(parsed) = serde_json::from_str::<RequestBody>(req_json) else {
        let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"bad_request"}}"#).await;
        return;
    };
    if parsed.method.is_empty() || parsed.method.len() > 64 {
        let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"bad_request"}}"#).await;
        return;
    }
    let client = match parsed.client.as_deref() {
        Some("cli") => Some("cli".to_owned()),
        Some("mcp") => Some("mcp".to_owned()),
        _ => None,
    };
    let params = if parsed.params.is_null() {
        serde_json::json!({})
    } else {
        parsed.params
    };

    // Enqueue for host and wait for reply, timeout, or stop.
    let Some((req_id, mut rx)) = core.enqueue(parsed.method, params, client) else {
        return;
    };

    // Track whether the storage prompt gate was open at any point while waiting.
    let started = Instant::now();
    let mut gate_was_open = (core.is_gate_open)();
    let reply_opt: Option<Result<String, oneshot::error::RecvError>> = loop {
        if (core.is_gate_open)() {
            gate_was_open = true;
        }
        let elapsed = started.elapsed();
        if elapsed >= core.cfg.reply_timeout {
            break None;
        }
        let step = (core.cfg.reply_timeout - elapsed).min(Duration::from_millis(200));
        tokio::select! {
            res = &mut rx => break Some(res),
            _ = tokio::time::sleep(step) => {}
        }
    };

    match reply_opt {
        Some(Ok(reply_json)) => {
            if reply_json.len() > core.cfg.max_line_bytes || reply_json.contains('\n') || reply_json.contains('\r') {
                let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"too_large"}}"#).await;
            } else {
                let _ = write_line(&mut write_half, &reply_json).await;
            }
        }
        Some(Err(_)) => {
            // Sender dropped because the listener stopped: close with no line 4 (4.4).
        }
        None => {
            if (core.is_gate_open)() {
                gate_was_open = true;
            }
            core.record_timeout(&req_id, gate_was_open);
            let _ = write_line(&mut write_half, r#"{"ok":false,"error":{"code":"timeout"}}"#).await;
        }
    }
}

/// Probe an endpoint + key from an existing `bridge.json` using steps 1 and 2
/// of protocol 4.3. Returns true iff the peer returns a valid proof.
async fn probe_stream<S: AsyncRead + AsyncWrite + Unpin>(stream: S, key: &[u8; 32]) -> bool {
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);
    let Ok(cn_bytes) = random_bytes::<16>() else {
        return false;
    };
    let cn = hex_encode(&cn_bytes);
    let hello = format!(r#"{{"v":{PROTOCOL_VERSION},"cn":"{cn}"}}"#);
    if tokio::time::timeout(Duration::from_secs(2), write_line(&mut write_half, &hello))
        .await
        .ok()
        .and_then(Result::ok)
        .is_none()
    {
        return false;
    }
    let line = match read_bounded_line(&mut reader, 4096, Duration::from_secs(2)).await {
        ReadLineOutcome::Line(l) => l,
        _ => return false,
    };
    #[derive(Deserialize)]
    struct ServerHello {
        sn: String,
        proof: String,
    }
    let Ok(sh) = serde_json::from_str::<ServerHello>(&line) else {
        return false;
    };
    if !is_lower_hex_32(&sh.sn) || sh.proof.len() != 64 {
        return false;
    }
    let Some(got) = hex_decode(&sh.proof) else {
        return false;
    };
    verify_hmac(key, &[b"srv", cn.as_bytes(), sh.sn.as_bytes()], &got)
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
async fn probe_and_clean_stale(pointer_path: &Path, #[cfg(unix)] socket_path: &Path) -> Result<(), String> {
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
fn write_pointer_file(pointer_path: &Path, endpoint: &str, key: &[u8; 32]) -> Result<(), String> {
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

#[cfg(unix)]
fn bind_unix_listener(socket_path: &Path) -> Result<tokio::net::UnixListener, String> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    if let Some(parent) = socket_path.parent() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)
            .map_err(|e| format!("dir_create: {e}"))?;
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }
    let listener = tokio::net::UnixListener::bind(socket_path).map_err(|e| format!("bind: {e}"))?;
    fs::set_permissions(socket_path, fs::Permissions::from_mode(0o600)).map_err(|e| {
        let _ = fs::remove_file(socket_path);
        format!("chmod: {e}")
    })?;
    Ok(listener)
}

#[cfg(unix)]
fn spawn_unix_accept_loop(core: Arc<BridgeCore>, listener: tokio::net::UnixListener) {
    let my_uid = unsafe { libc::geteuid() };
    tauri::async_runtime::spawn(async move {
        loop {
            if core.is_stopped() {
                break;
            }
            tokio::select! {
                _ = core.stop_notify.notified() => break,
                accepted = listener.accept() => {
                    let Ok((stream, _addr)) = accepted else {
                        if core.is_stopped() { break; }
                        continue;
                    };
                    // Peer UID check: only our own OS user account may connect (4.2).
                    let Ok(cred) = stream.peer_cred() else {
                        continue;
                    };
                    if cred.uid() != my_uid {
                        continue;
                    }
                    let Ok(permit) = core.sem.clone().try_acquire_owned() else {
                        // 9th connection closed immediately (4.3).
                        continue;
                    };
                    let conn_core = core.clone();
                    tauri::async_runtime::spawn(async move {
                        let _permit = permit;
                        handle_connection(conn_core, stream).await;
                    });
                }
            }
        }
    });
}

#[cfg(windows)]
mod win_pipe {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
    use windows::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows::Win32::Security::{
        GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    /// Build a self-relative SECURITY_DESCRIPTOR with DACL `D:(A;;GA;;;<current-user-sid>)`
    /// and open a named pipe instance with `reject_remote_clients(true)`.
    pub fn create_instance(name: &str, first: bool) -> Result<NamedPipeServer, String> {
        let sddl = current_user_sddl()?;
        let wide: Vec<u16> = OsStr::new(&sddl).encode_wide().chain(std::iter::once(0)).collect();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(wide.as_ptr()),
                SDDL_REVISION_1,
                &mut sd,
                None,
            )
            .map_err(|e| format!("sddl: {e}"))?;
        }
        let mut sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        let mut opts = ServerOptions::new();
        // Allow extra pipe instances above MAX_CONNECTIONS so the 8th active
        // client never blocks creation of the waiting listener instance; the
        // tokio Semaphore enforces the 8-connection cap and closes the 9th.
        opts.reject_remote_clients(true)
            .max_instances(254)
            .in_buffer_size(65536)
            .out_buffer_size(65536);
        if first {
            opts.first_pipe_instance(true);
        }
        let res = unsafe { opts.create_with_security_attributes_raw(name, (&mut sa as *mut SECURITY_ATTRIBUTES).cast()) };
        unsafe {
            let _ = LocalFree(Some(HLOCAL(sd.0)));
        }
        res.map_err(|e| format!("pipe: {e}"))
    }

    fn current_user_sddl() -> Result<String, String> {
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)
                .map_err(|e| format!("token: {e}"))?;
            let mut needed = 0u32;
            let _ = GetTokenInformation(token, TokenUser, None, 0, &mut needed);
            if needed == 0 {
                let _ = CloseHandle(token);
                return Err("token_size".to_owned());
            }
            let mut buf = vec![0u8; needed as usize];
            let ok = GetTokenInformation(
                token,
                TokenUser,
                Some(buf.as_mut_ptr().cast()),
                needed,
                &mut needed,
            );
            let _ = CloseHandle(token);
            ok.map_err(|e| format!("token_user: {e}"))?;
            let user = &*(buf.as_ptr() as *const TOKEN_USER);
            let mut sid_pwstr = PWSTR::null();
            ConvertSidToStringSidW(user.User.Sid, &mut sid_pwstr)
                .map_err(|e| format!("sid_str: {e}"))?;
            let sid = sid_pwstr.to_string().map_err(|e| format!("sid_utf16: {e}"))?;
            let _ = LocalFree(Some(HLOCAL(sid_pwstr.0.cast())));
            Ok(format!("D:(A;;GA;;;{sid})"))
        }
    }
}

#[cfg(windows)]
fn spawn_windows_accept_loop(core: Arc<BridgeCore>, first_server: tokio::net::windows::named_pipe::NamedPipeServer) {
    tauri::async_runtime::spawn(async move {
        let mut server = first_server;
        loop {
            if core.is_stopped() {
                break;
            }
            tokio::select! {
                _ = core.stop_notify.notified() => break,
                connected = server.connect() => {
                    if connected.is_err() {
                        if core.is_stopped() { break; }
                        match win_pipe::create_instance(&core.endpoint, false) {
                            Ok(next) => { server = next; continue; }
                            Err(_) => {
                                if core.stop() {
                                    (core.on_auto_stopped)();
                                }
                                break;
                            }
                        }
                    }
                    let ready = server;
                    // Create the next waiting instance immediately so up to 8 clients can connect.
                    let mut next_server = None;
                    for attempt in 0..3 {
                        match win_pipe::create_instance(&core.endpoint, false) {
                            Ok(next) => {
                                next_server = Some(next);
                                break;
                            }
                            Err(_) if attempt < 2 && !core.is_stopped() => {
                                tokio::time::sleep(Duration::from_millis(25)).await;
                            }
                            Err(_) => break,
                        }
                    }
                    let Some(next) = next_server else {
                        // Fatal listener failure: stop cleanly so bridge.json is removed and UI reflects Stopped.
                        drop(ready);
                        if core.stop() {
                            (core.on_auto_stopped)();
                        }
                        break;
                    };
                    server = next;
                    let Ok(permit) = core.sem.clone().try_acquire_owned() else {
                        drop(ready);
                        continue;
                    };
                    let conn_core = core.clone();
                    tauri::async_runtime::spawn(async move {
                        let _permit = permit;
                        handle_connection(conn_core, ready).await;
                    });
                }
            }
        }
    });
}

fn paths_for<R: Runtime>(app: &AppHandle<R>) -> Result<(PathBuf, PathBuf), String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "no_data_dir".to_owned())?;
    let pointer = base.join("cli").join(POINTER_FILE);
    Ok((base, pointer))
}

fn main_only<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("forbidden".to_owned());
    }
    Ok(())
}

/// Called at desktop launch to remove a stale `bridge.json` / socket from a
/// previous crash (only after probing that no other live app owns it, 4.1).
pub fn cleanup_stale_at_launch<R: Runtime>(app: &AppHandle<R>) {
    let Ok((base, pointer)) = paths_for(app) else {
        return;
    };
    #[cfg(unix)]
    let socket = base.join(SOCKET_FILE);
    #[cfg(not(unix))]
    let _ = base;
    tauri::async_runtime::spawn(async move {
        let _guard = lifecycle_lock().lock().await;
        // Skip if `bridge_start` already started a live listener before this task ran.
        if lock_active().is_some() {
            return;
        }
        #[cfg(unix)]
        let _ = probe_and_clean_stale(&pointer, &socket).await;
        #[cfg(not(unix))]
        let _ = probe_and_clean_stale(&pointer).await;
    });
}

/// Monotonic counter bumped under `ACTIVE` whenever `stop_now` runs, so an
/// in-flight `bridge_start` that was awaiting stale-probe I/O aborts cleanly
/// instead of publishing a listener after a reload/lock/wipe (L15).
static STOP_GEN: AtomicU64 = AtomicU64::new(0);

/// Stop any active bridge listener immediately (page reload, app exit, tray quit,
/// updater exit, or `bridge_stop`). Safe to call from any thread.
pub fn stop_now() {
    let prev = {
        let mut active = lock_active();
        STOP_GEN.fetch_add(1, Ordering::SeqCst);
        active.take()
    };
    if let Some(core) = prev {
        core.stop();
    }
}

/// Called from `on_page_load` on `PageLoadEvent::Started` for `main` only (4.4).
pub fn on_main_page_load_started(window_label: &str) {
    if window_label == "main" {
        stop_now();
    }
}

/// Start listening for local `privacynotes` CLI / MCP requests.
#[tauri::command]
pub async fn bridge_start<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
) -> Result<(), String> {
    main_only(&window)?;
    let _guard = lifecycle_lock().lock().await;
    // Stop our own previous generation if any before starting a fresh one,
    // then snapshot STOP_GEN so any synchronous `stop_now()` during the
    // async stale probe below cancels this start before bind/install.
    stop_now();
    let start_gen = STOP_GEN.load(Ordering::SeqCst);

    let (base, pointer) = paths_for(&app)?;
    #[cfg(unix)]
    let socket_path = base.join(SOCKET_FILE);
    #[cfg(not(unix))]
    let _ = base;

    #[cfg(unix)]
    probe_and_clean_stale(&pointer, &socket_path).await?;
    #[cfg(not(unix))]
    probe_and_clean_stale(&pointer).await?;

    if STOP_GEN.load(Ordering::SeqCst) != start_gen {
        return Err("stopped".to_owned());
    }

    let key = random_bytes::<32>()?;

    #[cfg(unix)]
    let endpoint = socket_path
        .to_str()
        .ok_or_else(|| "non_utf8_path".to_owned())?
        .to_owned();
    #[cfg(windows)]
    let endpoint = {
        let suffix = random_bytes::<16>()?;
        format!(r"\\.\pipe\app.privacynotes.bridge.{}", hex_encode(&suffix))
    };

    #[cfg(unix)]
    let listener = bind_unix_listener(&socket_path)?;
    #[cfg(windows)]
    let first_pipe = win_pipe::create_instance(&endpoint, true)?;

    if let Err(e) = write_pointer_file(&pointer, &endpoint, &key) {
        #[cfg(unix)]
        let _ = fs::remove_file(&socket_path);
        return Err(e);
    }

    let app_pending = app.clone();
    let on_pending: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        let _ = app_pending.emit_to("main", EVENT_PENDING, ());
    });
    let app_stopped = app.clone();
    let on_auto_stopped: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        // Clear ACTIVE if it still points to this generation.
        let mut active = lock_active();
        if active.as_ref().is_some_and(|c| c.is_stopped()) {
            *active = None;
        }
        drop(active);
        let _ = app_stopped.emit_to("main", EVENT_STOPPED, ());
    });
    let is_gate_open: Arc<dyn Fn() -> bool + Send + Sync> = Arc::new(crate::gate::is_open);

    let core = BridgeCore::new(
        key,
        endpoint,
        pointer,
        #[cfg(unix)]
        socket_path,
        Config::default(),
        on_pending,
        on_auto_stopped,
        is_gate_open,
    );

    {
        let mut active = lock_active();
        if STOP_GEN.load(Ordering::SeqCst) != start_gen {
            drop(active);
            core.stop();
            return Err("stopped".to_owned());
        }
        *active = Some(core.clone());
    }

    #[cfg(unix)]
    spawn_unix_accept_loop(core, listener);
    #[cfg(windows)]
    spawn_windows_accept_loop(core, first_pipe);

    Ok(())
}

/// Stop listening, drop waiting/in-flight requests, and delete `bridge.json`.
#[tauri::command]
pub async fn bridge_stop<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    main_only(&window)?;
    let _guard = lifecycle_lock().lock().await;
    stop_now();
    Ok(())
}

/// Pull waiting requests for the `main` web view host.
#[tauri::command]
pub async fn bridge_take<R: Runtime>(window: WebviewWindow<R>) -> Result<Vec<BridgeRequestItem>, String> {
    main_only(&window)?;
    let core = lock_active().clone();
    Ok(core.map(|c| c.take()).unwrap_or_default())
}

/// Deliver the web view host's JSON reply for one request id.
/// A reply for a forgotten or stopped id is dropped silently (4.4).
#[tauri::command]
pub async fn bridge_reply<R: Runtime>(
    window: WebviewWindow<R>,
    id: String,
    json: String,
) -> Result<(), String> {
    main_only(&window)?;
    let core = lock_active().clone();
    if let Some(c) = core {
        c.reply(&id, json);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn test_temp_dir(name: &str) -> PathBuf {
        let r = random_bytes::<4>().unwrap();
        #[cfg(unix)]
        let base = PathBuf::from("/tmp");
        #[cfg(not(unix))]
        let base = std::env::temp_dir();
        let dir = base.join(format!("pnb-{name}-{}", hex_encode(&r)));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sign_request(key: &[u8; 32], sn: &str, body: &str) -> String {
        let tag = hmac_tag(key, &[b"req", sn.as_bytes(), body.as_bytes()]);
        format!("{} {}", hex_encode(tag.as_ref()), body)
    }

    async fn client_hello_and_proof<S: AsyncRead + AsyncWrite + Unpin>(
        stream: &mut S,
        key: &[u8; 32],
    ) -> Option<String> {
        let cn = hex_encode(&random_bytes::<16>().unwrap());
        let hello = format!(r#"{{"v":1,"cn":"{cn}"}}"#);
        write_line(stream, &hello).await.ok()?;
        let mut reader = BufReader::new(stream);
        let line = match read_bounded_line(&mut reader, 4096, Duration::from_secs(2)).await {
            ReadLineOutcome::Line(l) => l,
            _ => return None,
        };
        let v: serde_json::Value = serde_json::from_str(&line).ok()?;
        let sn = v.get("sn")?.as_str()?.to_owned();
        let proof = v.get("proof")?.as_str()?;
        let want = server_proof(key, &cn, &sn);
        if proof != want {
            return None;
        }
        Some(sn)
    }

    fn make_test_core(
        dir: &Path,
        cfg: Config,
        gate_open: Arc<AtomicBool>,
    ) -> (Arc<BridgeCore>, Arc<AtomicUsize>, Arc<AtomicUsize>) {
        let pending_hits = Arc::new(AtomicUsize::new(0));
        let stopped_hits = Arc::new(AtomicUsize::new(0));
        let p_hits = pending_hits.clone();
        let s_hits = stopped_hits.clone();
        let g = gate_open;
        let key = random_bytes::<32>().unwrap();
        let pointer = dir.join("cli").join(POINTER_FILE);
        #[cfg(unix)]
        let socket = dir.join(SOCKET_FILE);
        #[cfg(unix)]
        let endpoint = socket.to_string_lossy().into_owned();
        #[cfg(not(unix))]
        let endpoint = "test-pipe".to_owned();
        let core = BridgeCore::new(
            key,
            endpoint,
            pointer,
            #[cfg(unix)]
            socket,
            cfg,
            Arc::new(move || {
                p_hits.fetch_add(1, Ordering::SeqCst);
            }),
            Arc::new(move || {
                s_hits.fetch_add(1, Ordering::SeqCst);
            }),
            Arc::new(move || g.load(Ordering::SeqCst)),
        );
        (core, pending_hits, stopped_hits)
    }

    #[tokio::test]
    async fn full_handshake_request_and_reply() {
        let dir = test_temp_dir("ok");
        let (core, pending, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));
        let (mut client, server) = tokio::io::duplex(65536);

        let c_srv = core.clone();
        let srv = tokio::spawn(async move { handle_connection(c_srv, server).await });

        let sn = client_hello_and_proof(&mut client, &core.key).await.expect("valid proof");
        let req_json = r#"{"method":"notes.read","params":{"id":"n1"},"client":"mcp"}"#;
        write_line(&mut client, &sign_request(&core.key, &sn, req_json)).await.unwrap();

        // Wait briefly for enqueue, then take & reply.
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(pending.load(Ordering::SeqCst), 1);
        let items = core.take();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].method, "notes.read");
        assert_eq!(items[0].client.as_deref(), Some("mcp"));
        core.reply(&items[0].id, r#"{"ok":true,"result":{"id":"n1"}}"#.into());

        let mut reader = BufReader::new(client);
        let reply = match read_bounded_line(&mut reader, 4096, Duration::from_secs(2)).await {
            ReadLineOutcome::Line(l) => l,
            _ => panic!("expected reply line"),
        };
        assert_eq!(reply, r#"{"ok":true,"result":{"id":"n1"}}"#);
        srv.await.unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn bad_cn_and_wrong_mac_and_unsupported_version() {
        let dir = test_temp_dir("rejects");
        let (core, pending, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));

        // Unsupported version -> explicit error JSON.
        {
            let (mut client, server) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            write_line(&mut client, r#"{"v":2,"cn":"0123456789abcdef0123456789abcdef"}"#).await.unwrap();
            let mut reader = BufReader::new(client);
            let line = match read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await {
                ReadLineOutcome::Line(l) => l,
                _ => panic!("expected unsupported line"),
            };
            assert!(line.contains(r#""error":"unsupported""#));
            srv.await.unwrap();
        }

        // Bad cn (wrong length / uppercase) -> closes silently.
        {
            let (mut client, server) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            write_line(&mut client, r#"{"v":1,"cn":"not-32-hex"}"#).await.unwrap();
            let mut reader = BufReader::new(client);
            assert!(matches!(
                read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await,
                ReadLineOutcome::Eof
            ));
            srv.await.unwrap();
        }

        // Wrong MAC on line 3 -> closes silently, nothing enqueued.
        {
            let (mut client, server) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            let _sn = client_hello_and_proof(&mut client, &core.key).await.expect("valid proof");
            let bad_mac = "0".repeat(64);
            write_line(&mut client, &format!(r#"{bad_mac} {{"method":"notes.list","params":{{}}}}"#))
                .await
                .unwrap();
            let mut reader = BufReader::new(client);
            assert!(matches!(
                read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await,
                ReadLineOutcome::Eof
            ));
            srv.await.unwrap();
        }

        assert_eq!(pending.load(Ordering::SeqCst), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn line_cap_and_slow_sender() {
        let dir = test_temp_dir("caps");
        let cfg = Config {
            max_line_bytes: 128,
            client_line_timeout: Duration::from_millis(80),
            ..Config::default()
        };
        let (core, _, _) = make_test_core(&dir, cfg, Arc::new(AtomicBool::new(false)));

        // Over line cap on request -> too_large.
        {
            let (mut client, server) = tokio::io::duplex(8192);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            let sn = client_hello_and_proof(&mut client, &core.key).await.unwrap();
            let big = format!(r#"{{"method":"notes.create","params":{{"body":"{}"}}}}"#, "a".repeat(300));
            write_line(&mut client, &sign_request(&core.key, &sn, &big)).await.unwrap();
            let mut reader = BufReader::new(client);
            let line = match read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await {
                ReadLineOutcome::Line(l) => l,
                _ => panic!("expected too_large"),
            };
            assert!(line.contains(r#""code":"too_large""#));
            srv.await.unwrap();
        }

        // Unauthenticated line 1 (hello) stays capped at 4096 bytes even though MAX_LINE_BYTES is 16 MiB.
        assert_eq!(MAX_LINE_BYTES, 16 * 1024 * 1024);
        {
            let (mut client, server) = tokio::io::duplex(16384);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            let huge_hello = format!(r#"{{"v":1,"cn":"{}"}}"#, "a".repeat(5000));
            let _ = write_line(&mut client, &huge_hello).await;
            let mut reader = BufReader::new(client);
            let line = match read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await {
                ReadLineOutcome::Line(l) => l,
                _ => panic!("expected too_large for oversized hello"),
            };
            assert!(line.contains(r#""code":"too_large""#));
            srv.await.unwrap();
        }

        // Slow sender never finishes line 1 -> closed after client_line_timeout.
        {
            let (mut client, server) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), server));
            client.write_all(b"{\"v\":1").await.unwrap();
            let mut reader = BufReader::new(client);
            assert!(matches!(
                read_bounded_line(&mut reader, 4096, Duration::from_secs(1)).await,
                ReadLineOutcome::Eof
            ));
            srv.await.unwrap();
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn stop_closes_waiting_and_taken_and_drops_late_reply() {
        let dir = test_temp_dir("stop");
        let (core, _, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));

        // One taken request and one waiting request.
        let (mut c1, s1) = tokio::io::duplex(4096);
        let (mut c2, s2) = tokio::io::duplex(4096);
        let srv1 = tokio::spawn(handle_connection(core.clone(), s1));
        let srv2 = tokio::spawn(handle_connection(core.clone(), s2));

        let sn1 = client_hello_and_proof(&mut c1, &core.key).await.unwrap();
        write_line(&mut c1, &sign_request(&core.key, &sn1, r#"{"method":"notes.list","params":{}}"#))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(25)).await;
        let taken = core.take();
        assert_eq!(taken.len(), 1);

        let sn2 = client_hello_and_proof(&mut c2, &core.key).await.unwrap();
        write_line(&mut c2, &sign_request(&core.key, &sn2, r#"{"method":"notes.list","params":{}}"#))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(25)).await;

        // Stop drops both without line 4.
        core.stop();
        // Late reply for taken id is silently dropped.
        core.reply(&taken[0].id, r#"{"ok":true,"result":{}}"#.into());

        let mut r1 = BufReader::new(c1);
        let mut r2 = BufReader::new(c2);
        assert!(matches!(read_bounded_line(&mut r1, 4096, Duration::from_secs(1)).await, ReadLineOutcome::Eof));
        assert!(matches!(read_bounded_line(&mut r2, 4096, Duration::from_secs(1)).await, ReadLineOutcome::Eof));
        srv1.await.unwrap();
        srv2.await.unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn three_timeouts_stop_listener_and_gate_timeouts_do_not_count() {
        let dir = test_temp_dir("timeouts");
        let cfg = Config {
            reply_timeout: Duration::from_millis(60),
            max_consecutive_timeouts: 3,
            ..Config::default()
        };
        let gate_open = Arc::new(AtomicBool::new(true));
        let (core, _, stopped_hits) = make_test_core(&dir, cfg, gate_open.clone());

        // Timeout while storage prompt gate is open: does NOT count toward 3.
        for _ in 0..4 {
            let (mut c, s) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), s));
            let sn = client_hello_and_proof(&mut c, &core.key).await.unwrap();
            write_line(&mut c, &sign_request(&core.key, &sn, r#"{"method":"notes.list","params":{}}"#))
                .await
                .unwrap();
            let mut r = BufReader::new(c);
            let line = match read_bounded_line(&mut r, 4096, Duration::from_secs(1)).await {
                ReadLineOutcome::Line(l) => l,
                _ => panic!("expected timeout"),
            };
            assert!(line.contains(r#""code":"timeout""#));
            srv.await.unwrap();
        }
        assert!(!core.is_stopped());
        assert_eq!(stopped_hits.load(Ordering::SeqCst), 0);

        // Now close the gate: 3 consecutive timeouts stop the listener.
        gate_open.store(false, Ordering::SeqCst);
        for i in 0..3 {
            let (mut c, s) = tokio::io::duplex(4096);
            let srv = tokio::spawn(handle_connection(core.clone(), s));
            let sn = client_hello_and_proof(&mut c, &core.key).await.unwrap();
            write_line(&mut c, &sign_request(&core.key, &sn, r#"{"method":"notes.list","params":{}}"#))
                .await
                .unwrap();
            let mut r = BufReader::new(c);
            let line = match read_bounded_line(&mut r, 4096, Duration::from_secs(1)).await {
                ReadLineOutcome::Line(l) => l,
                _ => panic!("expected timeout"),
            };
            assert!(line.contains(r#""code":"timeout""#));
            srv.await.unwrap();
            if i < 2 {
                assert!(!core.is_stopped());
            }
        }
        assert!(core.is_stopped());
        assert_eq!(stopped_hits.load(Ordering::SeqCst), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn page_load_stop_applies_to_main_only() {
        let dir = test_temp_dir("pageload");
        let (core, _, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));
        *lock_active() = Some(core.clone());

        on_main_page_load_started("ninja");
        assert!(!core.is_stopped(), "ninja page load must not stop the bridge");
        on_main_page_load_started("about");
        assert!(!core.is_stopped(), "about page load must not stop the bridge");
        on_main_page_load_started("main");
        assert!(core.is_stopped(), "main page load must stop the bridge");

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn unix_socket_mode_peer_id_and_stale_probe() {
        use std::os::unix::fs::PermissionsExt;
        let dir = test_temp_dir("unix");
        let socket_path = dir.join(SOCKET_FILE);
        let pointer_path = dir.join("cli").join(POINTER_FILE);

        let key = random_bytes::<32>().unwrap();
        let listener = bind_unix_listener(&socket_path).unwrap();
        let mode = fs::metadata(&socket_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "socket must be mode 0600");
        write_pointer_file(&pointer_path, socket_path.to_str().unwrap(), &key).unwrap();
        let pf_mode = fs::metadata(&pointer_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(pf_mode, 0o600, "bridge.json must be mode 0600");

        let core = BridgeCore::new(
            key,
            socket_path.to_string_lossy().into_owned(),
            pointer_path.clone(),
            socket_path.clone(),
            Config::default(),
            Arc::new(|| {}),
            Arc::new(|| {}),
            Arc::new(|| false),
        );
        // Spawn a test accept loop (using tokio::spawn directly, no Tauri runtime needed).
        let loop_core = core.clone();
        let my_uid = unsafe { libc::geteuid() };
        let accept_task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = loop_core.stop_notify.notified() => break,
                    acc = listener.accept() => {
                        let Ok((stream, _)) = acc else { break };
                        assert_eq!(stream.peer_cred().unwrap().uid(), my_uid);
                        let c = loop_core.clone();
                        tokio::spawn(async move { handle_connection(c, stream).await });
                    }
                }
            }
        });

        // Probe while live -> already_running, pointer and socket preserved.
        let err = probe_and_clean_stale(&pointer_path, &socket_path).await.unwrap_err();
        assert_eq!(err, "already_running");
        assert!(pointer_path.exists());
        assert!(socket_path.exists());

        // Stop listener -> leave a fake stale pointer + dummy file -> probe removes both.
        core.stop();
        accept_task.await.unwrap();
        write_pointer_file(&pointer_path, socket_path.to_str().unwrap(), &key).unwrap();
        fs::write(&socket_path, b"stale").unwrap();
        probe_and_clean_stale(&pointer_path, &socket_path).await.unwrap();
        assert!(!pointer_path.exists());
        assert!(!socket_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
