/**
 * "Restore from my storage" on the start screen (docs/contrib/own-storage.md,
 * 8.2 S6): a person brings an account's notes, settings and files back from
 * their own storage, with the recovery phrase and nothing from our server.
 *
 * The steps: the phrase; the storage's kind and fields, checked as the setup
 * checks them (ownStorageForm.ts); the secret, in the apps typed into the
 * app's own window and never into this page, in the web dev build (S3 only)
 * typed here and held for this restore alone; the search for the account's
 * folder and the vault's build (ownStorageRestore.ts), with their progress;
 * the end, with the counts and, after a phrase change, what the restore
 * could not include. A long restore in the apps is asked once, near the end
 * of its two hours and in the app's own window, whether to go on; the
 * progress line says so while that window is open, and a restore the app
 * ended then says that, in words of its own. The restore opens the vault itself as soon as
 * it is built, on this device only, through the local vault's own call
 * (#862): the phrase is kept as for every local vault, so an app closed on
 * the end screen comes back to an open vault. "Continue" then shows the app.
 * No sync runs until the person signs in.
 *
 * The entry shows only on a device that holds no account's data
 * (`restoreEntryHere`); where this app cannot ask for the secret (iPhone,
 * the app from Google Play) it says which apps can restore. Leaving the
 * screen, a cancel and every end of a restore end the app's session.
 *
 * Loaded on demand, in a developer build only (decision 8).
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HEX32_KEY, isValidPhrase } from '@notes/shared';
import { inNativeShell } from './appShell';
import { useAuth } from './auth';
import { hasLocalAccountState } from './authStorage';
import { isDemoMode } from './demo';
import { storageSecretPromptHere } from './ownStoragePlatform';
import { ensureOwnStorageLoaded } from './i18n';
import { LoadingScreen } from './LoadingScreen';
import { endpointForRegion, fieldErrors, nativeFieldError, promptLine, type Fields } from './ownStorageForm';
import type { RestoreStorageRequest } from './ownStorageNative';
import {
  clearUnfinishedRestore,
  findRestoreAccount,
  RestoreError,
  restoreKeysOf,
  restoreOpened,
  restoreVault,
  type RestoreProgress,
  type RestoreResult,
} from './ownStorageRestore';
import { openRestoreStore } from './ownStorageRestoreStore';
import { PhraseInput } from './PhraseInput';
import { Button, Callout, CompareTiles, StatusLine, TextField } from './ui';

/** A line to show: a key and its values. */
type Line = { key: string; values?: Record<string, string> };
type Step = 'phrase' | 'storage' | 'working' | 'done';
type Errors = Partial<Record<keyof Fields | 'account', string>>;

const R = 'ownStorage:restore';
const NO_FIELDS: Fields = { kind: 's3', endpoint: '', bucket: '', region: '', keyId: '', address: '', user: '', secret: '' };

/**
 * Whether the start screen offers the restore: `offer` on a device that
 * holds no account's data, `apps` where this app cannot ask for a storage's
 * secret, null otherwise. It first ends a restore session the app may still
 * hold (a page loaded since holds no token of it), and takes away what a
 * restore that never ended left on the device.
 */
export async function restoreEntryHere(): Promise<'offer' | 'apps' | null> {
  if (isDemoMode()) return null;
  const native = inNativeShell();
  if (native) {
    try {
      const { restoreEnd } = await import('./ownStorageNative');
      await restoreEnd();
    } catch {
      /* the app drops the session by itself after thirty minutes without a request */
    }
  }
  await clearUnfinishedRestore().catch(() => false);
  if (await hasLocalAccountState()) return null;
  // The web app restores only in its developer build, with a field of its own for the secret (4.4); the hosted one
  // names the apps that can. Among the apps, those with no window for the secret name them too (iPhone, Play, a Mac).
  if (!native) return /* web developer build: stays at release B */ import.meta.env.DEV ? 'offer' : 'apps';
  return storageSecretPromptHere() ? 'offer' : 'apps';
}

/** The line for what the app's window, or the page's own check, answered instead of a storage. */
function closedLine(code: string, kind: Fields['kind']): { field: keyof Fields; key: string } | { line: Line } {
  if (code === 'other-kind') return { line: { key: `${R}.davAppsOnly` } };
  if (code === 'unsupported') return { line: { key: `${R}.apps` } };
  // A restore tests nothing: its own words for a window closed before it read anything.
  if (code === 'cancelled') return { line: { key: `${R}.cancelled` } };
  return nativeFieldError(code, kind) ?? { line: promptLine(code) };
}

