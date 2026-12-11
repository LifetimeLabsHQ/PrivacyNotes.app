//! Windows: the own storage prompt as a window of the app's own (own-storage.md,
//! PR 4, rule 12), drawn natively in the app's look, light or dark as the app
//! is: the heading, one line that says what to do, a warning where the kind of
//! storage changes, the storage it will reach as labelled rows, the field, and
//! a button that says what it does. No web view is in it, so no script of the
//! page can read what is typed.
//!
//! It is a popup owned by the main window, which is disabled while it is open
//! (rule 13: the main window takes no input), centred over it, and it runs its
//! own message loop on the calling thread. The secret goes into a password
//! edit control: Windows answers no other process's request for its text, and
//! the text is read once, on the action button, then cleared before the window
//! goes. Enter answers, Escape, the X and Alt+F4 cancel; Tab moves between the
//! field and the buttons; paste works. The key ID or user name is a row, so
//! there is no user box to change. Every word is a real control, not paint, so
//! a screen reader reads the window, which takes the heading as its name; each
//! value and the field carry their label as their name (oleacc's dynamic
//! annotation), since outside a dialog box a label before a control is not
//! taken as its name.

use super::{Ask, Kind, Reply, NOTE, TITLE};
use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint, FillRect, GetDC, InvalidateRect, ReleaseDC, ScreenToClient,
    SelectObject, SetBkColor, SetBkMode, SetTextColor, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DRAW_TEXT_FORMAT, DT_CALCRECT,
    DT_CENTER, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, DT_WORDBREAK, FW_MEDIUM, FW_NORMAL, FW_SEMIBOLD, HBRUSH, HDC, HFONT, HGDIOBJ,
    OUT_DEFAULT_PRECIS, PAINTSTRUCT, TRANSPARENT,
};
use windows::Win32::Graphics::GdiPlus::{
    GdipAddPathArc, GdipClosePathFigure, GdipCreateFromHDC, GdipCreatePath, GdipCreatePen1, GdipCreateSolidFill, GdipDeleteBrush, GdipDeleteGraphics,
    GdipDeletePath, GdipDeletePen, GdipDrawLine, GdipDrawPath, GdipFillPath, GdipSetSmoothingMode, GdiplusStartup, GdiplusStartupInput, FillModeAlternate, GpBrush,
    GpGraphics, GpPath, GpPen, GpSolidFill, SmoothingModeAntiAlias, UnitPixel,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Accessibility::{CAccPropServices, IAccPropServices, PROPID_ACC_NAME};
use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, EM_GETLINECOUNT, EM_SETMARGINS, ODS_DISABLED, ODS_FOCUS, ODS_SELECTED};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{EnableWindow, GetActiveWindow, GetFocus, IsWindowEnabled, SetActiveWindow, SetFocus};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetDlgCtrlID, GetForegroundWindow, GetMessageW, GetWindow, GetWindowRect, GetWindowTextLengthW,
    GetWindowTextW, IsChild, IsDialogMessageW, KillTimer, LoadCursorW, PostMessageW, RegisterClassExW, SendMessageW, SetForegroundWindow, SetTimer, SetWindowPos,
    SetWindowTextW, ShowWindow, TranslateMessage, GW_OWNER, WA_INACTIVE, WM_ACTIVATE, WM_APP, WM_TIMER, GWL_STYLE, MA_NOACTIVATEANDEAT, PM_NOREMOVE,
    PeekMessageW, STYLESTRUCT, SWP_NOACTIVATE, WINDOWPOS, WM_ENABLE, WM_KEYFIRST, WM_KEYLAST, WM_MOUSEACTIVATE, WM_SETFOCUS, WM_STYLECHANGING,
    WM_WINDOWPOSCHANGING, WS_DISABLED,
    BN_CLICKED, BS_OWNERDRAW, CHILDID_SELF, CS_DROPSHADOW, EN_CHANGE, EN_KILLFOCUS, EN_SETFOCUS, ES_AUTOHSCROLL, ES_MULTILINE, ES_PASSWORD,
    ES_READONLY, HMENU, HTCAPTION, IDC_ARROW, MSG, OBJID_CLIENT, SWP_NOZORDER, SW_SHOW, WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLOSE, WM_COMMAND,
    WM_CTLCOLOREDIT, WM_CTLCOLORSTATIC, WM_DRAWITEM, WM_ERASEBKGND, WM_LBUTTONUP, WM_NCHITTEST, WM_PAINT, WM_SETFONT, WNDCLASSEXW, WS_CHILD,
    WS_POPUP, WS_TABSTOP, WS_VISIBLE,
};

/// The ids IsDialogMessage sends for Enter and Escape.
const ID_OK: usize = 1;
const ID_CANCEL: usize = 2;
const ID_FIELD: usize = 10;
const ID_SUB: usize = 12;
const ID_TITLE: usize = 13;
const ID_LABEL: usize = 14;
const ID_NOTE: usize = 15;
const ID_LEAD: usize = 16;
const ID_WARN: usize = 17;
/// A row's label is `ID_KEY + n`, its value `ID_VALUE + n`.
const ID_KEY: usize = 100;
const ID_VALUE: usize = 200;
/// A static control's styles (SystemServices' STATIC_STYLES, a feature this crate does not take for two numbers).
const SS_LEFT: u32 = 0x0000;
const SS_NOPREFIX: u32 = 0x0080;
/// Posted to the window when it loses the activation, so its loop wakes and takes it back from main (`hold`).
const WM_TAKE_BACK: u32 = WM_APP + 1;
/// The timer that wakes the loop to look at main between messages of its own (`hold`).
const HOLD_TIMER: usize = 1;
const HOLD_EVERY_MS: u32 = 50;
/// The id of the subclass on main while a prompt is open (`Guard`, `main_proc`).
const MAIN_SUBCLASS: usize = 0x504E_5331;
/// The prompt main hands everything to while one is open: its window, `RESERVED`
/// while it is being made, 0 when none is open. One prompt at a time, in the
/// whole app; `main_proc` reads it on the main thread.
static HELD: AtomicIsize = AtomicIsize::new(0);
const RESERVED: isize = -1;
/// How long the main thread has to put the subclass on before the prompt gives up.
const HOOK_WAIT: Duration = Duration::from_secs(5);

/// Runs a job on the main thread (tauri's `run_on_main_thread`); false when it
/// could not be queued.
pub(super) type OnMain<'a> = &'a dyn Fn(Box<dyn FnOnce() + Send>) -> bool;

