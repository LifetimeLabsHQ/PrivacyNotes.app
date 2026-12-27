/**
 * The passkey request and its answer between page script, relay,
 * background and popup; binary values are unpadded base64url JSON. No
 * import: the page script runs on every https page and stays small.
 */

export type PasskeyKind = 'create' | 'get';

export const PAGE_SKIPS = [
  'native_mediation',
  'security_key_hint',
  'encode_failed',
  'encode_challenge',
  'encode_user_id',
  'encode_rp',
  'encode_params',
  'encode_credentials',
  'encode_prf',
  'encode_extensions',
  'dress_failed',
  'page_answer_timeout',
] as const;
export const PASSKEY_SKIPS = [
  ...PAGE_SKIPS,
  'relay_policy',
  'relay_busy',
  'relay_too_large',
  'relay_inactive',
  'relay_hidden',
  'relay_unfocused',
  'relay_cond_busy',
  'relay_cond_too_large',
  'relay_send_failed',
  'relay_timeout',
] as const;
const DOOR_TRACE_REASONS = [
  'bad_sender',
  'malformed_options',
  'bad_user_id',
  'inactive_subframe',
  'inactive_create',
  'inactive_get',
  'aborted_before_start',
  'disabled',
  'disabled_disconnected',
  'disabled_pref',
  'excluded_domain',
  'policy_denied',
  'not_in_front',
  'tab_busy',
  'rp_denied',
  'held_cooldown',
  'held_passive_create',
  'held_no_match',
  'held_aborted',
  'held_sign_in',
  'locked_empty',
  'hardware_only_locked',
  'aborted_refresh',
  'no_match',
  'ror_denied',
  'ror_fetch_failed',
  'alg_unsupported',
  'untrusted_frame',
  'frame_ror_fetch_failed',
  'aborted_late',
  'prompt_opened',
  'prompt_unmounted',
  'ack_timeout',
  'page_aborted',
  'page_unloaded',
  'tab_navigated',
  'tab_closed',
  'prompt_window_fallback',
  'prompt_dismissed',
  'prompt_closed',
  'prompt_closed_cooldown',
  'answer_tab_failed',
  'door_handler_error',
  'cond_bad_sender',
  'cond_cross_site',
  'cond_malformed',
  'cond_disabled',
  'cond_excluded',
  'cond_policy_denied',
  'cond_rp_denied',
  'cond_ror_no_match',
  'cond_ror_fetch_failed',
  'cond_ror_denied',
  'cond_armed',
  'cond_asserted',
  'cond_assert_locked',
  'cond_assert_disabled',
  'cond_assert_missing',
  'cond_assert_occluded',
  'cond_assert_no_match',
  'cond_assert_crypto_failed',
  'save_sent',
  'save_claim_lost',
  'save_create_failed',
  'save_unknown',
  'save_failed',
  'save_revoked',
  'save_invalid',
  'save_disconnected',
  'save_already_exists',
  'use_asserted',
  'use_assert_failed',
  'use_no_match',
  'use_pull_timeout',
  'prompt_no_logins_scope',
  'script_api_missing',
  'script_register_failed',
  'script_unregistered',
  'script_inject_failed',
] as const;
export const PASSKEY_TRACE_REASONS = [...PASSKEY_SKIPS, ...DOOR_TRACE_REASONS] as const;
export type PasskeyTraceReason = (typeof PASSKEY_TRACE_REASONS)[number];
export type PasskeyTraceKind = PasskeyKind | 'scripts';
export type PasskeyTraceOutcome = 'prompt' | 'fallback' | 'armed' | 'done' | 'error';

export interface PasskeyTraceEntry {
  at: number;
  kind: PasskeyTraceKind;
  host: string;
  outcome: PasskeyTraceOutcome;
  reason: PasskeyTraceReason;
}

export interface PasskeySkipMessage {
  type: 'passkey-skip';
  kind: PasskeyKind;
  reason: (typeof PASSKEY_SKIPS)[number];
}

export interface WirePrf {
  eval?: { first: string; second?: string };
  /** Credential id to its inputs; it wins over `eval`. */
  evalByCredential?: Record<string, { first: string; second?: string }>;
}

export interface WireCreateOptions {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: { type: string; alg: number }[];
  excludeCredentials: { id: string; type: string }[];
  authenticatorSelection?: { residentKey?: string; requireResidentKey?: boolean; userVerification?: string; authenticatorAttachment?: string };
  timeout?: number;
  extensions?: { prf?: WirePrf; credProps?: boolean };
}

export interface WireGetOptions {
  rpId?: string;
  challenge: string;
  allowCredentials: { id: string; type: string; transports?: string[] }[];
  userVerification?: string;
  timeout?: number;
  extensions?: { prf?: WirePrf };
}

type WireOptions = WireCreateOptions | WireGetOptions;

