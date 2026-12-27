//! Native print for macOS and iOS, bound with `msg_send!` so no package enters
//! Cargo.lock. WKWebView's `window.print()` silently does nothing, so the iframe
//! path in `export.ts` fails there. The note is loaded into a throwaway WKWebView
//! under the app's root view (WebKit throttles a windowless one) and torn down in
//! the print UI's completion callback. On macOS the UI must not block the main
//! thread: pages come from content-process replies, so a blocked one prints empty.

use crate::PrintPageNumbers;
use block2::RcBlock;
use objc2::encode::{Encode, Encoding};
use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::sel;
use objc2::AnyThread;
#[cfg(target_os = "macos")]
use objc2::DefinedClass;
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
use std::cell::Cell;
#[cfg(target_os = "macos")]
use std::cell::RefCell;
use std::sync::Mutex;

const FOOTER_INSET_X: f64 = 56.7; // 20mm in points, matching export.ts @page margins
const MARGIN_TOP_PT: f64 = 51.02; // 18mm in points, matching export.ts @page top margin
const FOOTER_FONT_SIZE: f64 = 9.0;
const FOOTER_GRAY: f64 = 0.42; // #6a6a6a, matching export.ts

/// Shared across threads: AppKit's `NSPrintOperation` defaults to
/// `canSpawnSeparateThread = YES` on `WKWebView`, so `drawPageBorderWithSize:`
/// and `printOperationDidRun:` execute on a background printing thread rather
/// than the main thread where `present()` sets this up.
static ACTIVE_PAGE_NUMBERS: Mutex<Option<PrintPageNumbers>> = Mutex::new(None);
/// Optional `#rrggbb` page background fill for the outer `@page` margins on
/// macOS/iOS when page numbers move the 18mm/20mm margins off `.page` onto
/// `@page` (WebKit ignores `@page { background }` and clips `body::before`
/// inside those margins).
static ACTIVE_PAGE_BG: Mutex<Option<(f64, f64, f64)>> = Mutex::new(None);

fn set_active_page_numbers(pn: Option<PrintPageNumbers>) {
    *ACTIVE_PAGE_NUMBERS
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = pn;
}

