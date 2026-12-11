#![cfg_attr(not(test), deny(clippy::unwrap_used))]

/// Native biometric gate: Touch ID / Face ID on macOS + iOS, Windows Hello on
/// Windows, BiometricPrompt on Android. `native_biometric` is set by build.rs
/// for exactly those targets; Linux falls through to the WebAuthn path.
#[cfg(native_biometric)]
mod biometric;

/// The device key on Linux: the Secret Service (GNOME Keyring, KDE Wallet).
/// The other platforms keep theirs in `biometric`.
#[cfg(target_os = "linux")]
mod device_key_linux;

/// The AppImage's own color emoji font, so no emoji reaches the COLRv1 code
/// that crashes its WebKitGTK on a newer FreeType (GitHub #863).
#[cfg(target_os = "linux")]
mod emoji_font;

/// WebKitGTK spell checking on Linux using the user's locale languages and
/// host Hunspell dictionaries (GitHub #1015). Compiled under `#[cfg(test)]`
/// too so its pure language-resolution unit tests run on every OS.
#[cfg(any(target_os = "linux", test))]
mod spellcheck_linux;

/// Linux foreground handoff for external URL opens: Wayland `xdg_activation_v1`
/// tokens (including inside the AppImage's bundled GTK 3.24.33) and X11
/// `DESKTOP_STARTUP_ID` timestamps (GitHub #1027). Compiled under `#[cfg(test)]`
/// too so its pure unit tests run on every OS.
#[cfg(any(target_os = "linux", test))]
mod activation_linux;

/// Who the OS opens Markdown files with, and pointing it at us on the two
/// platforms that permit it. Desktop only: neither mobile OS has user-settable
/// file associations.
#[cfg(desktop)]
mod file_assoc;

/// Local CLI/MCP desktop bridge (GitHub #1035).
#[cfg(desktop)]
mod bridge;

/// Native print for the two platforms whose webview refuses to print itself:
/// macOS and iOS both render in WKWebView, which never implements JavaScript's
/// `window.print()`. Windows (WebView2) and Linux (WebKitGTK) do implement it
/// and keep using the frontend's own print path.
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod print;

/// The cover iOS photographs in place of the notes when the app leaves the
/// screen. Android does the same job with a window property of its own, set
/// from MainActivity.kt, so nothing here is compiled for it.
mod privacy_screen;

/// No previous, next and Done bar above the iOS keyboard: the note editor's
/// format bar sits there (GitHub #533).
#[cfg(target_os = "ios")]
mod keyboard_accessory;
/// Tap the iOS status bar to take the note or list to the top (GitHub #617).
#[cfg(target_os = "ios")]
mod status_bar_tap;
/// The iOS page stays put when the keyboard opens; only columns scroll (GitHub #767).
#[cfg(target_os = "ios")]
mod scroll_pin;
/// Raises the iOS software keyboard on the lock screen without a tap (GitHub #1103).
#[cfg(target_os = "ios")]
mod lock_keyboard;

/// The Windows title bar painted in the app's theme colors.
#[cfg(desktop)]
mod title_bar;
#[cfg(desktop)]
mod tray;
/// Alternative app icons (Settings > System, GitHub #977, #1154).
mod app_icon;
/// Ninja from any app: the global key and the small window it opens.
#[cfg(desktop)]
mod ninja;
/// Open at login: the sign-in entry and its `--autostart` start.
#[cfg(desktop)]
mod autostart;

/// Every window stays on the app's own pages (beta issue 85).
mod navigation;
/// A policy on every script the app serves, so its workers run under one.
mod script_csp;
/// Phone Health Sync (Apple Health / Health Connect): pure validators + mobile commands.
mod health_sync;

