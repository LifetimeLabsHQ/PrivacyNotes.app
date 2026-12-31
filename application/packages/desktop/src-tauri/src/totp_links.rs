//! The plugin keeps its last URL across webview reloads. Only this module
//! may read it. An OS event, not a repeated read, arms another delivery.
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Url};
use tauri_plugin_deep_link::DeepLinkExt;

const TTL: Duration = Duration::from_secs(5 * 60);
static LINKS: Mutex<Links> = Mutex::new(Links { launch: None, pending: None, signed_out: false, shortcut: None, opened_at: 0, delivery: 0 });

fn state() -> std::sync::MutexGuard<'static, Links> {
    LINKS.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

struct Links {
    launch: Option<Instant>,
    pending: Option<(Instant, Url)>,
    signed_out: bool,
    shortcut: Option<[u8; 32]>,
    opened_at: u64,
    delivery: u32,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn totp(url: &Url) -> bool {
    matches!(url.scheme(), "otpauth" | "otpauth-migration")
}

fn shortcut(url: &Url) -> bool {
    match url.scheme() {
        "privacynotes" => matches!(url.host_str(), Some("note" | "join")),
        "https" | "http" => matches!(url.path().trim_end_matches('/'), "/note" | "/join"),
        _ => false,
    }
}

impl Links {
    // The plugin offers no reset. Retire its last shortcut across webview
    // reloads without retaining another copy of the address.
    fn consume_shortcut(&mut self, url: &Url, delivery: u32) {
        if delivery == self.delivery && shortcut(url) {
            self.shortcut = Some(Sha256::digest(url.as_str().as_bytes()).into());
        }
    }

    fn discard_shortcut(&mut self, urls: &[Url], cutoff: u64) {
        if self.opened_at > cutoff { return; }
        if let Some(url) = urls.iter().find(|url| shortcut(url)) {
            self.consume_shortcut(url, self.delivery);
        }
    }

    fn ordinary(&self, mut urls: Vec<Url>) -> Vec<Url> {
        urls.retain(|url| !totp(url) && (!shortcut(url)
            || self.shortcut != Some(Sha256::digest(url.as_str().as_bytes()).into())));
        urls
    }

    fn clear(&mut self, signed_out: bool) {
        self.launch = None;
        self.pending = None;
        self.signed_out |= signed_out;
    }

    fn opened(&mut self, now: Instant, urls: Vec<Url>) {
        if urls.iter().any(shortcut) {
            self.shortcut = None;
            self.opened_at = now_ms();
            self.delivery = self.delivery.wrapping_add(1);
        }
        self.receive_totp(now, urls);
    }

    fn receive_totp(&mut self, now: Instant, urls: Vec<Url>) {
        if let Some(url) = urls.into_iter().find(totp) {
            self.launch = None;
            if !self.signed_out { self.pending = Some((now, url)); }
        }
    }

    fn take(&mut self, now: Instant, current: Vec<Url>) -> Option<Url> {
        if self.signed_out { return None; }
        if let Some(started) = self.launch.take() {
            self.receive_totp(started, current);
        }
        self.pending.take().filter(|(at, _)| now.duration_since(*at) < TTL).map(|(_, url)| url)
    }
}

pub fn listen(handle: &tauri::AppHandle) {
    {
        let mut links = state();
        links.launch = Some(Instant::now());
        links.opened_at = now_ms();
    }
    let main = handle.clone();
    handle.deep_link().on_open_url(move |event| {
        let mut links = state();
        let urls = event.urls();
        let has_totp = urls.iter().any(totp);
        let shortcuts: Vec<_> = urls.iter().filter(|url| shortcut(url)).cloned().collect();
        links.opened(Instant::now(), urls);
        let delivery = links.delivery;
        let expires = has_totp && links.pending.is_some();
        drop(links);
        // The plugin event carries no identity. A second open of the same URL
        // must survive the first one's late acknowledgment (tests below).
        if !shortcuts.is_empty() {
            let _ = main.emit_to("main", "pn-shortcut-open", Reply::Delivery { delivery, urls: shortcuts });
        }
        if expires {
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(TTL).await;
                let mut links = state();
                if links.pending.as_ref().is_some_and(|(at, _)| at.elapsed() >= TTL) {
                    links.pending = None;
                }
            });
        }
    });
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action { Current, Activate, Take, Lock, SignedOut, ConsumeShortcut { url: Url, delivery: u32 }, DiscardShortcut(u64) }

#[derive(Clone, serde::Serialize)]
#[serde(untagged)]
pub enum Reply {
    Ordinary(Vec<Url>),
    Delivery { delivery: u32, urls: Vec<Url> },
}