/// The app's colours (packages/web/src/index.css), light and dark.
#[derive(Clone, Copy)]
struct Palette {
    bg: u32,
    text: u32,
    soft: u32,
    muted: u32,
    card: u32,
    card_line: u32,
    line: u32,
    focus: u32,
    primary: u32,
    on_primary: u32,
    warn: u32,
}

const LIGHT: Palette = Palette {
    bg: 0xFFFFFF,
    text: 0x0A0A0A,
    soft: 0x404040,
    muted: 0x6A6A6A,
    card: 0xF7F8FA,
    card_line: 0xE7E9EE,
    line: 0xD4D4D4,
    focus: 0x1E40AF,
    primary: 0x1E40AF,
    on_primary: 0xFFFFFF,
    warn: 0xB45309,
};

const DARK: Palette = Palette {
    bg: 0x2A2725,
    text: 0xD9D4CC,
    soft: 0xBDB6AC,
    muted: 0x958E84,
    card: 0x22201E,
    card_line: 0x3A3632,
    line: 0x4A4642,
    focus: 0x4A90D9,
    primary: 0x3D78B4,
    on_primary: 0xFFFFFF,
    warn: 0xFFB900,
};

/// 0xRRGGBB to GDI's 0x00BBGGRR.
fn gdi(rgb: u32) -> COLORREF {
    COLORREF(((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF))
}

/// `over` at `part` of 255 on `under`, a channel at a time.
fn blend(over: u32, under: u32, part: u32) -> u32 {
    let ch = |shift: u32| ((((over >> shift) & 0xFF) * part + ((under >> shift) & 0xFF) * (255 - part)) / 255) << shift;
    ch(16) | ch(8) | ch(0)
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Where each painted part sits, in client pixels.
#[derive(Default, Clone)]
struct Layout {
    width: i32,
    height: i32,
    header: RECT,
    close: RECT,
    warn: Option<RECT>,
    card: RECT,
    /// The lines between rows, as y.
    dividers: Vec<i32>,
    field: RECT,
}

struct Fonts {
    small: HFONT,
    body: HFONT,
    value: HFONT,
    mono: HFONT,
    label: HFONT,
    title: HFONT,
    logo: HFONT,
}

struct State {
    palette: Palette,
    kind: Kind,
    action: String,
    layout: Layout,
    scale: f32,
    fonts: Fonts,
    brush_bg: HBRUSH,
    brush_card: HBRUSH,
    brush_warn: HBRUSH,
    field_hwnd: HWND,
    ok_hwnd: HWND,
    focused: bool,
    /// Set once: the window then leaves its loop.
    done: Option<Reply>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

/// Runs `f` with the state, if there is one. Never call a function that sends
/// this window a message from inside `f`: the borrow would be taken twice.
fn with<T>(f: impl FnOnce(&mut State) -> T) -> Option<T> {
    STATE.with(|s| s.try_borrow_mut().ok().and_then(|mut s| s.as_mut().map(f)))
}

fn gdiplus() -> bool {
    static STARTED: OnceLock<bool> = OnceLock::new();
    *STARTED.get_or_init(|| {
        let input = GdiplusStartupInput { GdiplusVersion: 1, ..Default::default() };
        let mut token = 0usize;
        // SAFETY: input specifies GDI+ v1, token is a valid out-pointer, and startup runs once via OnceLock.
        unsafe { GdiplusStartup(&mut token, &input, std::ptr::null_mut()) }.0 == 0
    })
}

/// A rounded rectangle, smoothed, filled and or outlined.
fn rounded(hdc: HDC, r: RECT, radius: f32, fill: Option<u32>, line: Option<(u32, f32)>) {
    if !gdiplus() {
        return;
    }
    // SAFETY: hdc is a valid paint DC and GDI+ is initialized; every created GDI+ handle is deleted before returning.
    unsafe {
        let mut g: *mut GpGraphics = std::ptr::null_mut();
        if GdipCreateFromHDC(hdc, &mut g).0 != 0 {
            return;
        }
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
        let mut path: *mut GpPath = std::ptr::null_mut();
        GdipCreatePath(FillModeAlternate, &mut path);
        let inset = line.map_or(0.0, |(_, w)| w / 2.0);
        let (x, y) = (r.left as f32 + inset, r.top as f32 + inset);
        let (w, h) = ((r.right - r.left) as f32 - 2.0 * inset - 1.0, (r.bottom - r.top) as f32 - 2.0 * inset - 1.0);
        let d = (radius * 2.0).min(w).min(h);
        GdipAddPathArc(path, x, y, d, d, 180.0, 90.0);
        GdipAddPathArc(path, x + w - d, y, d, d, 270.0, 90.0);
        GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0.0, 90.0);
        GdipAddPathArc(path, x, y + h - d, d, d, 90.0, 90.0);
        GdipClosePathFigure(path);
        if let Some(color) = fill {
            let mut brush: *mut GpSolidFill = std::ptr::null_mut();
            GdipCreateSolidFill(0xFF00_0000 | color, &mut brush);
            GdipFillPath(g, brush.cast::<GpBrush>(), path);
            GdipDeleteBrush(brush.cast::<GpBrush>());
        }
        if let Some((color, width)) = line {
            let mut pen: *mut GpPen = std::ptr::null_mut();
            GdipCreatePen1(0xFF00_0000 | color, width, UnitPixel, &mut pen);
            GdipDrawPath(g, pen, path);
            GdipDeletePen(pen);
        }
        GdipDeletePath(path);
        GdipDeleteGraphics(g);
    }
}

/// The close X as two smooth strokes: a font's X can come from the colour emoji font.
fn cross(hdc: HDC, r: RECT, color: u32, width: f32) {
    if !gdiplus() {
        return;
    }
    // SAFETY: hdc is a valid paint DC and GDI+ is initialized; pen and graphics handles are deleted before returning.
    unsafe {
        let mut g: *mut GpGraphics = std::ptr::null_mut();
        if GdipCreateFromHDC(hdc, &mut g).0 != 0 {
            return;
        }
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
        let mut pen: *mut GpPen = std::ptr::null_mut();
        GdipCreatePen1(0xFF00_0000 | color, width, UnitPixel, &mut pen);
        let (l, t, rt, b) = (r.left as f32, r.top as f32, r.right as f32, r.bottom as f32);
        GdipDrawLine(g, pen, l, t, rt, b);
        GdipDrawLine(g, pen, l, b, rt, t);
        GdipDeletePen(pen);
        GdipDeleteGraphics(g);
    }
}

fn text(hdc: HDC, words: &str, font: HFONT, color: u32, mut r: RECT, format: DRAW_TEXT_FORMAT) {
    let mut units: Vec<u16> = words.encode_utf16().collect();
    // SAFETY: hdc and font are valid GDI handles, units is a live UTF-16 buffer, and the prior font is restored.
    unsafe {
        let old = SelectObject(hdc, HGDIOBJ(font.0));
        SetBkMode(hdc, TRANSPARENT);
        SetTextColor(hdc, gdi(color));
        DrawTextW(hdc, &mut units, &mut r, format | DT_NOPREFIX);
        SelectObject(hdc, old);
    }
}

/// The height `words` take at `width` in `font`.
fn measure(hdc: HDC, words: &str, font: HFONT, width: i32) -> i32 {
    let mut units: Vec<u16> = words.encode_utf16().collect();
    let mut r = RECT { left: 0, top: 0, right: width, bottom: 0 };
    // SAFETY: hdc and font are valid GDI handles, units is a live UTF-16 buffer, and the prior font is restored.
    unsafe {
        let old = SelectObject(hdc, HGDIOBJ(font.0));
        DrawTextW(hdc, &mut units, &mut r, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX | DT_LEFT);
        SelectObject(hdc, old);
    }
    r.bottom - r.top
}

fn font(px: f32, weight: i32, face: PCWSTR) -> HFONT {
    // SAFETY: face is a static NUL-terminated wide font name and CreateFontW takes value parameters only.
    unsafe {
        CreateFontW(
            -(px.round() as i32),
            0,
            0,
            0,
            weight,
            0,
            0,
            0,
            DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS,
            CLIP_DEFAULT_PRECIS,
            CLEARTYPE_QUALITY,
            0,
            face,
        )
    }
}

fn class() -> PCWSTR {
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    let name = w!("PrivacyNotesStoragePrompt");
    // SAFETY: WNDCLASSEXW has cbSize set, proc_ is a valid window procedure, and registration runs once via OnceLock.
    REGISTERED.get_or_init(|| unsafe {
        let instance: HINSTANCE = GetModuleHandleW(None).map(|m| HINSTANCE(m.0)).unwrap_or_default();
        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            style: CS_DROPSHADOW,
            lpfnWndProc: Some(proc_),
            hInstance: instance,
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            lpszClassName: name,
            ..Default::default()
        };
        RegisterClassExW(&wc) != 0
    });
    name
}

/// Names for screen readers: each control's label as its name, while the
/// window is open.
struct Names(Option<IAccPropServices>, Vec<HWND>);

impl Names {
    fn new() -> Self {
        // Any apartment will do: the thread may have joined one before.
        // SAFETY: Initializes STA COM on this modal thread and creates CAccPropServices in-process.
        let services = unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            CoCreateInstance(&CAccPropServices, None, CLSCTX_INPROC_SERVER).ok()
        };
        Names(services, Vec::new())
    }

    fn name(&mut self, control: HWND, name: &str) {
        let Some(services) = &self.0 else { return };
        let name = wide(name);
        // SAFETY: services is a live IAccPropServices COM proxy, control is a live child HWND, and name is NUL-terminated UTF-16.
        if unsafe { services.SetHwndPropStr(control, OBJID_CLIENT.0 as u32, CHILDID_SELF, PROPID_ACC_NAME, PCWSTR(name.as_ptr())) }.is_ok() {
            self.1.push(control);
        }
    }

    fn clear(&self) {
        let Some(services) = &self.0 else { return };
        for &control in &self.1 {
            // SAFETY: services is live and each control HWND is still alive because clear runs before DestroyWindow.
            let _ = unsafe { services.ClearHwndProps(control, OBJID_CLIENT.0 as u32, CHILDID_SELF, &[PROPID_ACC_NAME]) };
        }
    }
}

