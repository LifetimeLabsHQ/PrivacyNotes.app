/**
 * Single chokepoint for opening URLs outside the WebView: window.open on web, `open_url` on Tauri.
 */

import { detectPlatform } from './devices';
import { openNinjaHelpArticle } from './ninjaHelpOpener';
import { openShortcutInApp, parseShortcut } from './noteShortcut';
import { OPENABLE } from './externalSchemes';

const STORE_OPENABLE = /^itms-apps:\/\//i;

export interface OpenExternalOptions {
  /**
   * iOS only: open http(s) in the user's default browser instead of the
   * in-app SFSafariViewController sheet. Use for user-content links (note
   * editor, bookmarks, vault/contact links, drawings) and OS/OAuth handoffs;
   * leave false for app-chrome links (Settings, Terms, Privacy Policy, Help, About).
   */
  browser?: boolean;
  /**
   * Permit the iOS App Store scheme (`itms-apps://`). Used only by Apple
   * subscription management in billing.ts; never enabled for user content.
   */
  allowStoreScheme?: boolean;
}

/**
 * True when a clicked anchor is user content (a note, history, a rendered vault
 * item or bookmark, or `[data-open-browser]`) and opens in the default browser
 * on iOS, not the in-app SFSafariViewController sheet.
 */
export function anchorOpensInDefaultBrowser(anchor: Element): boolean {
  return anchor.closest('.ProseMirror, .pn-detail-notes, [data-open-browser]') !== null;
}

/**
 * True when an anchor sits inside an editable region where `LinkModifierOpen`
 * owns desktop mouse clicks, and false inside a `contenteditable="false"` atom
 * island (such as `PlaceMapNode`) nested within `.ProseMirror`.
 */
export function isEditableAnchor(anchor: Element): boolean {
  return anchor.closest('[contenteditable]')?.getAttribute('contenteditable') === 'true';
}

/**
 * True for a link the opener plugin's own script would hand to the browser as
 * an address of the app itself: one with no scheme (`?x`, `/a`, `notes.md`)
 * that opens a new window. Kept as defense-in-depth alongside
 * `open_js_links_on_click(false)` in `lib.rs`.
 */
export function isAppRelativeNewWindowLink(anchor: Element, href: string): boolean {
  return anchor.getAttribute('target') === '_blank' && !/^[a-z][a-z0-9+.-]*:/i.test(href.trim());
}

/**
 * True when an anchor click would resolve against the app's own scheme and
 * host (`http://tauri.localhost/` on Windows/Android, `tauri://localhost` on
 * macOS/Linux/iOS). Kept as defense-in-depth alongside
 * `open_js_links_on_click(false)` in `lib.rs`.
 */
export function pluginOpensThisApp(anchor: Element, keys: Pick<MouseEvent, 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey'>, base = document.baseURI): boolean {
  if (keys.metaKey || keys.altKey) return false;
  if (anchor.getAttribute('target') !== '_blank' && !keys.ctrlKey && !keys.shiftKey) return false;
  const href = anchor.getAttribute('href');
  if (href === null) return false;
  try {
    const to = new URL(href, base);
    const page = new URL(base);
    return to.protocol === page.protocol && to.host === page.host;
  } catch {
    return false;
  }
}

/** Only a formatted note's web and email links have a confirmation in the editor. */
export function editorTapAddress(anchor: Element): string | null {
  if (!anchor.closest('[contenteditable]')?.matches('.ProseMirror') || anchor.hasAttribute('data-attachment')) return null;
  const href = anchor.getAttribute('href')?.trim();
  return href && /^(https?:|mailto:)/i.test(href) && !parseShortcut(href) ? href : null;
}

export interface NativeAnchorClickContext {
  isTouch: boolean;
  linkModifier: boolean;
  isModifier: boolean;
}

/**
 * Capture-phase click handler installed by App.tsx on native builds. Owns
 * every `<a href>` click outside editable desktop notes (where
 * `LinkModifierOpen` handles mouse clicks on mouseup). Exported so the
 * cross-platform click-matrix test exercises the exact production routing.
 */
