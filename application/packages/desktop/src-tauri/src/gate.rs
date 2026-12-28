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
    #[cfg(test)]
    on_wait: Option<std::sync::mpsc::Sender<()>>,
}

static STATE: Mutex<State> = Mutex::new(State {
    prompt: false, dialogs: 0, opened: None,
    #[cfg(test)]
    on_wait: None,
});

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

#[cfg(any(target_os = "ios", test))]
pub(crate) fn lock_keyboard_can_focus(modal_presented: bool) -> bool {
    !is_open() && !modal_presented
}

// Android has one contextual activity result per origin. Keep both guards
// until the plugin answers, including rejection on activity destruction.
pub fn activity_dialog<T>(run: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _dialog = dialog();
    #[cfg(any(target_os = "android", test))]
    let _callback = {
        static CALLBACK: Mutex<()> = Mutex::new(());
        CALLBACK.try_lock().map_err(|_| "busy".to_owned())?
    };
    run()
}

/// Held while a dialog that hands typed text back to the page is open.
pub struct Dialog { opener: bool }

impl Drop for Dialog {
    fn drop(&mut self) {
        let mut s = state();
        if self.opener {
            s.opened = Some(Instant::now());
        }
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
        #[cfg(test)]
        if let Some(waiting) = s.on_wait.take() {
            waiting.send(()).unwrap();
        }
        s = CHANGED.wait(s).unwrap_or_else(PoisonError::into_inner);
    }
    s.dialogs += 1;
    Dialog { opener: false }
}

/// Held around a call that puts another app in front (the browser, from
/// `open_url`): it waits for an open prompt to close, and no prompt opens
/// during the call or for `OPENED_FOR` after it, so a browser asked for in
/// the same moment never comes up over the prompt. Blocks, as `dialog`.
pub fn opener() -> Dialog {
    let mut held = dialog();
    state().opened = Some(Instant::now());
    held.opener = true;
    held
}

// Keep the original IPC reply pending if a prompt wins. A shortcut must
// report the OS registration result, including a key taken by another app.
fn dispatch<I, T>(shortcut: bool, input: I, run: impl FnOnce(I) -> T) -> Result<T, I> {
    let _registration = shortcut.then(state);
    if is_open() { Err(input) } else { Ok(run(input)) }
}

