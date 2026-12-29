//! Main and About webview window construction, macOS App menu, and WebView2 / WebKitGTK dialog and origin guards.

/// The main window is built here and not from tauri.conf.json, whose
/// entry says `create: false`, so a desktop build can start it hidden.
/// A webview paints white until the page loads, and that showed as a
/// white window at every start (#665). By the time the page has
/// loaded, initTheme has set the theme on <html>, so the window
/// appears in the app's own background. Mobile keeps a visible
/// window: its launch screen covers the load already.
pub(crate) fn build_main_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .ok_or("tauri.conf.json has no main window")?;
    let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
        .on_navigation(crate::navigation::guard(app.handle()))
        .on_web_resource_request(crate::script_csp::hook(app.handle()));
    // A new window (`window.open`, a link with a target) never
    // opens: links leave through the opener, and a window of its
    // own could take what the person types (own-storage.md, PR 4,
    // rule 13). WebView2 and WebKitGTK open none without a
    // handler either; this keeps it so.
    #[cfg(desktop)]
    let builder = builder.on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    #[cfg(windows)]
    let builder = builder.additional_browser_args(&webview2_args(app.handle()));
    // macOS merges the traffic lights into the app's own h-14 (56px)
    // top bar so there is no stacked system title bar above it (#1067).
    // (14, 30) lands the 16pt Tahoe buttons at x=13..75pt, y=20..36pt
    // (center 28pt = midpoint of h-14); change --pn-mac-tl-w in
    // index.css together if these numbers move.
    #[cfg(target_os = "macos")]
    let builder = builder
        .hidden_title(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .traffic_light_position(tauri::LogicalPosition::new(14.0, 30.0));
    #[cfg(desktop)]
    let builder = builder.visible(false);
    let main_window = {
        #[cfg(target_os = "linux")]
        let _quota = linux_quota::for_main_window(app);
        builder.build()?
    };
    #[cfg(target_os = "linux")]
    {
        crate::spellcheck_linux::enable_for_webview(&main_window);
        crate::activation_linux::install(&main_window);
    }
    #[cfg(windows)]
    paint_initial_background(&main_window);
    #[cfg(desktop)]
    crate::app_icon::restore_window_icon(app.handle(), &main_window);
    #[cfg(not(any(desktop, target_os = "linux")))]
    let _ = main_window;
    // A page that never finishes loading must still leave a window
    // to look at.
    #[cfg(desktop)]
    {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(5));
            crate::tray::show(&handle, crate::tray::Ask::Timer);
        });
    }
    Ok(())
}

/// The surface-0 colors public/theme-boot.js paints before CSS loads
/// (`DEFAULT_BG`). A test keeps the two in step.
/// Spec: packages/web/public/theme-boot.js (DEFAULT_BG)
#[cfg(windows)]
const DEFAULT_BG_LIGHT: tauri::window::Color = tauri::window::Color(0xF1, 0xF6, 0xFE, 0xFF);
#[cfg(windows)]
const DEFAULT_BG_DARK: tauri::window::Color = tauri::window::Color(0x17, 0x15, 0x14, 0xFF);

/// WebView2 paints white wherever it has no frame to show. A window
/// revealed from the tray after a long hide can have lost its last frame,
/// and showed white until the page drew again (#1233). The window starts
/// in the system mode's default surface; `title_bar::paint` then keeps it
/// on the app's own surface at every theme change.
#[cfg(windows)]
fn paint_initial_background(window: &tauri::WebviewWindow) {
    let color = match window.theme() {
        Ok(tauri::Theme::Light) => DEFAULT_BG_LIGHT,
        _ => DEFAULT_BG_DARK,
    };
    let _ = window.set_background_color(Some(color));
}