/// Links, text and files other apps shared into this one, waiting for the
/// unlocked app to take them. Compiled everywhere so its tests run on the
/// host; only the mobile builds expose its commands.
mod pasteboard;
use pasteboard::{pasteboard_copy_secret, pasteboard_pictures};
mod share_inbox;
#[cfg(mobile)]
use share_inbox::{
    share_catalog_set, share_inbox_clear, share_inbox_list, share_inbox_read, share_inbox_remove,
    share_limit_set,
};
/// AVIF pictures decoded for the Linux webview, which cannot (GitHub #687).
#[cfg(desktop)]
mod avif;
#[cfg(desktop)]
use avif::decode_avif;
/// The web clipper's download, on every native platform.
mod clip_fetch;
use clip_fetch::clip_fetch;
/// A person's own storage: the pin, the address check, the requests and the S3
/// signature, the native prompt for its secret and the device's store, all on
/// this side. Without the `own-storage` feature its commands are not
/// registered, so nothing of it runs.
#[cfg_attr(not(feature = "own-storage"), allow(dead_code))]
mod own_storage;
/// While the prompt for a storage secret is open, nothing a script can read
/// gets the keys: one flag, and every app command held until it closes.
mod gate;
/// The opener's and the dialog's commands for the main window, as app
/// commands the gate holds.
mod shell_gate;
/// Where automatic backups go: the folder the person picked, held on this
/// side, and the staged, checked write into it.
mod backup_dest;
/// Phone Autofill & Passkeys command surface and sealed outbox reader.
/// Compiled everywhere so its unit tests run on the host; mobile builds expose
/// its commands.
mod fill_copy;
/// Install for `privacynotes`, the command line tool (Settings > CLI).
#[cfg(desktop)]
mod cli_install;
#[cfg(desktop)]
use cli_install::{cli_status, install_cli};
/// The capped read of a file opened from outside the app (beta issue 168).
#[cfg(desktop)]
mod opened_file;
/// The pictures of a Markdown file opened without its folder.
#[cfg(desktop)]
mod file_pictures;
/// Moving a Markdown folder note into `<root>/.trash/` without widening the fs scope to dot-paths.
#[cfg(desktop)]
mod markdown_trash;
/// A forgotten Markdown folder leaves the persisted fs scope (beta #214 item 2).
#[cfg(desktop)]
mod folder_scope;
/// The asset protocol reads only what the fs runtime scope holds.
#[cfg(desktop)]
mod asset_scope;
/// The files of Settings > Plugins in the app's data folder (plugin_files.rs).
#[cfg(desktop)]
mod plugin_files;

/// Pre-builder launch hygiene and single-instance socket rendezvous verification.
mod launch;
#[cfg(target_os = "linux")]
use launch::{should_disable_dmabuf, should_use_portal};
/// Desktop self-updater policy, Scoop detection, update-restart marker, and AppImage relaunch.
#[cfg(desktop)]
mod updater;
/// Cross-platform biometric gate, hardware-bound biometric key, and device-key commands.
mod biometric_commands;
/// OS file-association, print, privacy-screen, lock-keyboard, and title-bar commands.
mod shell_commands;
pub use shell_commands::PrintPageNumbers;
/// Main and About webview window construction, macOS menu, and WebView2 / WebKitGTK guards.
mod window_shell;
#[cfg(windows)]
pub(crate) use window_shell::webview2_args;