/// Show `ask` over `owner` and wait for the person. `on_main` runs a job on the
/// thread that owns `owner`.
pub(super) fn ask(owner: HWND, dark: bool, ask: &Ask, on_main: OnMain<'_>) -> Result<Reply, &'static str> {
    if STATE.with(|s| s.borrow().is_some()) {
        return Err("busy");
    }
    // Before this thread has a window, so the wait answers no message main sends it.
    let mut guard = Guard::install(owner, on_main)?;
    let palette = if dark { DARK } else { LIGHT };
    // SAFETY: GetDpiForWindow safely returns 0 if owner is invalid, which the fallback handles.
    let dpi = unsafe { GetDpiForWindow(owner) };
    let scale = if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 };
    let px = |v: f32| (v * scale).round() as i32;
    let face = w!("Segoe UI");
    let fonts = Fonts {
        small: font(12.0 * scale, FW_NORMAL.0 as i32, face),
        body: font(13.0 * scale, FW_NORMAL.0 as i32, face),
        value: font(13.0 * scale, FW_SEMIBOLD.0 as i32, face),
        mono: font(12.5 * scale, FW_MEDIUM.0 as i32, w!("Consolas")),
        label: font(12.5 * scale, FW_SEMIBOLD.0 as i32, face),
        title: font(19.0 * scale, FW_SEMIBOLD.0 as i32, face),
        logo: font(11.5 * scale, 700, face),
    };
    let secret = ask.kind == Kind::Secret;
    let width = px(440.0);
    let pad = px(22.0);
    let inner = width - 2 * pad;

    // SAFETY: GetModuleHandleW(None) queries the current executable module handle with no pointer arguments.
    let instance: HINSTANCE = unsafe { GetModuleHandleW(None) }.map(|m| HINSTANCE(m.0)).unwrap_or_default();
    // Its name for a screen reader is the heading; the app's own name is in the header.
    let caption = wide(if ask.heading.is_empty() { TITLE } else { ask.heading });
    // SAFETY: class() is registered, caption is NUL-terminated UTF-16, and owner/instance are valid handles.
    let hwnd = unsafe {
        CreateWindowExW(WINDOW_EX_STYLE(0), class(), PCWSTR(caption.as_ptr()), WS_POPUP, 0, 0, width, px(300.0), Some(owner), None, Some(instance), None)
    }
    .map_err(|_| "failed")?;
    guard.arm(hwnd);
    let corner = DWMWCP_ROUND;
    // SAFETY: hwnd is live and &corner points to a stack DWM_WINDOW_CORNER_PREFERENCE with matching byte size.
    let _ = unsafe {
        DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, std::ptr::from_ref(&corner).cast::<c_void>(), std::mem::size_of_val(&corner) as u32)
    };
    // SAFETY: hwnd and instance are live and class is a static NUL-terminated wide control class name.
    let child = |class: PCWSTR, style: u32, id: usize| unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            w!(""),
            WINDOW_STYLE(WS_CHILD.0 | WS_VISIBLE.0 | style),
            0,
            0,
            10,
            10,
            Some(hwnd),
            Some(HMENU(id as *mut c_void)),
            Some(instance),
            None,
        )
        .map_err(|_| "failed")
    };
    // SAFETY: h is a live child HWND, f is a live HFONT, and words is NUL-terminated UTF-16 for SetWindowTextW.
    let put = |h: HWND, words: &str, f: HFONT| unsafe {
        SendMessageW(h, WM_SETFONT, Some(WPARAM(f.0 as usize)), Some(LPARAM(1)));
        let words = wide(words);
        let _ = SetWindowTextW(h, PCWSTR(words.as_ptr()));
    };
    // SAFETY: h is a live child HWND owned by this thread.
    let place = |h: HWND, r: RECT| unsafe {
        let _ = SetWindowPos(h, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER);
    };
    let words_control = |id: usize, words: &str, f: HFONT| -> Result<HWND, &'static str> {
        let h = child(w!("STATIC"), SS_LEFT | SS_NOPREFIX, id)?;
        put(h, words, f);
        Ok(h)
    };
    let mut names = Names::new();

    // The controls, in the order a screen reader and Tab meet them.
    let sub = words_control(ID_SUB, TITLE, fonts.small)?;
    let title = words_control(ID_TITLE, ask.heading, fonts.title)?;
    let lead = words_control(ID_LEAD, &ask.lead, fonts.body)?;
    let warn = match ask.warning {
        Some(w) => Some(words_control(ID_WARN, w, fonts.body)?),
        None => None,
    };
    let mut rows = Vec::new();
    for (n, (label, value)) in ask.rows.iter().enumerate() {
        let k = words_control(ID_KEY + n, label, fonts.body)?;
        // A value is a read-only edit: it wraps a long host or folder at any
        // character, as plain text cannot, and can be selected and copied.
        let v = child(w!("EDIT"), (ES_MULTILINE | ES_READONLY) as u32, ID_VALUE + n)?;
        put(v, value, if matches!(*label, "Access key" | "Account") { fonts.mono } else { fonts.value });
        names.name(v, label);
        rows.push((k, v));
    }
    let (field_label, field_hwnd, note) = if secret {
        let l = words_control(ID_LABEL, ask.field, fonts.label)?;
        let f = child(w!("EDIT"), WS_TABSTOP.0 | (ES_PASSWORD | ES_AUTOHSCROLL) as u32, ID_FIELD)?;
        put(f, "", fonts.body);
        // SAFETY: f is a live EDIT control HWND created on this thread.
        unsafe { SendMessageW(f, EM_SETMARGINS, Some(WPARAM(3)), Some(LPARAM(0))) };
        names.name(f, ask.field);
        let n = words_control(ID_NOTE, ask.note.unwrap_or(NOTE), fonts.small)?;
        (Some(l), f, Some(n))
    } else {
        (None, HWND::default(), None)
    };
    let cancel_hwnd = child(w!("BUTTON"), WS_TABSTOP.0 | BS_OWNERDRAW as u32, ID_CANCEL)?;
    let ok_hwnd = child(w!("BUTTON"), WS_TABSTOP.0 | BS_OWNERDRAW as u32, ID_OK)?;
    put(cancel_hwnd, "Cancel", fonts.label);
    put(ok_hwnd, ask.action, fonts.label);
    // An empty field answers nothing.
    // SAFETY: ok_hwnd is a live child BUTTON HWND created on this thread.
    let _ = unsafe { EnableWindow(ok_hwnd, !secret) };

    // The layout, measured with the fonts it is drawn in.
    // SAFETY: hwnd is a live window on this thread and the returned DC is paired with ReleaseDC below.
    let dc = unsafe { GetDC(Some(hwnd)) };
    let line_body = measure(dc, "Ag", fonts.value, 100);
    let mut y = pad;
    let header = RECT { left: pad, top: y, right: width - pad, bottom: y + px(20.0) };
    let close = RECT { left: width - pad - px(22.0), top: y - px(2.0), right: width - pad + px(2.0), bottom: y + px(22.0) };
    place(sub, RECT { left: pad + px(26.0), top: y + px(2.0), right: close.left - px(4.0), bottom: header.bottom });
    y = header.bottom + px(14.0);
    let h = measure(dc, ask.heading, fonts.title, inner);
    place(title, RECT { left: pad, top: y, right: width - pad, bottom: y + h });
    y += h + px(4.0);
    let h = measure(dc, &ask.lead, fonts.body, inner);
    place(lead, RECT { left: pad, top: y, right: width - pad, bottom: y + h });
    y += h;
    let warn_rect = warn.map(|w| {
        let h = measure(dc, ask.warning.unwrap_or(""), fonts.body, inner - px(22.0));
        let r = RECT { left: pad, top: y + px(12.0), right: width - pad, bottom: y + px(12.0) + h + px(16.0) };
        place(w, RECT { left: r.left + px(11.0), top: r.top + px(8.0), right: r.right - px(11.0), bottom: r.top + px(8.0) + h });
        y = r.bottom;
        r
    });
    y += px(12.0);
    let card_top = y;
    y += px(4.0);
    let key_w = px(92.0);
    let value_left = pad + px(12.0) + key_w + px(10.0);
    let value_w = width - pad - px(12.0) - value_left;
    let mut dividers = Vec::new();
    for (n, (k, v)) in rows.iter().enumerate() {
        if n > 0 {
            dividers.push(y);
        }
        let top = y + px(8.0);
        place(*v, RECT { left: value_left, top, right: value_left + value_w, bottom: top + line_body });
        // SAFETY: *v is a live multiline EDIT HWND created on this thread.
        let lines = unsafe { SendMessageW(*v, EM_GETLINECOUNT, None, None) }.0.max(1) as i32;
        let value_h = lines * line_body;
        place(*v, RECT { left: value_left, top, right: value_left + value_w, bottom: top + value_h });
        place(*k, RECT { left: pad + px(12.0), top, right: pad + px(12.0) + key_w, bottom: top + line_body });
        y = top + value_h + px(8.0);
    }
    y += px(4.0);
    let card = RECT { left: pad, top: card_top, right: width - pad, bottom: y };
    let field = if let (Some(l), Some(n)) = (field_label, note) {
        let lh = measure(dc, ask.field, fonts.label, inner);
        place(l, RECT { left: pad, top: y + px(16.0), right: width - pad, bottom: y + px(16.0) + lh });
        y += px(16.0) + lh + px(6.0);
        let field = RECT { left: pad, top: y, right: width - pad, bottom: y + px(38.0) };
        let edit_h = line_body + px(4.0);
        place(field_hwnd, RECT { left: field.left + px(12.0), top: field.top + (px(38.0) - edit_h) / 2, right: field.right - px(12.0), bottom: field.top + (px(38.0) - edit_h) / 2 + edit_h });
        y = field.bottom + px(8.0);
        let nh = measure(dc, ask.note.unwrap_or(NOTE), fonts.small, inner);
        let note_rect = RECT { left: pad, top: y, right: width - pad, bottom: y + nh };
        place(n, note_rect);
        y = note_rect.bottom;
        field
    } else {
        RECT::default()
    };
    // SAFETY: dc was obtained from GetDC(Some(hwnd)) above and is released once here.
    unsafe { ReleaseDC(Some(hwnd), dc) };
    let button_h = px(34.0);
    let top = y + px(18.0);
    let ok_w = px(96.0).max(measure_width(hwnd, ask.action, fonts.label) + px(32.0));
    let cancel_w = px(88.0);
    let ok_r = RECT { left: width - pad - ok_w, top, right: width - pad, bottom: top + button_h };
    let cancel_r = RECT { left: ok_r.left - px(8.0) - cancel_w, top, right: ok_r.left - px(8.0), bottom: top + button_h };
    place(cancel_hwnd, cancel_r);
    place(ok_hwnd, ok_r);
    let height = ok_r.bottom + pad;

    let layout = Layout { width, height, header, close, warn: warn_rect, card, dividers, field };
    // SAFETY: CreateSolidBrush takes a COLORREF value and the returned brush is deleted on exit.
    let brush_bg = unsafe { CreateSolidBrush(gdi(palette.bg)) };
    // SAFETY: CreateSolidBrush takes a COLORREF value and the returned brush is deleted on exit.
    let brush_card = unsafe { CreateSolidBrush(gdi(palette.card)) };
    // SAFETY: CreateSolidBrush takes a COLORREF value and the returned brush is deleted on exit.
    let brush_warn = unsafe { CreateSolidBrush(gdi(blend(palette.warn, palette.bg, 30))) };
    STATE.with(|s| {
        *s.borrow_mut() = Some(State {
            palette,
            kind: ask.kind,
            action: ask.action.to_string(),
            layout,
            scale,
            fonts,
            brush_bg,
            brush_card,
            brush_warn,
            field_hwnd,
            ok_hwnd,
            focused: false,
            done: None,
        })
    });

    // Centred over the main window, which takes no input while this is open.
    let mut o = RECT::default();
    // SAFETY: hwnd, owner, field_hwnd, and ok_hwnd are live handles on this modal session and o is a stack RECT.
    unsafe {
        let _ = GetWindowRect(owner, &mut o);
        let x = o.left + ((o.right - o.left) - width) / 2;
        let y = o.top + ((o.bottom - o.top) - height) / 2;
        let _ = SetWindowPos(hwnd, None, x, y.max(o.top), width, height, SWP_NOZORDER);
        let _ = EnableWindow(owner, false);
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(Some(if secret { field_hwnd } else { ok_hwnd }));
        SetTimer(Some(hwnd), HOLD_TIMER, HOLD_EVERY_MS, None);
    }

    let mut msg = MSG::default();
    while with(|s| s.done.is_none()).unwrap_or(false) {
        // SAFETY: msg is a valid stack MSG out-pointer on this thread's message loop.
        let got = unsafe { GetMessageW(&mut msg, None, 0, 0) };
        if got.0 <= 0 {
            break;
        }
        // SAFETY: hwnd is live and msg was populated by GetMessageW above.
        unsafe {
            if !IsDialogMessageW(hwnd, &msg).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        hold(hwnd, owner, if secret { field_hwnd } else { ok_hwnd });
    }

    let state = STATE.with(|s| s.borrow_mut().take());
    // SAFETY: field_hwnd and hwnd are still live until drop(guard) destroys hwnd after KillTimer.
    unsafe {
        if secret {
            let _ = SetWindowTextW(field_hwnd, w!(""));
        }
        names.clear();
        let _ = KillTimer(Some(hwnd), HOLD_TIMER);
        // Main is enabled again before this window goes, so the focus goes back to it, not to another app.
        drop(guard);
        let _ = SetForegroundWindow(owner);
    }
    let Some(state) = state else { return Err("failed") };
    // SAFETY: hwnd is already destroyed so none of these owned fonts or brushes remain selected in any DC.
    unsafe {
        let f = &state.fonts;
        for font in [f.small, f.body, f.value, f.mono, f.label, f.title, f.logo] {
            let _ = DeleteObject(HGDIOBJ(font.0));
        }
        for brush in [state.brush_bg, state.brush_card, state.brush_warn] {
            let _ = DeleteObject(HGDIOBJ(brush.0));
        }
    }
    Ok(state.done.unwrap_or(Reply::Cancel))
}

