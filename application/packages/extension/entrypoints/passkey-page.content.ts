/**
 * The passkey page script, in the page world of each frame at document start. It wraps
 * `navigator.credentials.create` and `get` for secure `publicKey` calls the browser does not keep,
 * defines no global, and leaves a call to the browser when the relay does not ack within 250 ms.
 */
import { passkeysReleased } from '../src/passkeyRelease';
import {
  ACK_MS,
  ANSWER_MAX_MS,
  FOCUS_WAIT_MS,
  IMMEDIATE_FALLBACK_FOCUS_MS,
  isOurOrigin,
  fromB64url,
  toB64url,
  passkeyChannel,
  REQUEST_MAX_CHARS,
  UVPA_MAX_MS,
  type PAGE_SKIPS,
  type PageMessage,
  type PasskeyKind,
  type PasskeyResult,
  type WireCreateOptions,
  type WireCredential,
  type WireGetOptions,
  type WirePrf,
} from '../src/passkeyWire';

export default defineContentScript({
  // The pages are the background's registration (`syncPasskeyScripts`,
  // PASSKEY_MATCHES): none here, so the manifest gains no host permission.
  matches: [],
  runAt: 'document_start',
  world: 'MAIN',
  allFrames: true,
  // Registered by the background only while the switch is on, so no build
  // with the switch off declares a script on any page.
  registration: 'runtime',
  main() {
    if (!passkeysReleased() || self.origin === 'null' || !isSecureContext || isOurOrigin(location.origin)) return;
    if (document.contentType && document.contentType !== 'text/html' && document.contentType !== 'application/xhtml+xml') return;
    wrapCredentials();
  },
});

type PageSkip = (typeof PAGE_SKIPS)[number];
type EncodeResult<T> = { ok: true; value: T } | { ok: false; reason: PageSkip };
type Bytes = ArrayBuffer | ArrayBufferView;

const isView = ArrayBuffer.isView;
const objectCreate = Object.create;
const defineProp = Object.defineProperty;
const getOwnDesc = Object.getOwnPropertyDescriptor;
const objectKeys = Object.keys;
const objectEntries = Object.entries;
const reflectApply = Reflect.apply;
const reflectGet = Reflect.get;
const arrayBufferByteLength = getOwnDesc(ArrayBuffer.prototype, 'byteLength')?.get;
const abortSignalAborted = typeof AbortSignal === 'function' ? getOwnDesc(AbortSignal.prototype, 'aborted')?.get : undefined;

/** Cross-realm internal-slot ArrayBuffer check (rejects SharedArrayBuffer and Symbol.toStringTag spoofs). */
const isArrayBuffer = (v: unknown): v is ArrayBuffer => {
  if (!v || typeof v !== 'object') return false;
  if (!arrayBufferByteLength) return v instanceof ArrayBuffer;
  try {
    reflectApply(arrayBufferByteLength, v, []);
    return true;
  } catch {
    return false;
  }
};
const isBytes = (v: unknown): v is Bytes => isArrayBuffer(isView(v) ? v.buffer : v);
const isAbortSignal = (v: unknown, NativeAbortSignal: typeof AbortSignal): v is AbortSignal => {
  if (!v || typeof v !== 'object') return false;
  if (!abortSignalAborted) return v instanceof NativeAbortSignal;
  try {
    reflectApply(abortSignalAborted, v, []);
    return true;
  } catch {
    return false;
  }
};
const bytesOf = (v: Bytes): Uint8Array => (isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v));
const b64 = (v: unknown): string | null => {
  if (!isBytes(v)) return null;
  const bytes = bytesOf(v);
  if (bytes.byteLength > REQUEST_MAX_CHARS) return null;
  return toB64url(bytes);
};

const KNOWN_HINTS = new Set(['security-key', 'client-device', 'hybrid']);

const toIterable = <T>(list: unknown): T[] | null => {
  if (list == null) return [];
  if (Array.isArray(list)) return list as T[];
  if (typeof list === 'object' && typeof (list as Iterable<T>)[Symbol.iterator] === 'function') {
    return Array.from(list as Iterable<T>);
  }
  return null;
};

/** Reject unsupported critical WebAuthn extensions so the browser handles SPC
 *  payments, largeBlob, remoteClientDataJSON, appid on create, or invalid types. */
