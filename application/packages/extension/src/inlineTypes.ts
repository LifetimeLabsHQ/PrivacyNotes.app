/**
 * Wire protocol and pure display helpers for the isolated inline autofill menu.
 * Security invariant: no existing vault password or TOTP seed appears in these
 * payloads, only display metadata, short-lived codes, or a fresh candidate password.
 */

import type { AutofillSpace } from '@notes/shared/extension';

export interface InlineSpaces {
  label: string;
  all: string;
  private: string;
  shared: string;
  options: (AutofillSpace & { confirm?: string })[];
}

export function spacePicker(spaces: InlineSpaces, selected: string, filter = false): HTMLSelectElement {
  const picker = document.createElement('select');
  picker.className = 'pn-select';
  picker.setAttribute('aria-label', spaces.label);
  if (filter) picker.append(new Option(spaces.all, ''));
  for (const shared of [false, true]) {
    const group = document.createElement('optgroup');
    group.label = shared ? spaces.shared : spaces.private;
    for (const s of spaces.options) {
      if (s.shared === shared) group.append(new Option(s.name, s.id));
    }
    if (group.children.length) picker.append(group);
  }
  picker.value = selected;
  return picker;
}

export type InlineFieldRole = 'login' | 'totp' | 'newPassword' | 'card' | 'identity' | 'alias' | 'custom';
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

export interface InlinePasskeyItem {
  requestId: string;
  credentialId: string;
  itemId: string;
  rpId: string;
  name: string;
  username: string;
  faviconUrl: string | null;
  letter: string;
}