/// Main's half of the hold while the prompt is open: a subclass on main, which
/// only main's own thread can put on or take off, so both go through `on_main`.
/// A full screen or a maximize from the page (main holds both grants, plugin
/// commands never pass the gate, and `element.requestFullscreen()` needs no
/// grant) runs on the main thread: tao rewrites main's style without
/// WS_DISABLED and, for a full screen, activates it, and wry then moves the
/// focus into the web view, a window of the WebView2 process; the keys meant
/// for the field reached the page (measured on the Windows VM, S1-1).
/// `main_proc` stops each step as it happens. Dropping the guard lets main go
/// at once (`HELD`), enables it again, closes the prompt's window and takes the
/// subclass off; it runs on every way out of `ask`, an error or a panic too.
struct Guard<'a> {
    owner: HWND,
    prompt: Option<HWND>,
    on_main: OnMain<'a>,
}

impl<'a> Guard<'a> {
    fn install(owner: HWND, on_main: OnMain<'a>) -> Result<Self, &'static str> {
        if HELD.compare_exchange(0, RESERVED, Ordering::SeqCst, Ordering::SeqCst).is_err() {
            return Err("busy");
        }
        // From here on, every way out takes it off again.
        let guard = Guard { owner, prompt: None, on_main };
        let (tx, rx) = channel();
        let main = owner.0 as isize;
        let queued = on_main(Box::new(move || {
            // SAFETY: Runs on main's UI thread via on_main; main_proc is a valid SUBCLASSPROC with unique id MAIN_SUBCLASS.
            let on = unsafe { SetWindowSubclass(HWND(main as *mut c_void), Some(main_proc), MAIN_SUBCLASS, 0) }.as_bool();
            let _ = tx.send(on);
        }));
        if !queued {
            return Err("failed");
        }
        let until = Instant::now() + HOOK_WAIT;
        loop {
            match rx.recv_timeout(Duration::from_millis(10)) {
                Ok(true) => return Ok(guard),
                Ok(false) | Err(RecvTimeoutError::Disconnected) => return Err("failed"),
                Err(RecvTimeoutError::Timeout) if Instant::now() >= until => return Err("failed"),
                // A message another thread sends to this one is answered here.
                Err(RecvTimeoutError::Timeout) => {
                    let mut msg = MSG::default();
                    // SAFETY: msg is a valid stack MSG out-pointer polled with PM_NOREMOVE on this thread.
                    let _ = unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE) };
                }
            }
        }
    }

    /// From now on main hands everything to `prompt`.
    fn arm(&mut self, prompt: HWND) {
        self.prompt = Some(prompt);
        HELD.store(prompt.0 as isize, Ordering::SeqCst);
    }
}

