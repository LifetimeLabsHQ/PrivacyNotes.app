//! While the native prompt for a storage secret is open, nothing a script can
//! read gets the keys (own-storage.md, PR 4, rule 13). This is the gate's
//! native half:
//!
//! - **One prompt at a time** (rule 15), and **never beside a dialog that hands
//!   typed text back to the page** (the Save and Open dialogs, the backup
//!   folder picker): a prompt does not open while such a dialog is up, and
//!   such a dialog waits for an open prompt to close before it shows
//!   (`dialog`). A dialog asked for in the same moment as the prompt is on one
//!   side of that line or the other, never both.
//! - **Every app command waits** while a prompt is open: `hold` wraps the
//!   app's invoke handler, and a command that arrives then runs on the main
//!   thread once the prompt has closed, after one more look in case another
//!   has opened since. That covers the commands that hand a path or text back
//!   to main or open another window (`backup_dest_pick`, `print_html`, the
//!   `*_reveal` commands, `markdown_assoc_open_os_settings`,
//!   `biometric_authenticate`, `set_ninja_shortcut`, `set_tray_mode`), the
//!   opener and dialog commands of `shell_gate.rs`, which stand in for the
//!   plugins' own grants, and the own storage commands themselves. The prompt
//!   flow needs none of them: the command that opened the prompt is already
//!   running.
//! - **The Ninja key is dropped** while the prompt is open, so a paste typed
//!   into the prompt never fires a key a script chose, and the box stays shut
//!   (`ninja::suspend`, desktop).
//!
//! Plugin commands never pass the app's invoke handler, so the plugins that
//! reach a place a typed text could land (the opener, the dialog's Save and
//! Open) have no grant for main any more; `shell_gate.rs` holds their
//! commands. The web view's own `prompt()`, its file pickers, a new window and
//! a clipboard read are closed where the web view is built (lib.rs).
//!

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::ipc::Invoke;
use tauri::{Manager, Runtime};

/// Read without a lock by `is_open`; written only with `STATE` held.
static OPEN: AtomicBool = AtomicBool::new(false);

struct State {
    prompt: bool,
    /// Dialogs that hand typed text back to the page, open now.
    dialogs: usize,
    /// When the app last put another app in front (the browser).
    opened: Option<Instant>,
}

static STATE: Mutex<State> = Mutex::new(State { prompt: false, dialogs: 0, opened: None });

/// How long after the app put another app in front no prompt opens: the
/// other app's window comes up a moment after the call returns.
const OPENED_FOR: Duration = Duration::from_secs(3);

/// The commands that open a prompt: refused, not held, while one is open, so
/// a script cannot line up prompts to follow the person's answer.
const PROMPT_COMMANDS: [&str; 4] = ["own_storage_begin", "own_storage_adopt", "own_storage_ask_secret", "own_storage_restore_begin"];

fn is_prompt_command(name: &str) -> bool {
    PROMPT_COMMANDS.contains(&name)
}
static CHANGED: Condvar = Condvar::new();

/// How often a held command looks whether the prompt has closed.
const POLL: Duration = Duration::from_millis(50);

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Held while a prompt is open; the flag clears when it drops, on every path.
pub struct Prompt {
    #[cfg(desktop)]
    app: Option<tauri::AppHandle>,
}

impl Drop for Prompt {
    fn drop(&mut self) {
        {
            let mut s = state();
            s.prompt = false;
            OPEN.store(false, Ordering::SeqCst);
        }
        CHANGED.notify_all();
        #[cfg(desktop)]
        if let Some(app) = self.app.take() {
            crate::ninja::resume(&app);
        }
    }
}

/// The flag for one prompt, or None while another prompt, or a dialog that
/// hands typed text back to the page, is open, and for a moment after the
/// app put another app in front.
pub fn open() -> Option<Prompt> {
    let mut s = state();
    if s.prompt || s.dialogs > 0 || s.opened.is_some_and(|t| t.elapsed() < OPENED_FOR) {
        return None;
    }
    s.prompt = true;
    OPEN.store(true, Ordering::SeqCst);
    Some(Prompt {
        #[cfg(desktop)]
        app: None,
    })
}