function hasUnsupportedExtension(ext: unknown, kind: PasskeyKind): boolean {
  if (ext == null) return false;
  if (typeof ext !== 'object') return true;
  const e = ext as Record<string, unknown>;
  if (e.payment !== undefined || e.remoteClientDataJSON !== undefined) return true;
  if (kind === 'create' && e.appid !== undefined) return true;
  const lb = e.largeBlob;
  if (lb !== undefined) {
    if (!lb || typeof lb !== 'object') return true;
    const l = lb as Record<string, unknown>;
    if (kind === 'create') {
      if (l.support === 'required' || l.read !== undefined || l.write !== undefined) return true;
    } else if (l.support !== undefined || l.read !== undefined || l.write !== undefined) {
      return true;
    }
  }
  return false;
}

function prfOf(ext: unknown, kind: PasskeyKind, allowIds?: Set<string>): WirePrf | undefined | null {
  const raw = (ext as Record<string, unknown> | undefined)?.prf;
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object') return null;
  const prf = raw as { eval?: { first?: unknown; second?: unknown }; evalByCredential?: unknown };
  const pair = (p: unknown) => {
    if (p === undefined) return undefined;
    if (!p || typeof p !== 'object') return null;
    const obj = p as { first?: unknown; second?: unknown };
    const first = b64(obj.first);
    if (first === null) return null;
    if (obj.second == null) return { first };
    const second = b64(obj.second);
    return second === null ? null : { first, second };
  };
  const out: WirePrf = {};
  if (prf.eval !== undefined) {
    const e = pair(prf.eval);
    if (!e) return null;
    out.eval = e;
  }
  if (prf.evalByCredential !== undefined) {
    // WebAuthn L3: evalByCredential on create MUST reject with NotSupportedError.
    if (kind === 'create') return null;
    if (!prf.evalByCredential || typeof prf.evalByCredential !== 'object') return null;
    const entries = objectEntries(prf.evalByCredential as Record<string, unknown>);
    // WebAuthn L3: non-empty evalByCredential with empty allowCredentials rejects NotSupportedError,
    // and every key must be strict unpadded base64url matching allowCredentials (else SyntaxError).
    if (entries.length > 0 && (!allowIds || allowIds.size === 0)) return null;
    out.evalByCredential = {};
    for (const [id, p] of entries) {
      if (!id || fromB64url(id) === null || !allowIds?.has(id)) return null;
      const e = pair(p);
      if (!e) return null;
      out.evalByCredential[id] = e;
    }
  }
  return out;
}

const descriptors = (list: unknown, includeTransports = false): { id: string; type: string; transports?: string[] }[] | null => {
  const items = toIterable<unknown>(list);
  if (!items) return null;
  const out: { id: string; type: string; transports?: string[] }[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') return null;
    const d = raw as { id?: unknown; type?: unknown; transports?: unknown };
    if (typeof d.type !== 'string') return null;
    const id = b64(d.id);
    if (id === null) return null;
    const rawTransports = includeTransports ? toIterable<unknown>(d.transports) : null;
    const transports = rawTransports
      ? rawTransports.filter((t): t is string => typeof t === 'string' && t.length > 0 && t.length <= 32).slice(0, 8)
      : undefined;
    out.push({ id, type: String(d.type), ...(transports && transports.length ? { transports } : {}) });
  }
  return out;
};

/** The create options as JSON, or a granular skip reason when malformed or
 *  requiring native handling (the browser then runs its own error/prompt). */
