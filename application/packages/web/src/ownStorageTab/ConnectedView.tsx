import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise, ChartPieSlice, HardDrives, Key } from '../icons';
import { Badge, Button, ButtonRow, Callout, SectionEyebrow, StatusLine, TextField } from '../ui';
import { SETTINGS_HELP } from '../settingsUI';
import { intlLocale } from '../languages';
import type { LoadedRecord } from '../ownStorageRecord';
import { FOLDER_FILE_LIMIT, FOLDER_WARN_AT, folderCount } from '../webdavListing';
import type { Msg, StepResult, TestOutcome } from '../ownStorageTest';
import { requestOf } from '../ownStorageKind';
import type { StorageRequest, StorageStatus } from '../ownStorageNative';
import { nativeFieldError, promptLine, type Fields } from '../ownStorageForm';
import { askToSendWaiting, pinChanging, setWebStorageSecret } from '../ownStorageUse';
import { CheckPanel } from './CheckPanel';
import { notesCanMove, short, isLoaded, type Loaded, type View } from './shared';

export function ConnectedView({ record, loaded, otherKind, davElsewhere, leftDate, status, pinned, native, webDev, webHeld, busy, notKept, line, fields, account, say, onShowLargest, go, reload, clearSecret, setWorking, setLine, setNotKept, setFields, setWebHeld, setErrors, setOutcome, setTested, setSteps, setForgetting, setCancellingMove }: {
  record: LoadedRecord['record'] | null;
  loaded: Loaded;
  otherKind: boolean;
  davElsewhere: boolean;
  leftDate: string | null;
  status: StorageStatus | null;
  pinned: boolean;
  native: boolean;
  webDev: boolean;
  webHeld: boolean;
  busy: boolean;
  notKept: boolean;
  line: { msg: Msg; tone?: 'danger' | 'success' } | null;
  fields: Fields;
  account: string;
  say: (m: Msg) => string;
  onShowLargest?: () => void;
  go: (v: View) => void;
  reload: () => Promise<void>;
  clearSecret: () => void;
  setWorking: (on: boolean) => void;
  setLine: Dispatch<SetStateAction<{ msg: Msg; tone?: 'danger' | 'success' } | null>>;
  setNotKept: Dispatch<SetStateAction<boolean>>;
  setFields: Dispatch<SetStateAction<Fields>>;
  setWebHeld: Dispatch<SetStateAction<boolean>>;
  setErrors: Dispatch<SetStateAction<Partial<Record<keyof Fields, string>>>>;
  setOutcome: Dispatch<SetStateAction<TestOutcome | null>>;
  setTested: Dispatch<SetStateAction<StorageRequest | null>>;
  setSteps: Dispatch<SetStateAction<StepResult[] | null>>;
  setForgetting: Dispatch<SetStateAction<boolean>>;
  setCancellingMove: Dispatch<SetStateAction<boolean>>;
}) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  const secretState = webDev ? (webHeld ? t('connected.secretMemory') : t('connected.secretNone'))
    : !native ? t('connected.secretWeb')
    : !pinned ? t('connected.secretNone')
      : status?.secret === 'device' ? t('connected.secretDevice')
        : status?.secret === 'memory' ? t('connected.secretMemory')
          : status?.secret === 'refused' ? t('connected.secretRefused')
            : status?.secret === 'unchecked' ? t('connected.secretUnchecked')
              : t('connected.secretNone');

  const secretTone: 'success' | 'warning' | 'danger' =
    (native && pinned && status?.secret === 'device') || (webDev && webHeld) ? 'success'
      : (native && pinned && (status?.secret === 'memory' || status?.secret === 'unchecked')) || !native ? 'warning'
        : 'danger';

  return (
    <>
      {otherKind && <Callout tone="info">{t(davElsewhere ? 'connected.davAppsOnly' : 'connected.otherKind')}</Callout>}
      {record && isLoaded(loaded) && (
        <>
          <div
            className={`flex flex-wrap items-center gap-3.5 rounded-xl border p-4 ${
              record.state === 'active' ? 'border-success/30 bg-success/10' : 'border-accent/30 bg-accent/10'
            }`}
          >
            <span
              className={`flex size-11 shrink-0 items-center justify-center rounded-lg text-surface-2 [&>svg]:size-6 ${
                record.state === 'active' ? 'bg-success' : 'bg-accent-fill'
              }`}
              aria-hidden="true"
            >
              <HardDrives />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-title font-semibold leading-snug text-pn">{t('settings:ownStorage.title')}</p>
                <Badge
                  tone={record.state === 'active' ? 'success' : 'info'}
                  icon={<span className="size-1.5 rounded-full bg-current" />}
                >
                  {record.state === 'active' ? t('connected.status') : record.state === 'left' ? t('back.doneTitle') : record.state === 'leaving' ? t('back.title') : t('security:twoFactor.saved')}
                </Badge>
              </div>
              <p className="text-small leading-snug text-pn-soft">
                {record.state === 'active' ? t(record.notes === 'storage' ? 'connected.statusBodyAll' : 'connected.statusBody') : record.state === 'left' ? (leftDate === null ? t('back.left') : t('back.leftAfter', { date: leftDate })) : record.state === 'leaving' ? t('back.nothingYet') : t('move.nothingYet')}
              </p>
            </div>
            {/* A move either way that has not switched yet goes on from its own screen. */}
            {record.state === 'moving' && <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('move'); }}>{t('move.start')}</Button>}
            {record.state === 'leaving' && <Button icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('back'); }}>{t('back.start')}</Button>}
          </div>
          {/* Fig 11b: a WebDAV folder is listed in one answer, which holds about FOLDER_FILE_LIMIT files; the last listing's count warns well before. */}
          {record.kind === 'webdav' && record.state === 'active' && (folderCount(account) ?? 0) >= FOLDER_WARN_AT && (
            <Callout tone="warning" title={t('connected.davLarge', { count: new Intl.NumberFormat(intlLocale()).format(folderCount(account) ?? 0) })}>
              <p>{t('connected.davLargeBody', { limit: new Intl.NumberFormat(intlLocale()).format(FOLDER_FILE_LIMIT) })}</p>
              <ButtonRow className="mt-2">
                {onShowLargest && <Button icon={<ChartPieSlice aria-hidden="true" />} disabled={busy} onClick={onShowLargest}>{t('connected.seeLargest')}</Button>}
                <Button icon={<ArrowsClockwise aria-hidden="true" />} disabled={busy} onClick={() => go('back')}>{t('back.title')}</Button>
              </ButtonRow>
            </Callout>
          )}
          {/* S1: files only is no longer a mode of its own. The notes move is the person's step, offered on each device. */}
          {notesCanMove(loaded) && (
            <Callout tone="info" title={t('move.notesOfferTitle')}>
              <p>{t('move.notesOffer')}</p>
              <Button className="mt-2" icon={<ArrowsClockwise aria-hidden="true" />} variant="primary" disabled={busy} onClick={() => { setLine(null); go('notes'); }}>{t('move.notesStart')}</Button>
            </Callout>
          )}
          <section className="space-y-3 rounded-xl border border-divider bg-surface-2 p-4">
            <SectionEyebrow icon={HardDrives}>{t('app.card')}</SectionEyebrow>
            <dl className="grid gap-x-6 gap-y-3 @md:grid-cols-2 text-small">
              {(record.kind === 'webdav' ? [
                [t('notes:graph.colorKind'), t('connected.kindDav'), false],
                [t('connect.address'), (() => { try { const u = new URL(record.address); return `${u.host}${u.pathname}`; } catch { return record.address; } })(), false],
                [t('connect.user'), record.user, false],
                [t('auth:loginForm.passwordLabel'), secretState, true],
              ] as const : [
                [t('notes:graph.colorKind'), t('connected.kindS3'), false],
                [t('connect.endpoint'), (() => { try { return new URL(record.endpoint).host; } catch { return record.endpoint; } })(), false],
                [t('connect.bucket'), record.bucket, false],
                [t('connect.region'), record.region, false],
                [t('connect.keyId'), short(record.keyId), false],
                [t('connect.secret'), secretState, true],
              ] as const).map(([k, v, isSecret]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-meta text-pn-muted">{k}</dt>
                  <dd className="mt-0.5 font-medium text-pn break-all">
                    {isSecret ? <Badge tone={secretTone}>{v}</Badge> : v}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          {notKept && <StatusLine tone="danger">{t('commitFailed')}</StatusLine>}
          {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
          <section className="space-y-3 rounded-xl border border-divider bg-surface-2 p-4">
            <SectionEyebrow icon={Key}>{t('connected.lookAfter')}</SectionEyebrow>
            <div className="grid gap-2 @sm:grid-cols-2">
              {native && (
                <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} disabled={busy} onClick={async () => {
                  setWorking(true);
                  setLine(null);
                  const n = await import('../ownStorageNative');
                  const req = requestOf(record, account);
                  try {
                    // As before a commit: an older lookup must not take the pin that comes next for a stale one (rule 10).
                    pinChanging(account);
                    // The secret alone only for the storage this device holds; another one (a new key from another device, say) comes from the record.
                    await (pinned ? n.askStorageSecret() : n.adoptStorage(req));
                    setNotKept(false);
                    await reload();
                  } catch (err) {
                    const code = err instanceof n.StorageCommandError ? err.code : 'failed';
                    // A field the command refused (the record's address, say), in its own words.
                    const field = nativeFieldError(code, record.kind);
                    setLine({ msg: field ? { key: field.key } : promptLine(code), tone: 'danger' });
                  } finally {
                    setWorking(false);
                  }
                }}>{record.kind === 'webdav' ? (pinned ? t('connected.enterPassword') : t('app.enterPassword')) : pinned ? t('connected.enterSecret') : t('app.enterSecret')}</Button>
              )}
              {webDev && (
                // The web dev build after a reload: the secret again, for this page alone (4.4).
                <div className="col-span-full flex flex-wrap items-end gap-2">
                  <TextField label={t('connect.secret')} type="password" value={fields.secret} autoComplete="off" readOnly={busy}
                    onChange={(e) => { const secret = e.currentTarget.value; setFields((f) => ({ ...f, secret })); }} />
                  <Button icon={<Key aria-hidden="true" />} disabled={busy || !fields.secret} onClick={() => {
                    setWebStorageSecret(account, fields.secret);
                    clearSecret();
                    setWebHeld(true);
                    // What waits on this page goes up now, a secret typed wrong before included.
                    askToSendWaiting();
                    // A move that waited for the secret goes on where it stopped.
                    if (record.state === 'moving' || record.state === 'leaving') void reload();
                  }}>{t('connected.enterSecret')}</Button>
                </div>
              )}
              {/* Moved back, the storage only waits for its copies to retire: no new key for it. */}
              {record.state !== 'left' && <Button className="w-full justify-center" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => {
                setFields(record.kind === 'webdav'
                  ? { kind: 'webdav', endpoint: '', bucket: '', region: 'us-east-1', keyId: '', address: record.address, user: record.user, secret: '' }
                  : { kind: 's3', endpoint: record.endpoint, bucket: record.bucket, region: record.region, keyId: '', address: '', user: '', secret: '' });
                setErrors({});
                setOutcome(null);
                setTested(null);
                setSteps(null);
                setLine(null);
                go('newKey');
              }}>{record.kind === 'webdav' ? t('connected.newPassword') : t('connected.newKey')}</Button>}
              {record.state === 'moving' && (
                <Button className="w-full justify-center" action="cancel" disabled={busy} onClick={() => setCancellingMove(true)}>{t('move.cancelConfirm')}</Button>
              )}
              {record.state === 'active' && (
                <Button className="w-full justify-center" icon={<ArrowsClockwise aria-hidden="true" />} disabled={busy} onClick={() => go('back')}>{t('back.title')}</Button>
              )}
              {record.state === 'active' && (
                <CheckPanel account={account} loaded={loaded} />
              )}
            </div>
            {record.state === 'left' && (
              <div className="space-y-2 pt-1">
                <p className={SETTINGS_HELP}>{t('back.forgetHelp')}</p>
                <Button action="remove" disabled={busy} onClick={() => setForgetting(true)}>{t('back.forgetButton')}</Button>
              </div>
            )}
            <p className={SETTINGS_HELP}>{t('connected.help')}</p>
          </section>
        </>
      )}
    </>
  );
}