fn active_page_numbers() -> Option<PrintPageNumbers> {
    ACTIVE_PAGE_NUMBERS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

fn set_active_page_bg(bg: Option<(f64, f64, f64)>) {
    *ACTIVE_PAGE_BG
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = bg;
}

fn active_page_bg() -> Option<(f64, f64, f64)> {
    *ACTIVE_PAGE_BG
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

fn parse_hex_rgb(raw: &str) -> Option<(f64, f64, f64)> {
    let hex = raw.trim().strip_prefix('#')?;
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let r = u8::from_str_radix(hex.get(0..2)?, 16).ok()? as f64 / 255.0;
    let g = u8::from_str_radix(hex.get(2..4)?, 16).ok()? as f64 / 255.0;
    let b = u8::from_str_radix(hex.get(4..6)?, 16).ok()? as f64 / 255.0;
    Some((r, g, b))
}

fn format_page_label(pn: &PrintPageNumbers, page: isize, total: isize) -> String {
    if pn.format == "number" || total <= 0 {
        page.to_string()
    } else {
        format!("{page} / {total}")
    }
}

fn alignment_for(pn: &PrintPageNumbers) -> isize {
    match pn.placement.as_str() {
        "left" => 0,  // NSTextAlignmentLeft
        "right" => 2, // NSTextAlignmentRight
        _ => 1,       // NSTextAlignmentCenter
    }
}

/// Build the `{ NSFont, NSColor, NSParagraphStyle }` dictionary for drawing
/// the page-number footer string on AppKit (macOS) or UIKit (iOS).
unsafe fn footer_attributes(pn: &PrintPageNumbers) -> Option<Retained<AnyObject>> {
    #[cfg(target_os = "macos")]
    let font_class = AnyClass::get(c"NSFont")?;
    #[cfg(target_os = "ios")]
    let font_class = AnyClass::get(c"UIFont")?;

    #[cfg(target_os = "macos")]
    let color_class = AnyClass::get(c"NSColor")?;
    #[cfg(target_os = "ios")]
    let color_class = AnyClass::get(c"UIColor")?;

    let style_class = AnyClass::get(c"NSMutableParagraphStyle")?;
    let dict_class = AnyClass::get(c"NSMutableDictionary")?;

    let font: Retained<AnyObject> = msg_send![font_class, systemFontOfSize: FOOTER_FONT_SIZE];
    #[cfg(target_os = "macos")]
    let color: Retained<AnyObject> = msg_send![
        color_class,
        colorWithCalibratedWhite: FOOTER_GRAY,
        alpha: 1.0f64
    ];
    #[cfg(target_os = "ios")]
    let color: Retained<AnyObject> = msg_send![
        color_class,
        colorWithWhite: FOOTER_GRAY,
        alpha: 1.0f64
    ];
    let style: Retained<AnyObject> = msg_send![style_class, new];
    let _: () = msg_send![&*style, setAlignment: alignment_for(pn)];

    let dict: Retained<AnyObject> = msg_send![dict_class, dictionaryWithCapacity: 3usize];
    let k_font = NSString::from_str("NSFont");
    let k_color = NSString::from_str("NSColor");
    let k_para = NSString::from_str("NSParagraphStyle");
    let _: () = msg_send![&*dict, setObject: &*font, forKey: &*k_font];
    let _: () = msg_send![&*dict, setObject: &*color, forKey: &*k_color];
    let _: () = msg_send![&*dict, setObject: &*style, forKey: &*k_para];
    Some(dict)
}

/// A4 at 96dpi. Only the initial layout: both print paths re-lay the document
/// out for whatever paper the user picks in the print UI.
const PAGE_WIDTH: f64 = 794.0;
const PAGE_HEIGHT: f64 = 1123.0;

/// How long to let the document settle before printing. Every image is already
/// inlined as a data URI by the caller, so this normally passes on the first
/// tick; the ceiling is only there so a document that never finishes loading
/// still reaches the print UI instead of hanging silently.
const POLL_SECONDS: f64 = 0.1;
const POLL_TICKS: u32 = 50;

/// Loads `html` into a throwaway webview and presents the OS print UI for it.
///
/// Returns as soon as the work is queued on the main thread - the print UI
/// outlives the call, and the user's choices inside it are their own business.
/// Every UI step below has to be on the main thread: AppKit and UIKit both
/// require it, and WKWebView is main-thread-only in the first place.
pub fn print(
    app: &tauri::AppHandle,
    html: String,
    job_name: String,
    page_numbers: Option<PrintPageNumbers>,
    page_bg: Option<String>,
    held: crate::gate::Dialog,
) -> Result<(), String> {
    let parsed_bg = page_bg.as_deref().and_then(parse_hex_rgb);
    app.run_on_main_thread(move || {
        load_offline(html, held, move |webview, guard| {
            present(webview, &job_name, page_numbers, parsed_bg, guard);
        });
    })
    .map_err(|e| e.to_string())
}

pub(crate) fn load_offline(
    html: String,
    held: crate::gate::Dialog,
    ready: impl FnOnce(Retained<AnyObject>, PrintGuard) + 'static,
) {
    let Some(store_class) = AnyClass::get(c"WKContentRuleListStore") else { return };
    let job = Cell::new(Some((html, ready, held)));
    let compiled = RcBlock::new(move |rules: *mut AnyObject, error: *mut AnyObject| {
        let Some((html, ready, held)) = job.take() else { return };
        if !error.is_null() || rules.is_null() {
            eprintln!("print: offline rules unavailable");
            return;
        }
        // SAFETY: WebKit supplies a live rule list on the main thread for this callback.
        let Some((webview, guard)) = build_webview(unsafe { &*rules }, held) else { return };
        attach(&webview);
        let html = NSString::from_str(&html);
        // SAFETY: The configured view and HTML are live on the main thread. nil gives about:blank.
        unsafe {
            let _: *mut AnyObject = msg_send![
                &*webview, loadHTMLString: &*html, baseURL: std::ptr::null_mut::<AnyObject>(),
            ];
        }
        print_when_loaded(webview, guard, ready);
    });
    // SAFETY: WebKit copies the completion block. Only the fixed policy goes into the rule store.
    unsafe {
        let store: Retained<AnyObject> = msg_send![store_class, defaultStore];
        let _: () = msg_send![&*store,
            compileContentRuleListForIdentifier: &*NSString::from_str("PrivacyNotesOfflinePrint"),
            encodedContentRuleList: &*NSString::from_str(PRINT_RULES),
            completionHandler: &*compiled,
        ];
    }
}

// Navigation policy alone misses CSS, fonts and images. The initial document
// has no base URL. See offline_print_accepts_only_the_initial_document_and_inline_data.
const PRINT_RULES: &str = r#"[
    {"trigger":{"url-filter":".*"},"action":{"type":"block"}},
    {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}},
    {"trigger":{"url-filter":"^about:blank$"},"action":{"type":"ignore-previous-rules"}}
]"#;

fn print_navigation_allowed(url: &str) -> bool {
    url == "about:blank" || url.starts_with("data:")
}

objc2::define_class!(
    // SAFETY: NSObject has no subclassing requirements. WebKit calls the delegate on the main thread.
    #[unsafe(super(objc2_foundation::NSObject))]
    #[ivars = ()]
    struct PrintNavigation;

    impl PrintNavigation {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(&self, _view: &AnyObject, action: &AnyObject, decision: &block2::DynBlock<dyn Fn(isize)>) {
            // SAFETY: WKNavigationAction supplies an NSURLRequest. Missing URLs cancel the navigation.
            let url = unsafe {
                let request: Retained<AnyObject> = msg_send![action, request];
                let url: Option<Retained<AnyObject>> = msg_send![&*request, URL];
                url.and_then(|u| msg_send![&*u, absoluteString])
            };
            let allow = url.is_some_and(|s: Retained<NSString>| print_navigation_allowed(&s.to_string()));
            decision.call((isize::from(allow),));
        }
    }
);