/** The client extension results, binary values as base64url. */
interface WireExtensionResults {
  prf?: { enabled?: boolean; results?: { first: string; second?: string } };
  credProps?: { rk: boolean };
}

/** A credential the popup made or used, for the page script to dress as a
 *  `PublicKeyCredential`. */
export interface WireCredential {
  kind: PasskeyKind;
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  /** create */
  attestationObject?: string;
  /** create: SPKI of the public key */
  publicKey?: string;
  /** create: COSE algorithm id (-7 ES256 or -35 ES384) */
  publicKeyAlgorithm?: number;
  /** get: DER ECDSA signature */
  signature?: string;
  /** get */
  userHandle?: string;
  clientExtensionResults: WireExtensionResults;
}

/** What the page gets back: a credential, the browser's own prompt, or a
 *  DOMException name. */
export type PasskeyResult =
  | { kind: 'credential'; credential: WireCredential }
  | { kind: 'fallback'; waitFocus?: boolean }
  | { kind: 'error'; name: string }
  /** To `isUserVerifyingPlatformAuthenticatorAvailable`: PrivacyNotes can answer. */
  | { kind: 'available' };

// ── Between the page script and the relay (same document) ───────

export type PageMessage =
  | { pn: 'passkey-skip'; kind: PasskeyKind; reason: (typeof PAGE_SKIPS)[number] }
  | { pn: 'passkey-request'; id: string; kind: PasskeyKind; options: WireOptions; mediation?: 'conditional' }
  /** `isUserVerifyingPlatformAuthenticatorAvailable()`. */
  | { pn: 'passkey-uvpa'; id: string }
  | { pn: 'passkey-abort'; id: string; reason?: 'ack_timeout' }
  | { pn: 'passkey-ack'; id: string }
  | { pn: 'passkey-answer'; id: string; result: PasskeyResult };

/** Plain-JSON serializer immune to `Array.prototype.toJSON` and
 *  `Object.prototype.toJSON` overrides (e.g. Prototype.js on legacy portals). */
function makeSafeJson(): (value: unknown) => string {
  const stringify = JSON.stringify;
  const isArray = Array.isArray;
  const keys = Object.keys;
  const serialize = (value: unknown): string | undefined => {
    if (value === null) return 'null';
    const t = typeof value;
    if (t === 'string') return stringify(value);
    if (t === 'boolean') return value ? 'true' : 'false';
    if (t === 'number') return Number.isFinite(value) ? String(value) : 'null';
    if (t !== 'object') return undefined;
    if (isArray(value)) {
      const parts: string[] = [];
      for (let i = 0; i < value.length; i++) parts.push(serialize(value[i]) ?? 'null');
      return `[${parts.join(',')}]`;
    }
    const obj = value as Record<string, unknown>;
    const ownKeys = keys(obj);
    const parts: string[] = [];
    for (let i = 0; i < ownKeys.length; i++) {
      const k = ownKeys[i]!;
      const v = serialize(obj[k]);
      if (v !== undefined) parts.push(`${stringify(k)}:${v}`);
    }
    return `{${parts.join(',')}}`;
  };
  return (value) => serialize(value) ?? 'null';
}

/** A site's window message router may already own "message" when the user
 * enables the extension. Use a document-local event with string data for
 * Firefox's isolated world. Both directions carry untrusted page data. */
export function passkeyChannel(receive: (msg: PageMessage) => void): (msg: PageMessage) => void {
  const name = 'pn:passkey';
  const origin = location.origin;
  const emit = window.dispatchEvent.bind(window);
  const EventCtor = MessageEvent;
  const parse = JSON.parse;
  const stringify = makeSafeJson();
  const enqueue = queueMicrotask.bind(window);
  const onEvent = (event: Event) => {
    if (!(event instanceof EventCtor) || event.target !== event.currentTarget || event.source !== window || event.origin !== origin) return;
    if (typeof event.data !== 'string') return;
    let msg: PageMessage;
    try { msg = parse(event.data) as PageMessage; } catch { return; }
    if (msg && typeof msg === 'object') receive(msg);
  };
  window.addEventListener(name, onEvent, true);
  const send = (msg: PageMessage) => {
    const event = new EventCtor(name, { source: window, origin, data: stringify(msg) });
    enqueue(() => emit(event));
  };
  return send;
}

// ── Between the relay, the background and the popup (runtime) ────────

