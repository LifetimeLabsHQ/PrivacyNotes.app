/**
 * The passkey prompts, opened on one stored request; a locked vault unlocks first. The site is
 * named by the sender's origin (the top origin for a same-site frame), never its own `rp.name`.
 * "Use another passkey app" sends the page to the browser's prompt and holds the site for a minute.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import {
  assertSitePasskey,
  authenticationResponseJson,
  COSE_ALG_ES256,
  createSitePasskey,
  isAppBoundLogin,
  pickPasskeyAlgorithm,
  registrationResponseJson,
  type LoginCopyEntry,
  type SitePasskey,
} from '@notes/shared/extension';
import { FloppyDisk, Fingerprint, Key, User } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout, Spinner } from '@web/ui/feedback';
import { Select } from '@web/ui/fields';
import { FieldLabel } from '@web/formFields';
import { SETTINGS_HELP } from '@web/settingsUI';
import type { Connection } from '../../src/connection';
import { prfByCredential, prfValues } from '../../src/passkeyConditional';
import { answerTab, candidates, excluded, finishRequest, PROMPT_PORT, readRequest, recordPasskeyTrace, refocusRequestTab, REQUESTS_KEY, restorePopup, type StoredRequest } from '../../src/passkeyDoor';
import { fromB64url, type PasskeyKind, type PasskeyResult, type PasskeyTraceOutcome, type PasskeyTraceReason, type WireCreateOptions, type WireCredential, type WireGetOptions } from '../../src/passkeyWire';
import { keyLogins, loginsOf, matchLogins, sameSite } from '../../src/match';
import { displayHost } from '../../src/favicon';
import { normalizeNeverDomain } from '../../src/notifyDecision';
import { isPendingItem, loginEditBase } from '../../src/pending';
import { updateDomain } from '../../src/prefs';
import type { LoginEditResult } from '../../src/save';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { Tile, Unlock, useVault } from './VaultView';

/** A click this soon after a prompt draws is ignored, as the browser's own
 *  dialogs do: a double click meant for the page must not sign in or save
 *  (beta #140, item 3). */
export const PROMPT_CLICK_GUARD_MS = 500;

/** Whether the prompt has been on screen long enough to take a click.
 *  When `active` starts false (for example while a sign-in pull spinner shows),
 *  the 500 ms window starts only when the actionable buttons first render. */
function useClickGuard(active = true): () => boolean {
  const shownAt = useRef<number | null>(active ? Date.now() : null);
  useEffect(() => {
    if (!active) shownAt.current = null;
    else if (shownAt.current === null) shownAt.current = Date.now();
  }, [active]);
  return () => {
    if (!active) return false;
    if (shownAt.current === null) shownAt.current = Date.now();
    return Date.now() - shownAt.current >= PROMPT_CLICK_GUARD_MS;
  };
}

const bytes = (text: string): Uint8Array => fromB64url(text) ?? new Uint8Array(0);
/** Serialize popup diagnostic traces through the background worker's single trace chain. */
const tracePopup = (kind: PasskeyKind, origin: string, outcome: PasskeyTraceOutcome, reason: PasskeyTraceReason): void => {
  try {
    const sent = browser.runtime?.sendMessage?.({ type: 'passkeyTrace', kind, origin, outcome, reason });
    if (sent && typeof sent.catch === 'function') void sent.catch(() => recordPasskeyTrace(kind, origin, outcome, reason));
    else void recordPasskeyTrace(kind, origin, outcome, reason);
  } catch {
    void recordPasskeyTrace(kind, origin, outcome, reason);
  }
};
const sameUsername = (login: LoginCopyEntry, asked: string): boolean => {
  const norm = asked.trim().toLowerCase();
  if (!norm) return false;
  if (login.username.trim().toLowerCase() === norm) return true;
  return (login.extraUsernames ?? []).some((u) => u.trim().toLowerCase() === norm);
};