// WKWebView's delegate is weak. Keep it and the prompt gate until the sheet finishes.
pub(crate) struct PrintGuard {
    _navigation: Retained<PrintNavigation>,
    _dialog: crate::gate::Dialog,
}

fn build_webview(rules: &AnyObject, held: crate::gate::Dialog) -> Option<(Retained<AnyObject>, PrintGuard)> {
    let class = AnyClass::get(c"WKWebView")?;
    let config_class = AnyClass::get(c"WKWebViewConfiguration")?;
    let store_class = AnyClass::get(c"WKWebsiteDataStore")?;
    let nav = PrintNavigation::alloc().set_ivars(());
    // SAFETY: These WebKit objects and the delegate are created and configured on the main thread before loading.
    unsafe {
        let navigation: Retained<PrintNavigation> = msg_send![super(nav), init];
        let config: Retained<AnyObject> = msg_send![config_class, new];
        let store: Retained<AnyObject> = msg_send![store_class, nonPersistentDataStore];
        let _: () = msg_send![&*config, setWebsiteDataStore: &*store];
        let prefs: Retained<AnyObject> = msg_send![&*config, preferences];
        let _: () = msg_send![&*prefs, setJavaScriptEnabled: Bool::NO];
        let page: Retained<AnyObject> = msg_send![&*config, defaultWebpagePreferences];
        let _: () = msg_send![&*page, setAllowsContentJavaScript: Bool::NO];
        let controller: Retained<AnyObject> = msg_send![&*config, userContentController];
        let _: () = msg_send![&*controller, addContentRuleList: rules];
        let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(PAGE_WIDTH, PAGE_HEIGHT));
        let alloc: objc2::rc::Allocated<AnyObject> = msg_send![class, alloc];
        let webview: Retained<AnyObject> = msg_send![alloc, initWithFrame: frame, configuration: &*config];
        let _: () = msg_send![&*webview, setNavigationDelegate: &*navigation];
        Some((webview, PrintGuard { _navigation: navigation, _dialog: held }))
    }
}

/// A main-thread timer bounds the wait for layout while the delegate handles navigation.
fn print_when_loaded(
    webview: Retained<AnyObject>,
    guard: PrintGuard,
    ready: impl FnOnce(Retained<AnyObject>, PrintGuard) + 'static,
) {
    let Some(class) = AnyClass::get(c"NSTimer") else {
        return;
    };
    let ticks_left = Cell::new(POLL_TICKS);
    let job = Cell::new(Some((guard, ready)));

    let tick = RcBlock::new(move |timer: *mut AnyObject| {
        // SAFETY: Runs on the main thread inside NSTimer callback; webview is a live retained WKWebView.
        let loading: Bool = unsafe { msg_send![&*webview, isLoading] };
        if loading.as_bool() && ticks_left.get() > 0 {
            ticks_left.set(ticks_left.get() - 1);
            return;
        }

        // Take owned copies onto the stack BEFORE invalidating: invalidating
        // releases the timer's copy of this very block, which is the only one
        // left, so everything the closure captured is freed mid-call.
        let Some((guard, ready)) = job.take() else { return };
        let webview = webview.clone();
        // SAFETY: timer is the live NSTimer passed to its own callback; captured values were cloned onto the stack first.
        unsafe {
            let _: () = msg_send![timer, invalidate];
        }
        ready(webview, guard);
    });

    // SAFETY: Runs on the main thread; NSTimer copies tick and holds it until invalidate.
    unsafe {
        let _: Retained<AnyObject> = msg_send![
            class,
            scheduledTimerWithTimeInterval: POLL_SECONDS,
            repeats: Bool::YES,
            block: &*tick,
        ];
    }
}

/// Parents the webview under the app's own root view, at the bottom of the
/// z-order so the opaque UI hides it.
fn attach(webview: &AnyObject) {
    let Some(host) = host_view() else {
        return;
    };
    // SAFETY: Runs on the main thread; host and webview are live NSView/UIView instances.
    unsafe {
        #[cfg(target_os = "macos")]
        {
            // NSWindowBelow: under every sibling, i.e. behind the whole app.
            let _: () = msg_send![
                &*host,
                addSubview: webview,
                positioned: -1isize,
                relativeTo: std::ptr::null_mut::<AnyObject>(),
            ];
        }
        #[cfg(target_os = "ios")]
        {
            let _: () = msg_send![&*host, insertSubview: webview, atIndex: 0isize];
        }
    }
}

/// The app's root view: the key window's content view on macOS, the key window
/// itself on iOS. `keyWindow` is null while the app is in the background or
/// (on iOS) under some scene setups, hence the fallbacks.
#[cfg(target_os = "macos")]
fn host_view() -> Option<Retained<AnyObject>> {
    let window = host_window()?;
    // SAFETY: Runs on the main thread; window is a live NSWindow and Retained::retain handles null.
    unsafe {
        let view: *mut AnyObject = msg_send![&*window, contentView];
        Retained::retain(view)
    }
}