export function handleNativeAnchorClick(e: MouseEvent, ctx: NativeAnchorClickContext): void {
  if (e.defaultPrevented || e.button !== 0) return;
  const anchor = (e.target as Element | null)?.closest('a');
  // In-app Help entry guide links (`data-pn-ninja-help="<id>"`) open directly
  // in Ninja's offline reader whenever the app shell is mounted, before the
  // native webview opener hijacks the anchor click. Import guides intentionally
  // omit this attribute so they keep opening in the browser.
  const ninjaHelpId = anchor && !anchorOpensInDefaultBrowser(anchor) && anchor.getAttribute('data-pn-ninja-help');
  if (ninjaHelpId && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0 && openNinjaHelpArticle(ninjaHelpId)) {
    e.preventDefault();
    return;
  }
  // Trimmed, as the cleaner reads it.
  const href = anchor?.getAttribute('href')?.trim();
  // Cancel clicks that resolve to the app's own origin.
  if (anchor && (pluginOpensThisApp(anchor, e) || (href && isAppRelativeNewWindowLink(anchor, href)))) {
    e.preventDefault();
    return;
  }
  // tel: and sms: ride along with mailto:: a contact's number is a handoff to
  // the dialer, which the WebView cannot make on its own.
  if (!href || !OPENABLE.test(href)) return;
  // A mouse click on a link inside a note being written is opened by
  // `editorLinks.ts` (on mouseup, before this click), which also knows a
  // file link from an address. A finger keeps this route. Cancel the click
  // so the WebView never follows the anchor in place.
  if ((!ctx.isTouch && anchor && isEditableAnchor(anchor)) || anchor?.closest('.ProseMirror.pn-format-painter')) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  if (ctx.linkModifier && ctx.isTouch && anchor && editorTapAddress(anchor)) return;
  // "Open links with Cmd-click" covers a read-only note too.
  if (ctx.linkModifier && !ctx.isTouch && !ctx.isModifier && anchor?.closest('.ProseMirror')) return;
  // Delegate to openExternal so shortcut handling and the iOS split
  // (default browser for user content, in-app SFSafariViewController sheet
  // for Settings/legal/help/app chrome) live in one place.
  openExternal(href, { browser: anchor ? anchorOpensInDefaultBrowser(anchor) : false });
}

function resolveOpenableUrl(raw: string, opts?: OpenExternalOptions): string | null {
  let url = raw;
  // A site path ("/en/changelog", as `siteHref` gives one on a web host that
  // also serves the site: localhost, staging) opens on this origin.
  if (/^\/(?!\/)/.test(url) && detectPlatform() === 'web') url = new URL(url, window.location.origin).href;
  const allowed = OPENABLE.test(url) || (!!opts?.allowStoreScheme && STORE_OPENABLE.test(url));
  return allowed ? url : null;
}

/**
 * Open an external URL; resolves when the OS opener accepts it, rejects on
 * failure. On web, `window.open` runs synchronously so popup blockers keep the
 * click gesture. Callers that must handle errors (OAuth, billing, update
 * toasts) await this; fire-and-forget UI links use `openExternal`.
 */
export function openExternalAsync(raw: string, opts?: OpenExternalOptions): Promise<void> {
  const url = resolveOpenableUrl(raw, opts);
  if (!url) return Promise.resolve();
  // A shortcut to an item of this vault opens in place.
  if (openShortcutInApp(url)) return Promise.resolve();
  const platform = detectPlatform();
  // The WebView swallows window.open as it does target=_blank, so native
  // builds go through the opener plugin.
  if (platform !== 'web') {
    // iOS: app-chrome web links stay in the in-app SFSafariViewController sheet
    // (guideline 4), while user-content links (`browser: true`) open in the
    // user's default browser. Non-http schemes (tel/sms/mailto/itms-apps)
    // and Android/desktop always use the plain OS handoff.
    const openWith =
      platform === 'ios' && !opts?.browser && /^https?:/i.test(url)
        ? ('inAppBrowser' as const)
        : undefined;
    // The app's own command, which waits while the prompt for a storage
    // secret is open (own-storage.md, PR 4, rule 13); main holds no grant of
    // the opener plugin.
    return import('./nativeShell').then(async ({ openUrl }) => {
      try {
        await (openWith ? openUrl(url, openWith) : openUrl(url));
      } catch (err) {
        // Never let a link do nothing. `with` is part of the opener's ACL
        // check: a scope that grants no explicit application rejects with
        // ForbiddenUrl, which would kill every external link. Retry without
        // the sheet: the system browser is far better than a dead tap.
        if (openWith) {
          console.warn('[links] in-app sheet refused, using the browser', err);
          await openUrl(url);
          return;
        }
        throw err;
      }
    });
  }
  if (/^https?:/i.test(url)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return Promise.resolve();
  }
  // A tel:, sms: or mailto: link is a handoff to another app, and a new
  // tab for it is a blank page left behind in the browser.
  window.location.href = url;
  return Promise.resolve();
}

export function openExternal(url: string, opts?: OpenExternalOptions): void {
  void openExternalAsync(url, opts).catch((err) => {
    console.error('[links] could not open', url, err);
  });
}