export interface PasskeyRequestMessage {
  type: 'passkey';
  id: string;
  kind: PasskeyKind;
  options: WireOptions;
  /** The page had a user action when it asked, as the relay read it. */
  active: boolean;
  /** The page had a user action earlier in its lifetime (`userActivation.hasBeenActive`). */
  hasBeenActive?: boolean;
  /** The document was visible (`visibilityState === 'visible'`) when it asked. */
  visible: boolean;
  /** The document had focus (`document.hasFocus()`) when it asked. */
  focused: boolean;
  /** False when any ancestor frame has a different origin from this document. */
  sameOriginWithAncestors?: boolean;
  parentFrameId?: number;
  intermediateOrigins?: string[];
}
export interface PasskeyAbortMessage {
  type: 'passkey-abort';
  id: string;
  reason?: 'ack_timeout';
}
/** The asking document unloaded (`pagehide`): drop the pending request cleanly
 *  without counting it as a page-script `AbortController` strike. */
export interface PasskeyUnloadMessage {
  type: 'passkey-unload';
  id: string;
}
/** The popup to the tab, with `tabs.sendMessage`. */
export interface PasskeyAnswerMessage {
  type: 'passkey-answer';
  id: string;
  result: PasskeyResult;
}
export interface PasskeyConditionalMessage {
  type: 'passkey-conditional';
  id: string;
  options: WireGetOptions;
  /** False when any ancestor frame has a different origin from this document. */
  sameOriginWithAncestors?: boolean;
  parentFrameId?: number;
  intermediateOrigins?: string[];
}
export interface PasskeyConditionalAbortMessage {
  type: 'passkey-conditional-abort';
  id: string;
}
/** Background -> parent relay on Firefox to verify `<iframe allow>` policy. */
export interface PasskeyCheckFrameAllowMessage {
  type: 'passkey-check-frame-allow';
  childFrameId: number;
  frameOrigin: string;
  kind: PasskeyKind;
}
/** The background's reply to a request: the prompt opened, or not. */
export type DoorReply = { kind: 'prompt' } | { kind: 'fallback' };
/** The background's reply to a conditional passkey registration. */
export type ConditionalDoorReply = { kind: 'armed' } | { kind: 'fallback' };

// ── Shared constants ─────────────────────────────────────────────────

// The two scripts' pages. No port in a pattern: Firefox does not take one,
// so the scripts and the door leave the app's development ports out by
// `isOurOrigin` instead.
export const PASSKEY_MATCHES = ['https://*/*', 'http://localhost/*'];
export const PASSKEY_EXCLUDES = ['https://privacynotes.app/*', 'https://*.privacynotes.app/*'];

/** A message or port from our own extension page or background service worker:
 *  popup windows carry `sender.tab` with an extension URL, while Chrome MV3
 *  service workers send `tabs.sendMessage` with no `url` and no `tab`. */
export function fromOwnPage(
  sender: { id?: string; url?: string; tab?: unknown } | undefined,
  extensionId: string | undefined,
  extensionUrl: string,
): boolean {
  if (!sender || !extensionId || sender.id !== extensionId) return false;
  if (sender.url) return sender.url.startsWith(extensionUrl);
  return sender.tab === undefined;
}

/** The address families that never get a passkey prompt: our own app and
 *  site, and the app's two development ports. */
export function isOurOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:' && (u.hostname === 'privacynotes.app' || u.hostname.endsWith('.privacynotes.app'))) return true;
    return u.protocol === 'http:' && u.hostname === 'localhost' && (u.port === '5173' || u.port === '5174');
  } catch {
    return true;
  }
}

/** The supported COSE ECDSA algorithms (ES256 P-256 and ES384 P-384). */
export const ES256 = -7;
export const ES384 = -35;

/** The relay's ack must come this fast, or the page script calls the browser. */
export const ACK_MS = 250;
/** After a fallback from our popup, the page script waits for focus at most this long. */
export const FOCUS_WAIT_MS = 10_000;
/** After an immediate fallback (no popup opened), cap any focus wait so a
 *  redirecting or unfocused document never stalls for 10 seconds. */
export const IMMEDIATE_FALLBACK_FOCUS_MS = 500;
/** Diagnostic trace key in `storage.session` (host + reason only, never secrets). */
export const PASSKEY_TRACE_KEY = 'passkeyTrace';
/** A request is forgotten after this long. */
export const REQUEST_MAX_MS = 180_000;
/** The most a request's options may take as JSON, in characters: the door
 *  keeps them in session storage, which every request and the unlock share. */
export const REQUEST_MAX_CHARS = 65_536;
/** The page script's own deadline after the ack: the relay may be gone
 *  (Firefox removes it on unload) and never answer. */
export const ANSWER_MAX_MS = REQUEST_MAX_MS + 5_000;
/** Short post-ack cap for `isUVPAA`/`getClientCapabilities` so a stalled worker
 *  never blocks page render for 3 minutes. */
export const UVPA_MAX_MS = 1_500;
/** No prompt for an origin this long after the person dismissed one. */
export const COOLDOWN_MS = 60_000;

// ── base64url, no padding ────────────────────────────────────────────

export function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Null for anything that is not strict unpadded base64url. */
export function fromB64url(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const raw = atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