impl Drop for Guard<'_> {
    fn drop(&mut self) {
        HELD.store(0, Ordering::SeqCst);
        // SAFETY: self.owner and self.prompt are the modal session handles; prompt is destroyed once on Drop.
        unsafe {
            let _ = EnableWindow(self.owner, true);
            if let Some(prompt) = self.prompt {
                let _ = DestroyWindow(prompt);
            }
        }
        let main = self.owner.0 as isize;
        // SAFETY: Runs on main's UI thread via on_main; RemoveWindowSubclass matches the earlier SetWindowSubclass id.
        let _ = (self.on_main)(Box::new(move || unsafe {
            let main = HWND(main as *mut c_void);
            let _ = RemoveWindowSubclass(main, Some(main_proc), MAIN_SUBCLASS);
            // A style rewrite that was under way as the prompt closed may have
            // put WS_DISABLED back after the enable above; this runs after it.
            if !IsWindowEnabled(main).as_bool() {
                let _ = EnableWindow(main, true);
            }
            // Main kept a focus it swallowed: set it again so wry hands it to the web view.
            if GetFocus() == main {
                let _ = SetFocus(None);
                let _ = SetFocus(Some(main));
            }
        }));
    }
}

/// Main's messages while a prompt is open, on the main thread, before tao's and
/// wry's own: main stays disabled through a style rewrite, so no click reaches
/// it or its web view and no focus can go into either; a move or resize does
/// not activate it; a click does not either; an activation all the same hands
/// back to the prompt without main or the web view taking the focus, and keys
/// main gets meanwhile are dropped. With no prompt open it passes everything on.
unsafe extern "system" fn main_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    let prompt = HELD.load(Ordering::SeqCst);
    if prompt == 0 || prompt == RESERVED {
        // SAFETY: Forwards the unhandled message from main_proc with the exact parameters supplied by ComCtl32.
        return unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
    }
    let take_back = || {
        // SAFETY: prompt is a non-zero active prompt HWND stored in HELD; PostMessageW fails harmlessly if already closed.
        let _ = unsafe { PostMessageW(Some(HWND(prompt as *mut c_void)), WM_TAKE_BACK, WPARAM(0), LPARAM(0)) };
    };
    match msg {
        WM_STYLECHANGING if wparam.0 as isize == GWL_STYLE.0 as isize && lparam.0 != 0 => {
            // SAFETY: For WM_STYLECHANGING with GWL_STYLE, Windows guarantees non-zero lparam points to a mutable STYLESTRUCT.
            let style = unsafe { &mut *(lparam.0 as *mut STYLESTRUCT) };
            style.styleNew |= WS_DISABLED.0;
        }
        WM_WINDOWPOSCHANGING if lparam.0 != 0 => {
            // SAFETY: For WM_WINDOWPOSCHANGING, Windows guarantees non-zero lparam points to a mutable WINDOWPOS.
            let pos = unsafe { &mut *(lparam.0 as *mut WINDOWPOS) };
            pos.flags |= SWP_NOACTIVATE;
        }
        WM_ENABLE if wparam.0 != 0 => {
            // SAFETY: hwnd is the live subclassed main window handle passed into main_proc.
            let _ = unsafe { EnableWindow(hwnd, false) };
            take_back();
            return LRESULT(0);
        }
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATEANDEAT as isize),
        WM_ACTIVATE if (wparam.0 & 0xFFFF) as u32 != WA_INACTIVE => {
            take_back();
            return LRESULT(0);
        }
        WM_SETFOCUS | WM_KEYFIRST..=WM_KEYLAST => {
            take_back();
            return LRESULT(0);
        }
        _ => {}
    }
    // SAFETY: Forwards the message to the next subclass handler with the exact parameters passed to main_proc.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