/// `open`, and on desktop the Ninja key dropped and its box shut until the prompt closes.
pub fn open_for(app: &tauri::AppHandle) -> Option<Prompt> {
    #[allow(unused_mut)]
    let mut prompt = open()?;
    #[cfg(desktop)]
    {
        crate::ninja::suspend(app);
        prompt.app = Some(app.clone());
    }
    #[cfg(not(desktop))]
    let _ = app;
    Some(prompt)
}

pub fn is_open() -> bool {
    OPEN.load(Ordering::SeqCst)
}

/// Held while a dialog that hands typed text back to the page is open.
pub struct Dialog(());

impl Drop for Dialog {
    fn drop(&mut self) {
        let mut s = state();
        s.dialogs = s.dialogs.saturating_sub(1);
        drop(s);
        CHANGED.notify_all();
    }
}

/// Wait until no prompt is open, then hold off every prompt until the guard
/// drops. Blocks: call it off the main thread and off the async workers, as
/// the dialogs themselves run.
pub fn dialog() -> Dialog {
    let mut s = state();
    while s.prompt {
        s = CHANGED.wait(s).unwrap_or_else(PoisonError::into_inner);
    }
    s.dialogs += 1;
    Dialog(())
}

/// Held around a call that puts another app in front (the browser, from
/// `open_url`): it waits for an open prompt to close, and no prompt opens
/// during the call or for `OPENED_FOR` after it, so a browser asked for in
/// the same moment never comes up over the prompt. Blocks, as `dialog`.
pub fn opener() -> Dialog {
    let held = dialog();
    state().opened = Some(Instant::now());
    held
}

/// The app's invoke handler, with every command that arrives while a prompt
/// is open held until it closes, then run on the main thread, where the
/// handler runs otherwise too. A command that opens a prompt is refused
/// instead (`busy`).
pub fn hold<R: Runtime>(handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let handler = Arc::new(handler);
    move |invoke: Invoke<R>| {
        if !is_open() {
            return handler(invoke);
        }
        if is_prompt_command(invoke.message.command()) {
            invoke.resolver.reject("busy");
            return true;
        }
        release(handler.clone(), invoke);
        true
    }
}