/// The launch environment names that make WebKitGTK open an inspector
/// server. A build without `devtools` drops both at start.
#[cfg(all(target_os = "linux", not(feature = "devtools")))]
const LINUX_INSPECTOR_ENV: [&str; 2] = ["WEBKIT_INSPECTOR_SERVER", "WEBKIT_INSPECTOR_HTTP_SERVER"];

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // reqwest is built with `rustls-no-provider` (the clipper pins its own
    // provider in clip_fetch.rs), and that feature reaches every reqwest
    // client in the build, Tauri's own included: the dev-server proxy of a
    // phone dev build, and the updater. A client built with no process-wide
    // provider panics, so the app installs ring as that provider before any
    // client exists. An Err only means one was installed already.
    let _ = rustls::crypto::ring::default_provider().install_default();

    // On Linux and macOS, no launch argument after argv[0] reaches the
    // builder unless it is valid Unicode. The deep-link plugin (every Linux
    // launch) and the single-instance plugin (a second launch, on Linux and
    // macOS) read `std::env::args()` inside `Builder::build`, and it panics
    // on an argument that will not convert, which a Linux file name is free
    // to be. Such an argument is dropped and the process restarts without
    // it: that file does not open, and the app does. `exec` returns only
    // when the restart failed, and the launch then goes on as it would have.
    // A failed `current_exe()` skips the restart, and the launch goes on the
    // same way.
    // Windows is left out: an argument there fails to convert only when it
    // carries an unpaired UTF-16 surrogate.
    #[cfg(all(desktop, unix))]
    if let Some(kept) = launch::restart_without_non_unicode_args(std::env::args_os()) {
        if let Ok(exe) = std::env::current_exe() {
            use std::os::unix::process::CommandExt;
            let err = std::process::Command::new(exe).args(kept).exec();
            eprintln!("could not restart without the non-Unicode arguments: {err}");
        }
    }

    // WebKitGTK's DMA-BUF renderer can paint nothing with NVIDIA's own
    // driver: the window opens but stays blank. There the app turns it off.
    // Everywhere else it stays on: the fallback copies every frame through
    // the CPU, and on AMD and Intel the app lagged badly with it (#806).
    // Must run before any GTK code. A value the user set always wins.
    #[cfg(target_os = "linux")]
    if should_disable_dmabuf(
        std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").as_deref(),
        |p| p.exists(),
    ) {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        std::env::set_var("PN_SET_WEBKIT_DISABLE_DMABUF", "1");
    }

    // A build without `devtools` has no inspector, but WebKitGTK still opens
    // one when the launch environment names an inspector server. Drop both
    // names before any thread or GTK call, so only a devtools build can
    // have an inspector.
    #[cfg(all(target_os = "linux", not(feature = "devtools")))]
    for name in LINUX_INSPECTOR_ENV {
        std::env::remove_var(name);
    }

    // Built here rather than at the end of the chain: the rendezvous check
    // below reads the identifier out of it.
    let context = tauri::generate_context!();

    // Every color emoji in the AppImage comes from its own bitmap font, or a
    // COLRv1 emoji kills the web process on a host with FreeType 2.13 or
    // newer (#863). Before any thread or GTK call: fontconfig reads the
    // variable once.
    #[cfg(target_os = "linux")]
    emoji_font::use_bundled_emoji_font(&context.config().identifier);

    // GTK 3 shows its own file dialog. With GTK_USE_PORTAL=1 it asks the XDG
    // desktop portal instead, which shows the desktop's own picker (KDE's on
    // Plasma), for the web view's file inputs and the dialog plugin alike
    // (#1250). Set only when a running portal offers a file chooser: the
    // AppImage's GTK 3.24.33 cancels a dialog whose portal call fails rather
    // than fall back, so without one the attach button would do nothing. A
    // value the user set always wins. Before any GTK call, and after every
    // other environment change above: the check opens a D-Bus connection,
    // which starts threads. The marker lets the opener drop the variable
    // again before it starts a browser or a file manager.
    #[cfg(target_os = "linux")]
    if should_use_portal(
        std::env::var_os("GTK_USE_PORTAL").as_deref(),
        launch::file_chooser_portal_running,
    ) {
        std::env::set_var("GTK_USE_PORTAL", "1");
        std::env::set_var("PN_SET_GTK_USE_PORTAL", "1");
    }

    let builder = tauri::Builder::default();

    // single-instance MUST be the first plugin registered. With the
    // deep-link feature it forwards a privacynotes:// link (a note shortcut,
    // `privacynotes://note/<id>`) or a file path caught by a second launch to
    // the running instance, instead of letting that copy start fresh. The
    // desktop sign-in no longer returns through the scheme: it ends on a page
    // that shows a code the person pastes (web/auth-desktop-page.ts).
    // Desktop only.
    #[cfg(desktop)]
    let builder = if !launch::rendezvous_is_ours(context.config()) {
        builder
    } else {
        builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        // `--ninja` is the Ninja key on Wayland, bound in the system settings.
        if launch::wants_ninja_box(&args) {
            ninja::summon(app);
            return;
        }
        // A second launch carrying a file path is a double-click while we are
        // already running. The args were discarded here until file
        // associations existed; now they are the whole point of the callback.
        opened_file::queue_args(args.into_iter().map(Into::into), Some(cwd.into()));
        // Also out of the tray, where the window is hidden (tray.rs).
        tray::reveal(app);
        opened_file::notify(app);
        }))
    };

    let builder = builder
        // Disable the plugin's injected window click interceptor: App.tsx and
        // editorLinks.ts are the single owner of link clicks across every
        // platform, preventing double-opens (#701) and app-origin leaks (#169).
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        // Save As dialog + file write. The webview has no download handler, so
        // exports/backups/QR saves go through these instead of <a download>.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // Calendar reminders on every platform: scheduled with the OS on a
        // phone, shown from the app's own timer on a desktop.
        .plugin(tauri_plugin_notification::init());

    // Self-updater is desktop-only; iOS/Android update via their stores.
    // process plugin powers the updater's "Restart" button (relaunch()).
    // window-state persists the main window's size/position across launches;
    // the About window stays out so it always opens centered at its fixed size.
    // persisted-scope restores the fs scope the folder picker, Save As and
    // `take_pending_opens` widened in an earlier run. The capability grants
    // carry no static allow, so without it a picked folder is
    // refused after every restart. It must come after the fs plugin.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            // VISIBLE stays out: the main window starts hidden and
            // `tray::show` shows it, and a restored "visible" would show
            // it before the page paints.
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["about", "ninja"])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(ninja::plugin());

    // Native in-app purchase (StoreKit on iOS, Play Billing on Android). One
    // plugin covers both; the desktop DMG never compiles it. The macOS App
    // Store build adds it for macOS under the `mas` feature (MAS track).
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_iap::init());

    // One position reading for a note's place. Loading it asks nothing: the
    // permission question comes from the first "Use my current location" tap.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_geolocation::init());

    // The backup folder on a phone (plugins/backup-folder). No capability
    // entry: only src/backup_dest.rs reaches it, from Rust.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_backup_folder::init());

    // Phone Autofill & Passkeys native bridge (plugins/phone-autofill). No
    // capability entry: only src/fill_copy.rs reaches it, from Rust.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_phone_autofill::init());

    // Phone Health Sync native bridge (plugins/health-sync). No capability
    // entry: only src/health_sync.rs reaches it, from Rust. Compiled in on
    // Android when PN_ENABLE_HEALTH_SYNC=1 and on iOS when `--features health-sync`.
    #[cfg(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))]
    let builder = builder.plugin(tauri_plugin_health_sync::init());

    // Apple Vision (Text in pictures) and VisionKit (Scan a page) for
    // Settings > Plugins; the page calls it (capabilities/apple-ml.json).
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.plugin(tauri_plugin_apple_ml::init());

    // In-app OAuth (ASWebAuthenticationSession sheet). iOS only - see the
    // Cargo.toml entry for why Android stays on the system browser.
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(tauri_plugin_auth_session::init());

    // The Android half of the biometric gate (src/biometric.rs). The other three
    // platforms call their OS from Rust and need no plugin; Android's API is
    // Kotlin, so the prompt arrives as one. It is registered without a
    // capability entry on purpose: the webview must not be able to invoke it,
    // and does not need to, because our own two commands call it from Rust.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_biometric::init());
    // The bound key's Keystore half (plugins/biometric-key), registered the
    // same way: no capability entry, reached only from src/biometric.rs.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_biometric_key::init());

    // The own storage commands keep the pin and its secret here, loaded from
    // their file at the first command (own_storage/commands.rs).
    #[cfg(feature = "own-storage")]
    let builder = builder.manage(own_storage::commands::State::default());

    // App-defined commands. build.rs declares each one in an app manifest, so
    // a window calls only the ones a capability grants it: the main window
    // every one (capabilities/app-commands.json), the Ninja box ninja_dismiss
    // (ninja.json), the About window none (beta issue 167). A command added
    // here goes into APP_COMMANDS in build.rs and app-commands.json too, or
    // the web view's call is refused. The biometric pair is registered on every platform and
    // answers "unavailable" where no OS gate exists (Linux), so the frontend can
    // always ask and fall back to WebAuthn on a false. The updater command is
    // desktop-only, which is the only reason there are two lists. Both go
    // through `gate::hold`: while the prompt for a storage secret is open,
    // every app command waits until it closes (own-storage.md, PR 4, rule 13).
    #[cfg(desktop)]
    let builder = builder.invoke_handler(gate::hold(tauri::generate_handler![
        updater::can_self_update,
        updater::is_scoop_install,
        updater::updater_target_info,
        updater::prepare_update_restart,
        biometric_commands::biometric_available,
        biometric_commands::biometric_authenticate,
        biometric_commands::biometric_key_create,
        biometric_commands::biometric_key_open,
        biometric_commands::biometric_key_delete,
        biometric_commands::device_key_create,
        biometric_commands::device_key_open,
        biometric_commands::biometric_tpm_missing,
        shell_commands::print_html,
        opened_file::take_pending_opens,
        opened_file::read_opened_file,
        file_pictures::grant_file_picture,
        markdown_trash::trash_markdown_file,
        folder_scope::forget_folder_scope,
        shell_commands::markdown_assoc_status,
        shell_commands::markdown_assoc_claim,
        shell_commands::markdown_assoc_open_os_settings,
        shell_commands::text_assoc_status,
        shell_commands::text_assoc_claim,
        shell_commands::set_privacy_screen,
        shell_commands::set_capture_block,
        shell_commands::set_title_bar_colors,
        pasteboard_pictures,
        pasteboard_copy_secret,
        clip_fetch,
        decode_avif,
        cli_status,
        install_cli,
        bridge::bridge_start,
        bridge::bridge_stop,
        bridge::bridge_take,
        bridge::bridge_reply,
        tray::set_tray_mode,
        app_icon::get_app_icon,
        app_icon::set_app_icon,
        ninja::set_ninja_shortcut,
        ninja::ninja_dismiss,
        autostart::autostart_enabled,
        autostart::set_autostart,
        autostart::finish_login_start,
        backup_dest::backup_dest_pick,
        backup_dest::backup_dest_status,
        backup_dest::backup_dest_begin,
        backup_dest::backup_dest_chunk,
        backup_dest::backup_dest_finish,
        backup_dest::backup_dest_abort,
        backup_dest::backup_dest_exists,
        backup_dest::backup_dest_delete,
        backup_dest::backup_dest_reveal,
        backup_dest::backup_dest_clear,
        backup_dest::backup_dest_metered,
        plugin_files::plugin_files_list,
        plugin_files::plugin_file_read,
        plugin_files::plugin_file_write,
        plugin_files::plugin_file_delete,
        plugin_files::plugin_files_clear,
        plugin_files::plugin_files_reveal,
        shell_gate::open_url,
        shell_gate::reveal_item_in_dir,
        shell_gate::save_dialog,
        shell_gate::open_dialog,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_begin,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_request,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_commit,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_cancel,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_adopt,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_ask_secret,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_status,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_remove,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_begin,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_request,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_end
    ]));
    // Close and minimize go to the tray while that switch is on (tray.rs).
    // The Ninja box closes when it loses the focus (ninja.rs).
    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        tray::on_window_event(window, event);
        ninja::on_window_event(window, event);
    });
    #[cfg(mobile)]
    let builder = builder.invoke_handler(gate::hold(tauri::generate_handler![
        biometric_commands::biometric_available,
        biometric_commands::biometric_authenticate,
        biometric_commands::biometric_key_create,
        biometric_commands::biometric_key_open,
        biometric_commands::biometric_key_delete,
        biometric_commands::device_key_create,
        biometric_commands::device_key_open,
        shell_commands::print_html,
        shell_commands::set_privacy_screen,
        shell_commands::set_capture_block,
        shell_commands::lock_keyboard_show,
        shell_commands::lock_keyboard_hide,
        share_inbox_list,
        share_inbox_read,
        share_inbox_remove,
        share_inbox_clear,
        share_limit_set,
        share_catalog_set,
        pasteboard_pictures,
        pasteboard_copy_secret,
        app_icon::get_app_icon,
        app_icon::set_app_icon,
        clip_fetch,
        backup_dest::backup_dest_pick,
        backup_dest::backup_dest_status,
        backup_dest::backup_dest_begin,
        backup_dest::backup_dest_chunk,
        backup_dest::backup_dest_finish,
        backup_dest::backup_dest_abort,
        backup_dest::backup_dest_exists,
        backup_dest::backup_dest_delete,
        backup_dest::backup_dest_reveal,
        backup_dest::backup_dest_clear,
        backup_dest::backup_dest_metered,
        fill_copy::fill_status,
        fill_copy::fill_device_derive,
        fill_copy::fill_setup,
        fill_copy::fill_copy_write,
        fill_copy::fill_app_wrap_write,
        fill_copy::fill_secret_rewrap,
        fill_copy::fill_bio_rebind,
        fill_copy::fill_secret_drop,
        fill_copy::fill_suspend,
        fill_copy::fill_clear,
        fill_copy::fill_outbox_list,
        fill_copy::fill_outbox_read,
        fill_copy::fill_outbox_remove,
        fill_copy::fill_open_os_settings,
        fill_copy::fill_cxp_status,
        fill_copy::fill_cxp_pending_import,
        fill_copy::fill_cxp_consume_import,
        fill_copy::fill_cxp_clear_pending,
        fill_copy::fill_cxp_export,
        fill_copy::fill_cxp_import,
        health_sync::health_sync_status,
        health_sync::health_sync_request_permissions,
        health_sync::health_sync_read_days,
        health_sync::health_sync_open_settings,
        shell_gate::open_url,
        shell_gate::save_dialog,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_begin,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_request,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_commit,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_cancel,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_adopt,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_ask_secret,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_status,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_remove,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_begin,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_request,
        #[cfg(feature = "own-storage")]
        own_storage::commands::own_storage_restore_end
    ]));

    // A load can replace the web view's content view, so the iOS keyboard bar
    // is taken off again after each one. The status bar tap rides along: it
    // needs the web view, and adding it again does nothing; so does the page
    // scroll pin (scroll_pin.rs). On desktop the
    // first finished load shows the main window (`tray::show`).
    // One handler for both: a second `on_page_load` replaces the first.
    #[cfg(any(target_os = "ios", desktop))]
    let builder = builder.on_page_load(|webview, payload| {
        #[cfg(desktop)]
        if payload.event() == tauri::webview::PageLoadEvent::Started {
            bridge::on_main_page_load_started(webview.label());
        }
        if payload.event() == tauri::webview::PageLoadEvent::Finished {
            #[cfg(target_os = "ios")]
            {
                keyboard_accessory::hide_in(webview);
                status_bar_tap::listen_in(webview);
                scroll_pin::pin_in(webview);
            }
            // A start at sign-in waits for the web view (tray.rs, `decide`).
            #[cfg(desktop)]
            if webview.label() == "main" {
                use tauri::Manager;
                tray::show(webview.app_handle(), tray::Ask::PageLoaded);
            }
        }
    });

    // WebKitGTK denies a camera request that no handler answers, and wry
    // connects `permission-request` only when one is set, so without this the
    // QR sign-in scanner is dead on Linux. Allow the camera for the app's own
    // pages only; every other kind, and any page that is not ours, keeps
    // WebKit's default (deny). The microphone stays denied: its one user, the
    // recorder, cannot run in this WebKitGTK, which has no MediaRecorder. The
    // other platforms grant capture in wry or ask the OS, so they stay as they
    // were.
    //
    // A page never reads the clipboard (`navigator.clipboard.readText()` and
    // `read()`): the app never does, a paste by keyboard or menu is no read,
    // and a page that could would read a storage secret the person just
    // pasted into the native prompt. WebView2 asks the person otherwise, so
    // the answer is a deny; WebKitGTK reports no clipboard request to wry,
    // and its own default refuses the read.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.on_permission_request(|webview, kind| {
        use tauri::webview::{PermissionKind, PermissionResponse};
        let _ = &webview;
        match kind {
            PermissionKind::ClipboardRead => PermissionResponse::Deny,
            #[cfg(target_os = "linux")]
            PermissionKind::Camera if window_shell::serves_app_origin(&webview) => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        }
    });

    builder
        .setup(|app| {
            window_shell::build_main_window(app)?;
            // The webview keeps its storage, the wrapped phrase and the key
            // beside it included, in the app's own folders. Linux creates a
            // folder readable by every account on the computer (0755 under
            // the usual umask), so they are owner-only, and set again at every
            // start so a folder an earlier build made is closed too. macOS and
            // Windows keep a user's app data to that user already; there this
            // changes nothing.
            #[cfg(all(unix, desktop))]
            {
                use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
                use tauri::Manager;
                let paths = app.path();
                for dir in [paths.app_local_data_dir(), paths.app_data_dir(), paths.app_cache_dir(), paths.app_config_dir()]
                    .into_iter()
                    .flatten()
                {
                    let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
                    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
                }
            }
            // An installed `privacynotes` runs the copy in the app's data folder; bring
            // it to this version off the main thread (cli_install.rs).
            #[cfg(desktop)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || cli_install::refresh_at_launch(&handle));
                bridge::cleanup_stale_at_launch(app.handle());
            }
            // A Markdown folder forgotten in this run stays out of the saved
            // fs scope after every later grant (folder_scope.rs).
            #[cfg(desktop)]
            folder_scope::watch(app.handle());
            // The asset protocol has no static allow: it reads what the fs
            // scope holds, restored by persisted-scope above, and every later
            // grant (asset_scope.rs).
            #[cfg(desktop)]
            asset_scope::watch(app.handle());
            #[cfg(target_os = "windows")]
            {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    window_shell::disable_browser_accelerator_keys(&window);
                    window_shell::gate_script_dialogs(&window);
                }
                autostart::refresh(app.handle());
            }
            // An entry an earlier build wrote names the AppImage unquoted.
            #[cfg(target_os = "linux")]
            {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    window_shell::gate_script_dialogs(&window);
                }
                autostart::refresh(app.handle());
            }
            // Bring the main window to the foreground on launch. After an
            // updater relaunch() the new process can otherwise come up behind
            // other windows, making it look like the restart did nothing.
            #[cfg(desktop)]
            {
                use tauri::Manager;
                // Cold start from a double-click on Windows and Linux: the path
                // is in our own argv. macOS does not use argv for this - it
                // sends an Apple Event, handled by RunEvent::Opened below.
                //
                // `args_os` and not `args`: `std::env::args()` panics on any
                // argument that is not valid Unicode, and a Linux file name is a
                // byte string with no encoding guarantee at all. This read is
                // not what keeps such a launch alive: the plugins call
                // `std::env::args()` inside `Builder::build`, before `setup`,
                // so on Linux and macOS `run()` drops those arguments and
                // restarts before the builder exists. A path that will not
                // convert is dropped rather than lossily mangled: the frontend
                // takes a path as a `String`, so a replacement-character path
                // could not be read anyway and would only fail later, in a
                // place that does not name the cause.
                //
                // A relative path is read from the folder the start was typed
                // in, as a second launch's is (beta #200, item 1). Skip replayed
                // launch arguments after an explicit updater restart (NSIS /ARGS
                // and relaunch() forward the original process argv).
                if updater::consume_update_restart_marker(app.handle()) {
                    updater::RELAUNCH_SUPPRESSED_ARGS.store(true, std::sync::atomic::Ordering::SeqCst);
                } else {
                    opened_file::queue_args(std::env::args_os(), std::env::current_dir().ok());
                }
                // A start at sign-in must not raise the window (autostart.rs).
                if let Some(window) = app.get_webview_window("main").filter(|_| !autostart::started_at_login()) {
                    let _ = window.set_focus();
                }
            }

            // Linux is the only desktop platform where nothing registers the
            // privacynotes:// scheme at install time: macOS gets it from the
            // bundle's Info.plist via LaunchServices and Windows from the NSIS
            // installer, but an AppImage is a loose file no desktop
            // environment ever indexes, so the system has no handler for the
            // scheme and every deep link is dropped with no error anywhere -
            // native Google sign-in hands the browser a link that goes
            // nowhere. Register it against this
            // binary on every launch: that covers the AppImage, repairs the
            // handler after it is moved or renamed, and keeps a .deb install
            // pointed at itself. Off-thread because it shells out to
            // update-desktop-database and xdg-mime, and a failure (neither
            // tool installed) must never block startup.
            #[cfg(target_os = "linux")]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    if let Err(e) = handle.deep_link().register_all() {
                        eprintln!("failed to register the privacynotes:// scheme: {e}");
                    }
                });
            }

            #[cfg(target_os = "macos")]
            window_shell::install_macos_menu(app)?;

            // Start watching for the app leaving the screen. Registered here
            // rather than on the frontend's first push, because the observers
            // have to be in place before the first backgrounding and the push
            // arrives only once the web bundle has booted. They read a flag
            // that is false until it does, so an early transition covers
            // nothing, which is the right answer at that point.
            privacy_screen::observe();

            let _ = &app;
            Ok(())
        })
        .build(context)
        .expect("error while building PrivacyNotes")
        .run({
            #[cfg(target_os = "linux")]
            let restarting_appimage = std::sync::atomic::AtomicBool::new(false);
            move |_app, _event| {
                #[cfg(target_os = "linux")]
                if matches!(
                    _event,
                    tauri::RunEvent::ExitRequested { code: Some(code), .. }
                        if code == tauri::RESTART_EXIT_CODE
                ) && tauri::Manager::env(_app).appimage.is_some()
                {
                    restarting_appimage.store(true, std::sync::atomic::Ordering::SeqCst);
                }
                #[cfg(desktop)]
                if matches!(_event, tauri::RunEvent::Exit) {
                    bridge::stop_now();
                    pasteboard::clear_pending_secret_at_quit();
                    #[cfg(target_os = "linux")]
                    if restarting_appimage.swap(false, std::sync::atomic::Ordering::SeqCst) {
                        tray::remove(_app);
                        updater::restart_linux_appimage(&tauri::Manager::env(_app));
                    }
                }
                // macOS delivers a file open as an Apple Event, never in argv, so
                // this is the ONLY place a double-click arrives there. Reaching it
                // is why the builder ends in build()+run() rather than run() alone.
                #[cfg(target_os = "macos")]
                if let tauri::RunEvent::Opened { urls } = &_event {
                    opened_file::queue_urls(urls);
                    opened_file::notify(_app);
                }
            }
        });
}
