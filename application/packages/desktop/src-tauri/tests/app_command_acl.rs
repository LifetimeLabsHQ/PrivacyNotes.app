//! The app's own commands answer only the windows a capability names
//! (beta issue 167). build.rs declares them in an app manifest; without it
//! Tauri asked the access list for plugin commands only, and the Ninja and
//! About windows could call `install_cli`, `set_autostart` and the rest.
//!
//! This runs the real access list (the capabilities compiled into the
//! context) on the mock runtime, with stand-in commands of the same names,
//! so it decides exactly what the app decides for a call from each window.
//! Which commands each window's web code calls is
#![cfg(not(any(target_os = "android", target_os = "ios")))]

use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn ninja_dismiss() {}
#[tauri::command]
fn ninja_message() {}
#[tauri::command]
fn apply_file_window() {}
#[tauri::command]
fn set_main_fullscreen() {}
#[tauri::command]
fn print_html() {}
#[tauri::command]
fn install_cli() {}
#[tauri::command]
fn set_autostart() {}
/// Answers how many deny entries the capability hands the command, which
/// proves the grant's deny list reaches it (opened_file.rs reads it).
#[tauri::command]
fn read_opened_file(deny: tauri::ipc::CommandScope<serde_json::Value>) -> usize {
    deny.denies().len()
}
/// The same, for the picture grant of a file opened on its own (file_pictures.rs).
#[tauri::command]
fn grant_file_picture(deny: tauri::ipc::CommandScope<serde_json::Value>) -> usize {
    deny.denies().len()
}
#[tauri::command]
fn same_markdown_file(deny: tauri::ipc::CommandScope<serde_json::Value>) -> usize {
    deny.denies().len()
}
#[tauri::command]
fn replace_markdown_file(deny: tauri::ipc::CommandScope<serde_json::Value>) -> usize {
    deny.denies().len()
}
/// The same, for trashing a Markdown folder file into `.trash/` (markdown_trash.rs).
#[tauri::command]
fn trash_markdown_file(deny: tauri::ipc::CommandScope<serde_json::Value>) -> usize {
    deny.denies().len()
}
#[tauri::command]
fn health_sync_status() {}
#[tauri::command]
fn health_sync_request_permissions() {}
#[tauri::command]
fn health_sync_read_days() {}
#[tauri::command]
fn health_sync_open_settings() {}
#[tauri::command]
fn bridge_start() {}
#[tauri::command]
fn bridge_stop() {}
#[tauri::command]
fn bridge_take() {}
#[tauri::command]
fn bridge_reply() {}

fn call_from(
    window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    cmd: &str,
    url: &str,
) -> bool {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: url.parse().unwrap(),
            body: tauri::ipc::InvokeBody::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .is_ok()
}

fn call(window: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str) -> bool {
    answer(window, cmd).is_ok()
}

fn answer(
    window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    cmd: &str,
) -> Result<tauri::ipc::InvokeResponseBody, serde_json::Value> {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
}

fn test_context() -> tauri::Context<tauri::test::MockRuntime> {
    tauri::generate_context!()
}