#[tauri::command]
pub async fn take_deep_links(app: tauri::AppHandle, action: Action) -> Result<Reply, ()> {
    match action {
        Action::Lock | Action::SignedOut => {
            state().clear(matches!(action, Action::SignedOut));
            Ok(Reply::Ordinary(Vec::new()))
        }
        Action::ConsumeShortcut { url, delivery } => {
            state().consume_shortcut(&url, delivery);
            Ok(Reply::Ordinary(Vec::new()))
        }
        Action::Current | Action::DiscardShortcut(_) => {
            // A newer OS open may arrive while the plugin answers.
            let delivery = state().delivery;
            let urls = app.deep_link().get_current().map_err(|_| ())?.unwrap_or_default();
            let mut links = state();
            if let Action::DiscardShortcut(cutoff) = action {
                if links.delivery == delivery { links.discard_shortcut(&urls, cutoff); }
                return Ok(Reply::Ordinary(Vec::new()));
            }
            let mut urls = links.ordinary(urls);
            if links.delivery != delivery { urls.retain(|url| !shortcut(url)); }
            Ok(Reply::Delivery { delivery, urls })
        }
        Action::Activate | Action::Take => {
            if matches!(action, Action::Activate) { state().signed_out = false; }
            // Never hold the delivery lock while calling into the Android plugin.
            let launch = state().launch.is_some();
            let urls = if launch { app.deep_link().get_current().map_err(|_| ())?.unwrap_or_default() } else { Vec::new() };
            use std::sync::atomic::{AtomicU32, Ordering};
            static NEXT: AtomicU32 = AtomicU32::new(1);
            let urls = state().take(Instant::now(), urls).into_iter().collect();
            Ok(Reply::Delivery { delivery: NEXT.fetch_add(1, Ordering::Relaxed), urls })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_acknowledgment_cannot_consume_an_identical_reopen() {
        let now = Instant::now();
        let note = Url::parse("privacynotes://note/sample").unwrap();
        let current = || vec![note.clone()];
        let mut links = Links { launch: None, pending: None, signed_out: false, shortcut: None, opened_at: 0, delivery: 0 };
        links.opened(now, current());
        let delivery = links.delivery;
        let acknowledge = |state: &mut Links| state.consume_shortcut(&note, delivery);
        links.clear(true);
        links.opened(now, current());
        acknowledge(&mut links);
        assert_eq!(links.ordinary(current()), current());
        links.consume_shortcut(&note, links.delivery);
        assert!(links.ordinary(current()).is_empty());
    }

    #[test]
    fn consumed_shortcuts_do_not_reappear_in_current() {
        let note = Url::parse("privacynotes://note/sample").unwrap();
        let next = Url::parse("https://use.privacynotes.app/note#second").unwrap();
        let other = Url::parse("https://use.privacynotes.app/auth/callback").unwrap();
        let mut links = Links { launch: None, pending: None, signed_out: false, shortcut: None, opened_at: 0, delivery: 0 };
        let current = || vec![note.clone(), other.clone()];
        assert_eq!(links.ordinary(current()), current());
        links.consume_shortcut(&note, links.delivery);
        assert_eq!(links.ordinary(current()), vec![other.clone()]);
        links.clear(true);
        assert_eq!(links.ordinary(current()), vec![other.clone()]);
        assert_eq!(links.ordinary(vec![next.clone()]), vec![next.clone()]);
        links.discard_shortcut(&[other.clone(), next.clone()], now_ms());
        assert_eq!(links.ordinary(vec![next, other.clone()]), vec![other.clone()]);
        links.opened(Instant::now(), current());
        assert_eq!(links.ordinary(current()), current());
        assert!(shortcut(&Url::parse("https://use.privacynotes.app/join#join-space=1").unwrap()));
        assert!(shortcut(&Url::parse("https://use.privacynotes.app/join/#join-space=1").unwrap()));
        assert!(shortcut(&Url::parse("privacynotes://join#join-space=1").unwrap()));
        assert!(!shortcut(&Url::parse("https://use.privacynotes.app/auth/callback").unwrap()));
    }

    #[test]
    fn authenticator_launch_read_does_not_rearm_a_shortcut() {
        let now = Instant::now();
        let note = Url::parse("privacynotes://note/sample").unwrap();
        let current = || vec![note.clone(), Url::parse("otpauth://totp/Sample").unwrap()];
        let mut links = Links { launch: Some(now), pending: None, signed_out: false, shortcut: None, opened_at: 0, delivery: 0 };
        links.consume_shortcut(&note, links.delivery);
        assert!(links.take(now, current()).is_some());
        assert!(links.ordinary(current()).is_empty());
        links.clear(true);
        links.opened(now, current());
        assert!(links.take(now, current()).is_none());
        links.discard_shortcut(&current(), links.opened_at - 1);
        assert_eq!(links.ordinary(current()), vec![note]);
    }

    #[test]
    fn only_a_fresh_open_can_rearm_a_consumed_link() {
        let now = Instant::now();
        let sample = || vec![Url::parse("otpauth://totp/Sample").unwrap()];
        let mut links = Links { launch: Some(now), pending: None, signed_out: false, shortcut: None, opened_at: 0, delivery: 0 };
        assert!(links.take(now, sample()).is_some());
        assert!(links.take(now, sample()).is_none());
        links.opened(now, sample());
        let ordinary = || vec![Url::parse("privacynotes://shortcut").unwrap()];
        links.opened(now, ordinary());
        assert!(links.take(now, ordinary()).is_some());
        assert!(links.take(now, sample()).is_none());
        links.opened(now, sample());
        links.clear(true);
        links.opened(now, sample());
        assert!(links.take(now, sample()).is_none());
        assert!(links.signed_out);
        links.signed_out = false;
        links.opened(now, sample());
        links.clear(false);
        assert!(links.take(now, sample()).is_none());
        links.opened(now, sample());
        assert!(links.take(now + TTL, sample()).is_none());
        links.opened(now, sample());
        assert!(links.take(now, sample()).is_some());
    }
}
