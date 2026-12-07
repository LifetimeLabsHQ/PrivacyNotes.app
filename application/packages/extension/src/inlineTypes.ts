/**
 * Wire protocol and pure display helpers for the isolated inline autofill menu.
 * Shared across the background worker, the content script, the extension-origin
 * bridge (`inline-shell`), and the two sandboxed UI iframes (`inline-button`
 * and `inline-list`).
 *
 * Security invariant: no existing vault password or TOTP seed ever appears in
 * these payloads. Only display metadata, short-lived 6-digit codes, or a fresh
 * newly-generated candidate password cross into the sandboxed frames.
 * Spec: docs/internal/specs/inline-autofill-menu.md (sections 2 and 7)
 */

export type InlineFieldRole = 'login' | 'totp' | 'newPassword';
export type InlineTheme = 'light' | 'dark';
type InlineDir = 'ltr' | 'rtl';

export interface InlineRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface InlineViewport {
  width: number;
  height: number;
}

export interface InlineButtonRender {
  state: 'unlocked' | 'locked';
  theme: InlineTheme;
  listOpen: boolean;
  hasMatches: boolean;
  fieldKind: InlineFieldRole;
  dir: InlineDir;
  title: string;
}

export interface InlineLoginItem {
  itemId: string;
  name: string;
  username: string;
  faviconUrl: string | null;
  letter: string;
  tier: number;
  savedFor: string | null;
  hasTotp: boolean;
  hasPasskey: boolean;
}

export interface InlineTotpItem {
  itemId: string;
  name: string;
  username: string;
  faviconUrl: string | null;
  letter: string;
  /** Grouped code, e.g. "123 456". Never the secret seed. */
  code: string;
  remainingSec: number;
  period: number;
}

export interface PasswordSegment {
  text: string;
  cls: 'plain' | 'upper' | 'digit' | 'symbol';
}

export interface InlineListLabels {
  listLabel: string;
  lockedTitle: string;
  unlockAction: string;
  emptyTitle: string;
  addLogin: string;
  viewItem: string;
  suggestedPassword: string;
  fillPassword: string;
  regenerate: string;
  saveGenerated: string;
  httpWarning: string;
}

export interface InlineNotifyCandidate {
  itemId: string;
  name: string;
  username: string;
}

export interface InlineNotifyLabels {
  saveTitle: string;
  updateTitle: string;
  unlockTitle: string;
  saveButton: string;
  updateButton: string;
  saveAsNew: string;
  editButton: string;
  editTip: string;
  neverHere: string;
  neverTip: string;
  unlockButton: string;
  closeTip: string;
  httpWarning: string;
  savedNotice: string;
  updatedNotice: string;
  updateFailed: string;
  usernameLabel: string;
  siteLabel: string;
}

export type InlineNotifyRender =
  | {
      mode: 'add' | 'unlock';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      host: string;
      username: string;
      labels: InlineNotifyLabels;
      guardUntilMs: number;
      saveHint?: string;
      addLoginKeys?: string;
    }
  | {
      mode: 'update';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      host: string;
      username: string;
      candidates: InlineNotifyCandidate[];
      chosenItemId: string;
      labels: InlineNotifyLabels;
      guardUntilMs: number;
      saveHint?: string;
    }
  | {
      mode: 'confirmed';
      theme: InlineTheme;
      dir: InlineDir;
      message: string;
      error?: boolean;
      labels: InlineNotifyLabels;
    };

export type InlineListRender =
  | {
      mode: 'locked';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      labels: InlineListLabels;
      guardUntilMs: number;
    }
  | {
      mode: 'logins';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineLoginItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
      fillKeys?: string;
      addLoginKeys?: string;
    }
  | {
      mode: 'totp';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineTotpItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
    }
  | {
      mode: 'generate';
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      segments: PasswordSegment[];
      canSaveLogin: boolean;
      labels: InlineListLabels;
      guardUntilMs: number;
      addLoginKeys?: string;
    };