/// The window the print sheet hangs off.
#[cfg(target_os = "macos")]
fn host_window() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"NSApplication")?;
    // SAFETY: Runs on the main thread; NSApplication.sharedApplication, keyWindow, and mainWindow are public AppKit APIs.
    unsafe {
        let app: Retained<AnyObject> = msg_send![class, sharedApplication];
        let mut window: *mut AnyObject = msg_send![&*app, keyWindow];
        if window.is_null() {
            window = msg_send![&*app, mainWindow];
        }
        Retained::retain(window)
    }
}

#[cfg(target_os = "ios")]
fn host_view() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"UIApplication")?;
    // SAFETY: Runs on the main thread; UIApplication.sharedApplication, keyWindow, and windows are public UIKit APIs.
    unsafe {
        let app: Retained<AnyObject> = msg_send![class, sharedApplication];
        let mut window: *mut AnyObject = msg_send![&*app, keyWindow];
        if window.is_null() {
            let windows: *mut AnyObject = msg_send![&*app, windows];
            if !windows.is_null() {
                window = msg_send![windows, firstObject];
            }
        }
        Retained::retain(window)
    }
}

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct PrintRange {
    location: usize,
    length: usize,
}

#[cfg(target_os = "macos")]
// SAFETY: PrintRange is #[repr(C)] with two usize fields, matching Objective-C _NSRange on 64-bit macOS.
unsafe impl Encode for PrintRange {
    const ENCODING: Encoding = Encoding::Struct("_NSRange", &[usize::ENCODING, usize::ENCODING]);
}

#[cfg(target_os = "macos")]
const BORDER_SUBCLASS: &std::ffi::CStr = c"PNPrintBorderView";

#[cfg(target_os = "macos")]
type MacosBeginPageFn = unsafe extern "C" fn(&AnyObject, Sel, NSRect, NSPoint);

#[cfg(target_os = "macos")]
static ORIG_MACOS_BEGIN_PAGE: std::sync::OnceLock<MacosBeginPageFn> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
unsafe fn fill_macos_rect(rect: NSRect, rgb: (f64, f64, f64)) {
    let (Some(color_class), Some(path_class)) =
        (AnyClass::get(c"NSColor"), AnyClass::get(c"NSBezierPath"))
    else {
        return;
    };
    let color: Retained<AnyObject> = msg_send![
        color_class,
        colorWithSRGBRed: rgb.0,
        green: rgb.1,
        blue: rgb.2,
        alpha: 1.0f64
    ];
    let _: () = msg_send![&*color, setFill];
    let _: () = msg_send![path_class, fillRect: rect];
}

#[cfg(target_os = "macos")]
extern "C" fn begin_page_in_rect(this: &AnyObject, cmd: Sel, rect: NSRect, placement: NSPoint) {
    if let Some(orig) = ORIG_MACOS_BEGIN_PAGE.get() {
        // SAFETY: orig is the saved superclass IMP for beginPageInRect:atPlacement: with matching ABI and receiver.
        unsafe { orig(this, cmd, rect, placement); }
    }
    // Paint the full content clip rect BEFORE WebKit renders the page so
    // half-empty trailing pages never show white below the end of <body>.
    if let Some(bg) = active_page_bg() {
        let bleed = 4.0;
        let padded = NSRect::new(
            NSPoint::new(rect.origin.x - bleed, rect.origin.y - bleed),
            NSSize::new(rect.size.width + bleed * 2.0, rect.size.height + bleed * 2.0),
        );
        // SAFETY: Runs inside AppKit's locked drawing context for beginPageInRect:atPlacement:.
        unsafe { fill_macos_rect(padded, bg); }
    }
}

#[cfg(target_os = "macos")]
unsafe fn fill_macos_margin_strips(border_size: NSSize, rgb: (f64, f64, f64)) {
    // AppKit drawPageBorderWithSize: uses unflipped coordinates (origin at bottom-left).
    // Fill the four outer @page margins (18mm top, 20mm sides/bottom) with a 1.5pt
    // inward bleed so subpixel rounding never leaves a hairline seam against the
    // content rect already filled in beginPageInRect:atPlacement:.
    let bleed = 1.5;
    let side = FOOTER_INSET_X + bleed;
    let top = MARGIN_TOP_PT + bleed;
    let strips = [
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(border_size.width, side)),
        NSRect::new(
            NSPoint::new(0.0, (border_size.height - top).max(0.0)),
            NSSize::new(border_size.width, top),
        ),
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(side, border_size.height)),
        NSRect::new(
            NSPoint::new((border_size.width - side).max(0.0), 0.0),
            NSSize::new(side, border_size.height),
        ),
    ];
    for rect in strips {
        fill_macos_rect(rect, rgb);
    }
}