export interface InlineLoginItem {
  spaceId?: string;
  itemId: string;
  name: string;
  username: string;
  usernames?: string[];
  fields?: { label: string; index: number }[];
  customIndex?: number;
  provider?: { id: import('@notes/shared').SignInProvider; label: string };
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

export interface InlineCardItem {
  itemId: string;
  name: string;
  /** Masked display only (e.g. "Visa •••• 4242"), never the raw card number or CVV. */
  summary: string;
  expiry: string;
}

export interface InlineIdentityItem {
  itemId: string;
  name: string;
  /** Non-sensitive secondary line (person name, email, or city). Never SSN/passport/license. */
  subtitle: string;
}

export interface PasswordSegment {
  text: string;
  cls: 'plain' | 'upper' | 'digit' | 'symbol';
}

export interface InlineListLabels {
  usernameLabel: string;
  aliasLabel: string;
  useAlias: string;
  newAlias: string;
  openGenerator: string;
  moreFields: string;
  copyField: string;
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
  excludeSite: string;
  passkeyBadge: string;
}

export interface InlineNotifyCandidate {
  spaceId?: string;
  canMoveShared?: boolean;
  itemId: string;
  name: string;
  username: string;
}

export interface InlineNotifyLabels {
  cancel: string;
  saveTitle: string;
  loginLabel?: string;
  chooseLogin: string;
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

interface InlineWarning {
  mode: 'warning';
  theme: InlineTheme;
  dir: InlineDir;
  guardUntilMs: number;
  insecureHttp: boolean;
  title: string;
  body: string;
  cancel: string;
}

export function siteWarningText(warning: import('./lookalike').SiteWarning, t: typeof import('./i18n').t) {
  const { host, savedHost, step, challenge } = warning;
  return {
    requestId: challenge,
    title: t('fill.lookalikeTitle'),
    body: t('fill.lookalikeBody', { host, savedHost }),
    confirm: step === 1 ? t('fill.trustSite', { host }) : t('fill.trustConfirm', { host }),
    cancel: t('common:actions.cancel'),
  };
}

export type InlineNotifyRender =
  | (InlineWarning & { labels: InlineNotifyLabels; host: string; requestId: string; confirm: string })
  | {
      mode: 'add' | 'unlock';
      spaces?: InlineSpaces;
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
      spaces?: InlineSpaces;
      guided?: boolean;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      host: string;
      username: string;
      candidates: InlineNotifyCandidate[];
      requestId: string;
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
  | (InlineWarning & { labels: InlineListLabels; hosts?: string[]; requestId: string | null; confirm?: string })
  | {
      mode: 'alias';
      alias: string;
      requestId: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      labels: InlineListLabels;
      guardUntilMs: number;
    }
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
      spaces?: InlineSpaces;
      requestId: string;
      customLabel?: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineLoginItem[];
      passkeys?: InlinePasskeyItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
      fillKeys?: string;
      addLoginKeys?: string;
    }
  | {
      mode: 'totp';
      requestId: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineTotpItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
    }
  | {
      mode: 'generate';
      requestId: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      segments: PasswordSegment[];
      canSaveLogin: boolean;
      labels: InlineListLabels;
      guardUntilMs: number;
      addLoginKeys?: string;
    }
  | {
      mode: 'cards';
      requestId: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineCardItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
    }
  | {
      mode: 'identities';
      requestId: string;
      theme: InlineTheme;
      dir: InlineDir;
      insecureHttp: boolean;
      items: InlineIdentityItem[];
      labels: InlineListLabels;
      guardUntilMs: number;
    };

/** Role-specific command allowlists enforced by `inline-shell`. */
export const ALLOWED_BUTTON_COMMANDS: ReadonlySet<string> = new Set(['buttonClick', 'pointerState']);
export const ALLOWED_LIST_COMMANDS: ReadonlySet<string> = new Set([
  'trustSite',
  'confirmDestination',
  'fillLogin',
  'fillCustom',
  'copyField',
  'usePasskey',
  'fillTotp',
  'fillGenerated',
  'fillAlias',
  'newAlias',
  'openGenerator',
  'fillCard',
  'fillIdentity',
  'regeneratePassword',
  'excludeSite',
  'openViewItem',
  'openAddLogin',
  'openUnlock',
  'closeList',
  'resizeList',
  'listNavigation',
  'redirectFocus',
  'pointerState',
]);
export const ALLOWED_NOTIFY_COMMANDS: ReadonlySet<string> = new Set([
  'notifyTrust',
  'notifySave',
  'notifyUpdate',
  'notifyConfirmChange',
  'notifySaveAsNew',
  'notifyEdit',
  'notifyUnlock',
  'notifyNever',
  'notifyClose',
  'notifyResize',
]);
export const ALLOWED_PALETTE_COMMANDS: ReadonlySet<string> = new Set([
  'query',
  'choose',
  'back',
  'act',
  'tool',
  'close',
]);
export const PALETTE_ACTIONS: ReadonlySet<string> = new Set([
  'fill',
  'copyUsername',
  'copyPassword',
  'copyCode',
  'copyNumber',
  'copyPublicKey',
  'open',
  'openSite',
  'generatePassword',
  'regeneratePassword',
  'generateAlias',
  'fillGenerated',
  'copyGenerated',
  'quickNote',
  'clip',
  'unlock',
]);
export const VISIBILITY_GUARDED_PALETTE_COMMANDS: ReadonlySet<string> = new Set([
  'choose',
  'act',
  'tool',
]);
/** Commands the sandboxed inner iframes are allowed to send through `inline-shell`. */
export const ALLOWED_INNER_TO_BG: ReadonlySet<string> = new Set([
  ...ALLOWED_BUTTON_COMMANDS,
  ...ALLOWED_LIST_COMMANDS,
  ...ALLOWED_NOTIFY_COMMANDS,
  ...ALLOWED_PALETTE_COMMANDS,
]);
/** Sensitive actions that require the overlay frame to be unobscured before forwarding. */
export const VISIBILITY_GUARDED_COMMANDS: ReadonlySet<string> = new Set([
  'trustSite',
  'confirmDestination',
  'notifyTrust',
  'fillLogin',
  'fillCustom',
  'copyField',
  'usePasskey',
  'fillTotp',
  'fillGenerated',
  'fillAlias',
  'newAlias',
  'openGenerator',
  'fillCard',
  'fillIdentity',
  'excludeSite',
  'openAddLogin',
  'openViewItem',
  'regeneratePassword',
  'notifySave',
  'notifyUpdate',
  'notifyConfirmChange',
  'notifySaveAsNew',
  'notifyNever',
  'notifyEdit',
]);

export type InnerCommand =
  | { cmd: 'trustSite' | 'notifyTrust' | 'confirmDestination'; requestId: string }
  | { cmd: 'buttonClick' }
  | { cmd: 'fillLogin' | 'fillCustom' | 'copyField'; itemId: string; requestId: string; index: number }
  | { cmd: 'usePasskey'; requestId: string; credentialId: string }
  | { cmd: 'fillTotp'; itemId: string; requestId: string }
  | { cmd: 'fillGenerated'; requestId: string }
  | { cmd: 'fillAlias' | 'newAlias' | 'openGenerator'; requestId: string }
  | { cmd: 'fillCard'; itemId: string; requestId: string }
  | { cmd: 'fillIdentity'; itemId: string; requestId: string }
  | { cmd: 'regeneratePassword' }
  | { cmd: 'excludeSite' }
  | { cmd: 'openViewItem'; itemId: string }
  | { cmd: 'openAddLogin'; saveGenerated?: boolean }
  | { cmd: 'openUnlock' }
  | { cmd: 'closeList'; refocus?: boolean }
  | { cmd: 'resizeList'; height: number }
  | { cmd: 'listNavigation'; guardUntilMs: number }
  | { cmd: 'redirectFocus'; direction: 'next' | 'prev' }
  | { cmd: 'pointerState'; over: boolean; down?: boolean }
  | { cmd: 'notifySave' | 'notifySaveAsNew'; spaceId?: string; shareConfirmed?: boolean }
  | { cmd: 'notifyUpdate' | 'notifyConfirmChange'; itemId: string; requestId: string; spaceId?: string; shareConfirmed?: boolean }
  | { cmd: 'notifyEdit'; itemId?: string; requestId?: string; spaceId?: string }
  | { cmd: 'notifyUnlock' }
  | { cmd: 'notifyNever' }
  | { cmd: 'notifyClose' }
  | { cmd: 'notifyResize'; height: number };

/** Messages from `inline-field.content.ts` -> background service worker. */
export type InlineFieldMessage =
  | {
      type: 'inline:focus';
      targetId?: string;
      customLabel?: string;
      userActivated?: boolean;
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
  | { type: 'inline:filter'; query: string; targetId?: string }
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
      buttonNonce: string;
      listNonce: string;
    }
  | { type: 'inline:hideList' }
  | { type: 'inline:teardown' }
  | { type: 'inline:refocusInput' }
  | { type: 'inline:redirectFocus'; direction: 'next' | 'prev' }
  | { type: 'inline:verifyObscured' }
  | { type: 'inline:requestRefresh' }
  | { type: 'inline:subframeState'; showButton: boolean; listOpen: boolean };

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
  currentPasswordTrusted?: boolean;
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
  | { type: 'notify:mount'; dir?: InlineDir; nonce: string; expectedOrigin: string; remount?: boolean }
  | { type: 'notify:resize'; height: number }
  | { type: 'notify:teardown' }
  | { type: 'notify:verifyVisible' }
  | { type: 'notify:checkSubmittedForm' };

export const INLINE_PORT_BUTTON = 'pn-inline-button';
export const INLINE_PORT_LIST = 'pn-inline-list';
export const INLINE_PORT_NOTIFY = 'pn-inline-notify';
export const PALETTE_PORT = 'pn-palette-shell';
export const PALETTE_NONCE_BYTES = 32;
export const PALETTE_QUERY_MAX = 200;
export const MAX_SUB_FRAME_DEPTH = 8;
export const MAX_INLINE_LOGINS = 50;

/** Strict fixed-length lowercase hex check for nonces and opaque tokens. */
export function isHexOf(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && value.length === bytes * 2 && /^[0-9a-f]+$/.test(value);
}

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

/** Official PrivacyNotes Ninja SVG mark (matches web `NinjaIcon.tsx`, with
 *  live attentive gaze classes `.nj-eyes`, `.nj-face`, `.nj-band`, `.nj-slit`). */
export function buildNinjaSvg(size = 24): SVGElement {
  const svg = svgEl('svg', {
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    class: 'pn-ninja pn-ninja-real',
    'aria-hidden': 'true',
  });
  svg.appendChild(svgEl('path', { class: 'nj-band', d: 'M4.5 9.1C2.9 7.3 1.2 7.5.4 9.0c1.3-.4 2.4 0 3.7 1.0z' }));
  svg.appendChild(svgEl('path', { class: 'nj-band-deep', d: 'M4.3 10.0C2.6 10.3 1.4 11.5 1.4 13.2c1.0-1.1 2.0-1.6 3.0-1.8z' }));
  svg.appendChild(svgEl('circle', { class: 'nj-face', cx: '12.5', cy: '13', r: '9', 'stroke-width': '1' }));
  svg.appendChild(svgEl('path', { class: 'nj-band', d: 'M4.4 8.55Q12.4 7.35 20.1 7.75c.75.7 1.25 1.65 1.35 2.65Q12.55 9.95 3.45 11.1c.15-1.0.48-1.85.95-2.55Z' }));
  svg.appendChild(svgEl('circle', { class: 'nj-band', cx: '4.05', cy: '9.75', r: '1.05' }));
  svg.appendChild(svgEl('rect', { class: 'nj-slit', x: '6.3', y: '11.6', width: '12.4', height: '4.65', rx: '2.32' }));
  const eyes = svgEl('g', { class: 'nj-eyes' });
  eyes.appendChild(svgEl('ellipse', { class: 'nj-eye', cx: '10.15', cy: '13.92', rx: '1.32', ry: '1.46' }));
  eyes.appendChild(svgEl('ellipse', { class: 'nj-eye', cx: '14.85', cy: '13.92', rx: '1.32', ry: '1.46' }));
  if (size >= 24) {
    eyes.appendChild(svgEl('circle', { class: 'nj-glint', cx: '10.6', cy: '13.38', r: '.44' }));
    eyes.appendChild(svgEl('circle', { class: 'nj-glint', cx: '15.3', cy: '13.38', r: '.44' }));
  }
  svg.appendChild(eyes);
  return svg;
}