/** Role-specific command allowlists enforced by `inline-shell`. */
export const ALLOWED_BUTTON_COMMANDS: ReadonlySet<string> = new Set(['buttonClick', 'pointerState']);
export const ALLOWED_LIST_COMMANDS: ReadonlySet<string> = new Set([
  'fillLogin',
  'fillTotp',
  'fillGenerated',
  'regeneratePassword',
  'openViewItem',
  'openAddLogin',
  'openUnlock',
  'closeList',
  'resizeList',
  'redirectFocus',
  'pointerState',
]);
export const ALLOWED_NOTIFY_COMMANDS: ReadonlySet<string> = new Set([
  'notifySave',
  'notifyUpdate',
  'notifySaveAsNew',
  'notifyEdit',
  'notifyUnlock',
  'notifyNever',
  'notifyClose',
  'notifyResize',
]);
/** Commands the sandboxed inner iframes are allowed to send through `inline-shell`. */
export const ALLOWED_INNER_TO_BG: ReadonlySet<string> = new Set([
  ...ALLOWED_BUTTON_COMMANDS,
  ...ALLOWED_LIST_COMMANDS,
  ...ALLOWED_NOTIFY_COMMANDS,
]);

export type InnerCommand =
  | { cmd: 'buttonClick' }
  | { cmd: 'fillLogin'; itemId: string }
  | { cmd: 'fillTotp'; itemId: string }
  | { cmd: 'fillGenerated' }
  | { cmd: 'regeneratePassword' }
  | { cmd: 'openViewItem'; itemId: string }
  | { cmd: 'openAddLogin'; saveGenerated?: boolean }
  | { cmd: 'openUnlock' }
  | { cmd: 'closeList'; refocus?: boolean }
  | { cmd: 'resizeList'; height: number }
  | { cmd: 'redirectFocus'; direction: 'next' | 'prev' }
  | { cmd: 'pointerState'; over: boolean; down?: boolean }
  | { cmd: 'notifySave' }
  | { cmd: 'notifyUpdate'; itemId?: string }
  | { cmd: 'notifySaveAsNew' }
  | { cmd: 'notifyEdit'; itemId?: string }
  | { cmd: 'notifyUnlock' }
  | { cmd: 'notifyNever' }
  | { cmd: 'notifyClose' }
  | { cmd: 'notifyResize'; height: number };

/** Messages from `inline-field.content.ts` -> background service worker. */
export type InlineFieldMessage =
  | {
      type: 'inline:focus';
      fieldKind: InlineFieldRole;
      onlyPassword?: boolean;
      candidateEmailOnly?: boolean;
      hasValue?: boolean;
      isTopFrame: boolean;
      rect: InlineRect;
      buttonRect: InlineRect | null;
      viewport: InlineViewport;
      rtl: boolean;
      theme: InlineTheme;
      /** Non-sensitive filter text only when user types in a username field. */
      filterQuery?: string;
      /** Current typed username (only when prompting to save a newly generated password). */
      typedUsername?: string;
      /** True when the page's input is inside a modal dialog. */
      inModal?: boolean;
      /** True if user already filled a generated password in this form. */
      generatedFilled?: boolean;
    }
  | {
      type: 'inline:reposition';
      isTopFrame: boolean;
      rect: InlineRect;
      buttonRect: InlineRect | null;
      viewport: InlineViewport;
      rtl: boolean;
    }
  | {
      type: 'inline:subframeRect';
      nonce: string;
      rect: InlineRect;
      buttonRect: InlineRect | null;
      viewport: InlineViewport;
      rtl: boolean;
    }
  | { type: 'inline:filter'; query: string }
  | { type: 'inline:blur' }
  | { type: 'inline:closeList'; refocus?: boolean }
  | { type: 'inline:openFromInput'; highlightFirst?: boolean; highlightLast?: boolean }
  | { type: 'inline:listKey'; key: 'ArrowDown' | 'ArrowUp' | 'Escape' }
  | { type: 'inline:reopenOnClick' }
  | { type: 'inline:typedUsername'; username: string }
  | { type: 'inline:teardownSelf' };

/** Messages from background -> top-frame / target-frame `inline-field.content.ts`. */
export type InlineHostCommand =
  | {
      type: 'inline:mount';
      buttonRect: InlineRect | null;
      listRect: InlineRect | null;
      showButton: boolean;
      showList: boolean;
      /** Set when background lost the existing port (e.g. MV3 worker restart) so host refreshes the iframe. */
      remountButton?: boolean;
      remountList?: boolean;
    }
  | { type: 'inline:hideList' }
  | { type: 'inline:teardown' }
  | { type: 'inline:refocusInput' }
  | { type: 'inline:redirectFocus'; direction: 'next' | 'prev' }
  | { type: 'inline:verifyObscured' }
  | { type: 'inline:requestRefresh' }
  | { type: 'inline:subframeNonce'; nonce: string };