/** The line for a restore that did not end. */
function errorLine(err: unknown, kind: Fields['kind'], native: boolean): Line {
  if (!(err instanceof RestoreError)) return { key: `${R}.deviceFailed` };
  const m = 'ownStorage:test.messages';
  switch (err.reason) {
    case 'not-empty':
      return { key: `${R}.notEmpty` };
    case 'no-list':
      return { key: `${R}.noAccount` };
    case 'stopped':
      return { key: `${R}.stopped` };
    case 'refused':
      return { key: kind === 'webdav' ? `${m}.davWrongPassword` : `${m}.wrongSecret` };
    case 'device':
      return { key: `${R}.deviceFailed` };
    case 'storage':
      switch (err.code) {
        case 'no-session':
          return { key: `${R}.sessionGone` };
        case 'time-up':
          return { key: `${R}.sessionOver` };
        case 'no-folder':
          return { key: `${R}.noFolder` };
        case 'refused-address':
          return { key: `${m}.refusedAddress` };
        case 'certificate':
          return { key: `${m}.certificate` };
        case 'NoSuchBucket':
          return { key: `${m}.noBucket` };
        case 'InvalidAccessKeyId':
          return { key: `${m}.unknownKey` };
        case 'network':
        case 'connect':
        case 'dns':
        case 'timeout':
        case 'tls':
        case 'failed':
          return { key: native ? `${m}.unreachable` : `${m}.unreachableWeb` };
        default:
          return { key: `${R}.storageFailed`, values: { code: err.code ?? '' } };
      }
  }
}