/// The prompt's half: whatever got past `main_proc`, main is disabled again and
/// the activation and the focus come back to the prompt, so what is typed lands
/// in the field rather than nowhere; while the prompt is in front the focus
/// stays on one of its controls. It runs after every message of this thread,
/// and on `HOLD_TIMER` and `WM_TAKE_BACK` also inside a loop that runs within
/// a message (a drag of the header, the field's menu); `main_proc` posts
/// `WM_TAKE_BACK` the moment main is activated.
fn hold(hwnd: HWND, owner: HWND, target: HWND) {
    // SAFETY: hwnd, owner, and target are live window handles for the active modal prompt.
    unsafe {
        if IsWindowEnabled(owner).as_bool() {
            let _ = EnableWindow(owner, false);
        }
        let front = GetForegroundWindow();
        if front == owner {
            let _ = SetForegroundWindow(hwnd);
        } else if GetActiveWindow() == owner {
            let _ = SetActiveWindow(hwnd);
        } else if front != hwnd || IsChild(hwnd, GetFocus()).as_bool() {
            return;
        }
        let _ = SetFocus(Some(target));
    }
}

/// The width `words` take on one line in `font`.
fn measure_width(hwnd: HWND, words: &str, font: HFONT) -> i32 {
    let mut units: Vec<u16> = words.encode_utf16().collect();
    let mut r = RECT::default();
    // SAFETY: hwnd and font are valid GDI handles; the DC is released and prior font restored before returning.
    unsafe {
        let dc = GetDC(Some(hwnd));
        let old = SelectObject(dc, HGDIOBJ(font.0));
        DrawTextW(dc, &mut units, &mut r, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
        SelectObject(dc, old);
        ReleaseDC(Some(hwnd), dc);
    }
    r.right - r.left
}

/// The field's text, read once and wiped from the buffer it was read into.
fn take_secret(field: HWND) -> Option<String> {
    // SAFETY: field is the live password EDIT HWND owned by this thread.
    let len = unsafe { GetWindowTextLengthW(field) };
    if len <= 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize + 1];
    // SAFETY: buf has len + 1 u16 slots matching GetWindowTextLengthW above.
    let n = unsafe { GetWindowTextW(field, &mut buf) }.max(0) as usize;
    let secret = String::from_utf16(&buf[..n]).ok();
    for slot in buf.iter_mut() {
        // SAFETY: slot is a valid aligned mutable reference inside buf, zeroed volatilely to wipe the secret.
        unsafe { std::ptr::write_volatile(slot, 0) };
    }
    secret
}