#[cfg(target_os = "macos")]
extern "C" fn draw_page_border(_this: &AnyObject, _cmd: Sel, border_size: NSSize) {
    let pn = active_page_numbers();
    if pn.is_some() {
        if let Some(bg) = active_page_bg() {
            // SAFETY: Runs inside AppKit's locked drawing context for drawPageBorderWithSize:.
            unsafe { fill_macos_margin_strips(border_size, bg); }
        }
    }
    let Some(pn) = pn else {
        return;
    };
    // SAFETY: Runs inside drawPageBorderWithSize: with an active AppKit drawing context; currentOperation is checked non-null.
    unsafe {
        let Some(op_class) = AnyClass::get(c"NSPrintOperation") else {
            return;
        };
        let cur: *mut AnyObject = msg_send![op_class, currentOperation];
        if cur.is_null() {
            return;
        }
        let page: isize = msg_send![cur, currentPage];
        let range: PrintRange = msg_send![cur, pageRange];
        let total = (range.location + range.length).saturating_sub(1) as isize;
        let label = NSString::from_str(&format_page_label(&pn, page, total));
        let Some(attrs) = footer_attributes(&pn) else {
            return;
        };
        // AppKit invokes drawPageBorderWithSize: in unflipped page coordinates
        // (origin at bottom-left), so y = 24 pt places the footer cleanly
        // inside the 20mm bottom page margin.
        let rect = NSRect::new(
            NSPoint::new(FOOTER_INSET_X, 24.0),
            NSSize::new((border_size.width - FOOTER_INSET_X * 2.0).max(40.0), 16.0),
        );
        let _: () = msg_send![&*label, drawInRect: rect, withAttributes: &*attrs];
    }
}

#[cfg(target_os = "macos")]
unsafe fn attach_border_footer(view: *mut AnyObject) {
    if view.is_null() {
        return;
    }
    let subclass = if let Some(existing) = AnyClass::get(BORDER_SUBCLASS) {
        existing
    } else {
        let base: &AnyClass = (*view).class();
        if let Some(method) = base.instance_method(sel!(beginPageInRect:atPlacement:)) {
            let imp = method.implementation();
            let _ = ORIG_MACOS_BEGIN_PAGE.set(std::mem::transmute::<objc2::runtime::Imp, MacosBeginPageFn>(imp));
        }
        let Some(mut builder) = ClassBuilder::new(BORDER_SUBCLASS, base) else {
            return;
        };
        builder.add_method(
            sel!(beginPageInRect:atPlacement:),
            begin_page_in_rect as extern "C" fn(_, _, _, _),
        );
        builder.add_method(
            sel!(drawPageBorderWithSize:),
            draw_page_border as extern "C" fn(_, _, _),
        );
        builder.register()
    };
    let _: *const AnyClass = objc2::ffi::object_setClass(view, subclass);
}

/// macOS: the standard print panel, as a sheet on the app's window. Its "PDF"
/// menu is the "Save as PDF" half of what the menu item promises, so one panel
/// covers both.
#[cfg(target_os = "macos")]
fn present(
    webview: Retained<AnyObject>,
    job_name: &str,
    page_numbers: Option<PrintPageNumbers>,
    page_bg: Option<(f64, f64, f64)>,
    guard: PrintGuard,
) {
    let Some(window) = print_window(&webview) else {
        eprintln!("print: the app has no window to hang the print sheet on");
        return;
    };
    // SAFETY: Runs on the main thread; webview and window are live, and PrintDone is retained in PENDING until didRun.
    unsafe {
        // printOperationWithPrintInfo: is macOS 11+. Below that there is no
        // supported way to print a WKWebView, and nothing to fall back to.
        let responds: Bool = msg_send![&*webview, respondsToSelector: sel!(printOperationWithPrintInfo:)];
        if !responds.as_bool() {
            eprintln!("print: this macOS is too old to print a webview");
            return;
        }
        let Some(class) = AnyClass::get(c"NSPrintInfo") else {
            return;
        };
        let shared: Retained<AnyObject> = msg_send![class, sharedPrintInfo];
        let info: Retained<AnyObject> = msg_send![&*shared, copy];
        // The document draws its own 20mm page padding (or @page margins when
        // page numbers are on), so AppKit's one-inch default margins would
        // stack on top of it and crush the text into the middle of the page.
        let _: () = msg_send![&*info, setTopMargin: 0.0f64];
        let _: () = msg_send![&*info, setRightMargin: 0.0f64];
        let _: () = msg_send![&*info, setBottomMargin: 0.0f64];
        let _: () = msg_send![&*info, setLeftMargin: 0.0f64];

        if let Some(num_class) = AnyClass::get(c"NSNumber") {
            let dict: Retained<AnyObject> = msg_send![&*info, dictionary];
            let key = NSString::from_str("NSPrintHeaderAndFooter");
            let flag: Retained<AnyObject> = msg_send![num_class, numberWithBool: Bool::new(page_numbers.is_some())];
            let _: () = msg_send![&*dict, setObject: &*flag, forKey: &*key];
        }

        let operation: Retained<AnyObject> = msg_send![&*webview, printOperationWithPrintInfo: &*info];
        let title = NSString::from_str(job_name);
        let _: () = msg_send![&*operation, setJobTitle: &*title];

        set_active_page_numbers(page_numbers.clone());
        set_active_page_bg(page_bg);
        if page_numbers.is_some() || page_bg.is_some() {
            let print_view: *mut AnyObject = msg_send![&*operation, view];
            attach_border_footer(print_view);
        }

        let done = PrintDone::new(webview, guard);
        remember(&done);
        let _: () = msg_send![
            &*operation,
            runOperationModalForWindow: &*window,
            delegate: &*done,
            didRunSelector: sel!(printOperationDidRun:success:contextInfo:),
            contextInfo: std::ptr::null_mut::<std::ffi::c_void>(),
        ];
    }
}

