use std::io;
use std::sync::Arc;
use std::time::{Duration, Instant};

use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::oneshot;

use super::state::BridgeCore;
use super::PROTOCOL_VERSION;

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

pub(super) fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub(super) fn hex_decode(s: &str) -> Option<Vec<u8>> {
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

pub(super) fn is_lower_hex_32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub(super) fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    SystemRandom::new()
        .fill(&mut buf)
        .map_err(|_| "random_failed".to_owned())?;
    Ok(buf)
}

pub(super) fn hmac_tag(key: &[u8; 32], parts: &[&[u8]]) -> hmac::Tag {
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

pub(super) fn server_proof(key: &[u8; 32], cn: &str, sn: &str) -> String {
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

pub(super) enum ReadLineOutcome {
    Line(String),
    Eof,
    TooLarge,
    InvalidUtf8,
    Io,
    Timeout,
}

/// Read one `\n`-terminated UTF-8 line up to `max_bytes` within `timeout`.
/// Stops immediately past `max_bytes` so a hostile client cannot exhaust RAM.
pub(super) async fn read_bounded_line<R: AsyncRead + Unpin>(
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

pub(super) async fn write_line<W: AsyncWrite + Unpin>(writer: &mut W, line: &str) -> io::Result<()> {
    writer.write_all(line.as_bytes()).await?;
    writer.write_all(b"\n").await?;
    writer.flush().await
}

/// Handle one accepted connection per protocol 4.3.
pub(super) async fn handle_connection<S: AsyncRead + AsyncWrite + Unpin>(core: Arc<BridgeCore>, stream: S) {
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
pub(super) async fn probe_stream<S: AsyncRead + AsyncWrite + Unpin>(stream: S, key: &[u8; 32]) -> bool {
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
