//! Linux foreground handoff for external URL opens: `xdg-open` / `gio open`
//! without a focus-handoff token leaves a running browser behind us.
//! - **Wayland:** an `xdg_activation_v1` token from the main window's surface
//!   and latest press serial (Mutter rejects release serials), spoken directly
//!   because the AppImage's bundled GTK lacks it.
//! - **X11:** a `DESKTOP_STARTUP_ID` with `_TIME<ts>`; `_NET_STARTUP_INFO` is not broadcast, as it sticks the busy cursor.

#[cfg(target_os = "linux")]
use std::sync::atomic::{AtomicU32, Ordering};
#[cfg(target_os = "linux")]
use std::time::Duration;
#[cfg(target_os = "linux")]
use tauri_plugin_opener::LinuxActivationToken;

#[cfg(target_os = "linux")]
static STARTUP_SEQ: AtomicU32 = AtomicU32::new(1);

/// Formats an X11 `DESKTOP_STARTUP_ID` carrying `_TIME<timestamp>` so browsers
/// (Firefox, Chromium/Brave, Epiphany) include a fresh user timestamp in
/// `_NET_ACTIVE_WINDOW` and pass window-manager focus-stealing checks.
pub fn format_x11_startup_id(pid: u32, seq: u32, timestamp: u32) -> Option<String> {
    if timestamp == 0 {
        return None;
    }
    Some(format!("privacynotes-{pid}-{seq}_TIME{timestamp}"))
}

#[cfg(target_os = "linux")]
pub fn install(window: &tauri::WebviewWindow) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        use gtk::prelude::*;
        let Ok(gtk_win) = w.gtk_window() else { return };
        let display = gtk_win.display();
        if display.type_().name() == "GdkWaylandDisplay" {
            wayland::install_seat_observer(&display);
        }
    });
}

#[cfg(target_os = "linux")]
pub fn mint_for_window(window: &tauri::WebviewWindow) -> Option<LinuxActivationToken> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let w = window.clone();
    if window
        .run_on_main_thread(move || {
            let token = mint_on_main_thread(&w);
            let _ = tx.send(token);
        })
        .is_err()
    {
        return None;
    }
    rx.recv_timeout(Duration::from_millis(500)).ok().flatten()
}

#[cfg(target_os = "linux")]
fn mint_on_main_thread(window: &tauri::WebviewWindow) -> Option<LinuxActivationToken> {
    use gtk::prelude::*;
    let gtk_win = window.gtk_window().ok()?;
    let display = gtk_win.display();
    match display.type_().name() {
        "GdkWaylandDisplay" => {
            let token = wayland::mint_token(&display, &gtk_win)
                .or_else(|| gdk_launch_context_token(&display))?;
            Some(LinuxActivationToken {
                xdg_activation_token: Some(token.clone()),
                desktop_startup_id: Some(token),
            })
        }
        "GdkX11Display" => {
            let x11_win = gtk_win
                .window()
                .and_then(|g| g.downcast::<gdkx11::X11Window>().ok())?;
            let ts = gdkx11::x11_get_server_time(&x11_win);
            let seq = STARTUP_SEQ.fetch_add(1, Ordering::Relaxed);
            let startup_id = format_x11_startup_id(std::process::id(), seq, ts)?;
            Some(LinuxActivationToken {
                xdg_activation_token: None,
                desktop_startup_id: Some(startup_id),
            })
        }
        _ => None,
    }
}

/// Fallback for Wayland compositors that do not advertise `xdg_activation_v1`
/// (e.g., older GNOME shells using `gtk_shell1`).
#[cfg(target_os = "linux")]
fn gdk_launch_context_token(display: &gtk::gdk::Display) -> Option<String> {
    use gtk::gio::prelude::AppLaunchContextExt;
    let ctx = display.app_launch_context()?;
    let info = gtk::gio::AppInfo::default_for_uri_scheme("https")?;
    ctx.startup_notify_id(Some(&info), &[])
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(target_os = "linux")]
mod wayland {
    use std::cell::Cell;
    use std::ffi::{CStr, c_char, c_int, c_void};
    use std::ptr;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