/// Swap the predefined About item in the app menu for our own,
/// which opens a styled About window (rendered by the web bundle)
/// instead of the unstylable system About panel. macOS only:
/// Windows/Linux builds have no app menu and keep their behavior.
#[cfg(target_os = "macos")]
pub(crate) fn install_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};
    use tauri::Manager;

    let menu = Menu::default(app.handle())?;
    if let Some(MenuItemKind::Submenu(app_submenu)) = menu.items()?.into_iter().next()
    {
        // Item 0 of the default app submenu is the predefined About.
        app_submenu.remove_at(0)?;
        let about = MenuItem::with_id(
            app.handle(),
            "about",
            "About PrivacyNotes",
            true,
            None::<&str>,
        )?;
        app_submenu.insert(&about, 0)?;
    }
    // Cmd+W in the main window closes the open item's tab, and the
    // page handles it, so the menu's Close Window moves to
    // Shift+Cmd+W. A predefined item keeps its own key, so both
    // copies (File and Window) are swapped for one of ours. The
    // About window closes on Cmd+W by itself (AboutWindow.tsx).
    for item in menu.items()? {
        let MenuItemKind::Submenu(submenu) = item else { continue };
        let items = submenu.items()?;
        for (i, entry) in items.iter().enumerate() {
            let MenuItemKind::Predefined(p) = entry else { continue };
            if p.text()? != "Close Window" {
                continue;
            }
            submenu.remove_at(i)?;
            let close = MenuItem::with_id(
                app.handle(),
                "close-window",
                "Close Window",
                true,
                Some("Shift+CmdOrCtrl+W"),
            )?;
            submenu.insert(&close, i)?;
        }
    }
    // The alert for a storage secret puts this menu back before it
    // opens (own-storage.md, PR 4, rule 13).
    #[cfg(feature = "own-storage")]
    crate::own_storage::prompt::keep_menu(menu.clone());
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "about" => open_about_window(app),
        "close-window" => {
            if let Some(window) = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false))
            {
                let _ = window.close();
            }
        }
        _ => {}
    });
    Ok(())
}

/// WebView2 keeps a browser's own keys unless told otherwise: F5 and Ctrl+R
/// reload the whole app, Ctrl+P prints the page, Alt+Left goes back, Ctrl+F
/// opens the browser's find. The app owns its keys, so they are turned off.
/// Editing keys (copy, paste, cut, select all, undo) are not browser keys in
/// WebView2's sense and keep working.
#[cfg(target_os = "windows")]
pub(crate) fn disable_browser_accelerator_keys<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    // SAFETY: with_webview runs on the UI thread and webview.controller() returns the live WebView2 controller.
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows::core::Interface;
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let Ok(settings) = core.Settings() else { return };
        if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false);
        }
    });
}

/// Windows: the browser options of every web view of the app. They share one
/// WebView2 environment, so every window starts with the same options, or
/// WebView2 refuses it (0x8007139F): the main window's from the config, or
/// WebView2's defaults as wry sets them, and the page's own file pickers
/// (`showSaveFilePicker`, `showOpenFilePicker`, `showDirectoryPicker`) turned
/// off. No app command reaches them, so the gate of own storage's rule 13
/// could not hold them, and a Save picker hands the typed name back to the
/// page; the app picks files through `save_dialog` and `open_dialog`.
#[cfg(windows)]
pub(crate) fn webview2_args<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
    let base = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .and_then(|w| w.additional_browser_args.clone())
        .unwrap_or_else(|| "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required".to_owned());
    // Off without the own storage feature: there is no prompt to keep them from.
    if cfg!(feature = "own-storage") {
        format!("{base} --disable-blink-features=FileSystemAccessLocal")
    } else {
        base
    }
}

