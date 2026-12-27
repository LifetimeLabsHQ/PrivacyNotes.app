#![cfg(test)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

use super::pointer::{probe_and_clean_stale, write_pointer_file};
use super::protocol::{
    handle_connection, hex_encode, hmac_tag, random_bytes, read_bounded_line, server_proof,
    write_line, ReadLineOutcome,
};
use super::state::{BridgeCore, Config};
#[cfg(unix)]
use super::{bind_unix_listener, SOCKET_FILE};
use super::{lock_active, on_main_page_load_started, MAX_LINE_BYTES, POINTER_FILE};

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
        Arc::new(move |_| {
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

static ACTIVE_TEST: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn page_load_stop_applies_to_main_only() {
    let _exclusive = ACTIVE_TEST.lock().unwrap();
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

#[cfg(windows)]
#[tokio::test]
async fn preserve_windows_listeners_until_exit() {
    use super::win_pipe::{create_instance, legacy_instance};

    for legacy in [false, true] {
        let dir = test_temp_dir("pipe");
        let file = dir.join("cli").join(POINTER_FILE);
        let name = format!(r"\\.\pipe\app.privacynotes.bridge.{}", hex_encode(&random_bytes::<16>().unwrap()));
        let server = if legacy { legacy_instance(&name) } else { create_instance(&name, true) }.unwrap();
        let (core, _, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));
        write_pointer_file(&file, &name, &core.key).unwrap();
        let original = fs::read(&file).unwrap();
        let handler = tokio::spawn(async move {
            server.connect().await.unwrap();
            handle_connection(core, server).await;
        });

        let result = probe_and_clean_stale(&file).await;
        handler.await.unwrap();
        assert_eq!(result.unwrap_err(), "already_running", "legacy={legacy}");
        assert_eq!(fs::read(&file).unwrap(), original);

        probe_and_clean_stale(&file).await.unwrap();
        assert!(!file.exists());
        fs::remove_dir_all(dir).unwrap();
    }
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
        Arc::new(|_| {}),
        Arc::new(|| false),
    );
    // Spawn a test accept loop (using tokio::spawn directly, no Tauri runtime needed).
    let loop_core = core.clone();
    // SAFETY: libc::geteuid takes no pointers, cannot fail, and is thread-safe.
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

#[test]
fn a_previous_listener_cannot_answer_a_new_request() {
    let make = || make_test_core(Path::new("synthetic"), Config::default(), Arc::new(AtomicBool::new(false))).0;
    let request = |core: &BridgeCore| core.enqueue("notes.read".into(), serde_json::Value::Null, None).unwrap();
    let old = make();
    let (old_id, _) = request(&old);
    old.take();
    let current = make();
    let (id, mut rx) = request(&current);
    current.take();
    current.reply(&old_id, "previous".into());
    assert_eq!(rx.try_recv(), Err(tokio::sync::oneshot::error::TryRecvError::Empty));
    current.reply(&id, "current".into());
    assert_eq!(rx.try_recv().unwrap(), "current");
}

#[test]
fn delayed_auto_stop_cannot_clear_another_stopped_generation() {
    let dir = std::env::temp_dir().join(format!("pn-stop-{}", hex_encode(&random_bytes::<8>().unwrap())));
    fs::create_dir_all(dir.join("cli")).unwrap();
    let pointer = dir.join("cli").join(POINTER_FILE);
    fs::write(&pointer, b"first").unwrap();
    let make = || make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false))).0;
    let old = make();
    let current = make();
    assert!(old.stop());
    assert!(!pointer.exists());
    fs::write(&pointer, b"next").unwrap();
    assert!(!old.stop());
    assert_eq!(fs::read(&pointer).unwrap(), b"next");
    current.stop();
    fs::remove_dir_all(&dir).unwrap();
    let mut active = Some(current.clone());
    assert!(!super::clear_stopped(&mut active, &old));
    assert!(super::clear_stopped(&mut active, &current));
    assert!(active.is_none());
    assert!(!super::clear_stopped(&mut active, &current));
}

#[test]
fn replacement_waits_for_old_cleanup_before_reusing_paths() {
    use super::state::StopStep;
    use std::sync::mpsc::channel;
    use std::thread;

    let _exclusive = ACTIVE_TEST.lock().unwrap();
    let dir = std::env::temp_dir().join(format!("pn-reuse-{}", hex_encode(&random_bytes::<8>().unwrap())));
    fs::create_dir_all(dir.join("cli")).unwrap();
    let paths = [
        dir.join("cli").join(POINTER_FILE),
        #[cfg(unix)]
        dir.join(SOCKET_FILE),
    ];
    for path in &paths {
        fs::write(path, b"old").unwrap();
    }
    let (mut old, _, _) = make_test_core(&dir, Config::default(), Arc::new(AtomicBool::new(false)));
    let (events, observed) = channel();
    let (resume, paused) = channel();
    let paused = std::sync::Mutex::new(paused);
    let timeout = Duration::from_secs(5);
    Arc::get_mut(&mut old).unwrap().stop_probe = Some(Box::new(move |step| {
        let pause = step == StopStep::BeforeUnlink;
        events.send(step).unwrap();
        if pause {
            paused.lock().unwrap().recv_timeout(timeout).unwrap();
        }
    }));
    *lock_active() = Some(old.clone());
    let cleanup = thread::spawn(move || old.stop());
    let next = || observed.recv_timeout(timeout).unwrap();
    assert_eq!(next(), StopStep::BeforeUnlink);
    thread::scope(|scope| {
        let replacement = scope.spawn(|| {
            super::stop_generation();
            for path in &paths {
                assert!(!path.exists());
                fs::write(path, b"new").unwrap();
            }
        });
        assert_eq!(next(), StopStep::Waiting);
        assert!(super::ACTIVE.try_lock().is_err());
        for path in &paths {
            assert_eq!(fs::read(path).unwrap(), b"old");
        }
        resume.send(()).unwrap();
        assert!(cleanup.join().unwrap());
        replacement.join().unwrap();
    });
    for path in &paths {
        assert_eq!(fs::read(path).unwrap(), b"new");
    }
    fs::remove_dir_all(dir).unwrap();
}
