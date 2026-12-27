use super::{with, GetFocus, SetWindowPos, HWND, MSG, RECT, SWP_NOZORDER, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{VK_NEXT, VK_PRIOR, VK_TAB};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, InvalidateRect, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::UI::Controls::{SetScrollInfo, ShowScrollBar};
use windows::Win32::UI::HiDpi::GetSystemMetricsForDpi;
pub(super) use windows::Win32::UI::WindowsAndMessaging::WM_VSCROLL;
use windows::Win32::UI::WindowsAndMessaging::{
    GetScrollInfo, GetWindowRect, IsIconic, ScrollWindow, SB_BOTTOM, SB_LINEDOWN, SB_LINEUP, SB_PAGEDOWN, SB_PAGEUP,
    SB_THUMBPOSITION, SB_THUMBTRACK, SB_TOP, SB_VERT, SCROLLBAR_COMMAND, SCROLLINFO, SIF_ALL, SIF_POS, SM_CXVSCROLL, WM_KEYDOWN, WM_MOUSEWHEEL,
};

pub(super) fn work_area(owner: HWND) -> Option<RECT> {
    let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    // SAFETY: owner is held by the guard and info is a sized stack output.
    unsafe { GetMonitorInfoW(MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST), &mut info) }.as_bool().then_some(info.rcWork)
}

pub(super) fn bar_width(dpi: u32) -> i32 {
    // SAFETY: the owner DPI is nonzero.
    unsafe { GetSystemMetricsForDpi(SM_CXVSCROLL, dpi) }
}

fn prompt_axis(start: i32, end: i32, low: i32, high: i32, size: i32) -> Option<i32> {
    let last = high.checked_sub(size)?;
    if last < low { return None }
    let center = i64::from(start) + (i64::from(end) - i64::from(start) - i64::from(size)) / 2;
    Some(center.clamp(i64::from(low), i64::from(last)) as i32)
}

pub(super) fn position(owner: HWND, hwnd: HWND, w: RECT, width: i32, height: i32, bar: i32) -> bool {
    let page = height.min(w.bottom - w.top);
    let width = if page < height { width + bar } else { width };
    let mut o = RECT::default();
    // SAFETY: the guard holds both windows and the rectangles are stack outputs.
    unsafe {
        if IsIconic(owner).as_bool() || GetWindowRect(owner, &mut o).is_err() { o = w }
        let Some(x) = prompt_axis(o.left, o.right, w.left, w.right, width) else { return false };
        let Some(y) = prompt_axis(o.top, o.bottom, w.top, w.bottom, page) else { return false };
        if SetWindowPos(hwnd, None, x, y, width, page, SWP_NOZORDER).is_err() { return false }
        if page < height {
            let info = SCROLLINFO { cbSize: size(), fMask: SIF_ALL, nPage: page as u32, nMax: height - 1, ..Default::default() };
            if ShowScrollBar(hwnd, SB_VERT, true).is_err() { return false }
            SetScrollInfo(hwnd, SB_VERT, &info, true);
        }
    }
    true
}

fn size() -> u32 { std::mem::size_of::<SCROLLINFO>() as u32 }

fn scroll(hwnd: HWND, target: impl FnOnce(i32, i32, i32) -> i32) -> bool {
    let mut info = SCROLLINFO { cbSize: size(), fMask: SIF_ALL, ..Default::default() };
    // SAFETY: hwnd is the live popup, info is a stack SCROLLINFO.
    if unsafe { GetScrollInfo(hwnd, SB_VERT, &mut info) }.is_err() || info.nPage == 0 { return false }
    let old = info.nPos;
    info.fMask = SIF_POS;
    info.nPos = target(old, info.nPage as i32, info.nMax + 1);
    // SAFETY: SetScrollInfo clamps to the legal range and returns the actual position.
    let dy = old - unsafe { SetScrollInfo(hwnd, SB_VERT, &info, true) };
    if dy == 0 { return true }
    // Move the painted backgrounds and hit boxes with the real child controls.
    with(|s| {
        let l = &mut s.layout;
        for rect in [&mut l.header, &mut l.close, &mut l.card, &mut l.field].into_iter().chain(l.warn.iter_mut()) {
            rect.top += dy;
            rect.bottom += dy;
        }
        for y in &mut l.dividers { *y += dy; }
    });
    // SAFETY: a null scroll rectangle moves all children of the live popup.
    unsafe {
        let _ = ScrollWindow(hwnd, 0, dy, None, None);
        let _ = InvalidateRect(Some(hwnd), None, false);
    }
    true
}

pub(super) fn scroll_bar(hwnd: HWND, param: WPARAM) {
    scroll(hwnd, |old, page, height| match SCROLLBAR_COMMAND((param.0 & 0xffff) as i32) {
        SB_TOP => 0,
        SB_BOTTOM => height,
        SB_LINEUP => old - 32,
        SB_LINEDOWN => old + 32,
        SB_PAGEUP => old - page,
        SB_PAGEDOWN => old + page,
        SB_THUMBPOSITION | SB_THUMBTRACK => (param.0 >> 16) as i32,
        _ => old,
    });
}

fn reveal_row(old: i32, page: i32, height: i32, top: i32, bottom: i32) -> i32 {
    old.min(top).max(bottom - page).clamp(0, (height - page).max(0))
}

pub(super) fn follow_focus(hwnd: HWND) {
    let (mut control, mut window) = (RECT::default(), RECT::default());
    // SAFETY: both rectangles are stack outputs. A missing focus fails the query.
    unsafe {
        if GetWindowRect(GetFocus(), &mut control).is_err() || GetWindowRect(hwnd, &mut window).is_err() { return }
    }
    scroll(hwnd, |old, page, height| {
        reveal_row(old, page, height, old + control.top - window.top - 8, old + control.bottom - window.top + 8)
    });
}

pub(super) fn tab(msg: &MSG) -> bool {
    msg.message == WM_KEYDOWN && msg.wParam.0 == usize::from(VK_TAB.0)
}

pub(super) fn navigate(hwnd: HWND, msg: &MSG) -> bool {
    match (msg.message, msg.wParam.0) {
        (WM_MOUSEWHEEL, value) => scroll(hwnd, |old, _, _| old - (value >> 16) as i16 as i32),
        (WM_KEYDOWN, k) if k == usize::from(VK_PRIOR.0) => scroll(hwnd, |old, page, _| old - page),
        (WM_KEYDOWN, k) if k == usize::from(VK_NEXT.0) => scroll(hwnd, |old, page, _| old + page),
        (WM_KEYDOWN, _) => { follow_focus(hwnd); false }
        _ => false,
    }
}

#[test]
fn prompt_fits_the_work_area() {
    assert_eq!(prompt_axis(-1200, -800, -1000, 0, 440), Some(-1000));
    assert_eq!(prompt_axis(600, 1000, 20, 800, 400), Some(400));
    assert_eq!(prompt_axis(20, 800, 20, 800, 400), Some(210));
    assert_eq!(prompt_axis(20, 800, 20, 800, 900), None);
}

#[test]
fn short_work_areas_keep_the_whole_form_reachable() {
    for (height, page) in [(780, 480), (1560, 620), (2340, 768), (480, 900)] {
        let mut offset = 0;
        for fraction in [20, 35, 75, 95, 35] {
            let top = height * fraction / 100;
            let bottom = top + height / 20;
            offset = reveal_row(offset, page, height, top, bottom);
            assert!(offset <= top && bottom <= offset + page);
            assert!((0..=(height - page).max(0)).contains(&offset));
        }
    }
}