/** The one request this popup was opened for, its answer, and its end. */
function usePasskeyRequest(id: string) {
  const [req, setReq] = useState<StoredRequest | null | undefined>(undefined);
  const answered = useRef(false);
  useEffect(() => {
    const isWindow = new URLSearchParams(window.location.search).get('window') === '1';
    // Connect the port immediately so the background watchdog sees this popup
    // without waiting on storage reads, and keep a strong reference so GC
    // cannot drop it and trigger a false disconnect/dismissal.
    const port = browser.runtime.connect({ name: `${PROMPT_PORT}${id}` });
    const onPortMsg = (msg: { superseded?: boolean } | null) => {
      if (msg?.superseded) {
        answered.current = true;
        window.close();
      }
    };
    port.onMessage?.addListener(onPortMsg);
    let alive = true;
    void readRequest(id).then((got) => {
      if (!alive) return;
      if (!got || (!isWindow && got.windowFallback)) {
        answered.current = true;
        window.close();
        return;
      }
      // The toolbar popup goes back to the plain one at once.
      void restorePopup(got.tabId);
      setReq(got);
    });
    // The page aborted, the request ran out, or a fallback window superseded
    // this late toolbar popup: nothing to answer.
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'session' || !(REQUESTS_KEY in changes) || answered.current) return;
      const left = changes[REQUESTS_KEY]?.newValue as Record<string, StoredRequest | undefined> | undefined;
      const cur = left?.[id];
      if (!cur || (!isWindow && cur.windowFallback)) {
        answered.current = true;
        window.close();
      }
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
      port.onMessage?.removeListener(onPortMsg);
      port.disconnect?.();
    };
  }, [id]);
  // A toolbar popup or window closed without picking an action cancels the
  // WebAuthn call (`NotAllowedError`) so the browser's native QR/security-key
  // dialog does not hijack the page; background owns cleanup + answerTab so
  // popup teardown never drops the answer, with PROMPT_PORT disconnect as backup.
  useEffect(() => {
    if (!req) return;
    const onHide = () => {
      if (answered.current) return;
      answered.current = true;
      const errResult: PasskeyResult = { kind: 'error', name: 'NotAllowedError' };
      void browser.runtime.sendMessage({ type: 'finishPasskey', id: req.id, dismissed: 'close', result: errResult })
        .catch(() => finishRequest(req.id, 'close').then((done) => (done ? answerTab(done, errResult) : undefined)));
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [req]);
  const answer = async (result: PasskeyResult, dismissed = false, closeAfter = 0) => {
    if (!req || answered.current) return;
    answered.current = true;
    const isFallback = result.kind === 'fallback';
    // Route cleanup, optional tab refocus, and answerTab atomically through
    // the background so toolbar focus shifts or popup teardown never strand the page.
    let handled = false;
    try {
      const reply = await browser.runtime.sendMessage({
        type: 'finishPasskey',
        id: req.id,
        dismissed,
        approved: result.kind === 'credential',
        refocus: isFallback,
        result,
      });
      handled = reply === true || reply === false;
    } catch {
      handled = false;
    }
    if (!handled) {
      const done = await finishRequest(req.id, dismissed, Date.now(), result.kind === 'credential').catch(() => null);
      if (done) {
        if (isFallback) await refocusRequestTab(done);
        await answerTab(done, result);
      }
    }
    window.setTimeout(() => window.close(), closeAfter);
  };
  /** The background answers from here on (a save). */
  const handOff = () => {
    answered.current = true;
  };
  return { req, answer, handOff };
}

function promptOrigin(req: StoredRequest): string {
  if (req.crossOrigin && req.topOrigin && !sameSite(req.origin, req.topOrigin)) return req.origin;
  return req.topOrigin ?? req.origin;
}

export function PasskeyPrompt({ id, connection }: { id: string; connection: Connection }) {
  const { t } = useTranslation('extension');
  const { req, answer, handOff } = usePasskeyRequest(id);
  const vault = useVault(connection.logins);
  const ready = useClickGuard(!!req);
  useEffect(() => {
    if (req && !connection.logins) {
      tracePopup(req.kind, req.topOrigin ?? req.origin, 'fallback', 'prompt_no_logins_scope');
      void answer({ kind: 'fallback' });
    }
  });
  if (!req) {
    return (
      <div className="p-6 flex justify-center">
        <Spinner />
      </div>
    );
  }
  const displayOrigin = promptOrigin(req);
  const url = new URL(displayOrigin);
  const site = url.host;
  const excludeDomain = normalizeNeverDomain(displayOrigin);
  const other = (
    <div className="space-y-1.5">
      <Button icon={<Key aria-hidden="true" />} onClick={() => void answer({ kind: 'fallback' }, true)} className="w-full bg-surface-2 shadow-xs">
        {t('passkey.other')}
      </Button>
      {excludeDomain && (
        <button
          type="button"
          onClick={() => {
            if (!ready()) return;
            void updateDomain('excludedDomains', excludeDomain, true)
              .catch(() => undefined)
              .finally(() => void answer({ kind: 'fallback' }, true));
          }}
          className="w-full py-1 text-center text-meta text-pn-muted transition-colors hover:text-pn"
        >
          {t('passkey.neverOnSite', { site: excludeDomain })}
        </button>
      )}
    </div>
  );
  const head = (
    <header className="flex items-center gap-2 px-3 py-2 border-b border-divider bg-surface-0">
      {/* A letter, not the asking site's icon: the prompt tells no server the site. */}
      <Tile letter={displayHost(displayOrigin)} />
      <div className="min-w-0 flex-1">
        <div className="text-body font-semibold text-pn truncate">{req.kind === 'create' ? t('passkey.saveTitle', { site }) : t('passkey.useTitle', { site })}</div>
        {req.topOrigin && displayOrigin !== req.topOrigin && (
          <div className="text-meta text-pn-muted truncate">{t('passkey.embeddedOn', { site: new URL(req.topOrigin).host })}</div>
        )}
        {req.rpId !== url.hostname && <div className="text-meta text-pn-muted truncate">{t('logins.forSite', { site: req.rpId })}</div>}
      </div>
    </header>
  );
  if (vault.unlocked !== true || !vault.loaded) {
    return (
      <div className="flex flex-1 flex-col">
        {head}
        <div className="p-3 space-y-3">
          {vault.unlocked === false && (
            <>
              <p className={SETTINGS_HELP}>{t('passkey.unlockFirst')}</p>
              <Unlock connection={connection} onUnlocked={vault.onUnlocked} focusNonce={0} pageOpened />
            </>
          )}
          {vault.unlocked !== false && <div className="flex justify-center"><Spinner /></div>}
          {other}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col">
      {head}
      <div className="p-3 space-y-3">
        {req.kind === 'create'
          ? <PasskeySaveView req={req} logins={loginsOf(vault.entries)} answer={answer} handOff={handOff} other={other} />
          : <PasskeyUseView req={req} logins={loginsOf(vault.entries)} pulling={vault.pulling} answer={answer} other={other} />}
      </div>
    </div>
  );
}

type Answer = (result: PasskeyResult, dismissed?: boolean, closeAfter?: number) => Promise<void>;

export function PasskeySaveView({ req, logins, answer, handOff, other }: { req: StoredRequest; logins: LoginCopyEntry[]; answer: Answer; handOff: () => void; other: ReactNode }) {
  const { t } = useTranslation('extension');
  const opts = req.options as WireCreateOptions;
  const stored = useMemo(() => logins.filter((l) => !isAppBoundLogin(l.urls)).flatMap((l) => l.passkeys ?? []), [logins]);
  const already = excluded(stored, req.rpId, opts.excludeCredentials);
  const saveOrigin = promptOrigin(req);
  const userLabel = opts.user.name.trim() || opts.user.displayName.trim();
  const targets = useMemo(() => {
    const byId = new Map<string, LoginCopyEntry>();
    const embedded = req.topOrigin && req.topOrigin !== saveOrigin;
    const sites = new Set([req.origin, saveOrigin]);
    if (embedded || req.relatedOrigin) sites.add(`https://${req.rpId}`);
    for (const site of sites) {
      // Save to may offer equivalent domains only outside embedded requests.
      const matches = embedded ? keyLogins(logins, site) : matchLogins(logins, site);
      for (const login of matches) {
        if (!isPendingItem(login.item)) byId.set(login.item, login);
      }
    }
    const list = [...byId.values()];
    return [...list.filter((l) => sameUsername(l, userLabel)), ...list.filter((l) => !sameUsername(l, userLabel))];
  }, [logins, saveOrigin, req.origin, req.topOrigin, req.rpId, req.relatedOrigin, userLabel]);
  const matchedTarget = targets.find((l) => sameUsername(l, userLabel))?.item ?? 'new';
  const [target, setTarget] = useState<string>(matchedTarget);
  const userPickedRef = useRef(false);
  const savingRef = useRef(false);
  useEffect(() => {
    if (!userPickedRef.current && target === 'new' && matchedTarget !== 'new') {
      setTarget(matchedTarget);
    }
  }, [matchedTarget, target]);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed' | 'unknown'>('idle');
  const ready = useClickGuard(!already);
  const doneReady = useClickGuard(already);

  if (already) {
    return (
      <>
        <Callout look="card" tone="info">{t('passkey.already', { site: new URL(saveOrigin).host })}</Callout>
        <Button action="done" onClick={() => {
          if (!doneReady()) return;
          tracePopup('create', req.topOrigin ?? req.origin, 'error', 'save_already_exists');
          void answer({ kind: 'error', name: 'InvalidStateError' });
        }} className="w-full" />
        {other}
      </>
    );
  }

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setState('busy');
    let made: ReturnType<typeof createSitePasskey>;
    try {
      made = createSitePasskey({
        rpId: req.rpId,
        origin: req.origin,
        relatedOriginVerified: req.relatedOrigin === true,
        crossOrigin: req.crossOrigin === true,
        topOrigin: req.topOrigin,
        alg: pickPasskeyAlgorithm(opts.pubKeyCredParams) ?? COSE_ALG_ES256,
        challenge: bytes(opts.challenge),
        user: { id: bytes(opts.user.id), name: opts.user.name, displayName: opts.user.displayName },
        prf: !!opts.extensions?.prf,
        prfEval: prfValues(opts.extensions?.prf?.eval),
      });
    } catch {
      tracePopup('create', req.topOrigin ?? req.origin, 'fallback', 'save_create_failed');
      setState('failed');
      return void answer({ kind: 'fallback' });
    }
    const login = targets.find((l) => l.item === target);
    const host = new URL(saveOrigin).host;
    const savedName = userLabel.slice(0, 1000);
    const request = login
      ? {
          item: login.item,
          set: !login.username && savedName ? { username: savedName } : {},
          addPasskeys: [made.passkey],
          base: loginEditBase(login),
        }
      : { set: { name: displayHost(saveOrigin) || host, url: saveOrigin, username: savedName }, addPasskeys: [made.passkey] };
    const json = registrationResponseJson(made);
    const credential: WireCredential = {
      kind: 'create',
      id: json.id,
      clientDataJSON: json.response.clientDataJSON,
      authenticatorData: json.response.authenticatorData,
      attestationObject: json.response.attestationObject,
      publicKey: json.response.publicKey,
      publicKeyAlgorithm: json.response.publicKeyAlgorithm,
      clientExtensionResults: { ...json.clientExtensionResults, ...(opts.extensions?.credProps ? { credProps: { rk: true } } : {}) },
    };
    // The background posts the row and answers the tab: the credential once
    // the row is on the server (passkeys.md P24), else the browser's prompt. A
    // toolbar popup that closes meanwhile changes nothing.
    handOff();
    const result = (await browser.runtime.sendMessage({ type: 'savePasskey', id: req.id, request, credential }).catch(() => null)) as LoginEditResult | null;
    if (result?.state !== 'sent') {
      // No answer from the server in time: it may hold the row.
      setState(result?.state === 'unknown' ? 'unknown' : 'failed');
      return void window.setTimeout(() => window.close(), 2500);
    }
    setState('done');
    window.setTimeout(() => window.close(), DONE_HOLD_MS);
  };

  return (
    <>
      <div className="rounded-lg border border-divider bg-surface-2 p-3 shadow-xs space-y-3">
        <div>
          <FieldLabel icon={<User />}>{t('auth:loginForm.usernameLabel')}</FieldLabel>
          <div className="text-body text-pn truncate" dir="auto">{userLabel || req.rpId}</div>
        </div>
        <div>
          <FieldLabel htmlFor="pn-save-to">{t('passkey.saveTo')}</FieldLabel>
          <Select id="pn-save-to" value={target} onChange={(e) => { userPickedRef.current = true; setTarget(e.target.value); }} disabled={state !== 'idle'} className="w-full">
            {targets.map((l) => <option key={l.item} value={l.item}>{l.username ? `${l.name} · ${l.username}` : l.name}</option>)}
            <option value="new">{t('shell:quickAdd.types.login')}</option>
          </Select>
        </div>
      </div>
      {state === 'failed' && <Callout look="card" tone="danger">{t('passkey.notSaved')}</Callout>}
      {state === 'unknown' && <Callout look="card" tone="warning">{t('passkey.maybeSaved')}</Callout>}
      <SaveButton
        variant="primary"
        className="w-full"
        state={state === 'done' ? 'done' : state === 'busy' ? 'busy' : 'idle'}
        disabled={state === 'failed' || state === 'unknown'}
        icon={<FloppyDisk aria-hidden="true" />}
        label={t('passkey.save')}
        busyLabel={t('common:state.saving')}
        doneLabel={t('passkey.saved')}
        onClick={() => {
          if (ready()) void save();
        }}
      />
      {state === 'idle' && other}
    </>
  );
}

export function PasskeyUseView({ req, logins, pulling = false, answer, other }: { req: StoredRequest; logins: LoginCopyEntry[]; pulling?: boolean; answer: Answer; other: ReactNode }) {
  const opts = req.options as WireGetOptions;
  const rows = useMemo(() => {
    const out: { passkey: SitePasskey; login: LoginCopyEntry }[] = [];
    for (const login of logins) {
      // A passkey an Android app made is that app's alone (isAppBoundLogin).
      if (isAppBoundLogin(login.urls)) continue;
      for (const passkey of candidates(login.passkeys ?? [], req.rpId, opts.allowCredentials)) out.push({ passkey, login });
    }
    return out;
  }, [logins, req.rpId, opts.allowCredentials]);
  const ready = useClickGuard(rows.length > 0);
  const [pullTimedOut, setPullTimedOut] = useState(false);
  useEffect(() => {
    if (rows.length || !pulling) {
      setPullTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setPullTimedOut(true), 3000);
    return () => window.clearTimeout(timer);
  }, [rows.length, pulling]);
  // Unlocked with nothing cached for this site: wait briefly for an in-flight
  // pull (a passkey saved in another browser or device), then hand off to the
  // browser's prompt if still empty or the pull stalls.
  useEffect(() => {
    if (!rows.length && (!pulling || pullTimedOut)) {
      tracePopup('get', req.topOrigin ?? req.origin, 'fallback', pullTimedOut ? 'use_pull_timeout' : 'use_no_match');
      void answer({ kind: 'fallback' });
    }
  }, [rows.length, pulling, pullTimedOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const use = async (passkey: SitePasskey) => {
    let credential: WireCredential;
    try {
      const json = authenticationResponseJson(assertSitePasskey({
        passkey,
        origin: req.origin,
        relatedOriginVerified: req.relatedOrigin === true,
        crossOrigin: req.crossOrigin === true,
        topOrigin: req.topOrigin,
        challenge: bytes(opts.challenge),
        prf: !!opts.extensions?.prf,
        prfEval: prfValues(opts.extensions?.prf?.eval),
        prfEvalByCredential: prfByCredential(opts.extensions?.prf),
      }));
      credential = {
        kind: 'get',
        id: json.id,
        clientDataJSON: json.response.clientDataJSON,
        authenticatorData: json.response.authenticatorData,
        signature: json.response.signature,
        userHandle: json.response.userHandle,
        clientExtensionResults: json.clientExtensionResults,
      };
    } catch {
      tracePopup('get', req.topOrigin ?? req.origin, 'error', 'use_assert_failed');
      return void answer({ kind: 'fallback' });
    }
    await answer({ kind: 'credential', credential });
  };

  if (!rows.length) {
    return (
      <>
        <div className="flex justify-center py-4"><Spinner /></div>
        {other}
      </>
    );
  }

  return (
    <>
      <ul className="space-y-2">
        {rows.map(({ passkey, login }) => (
          <li key={passkey.credentialId}>
            <button type="button" onClick={() => {
              if (ready()) void use(passkey);
            }} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-divider bg-surface-2 px-3 py-2.5 text-start shadow-xs transition-colors hover:border-accent/40">
              <Tile letter={login.name || passkey.userName.trim() || passkey.displayName.trim() || login.username || req.rpId} />
              <span className="min-w-0">
                <span className="block text-body font-medium text-pn truncate" dir="auto">{passkey.userName.trim() || passkey.displayName.trim() || login.username || req.rpId}</span>
                <span className="block text-meta text-pn-muted truncate" dir="auto">{login.name}</span>
              </span>
              <Fingerprint aria-hidden="true" className="text-accent" />
            </button>
          </li>
        ))}
      </ul>
      {other}
    </>
  );
}