fn finish(reply: Reply) {
    with(|s| {
        if s.done.is_none() {
            s.done = Some(reply);
        }
    });
}

fn inside(r: &RECT, x: i32, y: i32) -> bool {
    x >= r.left && x < r.right && y >= r.top && y < r.bottom
}

unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            // SAFETY: hwnd is live inside WM_PAINT, ps is a stack PAINTSTRUCT, and EndPaint is called below.
            let hdc = unsafe { BeginPaint(hwnd, &mut ps) };
            with(|s| paint(hdc, s));
            // SAFETY: ps was initialized by BeginPaint(hwnd, &mut ps) above.
            let _ = unsafe { EndPaint(hwnd, &ps) };
            LRESULT(0)
        }
        WM_NCHITTEST => {
            // The header row moves the window, as a title bar would; the X does not.
            let mut p = POINT { x: (lparam.0 & 0xFFFF) as i16 as i32, y: ((lparam.0 >> 16) & 0xFFFF) as i16 as i32 };
            // SAFETY: hwnd is live and p is a valid stack POINT.
            let _ = unsafe { ScreenToClient(hwnd, &mut p) };
            let on_header = with(|s| inside(&s.layout.header, p.x, p.y) && !inside(&s.layout.close, p.x, p.y)).unwrap_or(false);
            if on_header {
                LRESULT(HTCAPTION as isize)
            } else {
                // SAFETY: Forwards unhandled WM_NCHITTEST to DefWindowProcW with Win32-supplied message arguments.
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }
        }
        WM_LBUTTONUP => {
            let (x, y) = ((lparam.0 & 0xFFFF) as i16 as i32, ((lparam.0 >> 16) & 0xFFFF) as i16 as i32);
            if with(|s| inside(&s.layout.close, x, y)).unwrap_or(false) {
                finish(Reply::Cancel);
            }
            LRESULT(0)
        }
        WM_CLOSE => {
            finish(Reply::Cancel);
            LRESULT(0)
        }
        WM_ACTIVATE => {
            // Losing the activation wakes the loop at once, which takes it back if main took it (`hold`).
            if (wparam.0 & 0xFFFF) as u32 == WA_INACTIVE {
                // SAFETY: hwnd is the live prompt window handle passed into proc_.
                let _ = unsafe { PostMessageW(Some(hwnd), WM_TAKE_BACK, WPARAM(0), LPARAM(0)) };
            }
            // SAFETY: Forwards WM_ACTIVATE to DefWindowProcW with Win32-supplied message arguments.
            unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
        }
        WM_TAKE_BACK | WM_TIMER => {
            // Here too, for a loop that runs inside a message and never returns to `ask`'s own.
            let target = with(|s| if s.kind == Kind::Secret { s.field_hwnd } else { s.ok_hwnd });
            // SAFETY: hwnd is the live prompt window handle passed into proc_.
            if let (Some(target), Ok(owner)) = (target, unsafe { GetWindow(hwnd, GW_OWNER) }) {
                hold(hwnd, owner, target);
            }
            LRESULT(0)
        }
        WM_COMMAND => {
            let id = wparam.0 & 0xFFFF;
            let code = ((wparam.0 >> 16) & 0xFFFF) as u32;
            match (id, code) {
                (ID_OK, c) if c == BN_CLICKED => {
                    let (kind, field) = with(|s| (s.kind, s.field_hwnd)).unwrap_or((Kind::Confirm, HWND::default()));
                    match kind {
                        Kind::Confirm => finish(Reply::Yes),
                        Kind::Secret => {
                            if let Some(secret) = take_secret(field) {
                                finish(Reply::Secret(secret));
                            }
                        }
                    }
                }
                (ID_CANCEL, c) if c == BN_CLICKED => finish(Reply::Cancel),
                (ID_FIELD, c) if c == EN_CHANGE => {
                    let (field, ok) = with(|s| (s.field_hwnd, s.ok_hwnd)).unwrap_or_default();
                    // SAFETY: field is the live child EDIT HWND from thread-local State.
                    let filled = unsafe { GetWindowTextLengthW(field) } > 0;
                    // SAFETY: ok is the live child BUTTON HWND from thread-local State.
                    let _ = unsafe { EnableWindow(ok, filled) };
                }
                (ID_FIELD, c) if c == EN_SETFOCUS || c == EN_KILLFOCUS => {
                    let r = with(|s| {
                        s.focused = c == EN_SETFOCUS;
                        s.layout.field
                    });
                    if let Some(r) = r {
                        // SAFETY: hwnd is live and &r points to a valid stack RECT.
                        let _ = unsafe { InvalidateRect(Some(hwnd), Some(&r), false) };
                    }
                }
                _ => {}
            }
            LRESULT(0)
        }
        WM_CTLCOLOREDIT | WM_CTLCOLORSTATIC => {
            let hdc = HDC(wparam.0 as *mut c_void);
            // SAFETY: For WM_CTLCOLOR*, Windows passes the child control HWND in lparam.
            let id = unsafe { GetDlgCtrlID(HWND(lparam.0 as *mut c_void)) } as usize;
            with(|s| {
                let p = s.palette;
                let (fg, bg, brush) = match id {
                    ID_SUB | ID_NOTE => (p.muted, p.bg, s.brush_bg),
                    ID_LEAD | ID_LABEL => (p.soft, p.bg, s.brush_bg),
                    ID_WARN => (p.warn, blend(p.warn, p.bg, 30), s.brush_warn),
                    k if (ID_KEY..ID_VALUE).contains(&k) => (p.muted, p.card, s.brush_card),
                    v if v >= ID_VALUE => (p.text, p.card, s.brush_card),
                    _ => (p.text, p.bg, s.brush_bg),
                };
                // SAFETY: For WM_CTLCOLOR*, Windows passes a valid control HDC in wparam.
                unsafe {
                    SetTextColor(hdc, gdi(fg));
                    SetBkColor(hdc, gdi(bg));
                }
                LRESULT(brush.0 as isize)
            })
            .unwrap_or(LRESULT(0))
        }
        WM_DRAWITEM => {
            // SAFETY: For WM_DRAWITEM, Windows guarantees lparam points to a valid DRAWITEMSTRUCT for the duration of the message.
            let item = unsafe { &*(lparam.0 as *const DRAWITEMSTRUCT) };
            with(|s| draw_button(item, s));
            LRESULT(1)
        }
        // SAFETY: Forwards unhandled messages to DefWindowProcW with Win32-supplied arguments.
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