/// The app's invoke handler, with every command that arrives while a prompt
/// is open held until it closes, then run on the main thread, where the
/// handler runs otherwise too. A command that opens a prompt is refused
/// instead (`busy`).
pub fn hold<R: Runtime>(handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let handler = Arc::new(handler);
    move |invoke: Invoke<R>| {
        let shortcut = invoke.message.command() == "set_ninja_shortcut";
        let invoke = match dispatch(shortcut, invoke, &*handler) {
            Ok(answer) => return answer,
            Err(waiting) => waiting,
        };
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
                return;
            }
            let shortcut = invoke.message.command() == "set_ninja_shortcut";
            if let Err(waiting) = dispatch(shortcut, invoke, &*handler) {
                release(handler, waiting);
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

    // The two lifecycle tests share the process-wide prompt.
    static GATE_TEST: Mutex<()> = Mutex::new(());

    #[test]
    fn android_activity_retries() {
        use std::sync::mpsc::channel;
        use tauri::async_runtime::block_on;

        #[derive(Clone, Copy, Debug)]
        enum Action { Pick, Permissions }
        fn launch(action: Action, plugin: impl FnOnce() -> Result<(), String> + Send + 'static) -> Result<(), String> {
            match action {
                Action::Pick => block_on(crate::backup_dest::pick_folder(move || {
                    plugin()?;
                    Ok(None)
                })).map(|_| ()),
                Action::Permissions => block_on(crate::health_sync::launch_permissions(vec!["steps".into()], true, move |metrics, history| {
                    assert_eq!(metrics, ["steps"]);
                    assert!(history);
                    plugin()?;
                    Ok(serde_json::from_str(r#"{"available":true,"platform":"android"}"#).unwrap())
                })).map(|_| ()),
            }
        }
        let _exclusive = GATE_TEST.lock().unwrap();
        let actions = [Action::Pick, Action::Permissions];
        let timeout = Duration::from_secs(5);
        for action in actions {
            let prompt = open().unwrap();
            let (waiting, blocked) = channel();
            state().on_wait = Some(waiting);
            let (destroy, destroyed) = channel();
            let (ready, started) = channel();
            let call = std::thread::spawn(move || launch(action, move || {
                assert!(!is_open());
                ready.send(()).unwrap();
                destroyed.recv_timeout(timeout).unwrap()
            }));
            blocked.recv_timeout(timeout).expect("must wait behind the prompt");
            assert!(started.try_recv().is_err());
            drop(prompt);
            started.recv_timeout(timeout).unwrap();
            assert!(open().is_none());
            for other in actions {
                assert_eq!(launch(other, || panic!("second launch")), Err("busy".into()));
            }
            // Tauri rejects the pending call when its originating activity is destroyed.
            destroy.send(Err("io".into())).unwrap();
            assert_eq!(call.join().unwrap(), Err("io".into()), "{action:?}");
            assert!(open().is_some());
            for retry in actions {
                let (ran, result) = channel();
                assert_eq!(launch(retry, move || {
                    assert!(open().is_none());
                    ran.send(()).unwrap();
                    Ok(())
                }), Ok(()));
                result.try_recv().expect("retry reached the plugin");
            }
        }
    }

    #[test]
    fn one_prompt_at_a_time_and_never_beside_a_dialog() {
        let _exclusive = GATE_TEST.lock().unwrap();
        let first = open().expect("the first prompt opens");
        let register = |key| {
            assert!(STATE.try_lock().is_err());
            if key == 7 { Err("taken") } else { Ok(()) }
        };
        let pending = dispatch(true, 7, register).unwrap_err();
        assert!(is_open());
        assert!(!lock_keyboard_can_focus(false));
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
        assert_eq!(dispatch(true, pending, register), Ok(Err("taken")));
        assert_eq!(dispatch(true, 8, register), Ok(Ok(())));
        assert!(!is_open());
        assert!(lock_keyboard_can_focus(false));
        assert!(!lock_keyboard_can_focus(true));
        assert!(!waiting.join().unwrap(), "it showed only once the prompt had closed");
        // A prompt asked for while such a dialog is open does not open.
        let held = dialog();
        assert!(open().is_none(), "no prompt beside a dialog that hands text back");
        drop(held);
        let again = open();
        assert!(again.is_some());
        drop(again);
        // The browser put in front: no prompt for a moment after, then one again.
        let launch = opener();
        state().opened = Some(Instant::now() - OPENED_FOR);
        assert!(open().is_none());
        drop(launch);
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

    #[test]
    fn ios_prompt_detaches_the_lock_field_before_presentation() {
        let ios = body(include_str!("own_storage/prompt/ios.rs"), "present");
        let hide = ios.find("lock_keyboard::hide(").expect("detach on the UI thread");
        assert!(hide < ios.find("presentViewController:").expect("present the alert"));
        let keyboard = include_str!("lock_keyboard.rs");
        for name in ["show", "retry_focus", "dispatch", "should_change_characters", "delete_backward", "should_return"] {
            assert!(body(keyboard, name).contains("crate::gate::is_open()"), "{name}");
        }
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

    #[test]
    fn both_android_result_calls_belong_to_the_originating_webview() {
        for (plugin, command) in [
            (include_str!("../plugins/backup-folder/src/lib.rs"), "pick"),
            (include_str!("../plugins/health-sync/src/lib.rs"), "request_permissions"),
        ] {
            let method = body(plugin, command).split("\n    }").next().unwrap();
            assert!(method.contains("run_mobile_plugin_with_webview"), "{command} needs activity teardown");
        }
    }

    // The guards live in the commands, which need a running app; this keeps
    // each one from being dropped by a later edit unnoticed.
    #[test]
    fn every_dialog_that_hands_text_back_and_the_opener_take_the_gate() {
        let shell = include_str!("shell_gate.rs");
        let commands = include_str!("shell_commands.rs");
        let assoc = include_str!("file_assoc.rs");
        let biometric = include_str!("biometric_commands.rs");
        let backup = include_str!("backup_dest.rs");
        let fill = include_str!("fill_copy.rs");
        for (source, name, guard) in [
            (fill, "fill_open_os_settings", "crate::gate::opener()"),
            (fill, "fill_cxp_export", "crate::gate::dialog()"),
            (fill, "fill_cxp_export", "crate::gate::opener()"),
            (fill, "fill_cxp_import", "crate::gate::dialog()"),
            (fill, "fill_cxp_import", "crate::gate::opener()"),
            (shell, "save_dialog", "crate::gate::dialog()"),
            (shell, "open_dialog", "crate::gate::dialog()"),
            (backup, "backup_dest_pick", "pick_folder("),
            (backup, "pick_folder", "crate::gate::activity_dialog("),
            (backup, "backup_dest_reveal", "crate::gate::opener()"),
            (include_str!("plugin_files.rs"), "plugin_files_reveal", "crate::gate::opener()"),
            (commands, "markdown_assoc_open_os_settings", "crate::gate::opener()"),
            (commands, "markdown_assoc_claim", "blocking("),
            (commands, "text_assoc_claim", "blocking("),
            (assoc.split_once("mod apple {").unwrap().1, "claim", "crate::gate::opener()"),
            (assoc.split_once("mod linux {").unwrap().1, "claim", "crate::gate::dialog()"),
            (biometric, "biometric_authenticate", "crate::gate::dialog()"),
            (biometric, "biometric_key_create", "crate::gate::dialog()"),
            (biometric, "biometric_key_open", "crate::gate::dialog()"),
            (include_str!("device_key_linux.rs"), "run_prompt", "crate::gate::dialog()"),
            (include_str!("health_sync.rs"), "health_sync_request_permissions", "launch_permissions("),
            (include_str!("health_sync.rs"), "launch_permissions", "crate::gate::activity_dialog("),
            (include_str!("health_sync.rs"), "health_sync_open_settings", "crate::gate::opener()"),
            (shell, "open_url", "crate::gate::opener()"),
            (shell, "reveal_item_in_dir", "crate::gate::opener()"),
            (shell, "start_auth_session", "crate::gate::opener()"),
        ] {
            assert!(body(source, name).contains(guard), "{name} must hold {guard}");
        }
        // A held command looks again before it runs.
        assert!(body(include_str!("gate.rs"), "release").contains("if is_open()"));
        // The prompts of adopt and ask_secret record a cancel before the gate goes, and drop it before the check.
        let commands = OWN_STORAGE_COMMANDS;
        for (name, answer) in [("own_storage_adopt", "flow.adopt("), ("own_storage_ask_secret", "flow.secret_reply(")] {
            let b = body(commands, name);
            let (cancel, drop_at, check_at) = (b.find("flow.cancelled").unwrap(), b.find("drop(prompt)").unwrap(), b.find("check(&app").unwrap());
            let (apply, release) = (b.find(answer).unwrap(), b.rfind("drop(prompt)").unwrap());
            assert!(cancel < drop_at && drop_at < apply && apply < release && release < check_at, "{name}");
            assert!(b.contains("flow.answer("));
        }
        let watch = body(commands, "ask_to_go_on");
        assert!(watch.find("flow.restore_continue").unwrap() < watch.find("drop(prompt)").unwrap());
        for name in ["own_storage_begin", "own_storage_restore_begin"] {
            assert!(body(commands, name).contains("flow.answer("));
        }
    }
}