export function RestoreFromStorage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation(['ownStorage', 'auth', 'common', 'shell']);
  const { createLocalVault } = useAuth();
  const native = inNativeShell();
  const [words, setWords] = useState(false);
  const [step, setStep] = useState<Step>('phrase');
  const [phrase, setPhrase] = useState('');
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [fields, setFields] = useState<Fields>(NO_FIELDS);
  const [style, setStyle] = useState<'path' | 'host'>('path');
  const [account, setAccount] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [line, setLine] = useState<Line | null>(null);
  const [progress, setProgress] = useState<RestoreProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  /** The app's own window is asking whether this restore goes on (its two hours are nearly up). */
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const stop = useRef(false);
  const alive = useRef(true);
  /** The account whose folder was restored, and the opened vault's way into the app: set once each is known. */
  const restored = useRef<string | null>(null);
  const enter = useRef<(() => void) | null>(null);
  /** The storage open for the restore under way: ended when the restore ends, and when the screen goes. */
  const session = useRef<{ end(): Promise<void> } | null>(null);

  useEffect(() => {
    alive.current = true;
    void ensureOwnStorageLoaded().then(() => alive.current && setWords(true), () => alive.current && setWords(true));
    return () => {
      alive.current = false;
      stop.current = true;
      void session.current?.end();
      session.current = null;
    };
  }, []);

  const say = (m: Line) => t(m.key, m.values ?? {});
  const edit = (patch: Partial<Fields>) => {
    setFields((f) => ({ ...f, ...patch }));
    setLine(null);
  };

  function takePhrase() {
    const typed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(typed)) {
      setPhraseError(t('auth:importPhrase.invalidPhrase'));
      return;
    }
    setPhrase(typed);
    setStep('storage');
  }

  async function run() {
    const errs: Errors = fieldErrors(fields, !native);
    const typed = account.trim().toLowerCase();
    if (typed && !HEX32_KEY.test(typed)) errs.account = `${R}.badAccount`;
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    stop.current = false;
    setStopping(false);
    setLine(null);
    setProgress(null);
    setStep('working');
    const back = (to: Line | null, at?: Errors) => {
      if (!alive.current) return;
      if (at) setErrors(at);
      setLine(to);
      setStep('storage');
    };
    const request: RestoreStorageRequest = fields.kind === 'webdav'
      ? { kind: 'webdav', address: fields.address.trim(), user: fields.user.trim() }
      : { kind: 's3', endpoint: fields.endpoint.trim().replace(/\/+$/, ''), bucket: fields.bucket.trim(), region: fields.region.trim(), style, keyId: fields.keyId.trim() };
    let opened: Awaited<ReturnType<typeof openRestoreStore>>;
    let keys: Awaited<ReturnType<typeof restoreKeysOf>>;
    try {
      keys = await restoreKeysOf(phrase);
      opened = await openRestoreStore(request, native ? { native: true } : { native: false, secret: fields.secret });
    } catch {
      back({ key: `${R}.deviceFailed` });
      return;
    } finally {
      // A secret typed on this page (the web dev build) is the transport's alone from here.
      if (alive.current) setFields((f) => ({ ...f, secret: '' }));
    }
    if ('closed' in opened) {
      const closed = closedLine(opened.closed, fields.kind);
      if ('field' in closed) back(null, { [closed.field]: closed.key });
      else back(closed.line);
      return;
    }
    session.current = opened;
    let unwatch: (() => void) | null = null;
    try {
      if (!alive.current) return;
      if (native) {
        unwatch = await import('./ownStorageNative')
          .then((m) => m.watchRestoreAsk((on) => alive.current && setAsking(on)))
          .catch(() => null);
      }
      const found = await findRestoreAccount(opened.store, keys, typed || undefined);
      if (found.account === null) {
        back({ key: found.noFolder ? `${R}.noFolder` : `${R}.noAccount` });
        return;
      }
      const built = await restoreVault(opened.store, found.account, keys, (p) => alive.current && setProgress(p), () => stop.current);
      // From here the vault is this device's, whether or not this screen is still shown: it is opened at once.
      restored.current = found.account;
      const open = await openVault();
      if (!alive.current) {
        // The screen was left as the restore ended: nobody reads the counts, and the app shows the vault.
        open?.();
        return;
      }
      setResult(built);
      setStep('done');
    } catch (err) {
      back(errorLine(err, fields.kind, native));
    } finally {
      unwatch?.();
      if (alive.current) setAsking(false);
      session.current = null;
      await opened.end();
    }
  }

  /**
   * Open the vault the restore built, and answer the way into the app. The local vault's own call (#862), told which
   * account's folder was restored: it finds the device marked as that account's, so it wipes nothing, keeps the
   * phrase for the next start as for every local vault, and seeds no welcome note. Only then is the restore's mark
   * taken away; a vault that did not open keeps it, so the app's next start takes the restore away and offers it again.
   */
  async function openVault(): Promise<(() => void) | null> {
    const accountId = restored.current;
    if (accountId === null) return null;
    if (alive.current) {
      setOpening(true);
      setOpenFailed(false);
    }
    const open = await createLocalVault(phrase, { restored: { accountId } }).catch(() => null);
    const way = open && open.ok ? open.enter ?? (() => {}) : null;
    if (way) await restoreOpened();
    enter.current = way;
    if (alive.current) {
      setOpening(false);
      setOpenFailed(way === null);
    }
    return way;
  }

  /** "Continue" on the end screen: into the app, opening the vault first when that did not work before. */
  async function goOn() {
    (enter.current ?? (await openVault()))?.();
  }

  if (!words) return <LoadingScreen inline />;

  const head = (
    <div className="min-w-0">
      <h3 className="text-title font-semibold text-[var(--wl-ink)]">{t('restore.title')}</h3>
      <p className="text-small text-[var(--wl-sub)] mt-0.5">{t('restore.lead')}</p>
    </div>
  );

  if (step === 'phrase') {
    return (
      <div className="space-y-4">
        {head}
        <p className="text-small text-[var(--wl-sub)]">{t('restore.phrase')}</p>
        <PhraseInput
          tone="washi"
          value={phrase}
          onChange={(next) => {
            setPhrase(next);
            setPhraseError(null);
          }}
          placeholder={t('auth:importPhrase.placeholder')}
          autoFocus
        />
        {phraseError && <StatusLine tone="danger">{phraseError}</StatusLine>}
        <div className="flex gap-2">
          <Button action="back" onClick={onBack} className="flex-1 py-3" />
          <Button action="next" onClick={takePhrase} disabled={phrase.trim() === ''} className="flex-1 py-3" />
        </div>
      </div>
    );
  }

  if (step === 'working') {
    const at = progress ? t(`restore.progress.${progress.phase}`, { done: progress.done, total: progress.total }) : t('restore.progress.search');
    return (
      <div className="space-y-4">
        {head}
        <StatusLine busy>{stopping ? t('restore.stopping') : asking ? t('restore.asking') : at}</StatusLine>
        <p className="text-small text-[var(--wl-sub)]">{t('restore.keepOpen')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            action="cancel"
            disabled={stopping}
            onClick={() => {
              stop.current = true;
              setStopping(true);
            }}
          />
        </div>
      </div>
    );
  }

  if (step === 'done' && result) {
    const count = (key: string, n: number) => (n > 0 ? <li key={key}>{t(`restore.done.${key}`, { count: n })}</li> : null);
    return (
      <div className="space-y-4">
        <div className="min-w-0">
          <h3 className="text-title font-semibold text-[var(--wl-ink)]">{t('restore.done.title')}</h3>
        </div>
        <ul className="list-disc ps-5 space-y-1 text-body text-[var(--wl-ink)]">
          <li>{t('restore.done.notes', { count: result.notes })}</li>
          {count('files', result.files)}
          <li>{t(result.settings ? 'restore.done.settings' : 'restore.done.noSettings')}</li>
          {count('missing', result.missing)}
          {count('unopened', result.unopened)}
          {count('filesMissing', result.filesMissing)}
        </ul>
        <Callout tone="info">{t('restore.done.stays')}</Callout>
        <p className="text-small text-[var(--wl-sub)]">{t('restore.done.history')}</p>
        {result.phraseChanged && <p className="text-small text-[var(--wl-sub)]">{t('restore.done.afterPhraseChange')}</p>}
        {openFailed && <StatusLine tone="danger">{t('restore.done.openFailed')}</StatusLine>}
        <Button action="next" disabled={opening} onClick={() => void goOn()} className="w-full py-3">
          {t('auth:continue')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {head}
      {native && (
        // WebDAV runs only through the app's command, so a page has S3 alone.
        <CompareTiles label={t('connect.kindGroup')} value={fields.kind} onChange={(kind) => edit({ kind })} tiles={[
          { value: 's3', title: t('connected.kindS3'), rows: [{ label: t('restore.readsFrom'), text: t('connect.kindS3Body') }] },
          { value: 'webdav', title: t('connected.kindDav'), rows: [{ label: t('restore.readsFrom'), text: t('connect.kindDavBody') }] },
        ]} />
      )}
      {fields.kind === 'webdav' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="address" label={t('connect.address')} value={fields.address} inputMode="url" autoComplete="off" spellCheck={false}
            placeholder={t('connect.addressExample')} error={errors.address && t(errors.address)} onChange={(e) => edit({ address: e.currentTarget.value })} />
          <TextField name="user" label={t('connect.user')} value={fields.user} autoComplete="off" spellCheck={false}
            error={errors.user && t(errors.user)} onChange={(e) => edit({ user: e.currentTarget.value })} />
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="endpoint" label={t('connect.endpoint')} hint={t('connect.endpointHint')} value={fields.endpoint} inputMode="url" autoComplete="off" spellCheck={false}
              placeholder={t('connect.endpointExample')} error={errors.endpoint && t(errors.endpoint)} onChange={(e) => edit({ endpoint: e.currentTarget.value })} />
            <TextField name="bucket" label={t('connect.bucket')} value={fields.bucket} autoComplete="off" spellCheck={false}
              error={errors.bucket && t(errors.bucket)} onChange={(e) => edit({ bucket: e.currentTarget.value })} />
            <TextField name="region" label={t('connect.region')} value={fields.region} autoComplete="off" spellCheck={false}
              error={errors.region && t(errors.region)} onChange={(e) => edit({ region: e.currentTarget.value, endpoint: endpointForRegion(fields.endpoint, e.currentTarget.value) })} />
            <TextField name="keyId" label={t('connect.keyId')} value={fields.keyId} autoComplete="off" spellCheck={false}
              error={errors.keyId && t(errors.keyId)} onChange={(e) => edit({ keyId: e.currentTarget.value })} />
            {!native && (
              <TextField name="secret" label={t('connect.secret')} hint={t('connect.secretHint')} type="password" value={fields.secret} autoComplete="off"
                error={errors.secret && t(errors.secret)} onChange={(e) => edit({ secret: e.currentTarget.value })} />
            )}
          </div>
          <CompareTiles label={t('restore.style')} value={style} onChange={setStyle} tiles={[
            { value: 'path', title: t('restore.stylePath'), rows: [] },
            { value: 'host', title: t('restore.styleHost'), rows: [] },
          ]} />
        </>
      )}
      <TextField name="account" label={t('restore.account')} hint={t('restore.accountHint')} value={account} autoComplete="off" spellCheck={false}
        error={errors.account && t(errors.account)} onChange={(e) => { setAccount(e.currentTarget.value); setLine(null); }} />
      {native && <Callout tone="info">{t('restore.window')}</Callout>}
      {line && <StatusLine tone="danger">{say(line)}</StatusLine>}
      <div className="flex gap-2">
        <Button action="back" onClick={() => { setLine(null); setStep('phrase'); }} className="flex-1 py-3" />
        <Button action="restore" onClick={() => void run()} className="flex-1 py-3">{t('shell:contextMenu.restore')}</Button>
      </div>
    </div>
  );
}