    use gtk::glib::object::ObjectType;
    use gtk::prelude::WidgetExt;

    #[repr(transparent)]
    struct Listener<const N: usize>([*const c_void; N]);
    // SAFETY: Listener holds only immutable static C function pointers for libwayland vtables.
    unsafe impl<const N: usize> Sync for Listener<N> {}
    impl<const N: usize> Listener<N> {
        fn as_ptr(&self) -> *const *const c_void {
            self.0.as_ptr()
        }
    }

    #[repr(C)]
    struct WlMessage {
        name: *const c_char,
        signature: *const c_char,
        types: *const *const WlInterface,
    }

    #[repr(C)]
    struct WlInterface {
        name: *const c_char,
        version: c_int,
        method_count: c_int,
        methods: *const WlMessage,
        event_count: c_int,
        events: *const WlMessage,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    union WlArgument {
        i: i32,
        u: u32,
        s: *const c_char,
        o: *mut c_void,
        n: u32,
    }

    enum WlProxy {}
    enum WlEventQueue {}

    #[link(name = "wayland-client")]
    unsafe extern "C" {
        static wl_registry_interface: WlInterface;
        static wl_seat_interface: WlInterface;
        static wl_pointer_interface: WlInterface;
        static wl_keyboard_interface: WlInterface;
        static wl_touch_interface: WlInterface;
        static wl_surface_interface: WlInterface;

        fn wl_display_create_queue(display: *mut c_void) -> *mut WlEventQueue;
        fn wl_display_roundtrip_queue(display: *mut c_void, queue: *mut WlEventQueue) -> c_int;
        fn wl_event_queue_destroy(queue: *mut WlEventQueue);

        fn wl_proxy_create_wrapper(proxy: *mut c_void) -> *mut c_void;
        fn wl_proxy_wrapper_destroy(proxy_wrapper: *mut c_void);
        fn wl_proxy_set_queue(proxy: *mut WlProxy, queue: *mut WlEventQueue);
        fn wl_proxy_add_listener(
            proxy: *mut WlProxy,
            implementation: *const *const c_void,
            data: *mut c_void,
        ) -> c_int;
        fn wl_proxy_destroy(proxy: *mut WlProxy);
        fn wl_proxy_marshal_array(proxy: *mut WlProxy, opcode: u32, args: *mut WlArgument);
        fn wl_proxy_marshal_array_constructor(
            proxy: *mut WlProxy,
            opcode: u32,
            args: *mut WlArgument,
            interface: *const WlInterface,
        ) -> *mut WlProxy;
        fn wl_proxy_marshal_array_constructor_versioned(
            proxy: *mut WlProxy,
            opcode: u32,
            args: *mut WlArgument,
            interface: *const WlInterface,
            version: u32,
        ) -> *mut WlProxy;
    }

    #[link(name = "gdk-3")]
    unsafe extern "C" {
        fn gdk_wayland_display_get_wl_display(display: *mut c_void) -> *mut c_void;
        fn gdk_wayland_window_get_wl_surface(window: *mut c_void) -> *mut c_void;
    }

    unsafe extern "C" {
        fn close(fd: c_int) -> c_int;
    }

    const WL_DISPLAY_GET_REGISTRY: u32 = 1;
    const WL_REGISTRY_BIND: u32 = 0;
    const WL_SEAT_GET_POINTER: u32 = 0;
    const WL_SEAT_GET_KEYBOARD: u32 = 1;
    const WL_SEAT_GET_TOUCH: u32 = 2;
    const WL_SEAT_CAP_POINTER: u32 = 1;
    const WL_SEAT_CAP_KEYBOARD: u32 = 2;
    const WL_SEAT_CAP_TOUCH: u32 = 4;

    const XDG_ACT_DESTROY: u32 = 0;
    const XDG_ACT_GET_TOKEN: u32 = 1;
    const XDG_TOK_SET_SERIAL: u32 = 0;
    const XDG_TOK_SET_SURFACE: u32 = 2;
    const XDG_TOK_COMMIT: u32 = 3;
    const XDG_TOK_DESTROY: u32 = 4;