#[test]
fn each_window_reaches_only_its_own_commands() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            ninja_dismiss,
            ninja_message,
            apply_file_window,
            set_main_fullscreen,
            print_html,
            install_cli,
            set_autostart,
            read_opened_file,
            grant_file_picture,
            same_markdown_file,
            replace_markdown_file,
            trash_markdown_file,
            health_sync_status,
            health_sync_request_permissions,
            health_sync_read_days,
            health_sync_open_settings,
            bridge_start,
            bridge_stop,
            bridge_take,
            bridge_reply,
        ])
        .build(test_context())
        .unwrap();
    let window = |label: &str| WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into())).build().unwrap();
    let main = window("main");
    let ninja = window("ninja");
    let about = window("about");

    for command in ["apply_file_window", "set_main_fullscreen", "print_html"] {
        assert!(call(&main, command));
        assert!(!call(&ninja, command));
        assert!(!call(&about, command));
    }
    assert!(call(&main, "install_cli"));
    assert!(call(&main, "set_autostart"));
    assert!(call(&main, "ninja_dismiss"));
    assert!(call(&main, "ninja_message"));
    assert!(call(&main, "health_sync_status"));
    assert!(call(&main, "health_sync_request_permissions"));
    assert!(call(&main, "health_sync_read_days"));
    assert!(call(&main, "health_sync_open_settings"));
    assert!(call(&main, "bridge_start"));
    assert!(call(&main, "bridge_stop"));
    assert!(call(&main, "bridge_take"));
    assert!(call(&main, "bridge_reply"));
    let denies: usize = answer(&main, "read_opened_file").unwrap().deserialize().unwrap();
    assert!(denies > 0, "the deny list reaches read_opened_file");
    let denies: usize = answer(&main, "grant_file_picture").unwrap().deserialize().unwrap();
    assert!(denies > 0, "the deny list reaches grant_file_picture");
    let denies: usize = answer(&main, "same_markdown_file").unwrap().deserialize().unwrap();
    assert!(denies > 0, "the deny list reaches same_markdown_file");
    let denies: usize = answer(&main, "replace_markdown_file").unwrap().deserialize().unwrap();
    assert!(denies > 0, "the deny list reaches replace_markdown_file");
    let denies: usize = answer(&main, "trash_markdown_file").unwrap().deserialize().unwrap();
    assert!(denies > 0, "the deny list reaches trash_markdown_file");

    assert!(call(&ninja, "ninja_dismiss"));
    assert!(call(&ninja, "ninja_message"));
    assert!(!call(&ninja, "install_cli"));
    assert!(!call(&ninja, "set_autostart"));
    assert!(!call(&ninja, "read_opened_file"));
    assert!(!call(&ninja, "grant_file_picture"));
    assert!(!call(&ninja, "same_markdown_file"));
    assert!(!call(&ninja, "replace_markdown_file"));
    assert!(!call(&ninja, "trash_markdown_file"));
    assert!(!call(&ninja, "health_sync_status"));
    assert!(!call(&ninja, "health_sync_request_permissions"));
    assert!(!call(&ninja, "health_sync_read_days"));
    assert!(!call(&ninja, "health_sync_open_settings"));
    assert!(!call(&ninja, "bridge_start"));
    assert!(!call(&ninja, "bridge_stop"));
    assert!(!call(&ninja, "bridge_take"));
    assert!(!call(&ninja, "bridge_reply"));

    // The About window is macOS only, but its label holds no app command on
    // any target.
    assert!(!call(&about, "ninja_dismiss"));
    assert!(!call(&about, "ninja_message"));
    assert!(!call(&about, "install_cli"));
    assert!(!call(&about, "read_opened_file"));
    assert!(!call(&about, "grant_file_picture"));
    assert!(!call(&about, "same_markdown_file"));
    assert!(!call(&about, "replace_markdown_file"));
    assert!(!call(&about, "trash_markdown_file"));
    assert!(!call(&about, "health_sync_status"));
    assert!(!call(&about, "health_sync_request_permissions"));
    assert!(!call(&about, "health_sync_read_days"));
    assert!(!call(&about, "health_sync_open_settings"));
    assert!(!call(&about, "bridge_start"));
    assert!(!call(&about, "bridge_stop"));
    assert!(!call(&about, "bridge_take"));
    assert!(!call(&about, "bridge_reply"));
}

#[test]
fn remote_origin_reaches_no_app_command() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![install_cli, read_opened_file])
        .build(test_context())
        .unwrap();
    let main = WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
        .build()
        .unwrap();
    assert!(!call_from(&main, "install_cli", "https://example.com/"));
    assert!(!call_from(&main, "read_opened_file", "https://example.com/"));
}