/// The web view's own `prompt()` box never opens, so a script cannot ask for
/// the storage secret in a box that hands the text back to it; it answers
/// null. The dialog plugin's script replaces `alert()` and `confirm()` with
/// its own commands, which main holds no grant of, so the web view's own
/// boxes for those two are reached only through an object the script does
/// not cover. Such a box shows as before, in a message box over the main
/// window, except while the prompt for a storage secret is open, when it
/// answers at once. WebView2 shows these boxes itself only with its default
/// dialogs on, and then gives no way to refuse one kind, so they are off and
/// this handler shows them; a box is shown after the event returns, with the
/// event's deferral, as WebView2 asks of a host that shows UI.
#[cfg(target_os = "windows")]
pub(crate) fn gate_script_dialogs<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    use tauri::Manager;
    /// COM pointers that only ever run on the main thread, carried there.
    struct OnMain<T>(T);
    // SAFETY: OnMain is moved exclusively into app.run_on_main_thread and unwrapped on the same STA UI thread that created the COM pointers.
    unsafe impl<T> Send for OnMain<T> {}
    impl<T> OnMain<T> {
        fn take(self) -> T {
            self.0
        }
    }
    let app = window.app_handle().clone();
    let parent = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    // SAFETY: with_webview runs on the UI thread; COM WebView2 calls and MessageBoxW execute on the main STA thread.
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_SCRIPT_DIALOG_KIND, COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT, COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD,
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM,
        };
        use webview2_com::{take_pwstr, ScriptDialogOpeningEventHandler};
        use windows::core::{HSTRING, PCWSTR, PWSTR};
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDOK, MB_ICONINFORMATION, MB_OK, MB_OKCANCEL};
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let Ok(settings) = core.Settings() else { return };
        if settings.SetAreDefaultScriptDialogsEnabled(false).is_err() {
            return;
        }
        let handler = ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
            args.Kind(&mut kind)?;
            if kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD {
                return args.Accept();
            }
            let alert = kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT;
            if !(alert || kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM) || crate::gate::is_open() {
                return Ok(());
            }
            let mut message = PWSTR::null();
            args.Message(&mut message)?;
            let text = take_pwstr(message);
            let deferral = args.GetDeferral()?;
            let held = OnMain((args, deferral));
            let _ = app.run_on_main_thread(move || {
                let (args, deferral) = held.take();
                // A prompt may have opened since the event: then no box at all.
                if crate::gate::is_open() {
                    let _ = deferral.Complete();
                    return;
                }
                let style = if alert { MB_OK | MB_ICONINFORMATION } else { MB_OKCANCEL | MB_ICONINFORMATION };
                let answer = MessageBoxW(Some(HWND(parent as *mut _)), PCWSTR(HSTRING::from(text.as_str()).as_ptr()), &HSTRING::from("PrivacyNotes"), style);
                if answer == IDOK && !crate::gate::is_open() {
                    let _ = args.Accept();
                }
                let _ = deferral.Complete();
            });
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_ScriptDialogOpening(&handler, &mut token);
    });
}

#[cfg(any(target_os = "linux", test))]
fn origin_storage_ratio(volume_bytes: u64) -> Option<f64> {
    const GIB: u64 = 1 << 30;
    // Keep WebKit's 1 GiB default on small volumes. WebKit rounds capacity
    // up to whole GiB, so use the same denominator for the 32 GiB ceiling.
    (volume_bytes > 10 * GIB).then(|| 0.1_f64.min(32.0 / volume_bytes.div_ceil(GIB) as f64))
}

#[cfg(target_os = "linux")]
mod linux_quota {
    use gtk::glib::{self, ffi::GType, gobject_ffi as g, prelude::*, translate::IntoGlib};
    use std::{ffi::CStr, mem::MaybeUninit, os::unix::ffi::OsStrExt, path::PathBuf, sync::OnceLock};
    use tauri::Manager;

    type Constructor = unsafe extern "C" fn(GType, u32, *mut g::GObjectConstructParam) -> *mut g::GObject;
    static ORIGINAL: OnceLock<(Constructor, PathBuf)> = OnceLock::new();

    pub(super) struct Guard {
        class: *mut g::GObjectClass,
        _keep_alive: glib::object::ClassRef<'static, glib::Object>,
    }

    // Wry builds its own manager and caches the context. Only the constructor
    // receives writable copies of the construct-only defaults. Never change
    // the shared property spec or enable aggregate eviction of unsynced data.
    pub(super) fn for_main_window(app: &tauri::App) -> Option<Guard> {
        if !gtk::is_initialized_main_thread() {
            return None;
        }
        let profile = app.path().app_local_data_dir().ok()?;
        let ty = webkit2gtk::WebsiteDataManager::static_type();
        let keep_alive = glib::object::ObjectClass::from_type(ty)?;
        let spec = keep_alive.find_property("origin-storage-ratio")?;
        if spec.value_type() != f64::static_type() || !spec.flags().contains(glib::ParamFlags::CONSTRUCT_ONLY) {
            return None;
        }
        // SAFETY: WebKitGTK creates managers on the GTK main thread. The
        // class reference spans the synchronous build and the restoration.
        unsafe {
            let class = g::g_type_class_peek(ty.into_glib()).cast::<g::GObjectClass>();
            ORIGINAL.set(((*class).constructor?, profile)).ok()?;
            (*class).constructor = Some(construct);
            Some(Guard { class, _keep_alive: keep_alive })
        }
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            // SAFETY: The guard owns the class reference and cannot leave the GTK thread.
            unsafe { (*self.class).constructor = ORIGINAL.get().map(|(constructor, _)| *constructor) }
        }
    }

    unsafe extern "C" fn construct(ty: GType, count: u32, params: *mut g::GObjectConstructParam) -> *mut g::GObject {
        let (original, profile) = ORIGINAL.get().expect("installed before construction");
        // SAFETY: GObject supplies one live GValue per construct property,
        // including defaults, until the original constructor returns.
        unsafe {
            let args = std::slice::from_raw_parts(params, count as usize);
            let value = |name: &CStr| args.iter().find(|p| CStr::from_ptr((*p.pspec).name) == name).map(|p| p.value);
            if let (Some(dir), Some(ratio)) = (value(c"base-data-directory"), value(c"origin-storage-ratio")) {
                let path = g::g_value_get_string(dir);
                let mut stat = MaybeUninit::uninit();
                if !path.is_null()
                    && CStr::from_ptr(path).to_bytes() == profile.as_os_str().as_bytes()
                    && g::g_value_get_double(ratio) == -1.0
                    && libc::statvfs(path, stat.as_mut_ptr()) == 0
                {
                    let stat = stat.assume_init();
                    if let Some(limit) = stat.f_blocks.checked_mul(stat.f_frsize).and_then(super::origin_storage_ratio) {
                        g::g_value_set_double(ratio, limit);
                    }
                }
            }
            original(ty, count, params)
        }
    }
}