fn release<R: Runtime, H: Fn(Invoke<R>) -> bool + Send + Sync + 'static>(handler: Arc<H>, invoke: Invoke<R>) {
    tauri::async_runtime::spawn(async move {
        while is_open() {
            tokio::time::sleep(POLL).await;
        }
        let app = invoke.message.webview().app_handle().clone();
        let _ = app.run_on_main_thread(move || {
            // Another prompt may have opened since the last look: wait for it too.
            if is_open() {
                release(handler, invoke);
            } else {
                handler(invoke);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN_STORAGE_COMMANDS: &str = concat!(
        include_str!("own_storage/commands.rs"),
        "\n",
        include_str!("own_storage/commands/wire.rs"),
    );

    // One test, so nothing else in this binary moves the gate while it runs.
    #[test]
    fn one_prompt_at_a_time_and_never_beside_a_dialog() {
        let first = open().expect("the first prompt opens");
        assert!(is_open());
        assert!(open().is_none(), "a second one waits for the first");
        // A dialog asked for while the prompt is open waits for it to close.
        let waiting = std::thread::spawn(|| {
            let held = dialog();
            let prompt_was_open = is_open();
            drop(held);
            prompt_was_open
        });
        std::thread::sleep(Duration::from_millis(200));
        assert!(!waiting.is_finished(), "the dialog waits while the prompt is open");
        drop(first);
        assert!(!is_open());
        assert!(!waiting.join().unwrap(), "it showed only once the prompt had closed");
        // A prompt asked for while such a dialog is open does not open.
        let held = dialog();
        assert!(open().is_none(), "no prompt beside a dialog that hands text back");
        drop(held);
        let again = open();
        assert!(again.is_some());
        drop(again);
        // The browser put in front: no prompt for a moment after, then one again.
        drop(opener());
        assert!(open().is_none(), "no prompt right after the browser came up");
        state().opened = Some(Instant::now() - OPENED_FOR);
        assert!(open().is_some(), "the moment has passed");
        // The commands that open a prompt are refused while one is open, not held.
        assert!(is_prompt_command("own_storage_adopt") && is_prompt_command("own_storage_ask_secret") && is_prompt_command("own_storage_begin"));
        assert!(!is_prompt_command("own_storage_request") && !is_prompt_command("save_dialog"));
    }

    #[test]
    fn the_restores_window_is_refused_while_a_prompt_is_open() {
        assert!(is_prompt_command("own_storage_restore_begin"));
    }

    // A command added later that opens a prompt is refused too, not held: every
    // app command in the own storage commands that takes the gate is on the list.
    #[test]
    fn every_command_that_opens_a_prompt_is_refused_not_held() {
        let commands = OWN_STORAGE_COMMANDS;
        let mut seen = 0;
        for part in commands.split("#[tauri::command]").skip(1) {
            let name = part.split("fn ").nth(1).and_then(|rest| rest.split('(').next()).unwrap_or_default();
            if body(part, name).contains("gate::open_for(") {
                seen += 1;
                assert!(is_prompt_command(name), "{name} opens a prompt: it must be in PROMPT_COMMANDS");
            }
        }
        assert!(seen >= PROMPT_COMMANDS.len(), "the scan found the commands that open a prompt ({seen})");
    }

    /// The body of `fn name` in `source`, up to the next item at the top level.
    fn body<'a>(source: &'a str, name: &str) -> &'a str {
        let start = source.find(&format!("fn {name}(")).or_else(|| source.find(&format!("fn {name}<"))).unwrap_or_else(|| panic!("no fn {name}"));
        let rest = source.get(start..).unwrap_or_default();
        rest.get(..rest.find("\n}\n").unwrap_or(rest.len())).unwrap_or_default()
    }

    // Every app command reaches the page through the one handler of each
    // platform, so each handler must be the gate's: a command added later
    // waits while a prompt is open with no change here.
    #[test]
    fn every_app_command_goes_through_the_gate() {
        let lib = include_str!("lib.rs");
        let handlers = lib.matches(".invoke_handler(").count();
        assert_eq!(handlers, 2, "one handler for desktop, one for phones");
        assert_eq!(lib.matches(".invoke_handler(gate::hold(").count(), handlers, "each one through gate::hold");
    }

    // Windows (S1-1, measured on the VM): a full screen from the page activates
    // main and its web view takes the focus, which disabling main again does
    // not take back. The prompt's loop takes the activation and the focus back
    // after every message, and a timer and the loss of its activation make sure
    // a message comes. The window itself needs a desktop; this keeps each part
    // from being dropped by a later edit unnoticed.
    #[test]
    fn the_windows_prompt_takes_the_focus_back_from_main() {
        let prompt = include_str!("own_storage/prompt_win.rs");
        let hold = body(prompt, "hold");
        for part in ["EnableWindow(owner, false)", "front == owner", "SetForegroundWindow(hwnd)", "IsChild(hwnd, GetFocus())", "GetActiveWindow() == owner", "SetFocus(Some(target))"] {
            assert!(hold.contains(part), "hold must keep {part}");
        }
        let ask = body(prompt, "ask");
        let (looped, timer, killed) = (ask.find("GetMessageW").unwrap(), ask.find("SetTimer(Some(hwnd), HOLD_TIMER").unwrap(), ask.find("KillTimer(Some(hwnd), HOLD_TIMER").unwrap());
        assert!(timer < looped && looped < killed, "the timer runs for the whole loop");
        let after = ask.get(looped..killed).unwrap_or_default();
        assert!(after.contains("hold(hwnd, owner,"), "the loop calls hold after each message");
        let proc_ = body(prompt, "proc_");
        assert!(proc_.contains("WA_INACTIVE") && proc_.contains("PostMessageW(Some(hwnd), WM_TAKE_BACK"), "losing the activation wakes the loop");
        let woken = proc_.get(proc_.find("WM_TAKE_BACK | WM_TIMER =>").unwrap()..).unwrap_or_default();
        assert!(woken.get(..woken.find("LRESULT(0)").unwrap()).unwrap_or_default().contains("hold(hwnd, owner, target)"), "the timer holds main inside a nested loop too");
    }

    // Windows (S1-1): the takeback above comes after main took the input. While
    // the prompt is open a subclass on main stops it as it happens: main stays
    // disabled through a style rewrite, is not activated by a move, a resize or
    // a click, and an activation all the same gives no focus to main or its web
    // view. The subclass goes on from the main thread before the prompt shows
    // and comes off on every way out. The window needs a desktop; this keeps
    // each part from being dropped by a later edit unnoticed.
    #[test]
    fn the_windows_prompt_keeps_main_from_taking_input() {
        let prompt = include_str!("own_storage/prompt_win.rs");
        let main = body(prompt, "main_proc");
        for part in [
            "prompt == 0 || prompt == RESERVED",
            "style.styleNew |= WS_DISABLED.0",
            "pos.flags |= SWP_NOACTIVATE",
            "WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATEANDEAT",
            "WM_ENABLE if wparam.0 != 0",
            "WM_SETFOCUS | WM_KEYFIRST..=WM_KEYLAST",
            "WM_TAKE_BACK",
        ] {
            assert!(main.contains(part), "main_proc must keep {part}");
        }
        let activate = main.get(main.find("WM_ACTIVATE if").unwrap()..).unwrap_or_default();
        assert!(activate.get(..activate.find('}').unwrap()).unwrap_or_default().contains("return LRESULT(0)"), "an activation never reaches tao or wry");
        let install = body(prompt, "install");
        assert!(install.contains("HELD.compare_exchange(0, RESERVED") && install.contains("SetWindowSubclass(") && install.contains("Some(main_proc), MAIN_SUBCLASS"), "the subclass goes on");
        let drop_ = body(prompt, "drop");
        let at_drop = |part: &str| drop_.find(part).unwrap_or_else(|| panic!("drop must keep {part}"));
        assert!(at_drop("HELD.store(0") < at_drop("EnableWindow(self.owner, true)"), "main lets go before it is enabled again");
        assert!(at_drop("EnableWindow(self.owner, true)") < at_drop("DestroyWindow(prompt)"), "enabled before the prompt goes, so the focus goes back to main");
        assert!(at_drop("RemoveWindowSubclass(") < at_drop("if !IsWindowEnabled(main)"), "the subclass comes off, then a late WS_DISABLED is undone");
        let ask = body(prompt, "ask");
        let at = |part: &str| ask.find(part).unwrap_or_else(|| panic!("ask must keep {part}"));
        assert!(at("Guard::install(owner, on_main)?") < at("CreateWindowExW("), "on before this thread has a window");
        assert!(at("guard.arm(hwnd)") < at("EnableWindow(owner, false)"), "armed before main is disabled");
        assert!(at("drop(guard)") < at("SetForegroundWindow(owner)") && !ask.contains("EnableWindow(owner, true)"), "the guard enables main again, on every way out");
        assert!(include_str!("own_storage/prompt.rs").contains("app.run_on_main_thread(job).is_ok()"), "the subclass is put on from the main thread");
    }

    // The guards live in the commands, which need a running app; this keeps
    // each one from being dropped by a later edit unnoticed.
    #[test]
    fn every_dialog_that_hands_text_back_and_the_opener_take_the_gate() {
        let shell = include_str!("shell_gate.rs");
        let backup = include_str!("backup_dest.rs");
        for (source, name, guard) in [
            (shell, "save_dialog", "crate::gate::dialog()"),
            (shell, "open_dialog", "crate::gate::dialog()"),
            (backup, "backup_dest_pick", "crate::gate::dialog()"),
            (shell, "open_url", "crate::gate::opener()"),
        ] {
            assert!(body(source, name).contains(guard), "{name} must hold {guard}");
        }
        // A held command looks again before it runs.
        assert!(body(include_str!("gate.rs"), "release").contains("if is_open()"));
        // The prompts of adopt and ask_secret record a cancel before the gate goes, and drop it before the check.
        let commands = OWN_STORAGE_COMMANDS;
        for name in ["own_storage_adopt", "own_storage_ask_secret"] {
            let b = body(commands, name);
            let (cancel, drop_at, check_at) = (b.find("flow.cancelled").unwrap(), b.find("drop(prompt)").unwrap(), b.find("check(&app").unwrap());
            assert!(cancel < drop_at && drop_at < check_at, "{name}: cancel recorded, then the gate dropped, then the check");
        }
    }
}
