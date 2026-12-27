//! The prompt's look: the app's colors turned into GDI's, its fonts, and the
//! painted parts (the outline, the header's mark and X, the warning, the card,
//! the field's frame and the owner-drawn buttons). The window and its controls
//! are in prompt_win.rs.

use super::super::Kind;
use super::{State, ID_OK};
use std::sync::OnceLock;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{COLORREF, HWND, RECT};
use windows::Win32::Graphics::Gdi::{
    CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, FillRect, GetDC, ReleaseDC, SelectObject, SetBkMode, SetTextColor, CLEARTYPE_QUALITY,
    CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DRAW_TEXT_FORMAT, DT_CALCRECT, DT_CENTER, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, DT_WORDBREAK, HDC,
    HFONT, HGDIOBJ, OUT_DEFAULT_PRECIS, TRANSPARENT,
};
use windows::Win32::Graphics::GdiPlus::{
    GdipAddPathArc, GdipClosePathFigure, GdipCreateFromHDC, GdipCreatePath, GdipCreatePen1, GdipCreateSolidFill, GdipDeleteBrush, GdipDeleteGraphics,
    GdipDeletePath, GdipDeletePen, GdipDrawLine, GdipDrawPath, GdipFillPath, GdipSetSmoothingMode, GdiplusStartup, GdiplusStartupInput, FillModeAlternate, GpBrush,
    GpGraphics, GpPath, GpPen, GpSolidFill, SmoothingModeAntiAlias, UnitPixel,
};
use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, ODS_DISABLED, ODS_FOCUS, ODS_SELECTED};

/// 0xRRGGBB to GDI's 0x00BBGGRR.
pub(super) fn gdi(rgb: u32) -> COLORREF {
    COLORREF(((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF))
}

/// `over` at `part` of 255 on `under`, a channel at a time.
pub(super) fn blend(over: u32, under: u32, part: u32) -> u32 {
    let ch = |shift: u32| ((((over >> shift) & 0xFF) * part + ((under >> shift) & 0xFF) * (255 - part)) / 255) << shift;
    ch(16) | ch(8) | ch(0)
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
pub(super) fn measure(hdc: HDC, words: &str, font: HFONT, width: i32) -> i32 {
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

pub(super) fn font(px: f32, weight: i32, face: PCWSTR) -> HFONT {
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

/// The width `words` take on one line in `font`.
pub(super) fn measure_width(hwnd: HWND, words: &str, font: HFONT) -> i32 {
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

pub(super) fn paint(hdc: HDC, s: &State) {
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

pub(super) fn draw_button(item: &DRAWITEMSTRUCT, s: &State) {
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