fn paint(hdc: HDC, s: &State) {
    let p = s.palette;
    let l = &s.layout;
    let px = |v: f32| (v * s.scale).round() as i32;
    let all = RECT { left: 0, top: 0, right: l.width, bottom: l.height };
    // SAFETY: hdc is the active BeginPaint DC, &all is a valid stack RECT, and s.brush_bg is a live HBRUSH.
    unsafe { FillRect(hdc, &all, s.brush_bg) };
    // A thin outline, as the app's own windows have.
    rounded(hdc, all, px(10.0) as f32, None, Some((p.line, 1.0)));
    // The header: the app's mark and the X; its name is a control beside the mark.
    let mark = RECT { left: l.header.left, top: l.header.top + px(1.0), right: l.header.left + px(18.0), bottom: l.header.top + px(19.0) };
    rounded(hdc, mark, px(5.0) as f32, Some(p.primary), None);
    text(hdc, "P", s.fonts.logo, p.on_primary, mark, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    let (cx, cy, arm) = ((l.close.left + l.close.right) / 2, (l.close.top + l.close.bottom) / 2, px(5.0));
    cross(hdc, RECT { left: cx - arm, top: cy - arm, right: cx + arm, bottom: cy + arm }, p.muted, 1.4 * s.scale);
    if let Some(w) = l.warn {
        rounded(hdc, w, px(8.0) as f32, Some(blend(p.warn, p.bg, 30)), Some((blend(p.warn, p.bg, 110), 1.0)));
    }
    rounded(hdc, l.card, px(8.0) as f32, Some(p.card), Some((p.card_line, 1.0)));
    for &y in &l.dividers {
        let line = RECT { left: l.card.left + px(12.0), top: y, right: l.card.right - px(12.0), bottom: y + 1 };
        // SAFETY: CreateSolidBrush takes a COLORREF value and the returned brush is deleted immediately below.
        let brush = unsafe { CreateSolidBrush(gdi(p.card_line)) };
        // SAFETY: hdc is the active paint DC, &line is a valid stack RECT, and brush is owned and deleted once here.
        unsafe {
            FillRect(hdc, &line, brush);
            let _ = DeleteObject(HGDIOBJ(brush.0));
        }
    }
    if s.kind == Kind::Secret {
        let (color, width) = if s.focused { (p.focus, 1.5 * s.scale) } else { (p.line, 1.0) };
        rounded(hdc, l.field, px(8.0) as f32, Some(p.bg), Some((color, width)));
    }
}

fn draw_button(item: &DRAWITEMSTRUCT, s: &State) {
    let p = s.palette;
    let primary = item.CtlID as usize == ID_OK;
    let disabled = item.itemState.0 & ODS_DISABLED.0 != 0;
    let pressed = item.itemState.0 & ODS_SELECTED.0 != 0;
    let focus = item.itemState.0 & ODS_FOCUS.0 != 0;
    let r = item.rcItem;
    // SAFETY: item.hDC is a valid owner-draw DC supplied by WM_DRAWITEM, &r is a stack RECT, and s.brush_bg is live.
    unsafe { FillRect(item.hDC, &r, s.brush_bg) };
    let radius = 8.0 * s.scale;
    let (fill, line, label) = if primary {
        let fill = if disabled { p.line } else { p.primary };
        (Some(fill), None, if disabled { p.muted } else { p.on_primary })
    } else {
        (Some(p.bg), Some((p.line, 1.0)), p.text)
    };
    let fill = fill.map(|c| if pressed { shade(c) } else { c });
    rounded(item.hDC, r, radius, fill, line);
    if focus {
        // The focus ring, just inside the button's edge.
        let ring = RECT { left: r.left + 1, top: r.top + 1, right: r.right - 1, bottom: r.bottom - 1 };
        rounded(item.hDC, ring, radius, None, Some((p.focus, 1.5 * s.scale)));
    }
    let words = if primary { s.action.as_str() } else { "Cancel" };
    text(item.hDC, words, s.fonts.label, label, r, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
}

/// A colour a little darker, for a pressed button.
fn shade(rgb: u32) -> u32 {
    let f = |c: u32| (c * 85 / 100) & 0xFF;
    (f(rgb >> 16) << 16) | (f((rgb >> 8) & 0xFF) << 8) | f(rgb & 0xFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_go_to_gdi_order() {
        assert_eq!(gdi(0x1E40AF).0, 0xAF401E);
        assert_eq!(gdi(0xFFFFFF).0, 0xFFFFFF);
    }

    #[test]
    fn a_pressed_button_is_darker_in_every_channel() {
        let d = shade(0x3D78B4);
        assert!((d >> 16) < 0x3D && ((d >> 8) & 0xFF) < 0x78 && (d & 0xFF) < 0xB4);
    }

    #[test]
    fn the_warning_tint_lies_between_the_amber_and_the_background() {
        assert_eq!(blend(0xB45309, 0xFFFFFF, 0), 0xFFFFFF);
        assert_eq!(blend(0xB45309, 0xFFFFFF, 255), 0xB45309);
        let t = blend(0xFFB900, 0x2A2725, 30);
        assert!((t >> 16) > 0x2A && (t >> 16) < 0xFF);
    }
}