export type NotifyFormKind = 'login' | 'signup' | 'change';
export type NotifyTrigger = 'submit' | 'click' | 'keydown' | 'pagehide';

export interface NotifyCapturedCredentials {
  username: string;
  password: string;
  currentPassword: string;
  newPassword: string;
  isSignup: boolean;
  formKind: NotifyFormKind;
  passwordTrusted: boolean;
  trigger: NotifyTrigger;
  theme?: InlineTheme;
}

/** Messages from `inline-field.content.ts` -> background for post-submit save/update prompts. */
export type NotifyFieldMessage =
  | ({ type: 'notify:capture' } & NotifyCapturedCredentials)
  | { type: 'notify:stageUsername'; username: string }
  | { type: 'notify:checkTab'; theme?: InlineTheme };

/** Messages from background -> `inline-field.content.ts` for the decoupled top-right save/update bar. */
export type NotifyHostCommand =
  | { type: 'notify:mount'; nonce: string; expectedOrigin: string; remount?: boolean }
  | { type: 'notify:resize'; height: number }
  | { type: 'notify:teardown' }
  | { type: 'notify:verifyVisible' }
  | { type: 'notify:checkSubmittedForm' };

export const INLINE_PORT_BUTTON = 'pn-inline-button';
export const INLINE_PORT_LIST = 'pn-inline-list';
export const INLINE_PORT_NOTIFY = 'pn-inline-notify';
export const MAX_SUB_FRAME_DEPTH = 8;
export const MAX_INLINE_LOGINS = 50;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Create a namespaced SVG element with attributes (shared by inline-button and inline-list). */
export function svgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

let brandClipSeq = 0;

/** Official full-bleed PrivacyNotes icon SVG (matches favicon.svg / Brand Blue app icon, plus locked keyhole variant). */
export function buildBrandSvg(locked: boolean, size?: number): SVGElement {
  const attrs: Record<string, string> = { viewBox: '0 0 100 100', 'aria-hidden': 'true' };
  if (size !== undefined) {
    attrs.width = String(size);
    attrs.height = String(size);
  }
  const svg = svgEl('svg', attrs);
  const clipId = `pn-b-${++brandClipSeq}`;
  const defs = svgEl('defs', {});
  const clip = svgEl('clipPath', { id: clipId });
  clip.appendChild(svgEl('rect', { width: '100', height: '100', rx: '20' }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  const root = svgEl('g', { 'clip-path': `url(#${clipId})` });
  // Full-bleed Fold Blue tile (#1E40AF) + diagonal fold highlight (#4F6BD5)
  root.appendChild(svgEl('rect', { width: '100', height: '100', fill: '#1E40AF' }));
  root.appendChild(svgEl('path', { d: 'M50 0H100V50Z', fill: '#4F6BD5' }));
  // Exact favicon.svg padlock geometry
  const g = svgEl('g', { transform: 'translate(-4.9419 -27.7035) scale(1.56975)' });
  g.appendChild(
    svgEl('path', {
      fill: '#FFFFFF',
      'fill-rule': 'evenodd',
      d: 'm22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z',
    }),
  );
  g.appendChild(svgEl('path', { fill: '#FFFFFF', d: 'm26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z' }));
  if (locked) {
    // Bold keyhole inside the white padlock for locked state
    g.appendChild(svgEl('circle', { cx: '35', cy: '52.2', r: '3.2', fill: '#1E40AF' }));
    g.appendChild(svgEl('path', { fill: '#1E40AF', d: 'M33.2 53.6L32.3 60H37.7L36.8 53.6Z' }));
  } else {
    // Emerald check badge (exact favicon.svg)
    g.appendChild(svgEl('circle', { cx: '48', cy: '60', r: '11', fill: '#10B981' }));
    g.appendChild(
      svgEl('path', {
        fill: 'none',
        stroke: '#FFFFFF',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-width': '3.2',
        d: 'm42 61l4 3 8-8',
      }),
    );
  }
  root.appendChild(g);
  svg.appendChild(root);
  return svg;
}