function encodeCreate(pk: PublicKeyCredentialCreationOptions): EncodeResult<WireCreateOptions> {
  if (hasUnsupportedExtension(pk.extensions, 'create')) return { ok: false, reason: 'encode_extensions' };
  if (!pk.rp || typeof pk.rp !== 'object') return { ok: false, reason: 'encode_rp' };
  const challenge = b64(pk.challenge);
  if (challenge === null) return { ok: false, reason: 'encode_challenge' };
  const userId = pk.user && typeof pk.user === 'object' ? b64(pk.user.id) : null;
  if (userId === null) return { ok: false, reason: 'encode_user_id' };
  const exclude = descriptors(pk.excludeCredentials);
  if (!exclude) return { ok: false, reason: 'encode_credentials' };
  const prf = prfOf(pk.extensions, 'create');
  if (prf === null) return { ok: false, reason: 'encode_prf' };
  // WebAuthn Level 3: omitted or empty `pubKeyCredParams` defaults to ES256 and RS256.
  const rawParams = pk.pubKeyCredParams == null ? [] : toIterable<unknown>(pk.pubKeyCredParams);
  if (!rawParams) return { ok: false, reason: 'encode_params' };
  const pubKeyCredParams: { type: string; alg: number }[] = [];
  for (const raw of rawParams) {
    if (!raw || typeof raw !== 'object') return { ok: false, reason: 'encode_params' };
    const p = raw as { type?: unknown; alg?: unknown };
    if (typeof p.type !== 'string') return { ok: false, reason: 'encode_params' };
    const alg = Number(p.alg);
    if (!Number.isFinite(alg)) return { ok: false, reason: 'encode_params' };
    pubKeyCredParams.push({ type: String(p.type), alg });
  }
  if (rawParams.length > 0 && pubKeyCredParams.length === 0) return { ok: false, reason: 'encode_params' };
  const rawSel = pk.authenticatorSelection;
  if (rawSel != null && typeof rawSel !== 'object') return { ok: false, reason: 'encode_failed' };
  const sel = rawSel as PublicKeyCredentialCreationOptions['authenticatorSelection'];
  const authenticatorSelection = sel
    ? {
        ...(typeof sel.residentKey === 'string' ? { residentKey: sel.residentKey } : {}),
        ...(typeof sel.requireResidentKey === 'boolean'
          ? { requireResidentKey: sel.requireResidentKey }
          : (sel.requireResidentKey as unknown) === 'true'
            ? { requireResidentKey: true }
            : {}),
        ...(typeof sel.userVerification === 'string' ? { userVerification: sel.userVerification } : {}),
        ...(typeof sel.authenticatorAttachment === 'string' ? { authenticatorAttachment: sel.authenticatorAttachment } : {}),
      }
    : undefined;
  return {
    ok: true,
    value: {
      rp: { ...(pk.rp.id != null && pk.rp.id !== '' ? { id: String(pk.rp.id) } : {}), name: String(pk.rp.name ?? '') },
      user: { id: userId, name: String(pk.user.name ?? ''), displayName: String(pk.user.displayName ?? '') },
      challenge,
      pubKeyCredParams,
      excludeCredentials: exclude.filter((d) => d.type === 'public-key'),
      ...(authenticatorSelection ? { authenticatorSelection } : {}),
      ...(typeof pk.timeout === 'number' && Number.isFinite(pk.timeout) ? { timeout: pk.timeout } : {}),
      extensions: { ...(prf ? { prf } : {}), ...((pk.extensions as { credProps?: boolean } | undefined)?.credProps ? { credProps: true } : {}) },
    },
  };
}

function encodeGet(pk: PublicKeyCredentialRequestOptions): EncodeResult<WireGetOptions> {
  if (hasUnsupportedExtension(pk.extensions, 'get')) return { ok: false, reason: 'encode_extensions' };
  const challenge = b64(pk.challenge);
  if (challenge === null) return { ok: false, reason: 'encode_challenge' };
  const rawAllow = descriptors(pk.allowCredentials, true);
  if (!rawAllow) return { ok: false, reason: 'encode_credentials' };
  const allow = rawAllow.filter((d) => d.type === 'public-key');
  // Never turn a non-empty allowCredentials list with only unknown types into discoverable `[]`.
  if (rawAllow.length > 0 && allow.length === 0) return { ok: false, reason: 'encode_credentials' };
  const prf = prfOf(pk.extensions, 'get', new Set(allow.map((d) => d.id)));
  if (prf === null) return { ok: false, reason: 'encode_prf' };
  return {
    ok: true,
    value: {
      ...(pk.rpId != null && pk.rpId !== '' ? { rpId: String(pk.rpId) } : {}),
      challenge,
      allowCredentials: allow,
      ...(typeof pk.userVerification === 'string' ? { userVerification: pk.userVerification } : {}),
      ...(typeof pk.timeout === 'number' && Number.isFinite(pk.timeout) ? { timeout: pk.timeout } : {}),
      ...(prf ? { extensions: { prf } } : {}),
    },
  };
}

/** The calls the browser keeps (P21): silent/immediate mediation, conditional creates,
 *  or a request whose first known hint asks for a hardware security key. */