/// The window to attach the sheet to: the one the webview was parented into,
/// and the app's own if parenting found nowhere to put it.
#[cfg(target_os = "macos")]
fn print_window(webview: &AnyObject) -> Option<Retained<AnyObject>> {
    // SAFETY: Runs on the main thread; webview is a live WKWebView and window returns a nullable NSWindow pointer.
    let attached: *mut AnyObject = unsafe { msg_send![webview, window] };
    // SAFETY: attached is either null or a live NSWindow returned by webview; Retained::retain handles null.
    unsafe { Retained::retain(attached) }.or_else(host_window)
}

#[cfg(target_os = "macos")]
objc2::define_class!(
    // SAFETY: NSObject has no subclassing requirements, and PrintDone
    // implements no Drop of its own.
    #[unsafe(super(objc2_foundation::NSObject))]
    #[ivars = Mutex<Option<(Retained<AnyObject>, PrintGuard)>>]
    /// Unparents the throwaway webview once the print UI is finished with it.
    /// AppKit does not retain a `didRunSelector` target, so each instance is held
    /// in `PENDING` until its callback has run. Dropping it inside its own
    /// callback would free the object mid-method, so the next print sweeps the
    /// finished ones: at most one spent instance lives, holding nothing, as the
    /// note's rendered copy is released when the callback takes it out.
    struct PrintDone;

    impl PrintDone {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(
            &self,
            _operation: *mut AnyObject,
            _success: Bool,
            _context: *mut std::ffi::c_void,
        ) {
            set_active_page_numbers(None);
            set_active_page_bg(None);
            let webview = self
                .ivars()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take();
            if let Some((webview, _guard)) = webview {
                // SAFETY: webview is a live retained WKWebView and performSelectorOnMainThread: schedules removeFromSuperview safely.
                unsafe {
                    // didRun may fire on AppKit's background printing thread;
                    // detach the view on the main thread where AppKit expects it.
                    let _: () = msg_send![
                        &*webview,
                        performSelectorOnMainThread: sel!(removeFromSuperview),
                        withObject: std::ptr::null_mut::<AnyObject>(),
                        waitUntilDone: Bool::NO,
                    ];
                }
            }
        }
    }
);

#[cfg(target_os = "macos")]
impl PrintDone {
    fn new(webview: Retained<AnyObject>, guard: PrintGuard) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Mutex::new(Some((webview, guard))));
        // SAFETY: this is freshly allocated with initialized ivars; super init follows NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }

    /// True while this instance still owns a webview, i.e. before its callback.
    fn pending(&self) -> bool {
        self.ivars()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }
}

#[cfg(target_os = "macos")]
thread_local! {
    static PENDING: RefCell<Vec<Retained<PrintDone>>> = const { RefCell::new(Vec::new()) };
}

#[cfg(target_os = "macos")]
fn remember(done: &Retained<PrintDone>) {
    PENDING.with(|pending| {
        let mut pending = pending.borrow_mut();
        pending.retain(|d| d.pending());
        pending.push(done.clone());
    });
}

#[cfg(target_os = "ios")]
#[repr(C)]
#[derive(Clone, Copy)]
struct IosEdgeInsets {
    top: f64,
    left: f64,
    bottom: f64,
    right: f64,
}

#[cfg(target_os = "ios")]
// SAFETY: IosEdgeInsets is #[repr(C)] with four f64 fields, matching Objective-C UIEdgeInsets on 64-bit iOS.
unsafe impl Encode for IosEdgeInsets {
    const ENCODING: Encoding = Encoding::Struct("UIEdgeInsets", &[f64::ENCODING; 4]);
}

#[cfg(target_os = "ios")]
const IOS_RENDERER_CLASS: &std::ffi::CStr = c"PNPageNumberRenderer";

#[cfg(target_os = "ios")]
type IosDrawPageFn = unsafe extern "C" fn(&AnyObject, Sel, isize, NSRect);

#[cfg(target_os = "ios")]
static ORIG_IOS_DRAW_PAGE: std::sync::OnceLock<IosDrawPageFn> = std::sync::OnceLock::new();