#[test]
fn linux_origin_quota_keeps_the_default_floor_and_bounds_large_volumes() {
    const GIB: u64 = 1 << 30;
    assert_eq!(origin_storage_ratio(0), None);
    assert_eq!(origin_storage_ratio(8 * GIB), None);
    assert_eq!(origin_storage_ratio(10 * GIB), None);
    assert_eq!(origin_storage_ratio(64 * GIB), Some(0.1));
    assert_eq!(origin_storage_ratio(4096 * GIB), Some(32.0 / 4096.0));
    assert!(origin_storage_ratio(1024 * GIB + 1).unwrap() * 1025.0 <= 32.0);
}

/// The web view's own `prompt()` box never opens (it answers null), and its
/// own `alert()` and `confirm()` boxes (the dialog plugin's script replaces
/// the page's, as on Windows) answer at once while the prompt for a storage
/// secret is open; otherwise WebKitGTK shows them as before.
#[cfg(target_os = "linux")]
pub(crate) fn gate_script_dialogs<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::{ScriptDialogType, WebViewExt};
        webview.inner().connect_script_dialog(|_, dialog| match dialog.dialog_type() {
            ScriptDialogType::Prompt => true,
            ScriptDialogType::Alert | ScriptDialogType::Confirm => crate::gate::is_open(),
            _ => false,
        });
    });
}

/// Whether the web view shows the app's own pages: `tauri://localhost` in a
/// release build, and the configured dev server in a debug build. Every window
/// opens on the app and `navigation::guard` keeps it there; a capture grant
/// still asks where the web view is now.
#[cfg(target_os = "linux")]
pub(crate) fn serves_app_origin<R: tauri::Runtime>(webview: &tauri::Webview<R>) -> bool {
    let Ok(url) = webview.url() else { return false };
    crate::navigation::is_app_url(&url, crate::navigation::dev_url(webview).as_ref())
}

/// Opens (or focuses) the custom About window. The web bundle renders it:
/// main.tsx branches to AboutWindow.tsx when the URL carries ?about-window=1.
/// Fixed-size and closable only, mimicking the standard macOS About panel;
/// the overlay title bar puts the traffic lights over our themed background.
/// The window cannot resize itself, so the height is sized by hand to the
/// content: add or remove a link button in AboutWindow.tsx and this number
/// moves with it (~41px per button, including the gap). The content starts
/// 32px from the top (clear of the traffic lights) and ends 24px from the bottom.
#[cfg(target_os = "macos")]
fn open_about_window(app: &tauri::AppHandle) {
    use tauri::{Manager, TitleBarStyle, WebviewUrl, WebviewWindowBuilder};

    if crate::gate::is_open() {
        return;
    }
    if let Some(existing) = app.get_webview_window("about") {
        let _ = existing.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(
        app,
        "about",
        WebviewUrl::App("index.html?about-window=1".into()),
    )
    .on_navigation(crate::navigation::guard(app))
    .on_web_resource_request(crate::script_csp::hook(app))
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .title("About PrivacyNotes")
    .inner_size(280.0, 441.0)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .hidden_title(true)
    .title_bar_style(TitleBarStyle::Overlay)
    .accept_first_mouse(true)
    .center()
    .content_protected(crate::privacy_screen::capture_on())
    .build();
}