function passThrough(kind: PasskeyKind, options: CredentialCreationOptions | CredentialRequestOptions): PageSkip | null {
  const mediation = (options as { mediation?: string }).mediation;
  const uiMode = (options as { uiMode?: string }).uiMode;
  if (mediation === 'silent' || mediation === 'immediate' || uiMode === 'immediate' || (kind === 'create' && mediation === 'conditional')) {
    return 'native_mediation';
  }
  const pk = options.publicKey as { hints?: unknown };
  const hints = toIterable<unknown>(pk.hints);
  if (hints) {
    for (const h of hints) {
      if (typeof h === 'string' && KNOWN_HINTS.has(h)) {
        return h === 'security-key' ? 'security_key_hint' : null;
      }
    }
  }
  return null;
}

/** Cross-IIFE wrapper marker read through the Proxy `get` trap (invisible to
 *  `Object.getOwnPropertySymbols` / `Reflect.ownKeys`, exposes no unwrap or
 *  teardown to disable passkeys, and works across separate WXT bundle evals). */
const wrappedMark = (() => {
  try { return Symbol.for('pn:passkey:wrapped'); } catch { return Symbol('pn:passkey:wrapped'); }
})();

const getWrapperFlush = (fn: unknown): (() => void) | null => {
  if (typeof fn !== 'function') return null;
  try {
    const mark = (fn as unknown as Record<symbol, unknown>)[wrappedMark];
    return typeof mark === 'function' ? (mark as () => void) : null;
  } catch {
    return null;
  }
};