#[cfg(target_os = "ios")]
extern "C" fn draw_ios_page(this: &AnyObject, cmd: Sel, page_index: isize, printable_rect: NSRect) {
    // Fill the full paper rect BEFORE UIPrintPageRenderer draws WebKit content
    // and the footer so margins and half-empty trailing pages are seamlessly tinted.
    if let Some(rgb) = active_page_bg() {
        // SAFETY: Runs inside UIKit's active graphics context for drawPageAtIndex:inRect: with a live UIPrintPageRenderer receiver.
        unsafe {
            if let (Some(color_class), Some(path_class)) =
                (AnyClass::get(c"UIColor"), AnyClass::get(c"UIBezierPath"))
            {
                let color: Retained<AnyObject> = msg_send![
                    color_class,
                    colorWithRed: rgb.0,
                    green: rgb.1,
                    blue: rgb.2,
                    alpha: 1.0f64
                ];
                let _: () = msg_send![&*color, setFill];
                let paper: NSRect = msg_send![this, paperRect];
                let path: Retained<AnyObject> = msg_send![path_class, bezierPathWithRect: paper];
                let _: () = msg_send![&*path, fill];
            }
        }
    }
    if let Some(orig) = ORIG_IOS_DRAW_PAGE.get() {
        // SAFETY: orig is the saved superclass IMP for drawPageAtIndex:inRect: with matching ABI and receiver.
        unsafe { orig(this, cmd, page_index, printable_rect); }
    }
}

#[cfg(target_os = "ios")]
extern "C" fn draw_ios_footer(this: &AnyObject, _cmd: Sel, page_index: isize, footer_rect: NSRect) {
    let Some(pn) = active_page_numbers() else {
        return;
    };
    // SAFETY: Runs inside UIKit's active graphics context for drawFooterForPageAtIndex:inRect: with a live renderer receiver.
    unsafe {
        let total: isize = msg_send![this, numberOfPages];
        let label = NSString::from_str(&format_page_label(&pn, page_index + 1, total));
        let Some(attrs) = footer_attributes(&pn) else {
            return;
        };
        let rect = NSRect::new(
            NSPoint::new(footer_rect.origin.x + FOOTER_INSET_X, footer_rect.origin.y + 8.0),
            NSSize::new((footer_rect.size.width - FOOTER_INSET_X * 2.0).max(40.0), 18.0),
        );
        let _: () = msg_send![&*label, drawInRect: rect, withAttributes: &*attrs];
    }
}

#[cfg(target_os = "ios")]
unsafe fn build_ios_renderer(formatter: &AnyObject, has_page_numbers: bool) -> Option<Retained<AnyObject>> {
    let cls = if let Some(existing) = AnyClass::get(IOS_RENDERER_CLASS) {
        existing
    } else {
        let base = AnyClass::get(c"UIPrintPageRenderer")?;
        if let Some(method) = base.instance_method(sel!(drawPageAtIndex:inRect:)) {
            let imp = method.implementation();
            let _ = ORIG_IOS_DRAW_PAGE.set(std::mem::transmute::<objc2::runtime::Imp, IosDrawPageFn>(imp));
        }
        let mut builder = ClassBuilder::new(IOS_RENDERER_CLASS, base)?;
        builder.add_method(
            sel!(drawPageAtIndex:inRect:),
            draw_ios_page as extern "C" fn(_, _, _, _),
        );
        builder.add_method(
            sel!(drawFooterForPageAtIndex:inRect:),
            draw_ios_footer as extern "C" fn(_, _, _, _),
        );
        builder.register()
    };
    if has_page_numbers {
        // iOS UIViewPrintFormatter ignores CSS @page margins, so when page numbers
        // move the 20mm margin off .page onto @page we supply the matching insets
        // natively here (18mm top, 20mm sides, plus 44pt footer band).
        let insets = IosEdgeInsets {
            top: 51.0,
            left: FOOTER_INSET_X,
            bottom: 12.0,
            right: FOOTER_INSET_X,
        };
        let _: () = msg_send![formatter, setPerPageContentInsets: insets];
    }
    let renderer: Retained<AnyObject> = msg_send![cls, new];
    let _: () = msg_send![&*renderer, setHeaderHeight: 0.0f64];
    let _: () = msg_send![&*renderer, setFooterHeight: if has_page_numbers { 44.0f64 } else { 0.0f64 }];
    let _: () = msg_send![
        &*renderer,
        addPrintFormatter: formatter,
        startingAtPageAtIndex: 0isize
    ];
    Some(renderer)
}