    /// Heap-allocated `xdg_activation_v1` + `xdg_activation_token_v1` protocol
    /// descriptors with stable addresses for the lifetime of the process.
    struct ActivationInterfaces {
        activation: *const WlInterface,
        token: *const WlInterface,
    }
    // SAFETY: ActivationInterfaces holds immutable Box::leak protocol descriptors valid for process lifetime.
    unsafe impl Send for ActivationInterfaces {}
    // SAFETY: ActivationInterfaces pointers reference immutable process-lifetime descriptors never mutated after init.
    unsafe impl Sync for ActivationInterfaces {}

    static ACTIVATION_IFACES: OnceLock<ActivationInterfaces> = OnceLock::new();

    fn activation_interfaces() -> &'static ActivationInterfaces {
        ACTIVATION_IFACES.get_or_init(|| {
            let tok_types: &'static [*const WlInterface] = Box::leak(Box::new([
                ptr::null(),
                ptr::addr_of!(wl_seat_interface),
                ptr::null(),
                ptr::addr_of!(wl_surface_interface),
                ptr::null(),
            ]));
            let tok_reqs: &'static [WlMessage] = Box::leak(Box::new([
                WlMessage {
                    name: c"set_serial".as_ptr(),
                    signature: c"uo".as_ptr(),
                    types: tok_types.as_ptr(),
                },
                WlMessage {
                    name: c"set_app_id".as_ptr(),
                    signature: c"s".as_ptr(),
                    // SAFETY: tok_types has length 5, so offset 2 stays within the leaked slice.
                    types: unsafe { tok_types.as_ptr().add(2) },
                },
                WlMessage {
                    name: c"set_surface".as_ptr(),
                    signature: c"o".as_ptr(),
                    // SAFETY: tok_types has length 5, so offset 3 stays within the leaked slice.
                    types: unsafe { tok_types.as_ptr().add(3) },
                },
                WlMessage {
                    name: c"commit".as_ptr(),
                    signature: c"".as_ptr(),
                    types: tok_types.as_ptr(),
                },
                WlMessage {
                    name: c"destroy".as_ptr(),
                    signature: c"".as_ptr(),
                    types: tok_types.as_ptr(),
                },
            ]));
            let tok_events: &'static [WlMessage] = Box::leak(Box::new([WlMessage {
                name: c"done".as_ptr(),
                signature: c"s".as_ptr(),
                // SAFETY: tok_types has length 5, so offset 4 stays within the leaked slice.
                types: unsafe { tok_types.as_ptr().add(4) },
            }]));
            let tok_iface: &'static WlInterface = Box::leak(Box::new(WlInterface {
                name: c"xdg_activation_token_v1".as_ptr(),
                version: 1,
                method_count: tok_reqs.len() as c_int,
                methods: tok_reqs.as_ptr(),
                event_count: tok_events.len() as c_int,
                events: tok_events.as_ptr(),
            }));

            let act_types: &'static [*const WlInterface] = Box::leak(Box::new([
                ptr::from_ref(tok_iface),
                ptr::null(),
                ptr::addr_of!(wl_surface_interface),
            ]));
            let act_reqs: &'static [WlMessage] = Box::leak(Box::new([
                WlMessage {
                    name: c"destroy".as_ptr(),
                    signature: c"".as_ptr(),
                    types: act_types.as_ptr(),
                },
                WlMessage {
                    name: c"get_activation_token".as_ptr(),
                    signature: c"n".as_ptr(),
                    types: act_types.as_ptr(),
                },
                WlMessage {
                    name: c"activate".as_ptr(),
                    signature: c"so".as_ptr(),
                    // SAFETY: act_types has length 3, so offset 1 stays within the leaked slice.
                    types: unsafe { act_types.as_ptr().add(1) },
                },
            ]));
            let act_iface: &'static WlInterface = Box::leak(Box::new(WlInterface {
                name: c"xdg_activation_v1".as_ptr(),
                version: 1,
                method_count: act_reqs.len() as c_int,
                methods: act_reqs.as_ptr(),
                event_count: 0,
                events: ptr::null(),
            }));

            ActivationInterfaces {
                activation: ptr::from_ref(act_iface),
                token: ptr::from_ref(tok_iface),
            }
        })
    }

    static INSTALLED: AtomicBool = AtomicBool::new(false);
    static LAST_PRESS_SERIAL: AtomicU32 = AtomicU32::new(0);

    thread_local! {
        /// Version-1 `wl_seat` bound on GDK's default queue on the GTK main thread.
        static BOUND_SEAT: Cell<*mut WlProxy> = const { Cell::new(ptr::null_mut()) };
    }

    struct SeatObserver {
        seat: *mut WlProxy,
        pointer: *mut WlProxy,
        keyboard: *mut WlProxy,
        touch: *mut WlProxy,
    }

    unsafe extern "C" fn ptr_enter(
        _d: *mut c_void,
        _p: *mut WlProxy,
        _s: u32,
        _sf: *mut c_void,
        _x: i32,
        _y: i32,
    ) {
    }
    unsafe extern "C" fn ptr_leave(_d: *mut c_void, _p: *mut WlProxy, _s: u32, _sf: *mut c_void) {}
    unsafe extern "C" fn ptr_motion(_d: *mut c_void, _p: *mut WlProxy, _t: u32, _x: i32, _y: i32) {}
    unsafe extern "C" fn ptr_button(
        _d: *mut c_void,
        _p: *mut WlProxy,
        serial: u32,
        _time: u32,
        _button: u32,
        state: u32,
    ) {
        // Only press serials (state == 1) are accepted as implicit-grab serials by Mutter.
        if state == 1 {
            LAST_PRESS_SERIAL.store(serial, Ordering::Relaxed);
        }
    }
    unsafe extern "C" fn ptr_axis(_d: *mut c_void, _p: *mut WlProxy, _t: u32, _a: u32, _v: i32) {}

    // Version 1 wl_pointer has exactly 5 events.
    static POINTER_LISTENER: Listener<5> = Listener([
        ptr_enter as *const c_void,
        ptr_leave as *const c_void,
        ptr_motion as *const c_void,
        ptr_button as *const c_void,
        ptr_axis as *const c_void,
    ]);

    unsafe extern "C" fn kbd_keymap(
        _d: *mut c_void,
        _k: *mut WlProxy,
        _format: u32,
        fd: c_int,
        _size: u32,
    ) {
        // The compositor duplicates an fd for every wl_keyboard; always close it.
        if fd >= 0 {
            // SAFETY: fd >= 0 is a keymap descriptor owned by this wl_keyboard::keymap callback and closed once.
            unsafe { close(fd) };
        }
    }
    unsafe extern "C" fn kbd_enter(
        _d: *mut c_void,
        _k: *mut WlProxy,
        _s: u32,
        _sf: *mut c_void,
        _keys: *mut c_void,
    ) {
    }
    unsafe extern "C" fn kbd_leave(_d: *mut c_void, _k: *mut WlProxy, _s: u32, _sf: *mut c_void) {}
    unsafe extern "C" fn kbd_key(
        _d: *mut c_void,
        _k: *mut WlProxy,
        serial: u32,
        _time: u32,
        _key: u32,
        state: u32,
    ) {
        if state == 1 {
            LAST_PRESS_SERIAL.store(serial, Ordering::Relaxed);
        }
    }
    unsafe extern "C" fn kbd_modifiers(
        _d: *mut c_void,
        _k: *mut WlProxy,
        _s: u32,
        _dep: u32,
        _lat: u32,
        _loc: u32,
        _grp: u32,
    ) {
    }

    // Version 1 wl_keyboard has exactly 5 events.
    static KEYBOARD_LISTENER: Listener<5> = Listener([
        kbd_keymap as *const c_void,
        kbd_enter as *const c_void,
        kbd_leave as *const c_void,
        kbd_key as *const c_void,
        kbd_modifiers as *const c_void,
    ]);

    unsafe extern "C" fn touch_down(
        _d: *mut c_void,
        _t: *mut WlProxy,
        serial: u32,
        _time: u32,
        _sf: *mut c_void,
        _id: i32,
        _x: i32,
        _y: i32,
    ) {
        LAST_PRESS_SERIAL.store(serial, Ordering::Relaxed);
    }
    unsafe extern "C" fn touch_up(
        _d: *mut c_void,
        _t: *mut WlProxy,
        _s: u32,
        _time: u32,
        _id: i32,
    ) {
    }
    unsafe extern "C" fn touch_motion(
        _d: *mut c_void,
        _t: *mut WlProxy,
        _time: u32,
        _id: i32,
        _x: i32,
        _y: i32,
    ) {
    }
    unsafe extern "C" fn touch_frame(_d: *mut c_void, _t: *mut WlProxy) {}
    unsafe extern "C" fn touch_cancel(_d: *mut c_void, _t: *mut WlProxy) {}

    // Version 1 wl_touch has exactly 5 events.
    static TOUCH_LISTENER: Listener<5> = Listener([
        touch_down as *const c_void,
        touch_up as *const c_void,
        touch_motion as *const c_void,
        touch_frame as *const c_void,
        touch_cancel as *const c_void,
    ]);

    unsafe extern "C" fn seat_capabilities(
        data: *mut c_void,
        seat: *mut WlProxy,
        capabilities: u32,
    ) {
        // SAFETY: data is the Box::into_raw SeatObserver pointer registered for this seat on the GTK main thread.
        let obs = unsafe { &mut *data.cast::<SeatObserver>() };
        if (capabilities & WL_SEAT_CAP_POINTER) != 0 && obs.pointer.is_null() {
            let mut args = [WlArgument { n: 0 }];
            // SAFETY: seat is a valid wl_seat proxy; args and wl_pointer_interface match the v1 get_pointer signature.
            let p = unsafe {
                wl_proxy_marshal_array_constructor(
                    seat,
                    WL_SEAT_GET_POINTER,
                    args.as_mut_ptr(),
                    ptr::addr_of!(wl_pointer_interface),
                )
            };
            if !p.is_null() {
                // SAFETY: p is a newly created non-null wl_pointer proxy and POINTER_LISTENER matches its 5 v1 events.
                unsafe { wl_proxy_add_listener(p, POINTER_LISTENER.as_ptr(), ptr::null_mut()) };
                obs.pointer = p;
            }
        }
        if (capabilities & WL_SEAT_CAP_KEYBOARD) != 0 && obs.keyboard.is_null() {
            let mut args = [WlArgument { n: 0 }];
            // SAFETY: seat is a valid wl_seat proxy; args and wl_keyboard_interface match the v1 get_keyboard signature.
            let k = unsafe {
                wl_proxy_marshal_array_constructor(
                    seat,
                    WL_SEAT_GET_KEYBOARD,
                    args.as_mut_ptr(),
                    ptr::addr_of!(wl_keyboard_interface),
                )
            };
            if !k.is_null() {
                // SAFETY: k is a newly created non-null wl_keyboard proxy and KEYBOARD_LISTENER matches its 5 v1 events.
                unsafe { wl_proxy_add_listener(k, KEYBOARD_LISTENER.as_ptr(), ptr::null_mut()) };
                obs.keyboard = k;
            }
        }
        if (capabilities & WL_SEAT_CAP_TOUCH) != 0 && obs.touch.is_null() {
            let mut args = [WlArgument { n: 0 }];
            // SAFETY: seat is a valid wl_seat proxy; args and wl_touch_interface match the v1 get_touch signature.
            let t = unsafe {
                wl_proxy_marshal_array_constructor(
                    seat,
                    WL_SEAT_GET_TOUCH,
                    args.as_mut_ptr(),
                    ptr::addr_of!(wl_touch_interface),
                )
            };
            if !t.is_null() {
                // SAFETY: t is a newly created non-null wl_touch proxy and TOUCH_LISTENER matches its 5 v1 events.
                unsafe { wl_proxy_add_listener(t, TOUCH_LISTENER.as_ptr(), ptr::null_mut()) };
                obs.touch = t;
            }
        }
    }

    // Version 1 wl_seat has exactly 1 event (capabilities).
    static SEAT_LISTENER: Listener<1> = Listener([seat_capabilities as *const c_void]);

    unsafe extern "C" fn seat_reg_global(
        data: *mut c_void,
        reg: *mut WlProxy,
        name: u32,
        interface: *const c_char,
        _version: u32,
    ) {
        if interface.is_null() {
            return;
        }
        // SAFETY: interface is checked non-null and libwayland passes a valid NUL-terminated C string.
        let iface = unsafe { CStr::from_ptr(interface) };
        if iface.to_bytes() != b"wl_seat" {
            return;
        }
        // SAFETY: data is the leaked SeatObserver pointer registered on this registry, dispatched only on the GTK main thread.
        let obs = unsafe { &mut *data.cast::<SeatObserver>() };
        if !obs.seat.is_null() {
            return;
        }
        let mut args = [
            WlArgument { u: name },
            WlArgument { s: interface },
            WlArgument { u: 1 },
            WlArgument { n: 0 },
        ];
        // SAFETY: reg is a valid wl_registry proxy; args match wl_registry::bind for wl_seat v1.
        let seat = unsafe {
            wl_proxy_marshal_array_constructor_versioned(
                reg,
                WL_REGISTRY_BIND,
                args.as_mut_ptr(),
                ptr::addr_of!(wl_seat_interface),
                1,
            )
        };
        if !seat.is_null() {
            obs.seat = seat;
            BOUND_SEAT.with(|cell| cell.set(seat));
            // SAFETY: seat is a non-null newly bound v1 wl_seat proxy and SEAT_LISTENER matches its 1 v1 event.
            unsafe { wl_proxy_add_listener(seat, SEAT_LISTENER.as_ptr(), data) };
        }
    }

    unsafe extern "C" fn reg_global_remove(_d: *mut c_void, _r: *mut WlProxy, _name: u32) {}

    static SEAT_REG_LISTENER: Listener<2> = Listener([
        seat_reg_global as *const c_void,
        reg_global_remove as *const c_void,
    ]);

    /// Attaches a non-invasive version-1 `wl_seat` listener on GDK's default
    /// Wayland queue so every pointer press, key press, or touch down records
    /// its serial without touching GTK internals.
    pub fn install_seat_observer(display: &gtk::gdk::Display) {
        if INSTALLED.swap(true, Ordering::SeqCst) {
            return;
        }
        let disp_ptr: *mut c_void = ObjectType::as_ptr(display).cast();
        // SAFETY: display is a live GdkWaylandDisplay checked by the caller on the GTK main thread.
        let wl_display = unsafe { gdk_wayland_display_get_wl_display(disp_ptr) };
        if wl_display.is_null() {
            return;
        }
        let mut args = [WlArgument { n: 0 }];
        // SAFETY: wl_display is a non-null wl_display proxy and args match wl_display::get_registry.
        let reg = unsafe {
            wl_proxy_marshal_array_constructor(
                wl_display.cast::<WlProxy>(),
                WL_DISPLAY_GET_REGISTRY,
                args.as_mut_ptr(),
                ptr::addr_of!(wl_registry_interface),
            )
        };
        if reg.is_null() {
            return;
        }
        let obs = Box::into_raw(Box::new(SeatObserver {
            seat: ptr::null_mut(),
            pointer: ptr::null_mut(),
            keyboard: ptr::null_mut(),
            touch: ptr::null_mut(),
        }));
        // SAFETY: reg is a non-null wl_registry proxy, SEAT_REG_LISTENER is static, and obs is leaked for the display lifetime.
        unsafe {
            wl_proxy_add_listener(reg, SEAT_REG_LISTENER.as_ptr(), obs.cast::<c_void>());
        }
    }

    struct MintState {
        activation: *mut WlProxy,
        token: Option<String>,
    }

    unsafe extern "C" fn mint_reg_global(
        data: *mut c_void,
        reg: *mut WlProxy,
        name: u32,
        interface: *const c_char,
        _version: u32,
    ) {
        if interface.is_null() {
            return;
        }
        // SAFETY: interface is checked non-null and libwayland passes a valid NUL-terminated C string.
        let iface = unsafe { CStr::from_ptr(interface) };
        if iface.to_bytes() != b"xdg_activation_v1" {
            return;
        }
        // SAFETY: data points to the stack-local MintState alive for the synchronous roundtrip on this thread.
        let st = unsafe { &mut *data.cast::<MintState>() };
        if !st.activation.is_null() {
            return;
        }
        let ifaces = activation_interfaces();
        let mut args = [
            WlArgument { u: name },
            WlArgument { s: interface },
            WlArgument { u: 1 },
            WlArgument { n: 0 },
        ];
        // SAFETY: reg is a valid wl_registry proxy and ifaces.activation is a static xdg_activation_v1 descriptor.
        st.activation = unsafe {
            wl_proxy_marshal_array_constructor_versioned(
                reg,
                WL_REGISTRY_BIND,
                args.as_mut_ptr(),
                ifaces.activation,
                1,
            )
        };
    }

    static MINT_REG_LISTENER: Listener<2> = Listener([
        mint_reg_global as *const c_void,
        reg_global_remove as *const c_void,
    ]);

    unsafe extern "C" fn token_done(data: *mut c_void, _tok: *mut WlProxy, token: *const c_char) {
        if token.is_null() {
            return;
        }
        // SAFETY: data points to the stack-local MintState alive for the synchronous roundtrip on this thread.
        let st = unsafe { &mut *data.cast::<MintState>() };
        // SAFETY: token is checked non-null and libwayland passes a valid NUL-terminated C string.
        if let Ok(s) = unsafe { CStr::from_ptr(token) }.to_str() {
            if !s.is_empty() {
                st.token = Some(s.to_owned());
            }
        }
    }

    static TOKEN_LISTENER: Listener<1> = Listener([token_done as *const c_void]);

    /// Mints an `xdg_activation_v1` token for `gtk_win` on a dedicated Wayland
    /// event queue so GDK's default queue is never re-entered or drained.
    pub fn mint_token(display: &gtk::gdk::Display, gtk_win: &gtk::ApplicationWindow) -> Option<String> {
        let gdk_win = gtk_win.window()?;
        let disp_ptr: *mut c_void = ObjectType::as_ptr(display).cast();
        let win_ptr: *mut c_void = ObjectType::as_ptr(&gdk_win).cast();
        // SAFETY: display is a live GdkWaylandDisplay pointer valid for the duration of this call.
        let wl_display = unsafe { gdk_wayland_display_get_wl_display(disp_ptr) };
        // SAFETY: gdk_win is a live GdkWaylandWindow pointer valid for the duration of this call.
        let wl_surface = unsafe { gdk_wayland_window_get_wl_surface(win_ptr) };
        if wl_display.is_null() || wl_surface.is_null() {
            return None;
        }

        // SAFETY: wl_display was verified non-null and is alive for the call.
        let queue = unsafe { wl_display_create_queue(wl_display) };
        if queue.is_null() {
            return None;
        }
        // SAFETY: wl_display is a valid non-null Wayland display proxy.
        let wrapped = unsafe { wl_proxy_create_wrapper(wl_display) };
        if wrapped.is_null() {
            // SAFETY: queue is a non-null event queue owned by this function with no attached proxies.
            unsafe { wl_event_queue_destroy(queue) };
            return None;
        }
        // SAFETY: wrapped and queue are non-null objects created above and owned by this function.
        unsafe { wl_proxy_set_queue(wrapped.cast::<WlProxy>(), queue) };

        let mut state = MintState {
            activation: ptr::null_mut(),
            token: None,
        };

        let mut reg_args = [WlArgument { n: 0 }];
        // SAFETY: wrapped is a valid wl_display wrapper on queue and args match wl_display::get_registry.
        let reg = unsafe {
            wl_proxy_marshal_array_constructor(
                wrapped.cast::<WlProxy>(),
                WL_DISPLAY_GET_REGISTRY,
                reg_args.as_mut_ptr(),
                ptr::addr_of!(wl_registry_interface),
            )
        };
        if !reg.is_null() {
            // SAFETY: reg is non-null, MINT_REG_LISTENER is static, and state outlives all dispatches on queue.
            unsafe {
                wl_proxy_add_listener(
                    reg,
                    MINT_REG_LISTENER.as_ptr(),
                    ptr::addr_of_mut!(state).cast::<c_void>(),
                );
            }
            // SAFETY: wl_display and queue are valid and non-null; state remains pinned on stack during dispatch.
            if unsafe { wl_display_roundtrip_queue(wl_display, queue) } >= 0
                && !state.activation.is_null()
            {
                let ifaces = activation_interfaces();
                let mut tok_args = [WlArgument { n: 0 }];
                // SAFETY: state.activation is a non-null xdg_activation_v1 proxy and ifaces.token is static.
                let tok = unsafe {
                    wl_proxy_marshal_array_constructor(
                        state.activation,
                        XDG_ACT_GET_TOKEN,
                        tok_args.as_mut_ptr(),
                        ifaces.token,
                    )
                };
                if !tok.is_null() {
                    // SAFETY: tok is a non-null token proxy, TOKEN_LISTENER is static, and state outlives the roundtrip.
                    unsafe {
                        wl_proxy_add_listener(
                            tok,
                            TOKEN_LISTENER.as_ptr(),
                            ptr::addr_of_mut!(state).cast::<c_void>(),
                        );
                    }
                    let serial = LAST_PRESS_SERIAL.load(Ordering::Relaxed);
                    let seat = BOUND_SEAT.with(Cell::get);
                    if serial != 0 && !seat.is_null() {
                        let mut s_args = [
                            WlArgument { u: serial },
                            WlArgument { o: seat.cast::<c_void>() },
                        ];
                        // SAFETY: tok is a live token proxy and s_args holds a valid serial and non-null wl_seat pointer.
                        unsafe {
                            wl_proxy_marshal_array(tok, XDG_TOK_SET_SERIAL, s_args.as_mut_ptr());
                        }
                    }
                    let mut sf_args = [WlArgument { o: wl_surface }];
                    // SAFETY: tok and wl_surface are valid non-null proxies; tok is committed, roundtripped, then destroyed once.
                    unsafe {
                        wl_proxy_marshal_array(tok, XDG_TOK_SET_SURFACE, sf_args.as_mut_ptr());
                        wl_proxy_marshal_array(tok, XDG_TOK_COMMIT, ptr::null_mut());
                        let _ = wl_display_roundtrip_queue(wl_display, queue);
                        wl_proxy_marshal_array(tok, XDG_TOK_DESTROY, ptr::null_mut());
                        wl_proxy_destroy(tok);
                    }
                }
                // SAFETY: state.activation is a non-null proxy owned by this function and destroyed once after tok.
                unsafe {
                    wl_proxy_marshal_array(state.activation, XDG_ACT_DESTROY, ptr::null_mut());
                    wl_proxy_destroy(state.activation);
                }
            }
            // SAFETY: reg is a non-null proxy owned by this function and destroyed once before the queue.
            unsafe { wl_proxy_destroy(reg) };
        }

        // SAFETY: wrapped and queue are non-null and all proxies assigned to queue have already been destroyed.
        unsafe {
            wl_proxy_wrapper_destroy(wrapped);
            wl_event_queue_destroy(queue);
        }

        state.token
    }
}

#[cfg(test)]
mod tests {
    use super::format_x11_startup_id;

    #[test]
    fn formats_x11_startup_id_with_server_timestamp() {
        assert_eq!(
            format_x11_startup_id(4242, 7, 987_654).as_deref(),
            Some("privacynotes-4242-7_TIME987654")
        );
    }

    #[test]
    fn rejects_zero_x11_timestamp() {
        assert_eq!(format_x11_startup_id(4242, 1, 0), None);
    }
}