function wrapCredentials(): void {
  const proto = globalThis.CredentialsContainer?.prototype;
  if (!proto || typeof proto.create !== 'function' || typeof proto.get !== 'function' || typeof PublicKeyCredential !== 'function') return;
  const container = navigator.credentials as unknown as Record<string, unknown> | undefined;
  const pkc = PublicKeyCredential as unknown as Record<string, unknown>;

  // Before opening a new channel, inspect all targets across prior IIFE evals:
  // flush any orphaned in-flight calls (without unwrapping) and exit early if
  // every target is already wrapped.
  const existingFlushes = new Set<() => void>();
  let needsInstall = false;
  const inspect = (read: () => unknown) => {
    try {
      const fn = read();
      if (typeof fn !== 'function') return;
      const prevFlush = getWrapperFlush(fn);
      if (prevFlush) existingFlushes.add(prevFlush);
      else needsInstall = true;
    } catch {
      // Throwing accessor: leave untouched.
    }
  };
  inspect(() => (container && getOwnDesc(container, 'create') ? container.create : proto.create));
  inspect(() => (container && getOwnDesc(container, 'get') ? container.get : proto.get));
  inspect(() => pkc.isUserVerifyingPlatformAuthenticatorAvailable);
  inspect(() => pkc.isConditionalMediationAvailable);
  inspect(() => pkc.getClientCapabilities);
  for (const prevFlush of existingFlushes) {
    try { prevFlush(); } catch { /* ignore */ }
  }
  if (!needsInstall) return;

  // Snapshot native intrinsics before page scripts run so hostile pages cannot tamper later.
  const NativeDOMException = DOMException;
  const NativeAbortController = AbortController;
  const NativeAbortSignal = AbortSignal;
  const pkcProto = PublicKeyCredential.prototype;
  const attProto = globalThis.AuthenticatorAttestationResponse?.prototype ?? Object.prototype;
  const assProto = globalThis.AuthenticatorAssertionResponse?.prototype ?? Object.prototype;
  const listen = window.addEventListener.bind(window);
  const unlisten = window.removeEventListener.bind(window);
  const wait = setTimeout.bind(window);
  const stop = clearTimeout.bind(window);
  const uuid = crypto.randomUUID.bind(crypto);
  const toString = Function.prototype.toString;

  // Saved before page scripts or another extension (e.g. KeePassXC-Browser)
  // replace `navigator.credentials`, so fallback chains to it still match.
  const nativeCredentials = navigator.credentials;

  const pending = new Map<string, { onMessage: (msg: PageMessage) => void; flush: () => void }>();
  const post = passkeyChannel((msg) => {
    if (msg.pn === 'passkey-ack' || msg.pn === 'passkey-answer') pending.get(msg.id)?.onMessage(msg);
  });
  const flush = () => {
    const entries = Array.from(pending.values());
    pending.clear();
    for (const entry of entries) entry.flush();
  };

  /** Build a null-prototype descriptor so `Object.prototype.get`/`.set` pollution cannot throw. */
  const own = (value: unknown): PropertyDescriptor =>
    Object.assign(objectCreate(null), { value, writable: true, enumerable: true, configurable: true });

  const buf = (text: string | undefined): ArrayBuffer => {
    const bytes = fromB64url(text ?? '') ?? new Uint8Array(0);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  };

  /** Clone known WireExtensionResults without `JSON.stringify` (immune to `Object.prototype.toJSON`). */
  const cloneJsonExtensions = (ext: WireCredential['clientExtensionResults']): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (ext.prf) {
      const prf: Record<string, unknown> = {};
      if (ext.prf.enabled !== undefined) prf.enabled = ext.prf.enabled;
      if (ext.prf.results) {
        prf.results = {
          first: ext.prf.results.first,
          ...(ext.prf.results.second !== undefined ? { second: ext.prf.results.second } : {}),
        };
      }
      out.prf = prf;
    }
    if (ext.credProps) out.credProps = { rk: ext.credProps.rk };
    return out;
  };

  /** A credential that looks like the browser's own: the prototypes are the
   *  real ones, and writable own properties shadow their native getters. */
  const dress = (c: WireCredential): PublicKeyCredential => {
    if (!c || typeof c !== 'object' || !c.clientExtensionResults || typeof c.clientExtensionResults !== 'object') {
      throw new Error('malformed wire credential');
    }
    // Lexicographically sorted per W3C WebAuthn L3 (`getTransports`).
    const transports = ['hybrid', 'internal'];
    const clientExtensionResults = () => {
      const out: Record<string, unknown> = {};
      const prf = c.clientExtensionResults.prf;
      if (prf) {
        const results = prf.results
          ? { first: buf(prf.results.first), ...(prf.results.second !== undefined ? { second: buf(prf.results.second) } : {}) }
          : undefined;
        out.prf = { ...(prf.enabled !== undefined ? { enabled: prf.enabled } : {}), ...(results ? { results } : {}) };
      }
      if (c.clientExtensionResults.credProps) out.credProps = { ...c.clientExtensionResults.credProps };
      return out;
    };
    const response = c.kind === 'create'
      ? objectCreate(attProto, {
          clientDataJSON: own(buf(c.clientDataJSON)),
          attestationObject: own(buf(c.attestationObject)),
          getTransports: own(() => [...transports]),
          getAuthenticatorData: own(() => buf(c.authenticatorData)),
          getPublicKey: own(() => (c.publicKey ? buf(c.publicKey) : null)),
          getPublicKeyAlgorithm: own(() => c.publicKeyAlgorithm ?? -7),
        })
      : objectCreate(assProto, {
          clientDataJSON: own(buf(c.clientDataJSON)),
          authenticatorData: own(buf(c.authenticatorData)),
          signature: own(buf(c.signature)),
          userHandle: own(c.userHandle ? buf(c.userHandle) : null),
        });
    const json = () => ({
      id: c.id,
      rawId: c.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: c.kind === 'create'
        ? {
            clientDataJSON: c.clientDataJSON,
            attestationObject: c.attestationObject,
            authenticatorData: c.authenticatorData,
            transports: [...transports],
            ...(c.publicKey ? { publicKey: c.publicKey } : {}),
            publicKeyAlgorithm: c.publicKeyAlgorithm ?? -7,
          }
        : {
            clientDataJSON: c.clientDataJSON,
            authenticatorData: c.authenticatorData,
            signature: c.signature,
            ...(c.userHandle ? { userHandle: c.userHandle } : {}),
          },
      clientExtensionResults: cloneJsonExtensions(c.clientExtensionResults),
    });
    return objectCreate(pkcProto, {
      id: own(c.id),
      rawId: own(buf(c.id)),
      type: own('public-key'),
      authenticatorAttachment: own('platform'),
      response: own(response),
      getClientExtensionResults: own(clientExtensionResults),
      toJSON: own(json),
    }) as PublicKeyCredential;
  };

  /** One exchange with the relay: null means "use the browser". */
  type Ask =
    | { pn: 'passkey-request'; kind: PasskeyKind; options: WireCreateOptions | WireGetOptions; mediation?: 'conditional' }
    | { pn: 'passkey-uvpa' };
  const ask = (request: Ask, signal?: AbortSignal | null): Promise<PasskeyResult | null> =>
    new Promise((resolve, reject) => {
      const id = uuid();
      const conditional = request.pn === 'passkey-request' && request.mediation === 'conditional';
      const isUvpa = request.pn === 'passkey-uvpa';
      let ackTimer: ReturnType<typeof wait> | undefined;
      let answerTimer: ReturnType<typeof wait> | undefined;
      const retryTimers: ReturnType<typeof wait>[] = [];
      let acked = false;
      let done = false;
      const clearRetries = () => {
        while (retryTimers.length) stop(retryTimers.pop());
      };
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        clearRetries();
        stop(ackTimer);
        stop(answerTimer);
        fn();
      };
      const onMessage = (msg: PageMessage) => {
        if (msg.pn === 'passkey-ack' && !acked) {
          acked = true;
          stop(ackTimer);
          clearRetries();
          if (isUvpa) {
            // Fast cap so a stalled worker never freezes pages awaiting getClientCapabilities/isUVPAA.
            answerTimer = wait(() => finish(() => resolve(null)), UVPA_MAX_MS);
          } else if (!conditional) {
            answerTimer = wait(() => {
              try { post({ pn: 'passkey-skip', kind: request.kind, reason: 'page_answer_timeout' }); } catch { /* ignore */ }
              finish(() => resolve({ kind: 'error', name: 'NotAllowedError' }));
            }, ANSWER_MAX_MS);
          }
        } else if (msg.pn === 'passkey-answer' && acked) finish(() => resolve(msg.result));
      };
      const onAbort = () => {
        post({ pn: 'passkey-abort', id });
        finish(() => reject(signal?.reason ?? new NativeDOMException('The operation was aborted.', 'AbortError')));
      };
      const giveUp = () => {
        if (acked) return;
        try {
          post({ pn: 'passkey-abort', id, reason: 'ack_timeout' });
        } catch {
          // The browser takes over either way.
        }
        finish(() => resolve(null));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort);
      pending.set(id, {
        onMessage,
        flush: () => {
          try { post({ pn: 'passkey-abort', id }); } catch { /* ignore */ }
          finish(() => resolve(null));
        },
      });
      try {
        post({ ...request, id });
        // Start the relay's budget and document_start retries once the page yields.
        ackTimer = wait(() => {
          if (acked || done) return;
          ackTimer = wait(giveUp, ACK_MS);
          for (const delay of [40, 120]) {
            retryTimers.push(wait(() => {
              if (acked || done) return;
              try { post({ ...request, id }); } catch { /* ignore */ }
            }, delay));
          }
        }, 0);
      } catch {
        finish(() => resolve(null));
      }
    });

  /** After a fallback, wait for the page to regain focus (honoring AbortSignal);
   *  for cross-origin iframes after our popup, poll `document.hasFocus()` since
   *  a cross-origin child often receives no `focus` event when `window.top` refocuses. */
  const whenFocused = (maxMs: number, signal?: AbortSignal | null): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new NativeDOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      const focusedNow = (): boolean => {
        try {
          return document.hasFocus();
        } catch {
          return false;
        }
      };
      let targetWin: Window = window;
      let crossOriginIframe = false;
      try {
        if (window.top && window.top.document.hasFocus()) return resolve();
        if (window.top) targetWin = window.top;
      } catch {
        crossOriginIframe = true;
      }
      if (focusedNow()) return resolve();
      let settled = false;
      let pollTimer: ReturnType<typeof wait> | undefined;
      const cleanup = () => {
        targetWin.removeEventListener('focus', done);
        unlisten('focus', done);
        signal?.removeEventListener('abort', onAbort);
        stop(timer);
        stop(pollTimer);
      };
      const done = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(signal?.reason ?? new NativeDOMException('The operation was aborted.', 'AbortError'));
      };
      const timer = wait(done, maxMs);
      signal?.addEventListener('abort', onAbort);
      if (targetWin !== window) targetWin.addEventListener('focus', done);
      listen('focus', done);
      if (crossOriginIframe && maxMs > IMMEDIATE_FALLBACK_FOCUS_MS) {
        const poll = () => {
          if (settled) return;
          if (focusedNow()) return done();
          pollTimer = wait(poll, 50);
        };
        pollTimer = wait(poll, 50);
      }
    });

  /** Race PrivacyNotes' inline conditional passkey against the browser's native
   *  conditional UI: whichever resolves with a valid credential first aborts the other. */
  const raceConditional = (
    target: (...args: unknown[]) => Promise<Credential | null>,
    thisArg: unknown,
    options: CredentialRequestOptions,
    wire: WireGetOptions,
    pageSignal: AbortSignal | null | undefined,
  ): Promise<Credential | null> =>
    new Promise((resolve, reject) => {
      if (pageSignal?.aborted) {
        reject(pageSignal.reason ?? new NativeDOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      const ourAbort = new NativeAbortController();
      const browserAbort = new NativeAbortController();
      let settled = false;
      let oursDone = false;
      let browserSettled = false;
      let browserVal: Credential | null = null;
      let browserErr: unknown;
      let browserHasErr = false;

      const cleanup = () => pageSignal?.removeEventListener('abort', onPageAbort);
      const settleResolve = (val: Credential | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const settleReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onPageAbort = () => {
        const reason = pageSignal?.reason ?? new NativeDOMException('The operation was aborted.', 'AbortError');
        ourAbort.abort(reason);
        browserAbort.abort(reason);
        settleReject(reason);
      };
      pageSignal?.addEventListener('abort', onPageAbort);

      const finishOursEmpty = () => {
        if (settled) return;
        oursDone = true;
        if (browserSettled) {
          if (browserHasErr) settleReject(browserErr);
          else settleResolve(browserVal);
        }
      };

      void ask({ pn: 'passkey-request', kind: 'get', options: wire, mediation: 'conditional' }, ourAbort.signal).then(
        (result) => {
          if (settled) return;
          if (result?.kind === 'credential') {
            // Dress BEFORE aborting native conditional UI so a dress() throw never hangs the race.
            let dressed: PublicKeyCredential;
            try {
              dressed = dress(result.credential);
            } catch {
              try { post({ pn: 'passkey-skip', kind: 'get', reason: 'dress_failed' }); } catch { /* ignore */ }
              finishOursEmpty();
              return;
            }
            browserAbort.abort();
            settleResolve(dressed);
            return;
          }
          finishOursEmpty();
        },
        finishOursEmpty,
      );

      let browserPromise: Promise<Credential | null>;
      try {
        browserPromise = reflectApply(target, thisArg, [{ ...options, signal: browserAbort.signal }]) as Promise<Credential | null>;
      } catch (err) {
        browserSettled = true;
        browserHasErr = true;
        browserErr = err;
        if (oursDone) settleReject(err);
        return;
      }

      void browserPromise.then(
        (cred) => {
          if (settled) return;
          if (cred) {
            ourAbort.abort();
            settleResolve(cred);
            return;
          }
          browserSettled = true;
          browserVal = cred;
          if (oursDone) settleResolve(cred);
        },
        (err: unknown) => {
          if (settled) return;
          browserSettled = true;
          browserHasErr = true;
          browserErr = err;
          if (oursDone) settleReject(err);
        },
      );
    });

  const wrap = (kind: PasskeyKind, original: (...args: unknown[]) => Promise<Credential | null>) =>
    new Proxy(original, {
      apply(target, thisArg, args: unknown[]) {
        const options = args[0] as (CredentialCreationOptions & CredentialRequestOptions) | undefined;
        const call = () => reflectApply(target, thisArg, args) as Promise<Credential | null>;
        let wire: WireCreateOptions | WireGetOptions | null = null;
        let signal: AbortSignal | null | undefined;
        let conditional = false;
        let skip: PageSkip | null = null;
        try {
          const ours =
            !!options?.publicKey &&
            typeof options.publicKey === 'object' &&
            isSecureContext &&
            globalThis.origin !== 'null' &&
            (thisArg === nativeCredentials || thisArg === navigator.credentials);
          if (ours) skip = passThrough(kind, options);
          if (ours && !skip) {
            if (options.signal != null && !isAbortSignal(options.signal, NativeAbortSignal)) {
              skip = 'encode_failed';
            } else {
              conditional = kind === 'get' && options.mediation === 'conditional';
              const encoded = kind === 'create'
                ? encodeCreate(options.publicKey as PublicKeyCredentialCreationOptions)
                : encodeGet(options.publicKey as PublicKeyCredentialRequestOptions);
              if (encoded.ok) {
                wire = encoded.value;
                signal = options.signal;
              } else {
                skip = encoded.reason;
              }
            }
          }
        } catch {
          wire = null;
          skip = 'encode_failed';
        }
        if (!wire) {
          if (skip) {
            try { post({ pn: 'passkey-skip', kind, reason: skip }); } catch { /* Diagnostics are optional. */ }
          }
          return call();
        }
        if (conditional) return raceConditional(target, thisArg, options!, wire as WireGetOptions, signal);
        return ask({ pn: 'passkey-request', kind, options: wire }, signal).then(async (result) => {
          if (!result || result.kind === 'available') return call();
          if (result.kind === 'fallback') {
            await whenFocused(result.waitFocus === false ? IMMEDIATE_FALLBACK_FOCUS_MS : FOCUS_WAIT_MS, signal);
            return call();
          }
          if (result.kind === 'error') throw new NativeDOMException('The operation failed.', result.name);
          try {
            return dress(result.credential);
          } catch {
            try { post({ pn: 'passkey-skip', kind, reason: 'dress_failed' }); } catch { /* ignore */ }
            return call();
          }
        });
      },
      get(target, key, receiver) {
        if (key === wrappedMark) return flush;
        if (key === 'toString') return toString.bind(target);
        return reflectGet(target, key, receiver);
      },
    });

  // Another passkey extension (for instance Bitwarden) may have set its own
  // `create` / `get` on `navigator.credentials` before our script ran, shadowing
  // the prototype: those are wrapped instead, and a fallback chains to them.
  const install = (k: 'create' | 'get') => {
    try {
      const desc = container ? getOwnDesc(container, k) : undefined;
      if (container && desc) {
        const fn = container[k];
        if (typeof fn !== 'function' || getWrapperFlush(fn)) return;
        const wrapped = wrap(k, fn as never);
        if (desc.configurable) {
          defineProp(container, k, Object.assign(objectCreate(null), {
            value: wrapped, writable: true, configurable: true, enumerable: desc.enumerable ?? true,
          }));
        } else if (desc.writable) {
          container[k] = wrapped;
        }
        return;
      }
      const orig = proto[k];
      if (typeof orig !== 'function' || getWrapperFlush(orig)) return;
      proto[k] = wrap(k, orig as never);
    } catch {
      // Frozen property or throwing accessor on navigator.credentials / prototype: leave existing handler in place.
    }
  };
  install('create');
  install('get');

  const wrapAvailability = (prop: 'isUserVerifyingPlatformAuthenticatorAvailable' | 'isConditionalMediationAvailable') => {
    const fn = pkc[prop];
    if (typeof fn !== 'function' || getWrapperFlush(fn)) return;
    try {
      pkc[prop] = new Proxy(fn as (...args: unknown[]) => Promise<boolean>, {
        apply(target, thisArg, args: unknown[]) {
          const call = () => reflectApply(target, thisArg, args) as Promise<boolean>;
          if (!isSecureContext || globalThis.origin === 'null') return call();
          return ask({ pn: 'passkey-uvpa' }).then((result) => (result?.kind === 'available' ? true : call()));
        },
        get(target, key, receiver) {
          if (key === wrappedMark) return flush;
          if (key === 'toString') return toString.bind(target);
          return reflectGet(target, key, receiver);
        },
      });
    } catch {
      // Frozen property on PublicKeyCredential: leave the native check in place.
    }
  };
  wrapAvailability('isUserVerifyingPlatformAuthenticatorAvailable');
  wrapAvailability('isConditionalMediationAvailable');

  // WebAuthn Level 3 `getClientCapabilities()` (Chrome 133+, Firefox 139+):
  // keys MUST be sorted in ascending lexicographical order.
  const origCaps = pkc.getClientCapabilities;
  if (typeof origCaps === 'function' && !getWrapperFlush(origCaps)) {
    try {
      pkc.getClientCapabilities = new Proxy(origCaps as (...args: unknown[]) => Promise<Record<string, boolean>>, {
        apply(target, thisArg, args: unknown[]) {
          const call = () => reflectApply(target, thisArg, args) as Promise<Record<string, boolean>>;
          if (!isSecureContext || globalThis.origin === 'null') return call();
          return ask({ pn: 'passkey-uvpa' }).then(async (result) => {
            if (result?.kind !== 'available') return call();
            const base = await call().catch(() => ({}) as Record<string, boolean>);
            const merged: Record<string, boolean> = {
              ...base,
              conditionalGet: true,
              'extension:credProps': true,
              'extension:prf': true,
              passkeyPlatformAuthenticator: true,
              relatedOrigins: true,
              userVerifyingPlatformAuthenticator: true,
            };
            const sorted: Record<string, boolean> = {};
            for (const key of objectKeys(merged).sort()) sorted[key] = merged[key]!;
            return sorted;
          });
        },
        get(target, key, receiver) {
          if (key === wrappedMark) return flush;
          if (key === 'toString') return toString.bind(target);
          return reflectGet(target, key, receiver);
        },
      });
    } catch {
      // Frozen property on PublicKeyCredential: leave native capabilities in place.
    }
  }
}