/// iOS: the system print sheet. Presentation is asynchronous, so the webview has
/// to stay alive and parented until the completion block says otherwise - it is
/// what the print formatter renders from.
#[cfg(target_os = "ios")]
fn present(
    webview: Retained<AnyObject>,
    job_name: &str,
    page_numbers: Option<PrintPageNumbers>,
    page_bg: Option<(f64, f64, f64)>,
    guard: PrintGuard,
) {
    // SAFETY: Runs on the main thread; webview is retained inside done until the print sheet completes.
    unsafe {
        let Some(class) = AnyClass::get(c"UIPrintInteractionController") else {
            return;
        };
        let available: Bool = msg_send![class, isPrintingAvailable];
        if !available.as_bool() {
            eprintln!("print: printing is unavailable on this device");
            let _: () = msg_send![&*webview, removeFromSuperview];
            return;
        }
        let controller: Retained<AnyObject> = msg_send![class, sharedPrintController];

        if let Some(info_class) = AnyClass::get(c"UIPrintInfo") {
            let info: Retained<AnyObject> = msg_send![info_class, printInfo];
            let name = NSString::from_str(job_name);
            let _: () = msg_send![&*info, setJobName: &*name];
            let _: () = msg_send![&*controller, setPrintInfo: &*info];
        }

        let formatter: Retained<AnyObject> = msg_send![&*webview, viewPrintFormatter];
        set_active_page_numbers(page_numbers.clone());
        set_active_page_bg(page_bg);
        if page_numbers.is_some() || page_bg.is_some() {
            if let Some(renderer) = build_ios_renderer(&formatter, page_numbers.is_some()) {
                let _: () = msg_send![&*controller, setPrintPageRenderer: &*renderer];
            } else {
                let _: () = msg_send![&*controller, setPrintFormatter: &*formatter];
            }
        } else {
            let _: () = msg_send![&*controller, setPrintFormatter: &*formatter];
        }

        // Resolved before the block below takes ownership of the webview: the
        // iPad popover hangs off the same view the webview was parented to.
        let host: *mut AnyObject = msg_send![&*webview, superview];

        // Owns the webview until the sheet is gone, then unparents it. Dropping
        // the block drops the last reference and deallocates it.
        let guard = Cell::new(Some(guard));
        let done = RcBlock::new(
            move |_controller: *mut AnyObject, _completed: Bool, _error: *mut AnyObject| {
                let _guard = guard.take();
                set_active_page_numbers(None);
                set_active_page_bg(None);
                let _: () = msg_send![&*webview, removeFromSuperview];
            },
        );

        // iPad has no modal print sheet: presentAnimated: raises there, and the
        // popover variant is the only supported presentation.
        if is_pad() {
            if host.is_null() {
                return;
            }
            let bounds: NSRect = msg_send![host, bounds];
            let anchor = NSRect::new(
                NSPoint::new(bounds.size.width / 2.0, bounds.size.height / 2.0),
                NSSize::new(1.0, 1.0),
            );
            let _: Bool = msg_send![
                &*controller,
                presentFromRect: anchor,
                inView: host,
                animated: Bool::YES,
                completionHandler: &*done,
            ];
        } else {
            let _: Bool = msg_send![
                &*controller,
                presentAnimated: Bool::YES,
                completionHandler: &*done,
            ];
        }
    }
}

/// `UIUserInterfaceIdiomPad`.
#[cfg(target_os = "ios")]
fn is_pad() -> bool {
    let Some(class) = AnyClass::get(c"UIDevice") else {
        return false;
    };
    // SAFETY: UIDevice.currentDevice and userInterfaceIdiom are public UIKit APIs called on the main thread.
    unsafe {
        let device: Retained<AnyObject> = msg_send![class, currentDevice];
        let idiom: isize = msg_send![&*device, userInterfaceIdiom];
        idiom == 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_page_numbers_visible_from_background_print_thread() {
        let setting = PrintPageNumbers {
            placement: "right".to_owned(),
            format: "of".to_owned(),
        };
        set_active_page_numbers(Some(setting));
        let seen = std::thread::spawn(active_page_numbers)
            .join()
            .expect("worker thread panicked");
        set_active_page_numbers(None);

        let seen = seen.expect("secondary print thread must read active page numbers");
        assert_eq!(seen.placement, "right");
        assert_eq!(seen.format, "of");
        assert!(active_page_numbers().is_none());
    }

    #[test]
    fn offline_print_accepts_only_the_initial_document_and_inline_data() {
        assert!(print_navigation_allowed("about:blank"));
        assert!(print_navigation_allowed("data:image/png;base64,AA=="));
        for url in ["", "about:other", "file:///sample", "https://example.test/image"] {
            assert!(!print_navigation_allowed(url));
        }
        let rules: serde_json::Value = serde_json::from_str(PRINT_RULES).expect("WebKit rule list");
        assert_eq!(rules[0]["action"]["type"], "block");
        assert_eq!(rules[0]["trigger"]["url-filter"], ".*");
        assert_eq!(rules[1]["action"]["type"], "ignore-previous-rules");
        assert_eq!(rules[1]["trigger"]["url-filter"], "^data:");
    }

    #[test]
    fn formats_labels_and_alignments() {
        let of = PrintPageNumbers {
            placement: "left".to_owned(),
            format: "of".to_owned(),
        };
        let num = PrintPageNumbers {
            placement: "right".to_owned(),
            format: "number".to_owned(),
        };
        assert_eq!(format_page_label(&of, 2, 5), "2 / 5");
        assert_eq!(format_page_label(&of, 2, 0), "2");
        assert_eq!(format_page_label(&num, 2, 5), "2");
        assert_eq!(alignment_for(&of), 0);
        assert_eq!(alignment_for(&num), 2);
    }

    #[test]
    fn parses_hex_rgb_strictly() {
        let (r, g, b) = parse_hex_rgb("#ece6fe").expect("valid hex");
        assert!((r - 236.0 / 255.0).abs() < 1e-6);
        assert!((g - 230.0 / 255.0).abs() < 1e-6);
        assert!((b - 254.0 / 255.0).abs() < 1e-6);
        assert!(parse_hex_rgb("ece6fe").is_none());
        assert!(parse_hex_rgb("#fff").is_none());
        assert!(parse_hex_rgb("#zzzzzz").is_none());
        assert!(parse_hex_rgb("").is_none());
    }
}
