use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::{oneshot, Notify, Semaphore};

use super::{
    CLIENT_LINE_TIMEOUT, MAX_CONNECTIONS, MAX_CONSECUTIVE_TIMEOUTS, MAX_LINE_BYTES, REPLY_TIMEOUT,
};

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

/// Configurable limits for unit tests (production uses the spec constants).
#[derive(Clone, Copy, Debug)]
pub(super) struct Config {
    pub(super) max_line_bytes: usize,
    pub(super) max_connections: usize,
    pub(super) client_line_timeout: Duration,
    pub(super) reply_timeout: Duration,
    pub(super) max_consecutive_timeouts: u32,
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
pub(super) struct BridgeCore {
    pub(super) key: [u8; 32],
    #[cfg_attr(unix, allow(dead_code))]
    pub(super) endpoint: String,
    pointer_path: PathBuf,
    #[cfg(unix)]
    socket_path: PathBuf,
    pub(super) cfg: Config,
    pub(super) sem: Arc<Semaphore>,
    pub(super) stop_notify: Arc<Notify>,
    stopped_flag: AtomicBool,
    state: Mutex<CoreState>,
    #[cfg(test)]
    pub(super) stop_probe: Option<Box<dyn Fn(StopStep) + Send + Sync>>,
    on_pending: Arc<dyn Fn() + Send + Sync>,
    pub(super) on_auto_stopped: Arc<dyn Fn(&BridgeCore) + Send + Sync>,
    pub(super) is_gate_open: Arc<dyn Fn() -> bool + Send + Sync>,
}

#[cfg(test)]
#[derive(Debug, PartialEq, Eq)]
pub(super) enum StopStep {
    BeforeUnlink,
    Waiting,
}

impl BridgeCore {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn new(
        key: [u8; 32],
        endpoint: String,
        pointer_path: PathBuf,
        #[cfg(unix)] socket_path: PathBuf,
        cfg: Config,
        on_pending: Arc<dyn Fn() + Send + Sync>,
        on_auto_stopped: Arc<dyn Fn(&BridgeCore) + Send + Sync>,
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
            #[cfg(test)]
            stop_probe: None,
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

    pub(super) fn is_stopped(&self) -> bool {
        self.stopped_flag.load(Ordering::SeqCst)
    }

    /// Stop this listener generation, drop all waiting and taken channels (which
    /// closes client connections without a line 4), and delete its pointer/socket.
    pub(super) fn stop(&self) -> bool {
        #[cfg(test)]
        if let Some(probe) = &self.stop_probe {
            if matches!(self.state.try_lock(), Err(std::sync::TryLockError::WouldBlock)) {
                probe(StopStep::Waiting);
            }
        }
        // A second stop must wait until the first one has finished unlinking.
        let mut s = self.lock_state();
        if s.stopped {
            return false;
        }
        self.stopped_flag.store(true, Ordering::SeqCst);
        s.stopped = true;
        s.waiting.clear();
        s.taken.clear();
        self.stop_notify.notify_waiters();
        #[cfg(test)]
        if let Some(probe) = &self.stop_probe {
            probe(StopStep::BeforeUnlink);
        }
        let _ = fs::remove_file(&self.pointer_path);
        #[cfg(unix)]
        let _ = fs::remove_file(&self.socket_path);
        true
    }

    pub(super) fn enqueue(&self, method: String, params: serde_json::Value, client: Option<String>) -> Option<(String, oneshot::Receiver<String>)> {
        let mut s = self.lock_state();
        if s.stopped {
            return None;
        }
        // A delayed host reply can outlive a listener. Keep IDs unique across restarts.
        static NEXT_ID: AtomicU64 = AtomicU64::new(1);
        let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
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

    pub(super) fn take(&self) -> Vec<BridgeRequestItem> {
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

    pub(super) fn reply(&self, id: &str, json: String) {
        let tx = {
            let mut s = self.lock_state();
            if s.stopped {
                return;
            }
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
    pub(super) fn record_timeout(&self, id: &str, gate_was_open: bool) -> bool {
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
                (self.on_auto_stopped)(self);
            }
            return true;
        }
        false
    }
}
