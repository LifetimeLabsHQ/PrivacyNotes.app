import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise, Check, CheckCircle, Circle, Cloud, Flask, FolderSimple, Globe, HardDrives, Key, ShieldCheck, Warning, WarningCircle, XCircle } from '../icons';
import { Badge, Button, ButtonRow, Callout, Checkbox, CompareTiles, Disclosure, FeaturePitch, IconTile, ProMark, SectionEyebrow, Spinner, StatusLine, TextField } from '../ui';
import { SETTINGS_HELP } from '../settingsUI';
import { activeLocale, intlLocale } from '../languages';
import { helpPath } from '../localeRoutes';
import { NinjaIcon } from '../NinjaIcon';
import { openNinjaHelpArticle } from '../ninjaHelpOpener';
import { siteHref } from '../siteLinks';
import { openExternal } from '../openExternal';
import { proUnlocked } from '../demo';
import type { DeviceRow } from '../devices';
import { formatRelative } from '../intlFormat';
import { STEP_TITLES, type Msg, type StepResult, type TestOutcome } from '../ownStorageTest';
import type { StorageRequest } from '../ownStorageNative';
import { awsButtonFields, endpointForRegion, type Fields } from '../ownStorageForm';
import { toneOf, type View } from './shared';

const seconds = (ms: number) => new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'second', unitDisplay: 'narrow', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ms / 1000);

const stepIcon = (s: StepResult) =>
  s.state === 'running' ? <Spinner size={16} />
    : s.state === 'pass' ? <CheckCircle className="shrink-0 text-success" aria-hidden="true" />
      : s.state === 'warn' ? <WarningCircle className="shrink-0 text-warning" aria-hidden="true" />
        : s.state === 'fail' ? <XCircle className="shrink-0 text-danger" aria-hidden="true" />
          : <Circle className="shrink-0 text-pn-muted" aria-hidden="true" />;

const STEP_ORDER = ['before', 'connect', 'test', 'move'] as const;
const STEP_NAME = { before: 'steps.before', connect: 'shell:apps.stepConnect', test: 'steps.test', move: 'steps.move' } as const;

export function StepLine({ n, name }: { n: number; name: keyof typeof STEP_NAME }) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <ol
      aria-label={`${t('security:phraseChange.step', { step: n, total: 4 })} · ${t(STEP_NAME[name])}`}
      className="grid grid-cols-2 @md:grid-cols-4 gap-1 rounded-md bg-track p-1"
    >
      {STEP_ORDER.map((stepKey, idx) => {
        const num = idx + 1;
        const done = num < n;
        const current = num === n;
        return (
          <li
            key={stepKey}
            aria-current={current ? 'step' : undefined}
            className={`flex items-center gap-2 rounded px-2.5 py-1.5 text-small transition ${
              current
                ? 'bg-surface-2 text-pn font-semibold shadow-sm'
                : done
                  ? 'text-success font-medium'
                  : 'text-pn-muted'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-meta font-semibold ${
                done
                  ? 'border-success bg-success text-surface-2'
                  : current
                    ? 'border-accent text-accent'
                    : 'border-divider text-pn-muted'
              }`}
            >
              {done ? <Check weight="bold" /> : num}
            </span>
            <span className="min-w-0 truncate">{t(STEP_NAME[stepKey])}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TestStepList({ steps, say }: { steps: StepResult[]; say: (m: Msg) => string }) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <ol className="divide-y divide-divider" aria-live="polite">
      {steps.map((s) => (
        <li key={s.id} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
          <span className="mt-0.5">{stepIcon(s)}</span>
          <span className="min-w-0 flex-1">
            <span className={`block text-body ${s.state === 'skipped' || s.state === 'pending' ? 'text-pn-muted' : 'text-pn'}`}>{t(s.title ?? STEP_TITLES[s.id])}</span>
            {s.message && s.state !== 'pass' && <span className={`block text-small ${s.state === 'fail' ? 'text-danger' : 'text-pn-soft'}`}>{say(s.message)}</span>}
          </span>
          {typeof s.ms === 'number' && s.state !== 'running' && <span className="text-meta text-pn-muted tabular-nums">{seconds(s.ms)}</span>}
        </li>
      ))}
    </ol>
  );
}

export function IntroView({ isPro, canStart, proGate, go }: {
  isPro?: boolean | null;
  canStart: boolean;
  proGate: (action: () => void) => () => void;
  go: (v: View) => void;
}) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <section className="space-y-5">
      <FeaturePitch
        banner={{
          tone: 'info',
          icon: <HardDrives aria-hidden="true" />,
          title: t('settings:ownStorage.title'),
          sub: t('settings:ownStorage.rowBody'),
          badge: (
            <span className="flex shrink-0 items-center gap-1.5">
              <Badge tone="success" icon={<Flask aria-hidden="true" />}>{t('beta')}</Badge>
              {!proUnlocked(isPro) && <ProMark />}
            </span>
          ),
        }}
        intro={t('pitch')}
        chips={[
          { icon: <Cloud aria-hidden="true" />, label: t('chipS3') },
          { icon: <FolderSimple aria-hidden="true" />, label: t('chipWebdav') },
        ]}
        chipsNote={t('chipsNote')}
        uses={[
          { icon: <HardDrives aria-hidden="true" />, label: t('useAll') },
          { icon: <ArrowsClockwise aria-hidden="true" />, label: t('useMove') },
          { icon: <Key aria-hidden="true" />, label: t('useSecret') },
        ]}
        facts={[
          { icon: <ShieldCheck className="text-success" aria-hidden="true" />, title: t('auth:chooseMode.trustEncrypted'), sub: t('good.encrypted') },
          { icon: <Warning className="text-warning" aria-hidden="true" />, title: t('before.riskTitle'), sub: t('factYoursSub') },
        ]}
        tagline={{
          icon: <Badge tone="neutral" icon={<span className="size-1.5 rounded-full bg-current" />}>{t('security:twoFactor.offBadge')}</Badge>,
          label: t('offBody'),
        }}
      />
      <ButtonRow>
        <Button
          icon={<NinjaIcon size={16} tone="real" />}
          onClick={() => {
            if (!openNinjaHelpArticle('own-storage-supported')) {
              void openExternal(siteHref(`${helpPath(activeLocale())}/own-storage-supported`));
            }
          }}
        >
          {t('supportedGuide')}
        </Button>
        {canStart && (
          <Button
            variant={proUnlocked(isPro) ? 'primary' : 'secondary'}
            pro={!proUnlocked(isPro)}
            icon={<HardDrives aria-hidden="true" />}
            onClick={proGate(() => go('before'))}
          >
            {t('setUp')}
          </Button>
        )}
      </ButtonRow>
      <div className="space-y-2.5 pt-1">
        <SectionEyebrow icon={Globe}>{t('where.title')}</SectionEyebrow>
        <div className="grid gap-2.5 @lg:grid-cols-3">
          <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm" tone="success"><HardDrives aria-hidden="true" /></IconTile>
              <div className="min-w-0">
                <p className="text-compact font-semibold text-pn leading-snug">{t('app.card')}</p>
                <p className="text-meta text-pn-muted leading-snug">{t('where.filesWhere')}</p>
              </div>
            </div>
            <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
              <li>{t('where.notes')}</li>
              <li>{t('where.files')}</li>
              <li>{t('where.settings')}</li>
            </ul>
          </div>
          <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm" tone="info"><Cloud aria-hidden="true" /></IconTile>
              <div className="min-w-0">
                <p className="text-compact font-semibold text-pn leading-snug">{t('notes:settings.groupBrand')}</p>
                <p className="text-meta text-pn-muted leading-snug">{t('where.syncSub')}</p>
              </div>
            </div>
            <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
              <li>{t('where.index')}</li>
              <li>{t('where.recordShort')}</li>
              <li>{t('where.account')}</li>
            </ul>
          </div>
          <div className="rounded-xl border border-divider bg-surface-2 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm" tone="warning"><Key aria-hidden="true" /></IconTile>
              <div className="min-w-0">
                <p className="text-compact font-semibold text-pn leading-snug">{t('where.secretWhere')}</p>
                <p className="text-meta text-pn-muted leading-snug">{t('where.secretSub')}</p>
              </div>
            </div>
            <ul className="space-y-1 text-small text-pn-soft list-disc ps-4">
              <li>{t('where.secret')}</li>
              <li>{t('good.secret')}</li>
            </ul>
          </div>
        </div>
        <p className={SETTINGS_HELP}>{t('good.metadata')}</p>
      </div>
    </section>
  );
}

export function BeforeView({ affected, understood, setUnderstood, go }: {
  affected: DeviceRow[];
  understood: boolean;
  setUnderstood: Dispatch<SetStateAction<boolean>>;
  go: (v: View) => void;
}) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <div className="space-y-4">
      <StepLine n={1} name="before" />
      <div className="grid gap-3 @lg:grid-cols-2">
        <div className="rounded-xl border border-divider bg-surface-2 p-4 space-y-2.5">
          <SectionEyebrow icon={Key}>{t('before.needTitle')}</SectionEyebrow>
          <ul className="space-y-2 text-small text-pn-soft list-disc ps-5 text-pretty">
            {(['needBucket', 'needKey', 'needSecret', 'needHttps'] as const).map((k) => <li key={k}>{t(`before.${k}`)}</li>)}
          </ul>
        </div>
        <div className="rounded-xl border border-divider bg-surface-2 p-4 space-y-2.5">
          <SectionEyebrow icon={ArrowsClockwise}>{t('before.changesTitle')}</SectionEyebrow>
          <ul className="space-y-2 text-small text-pn-soft list-disc ps-5 text-pretty">
            {(['changesNew', 'changesNotes', 'changesDevices'] as const).map((k) => <li key={k}>{t(`before.${k}`)}</li>)}
            {/* Honest server trade-off: extension, CLI and burn notes keep working on our server. */}
            <li>{t('move.staysOnServer')}</li>
          </ul>
        </div>
      </div>
      <Callout tone="warning" title={t('before.riskTitle')}>
        <p className="text-pretty">{t('before.riskBody')}</p>
      </Callout>
      <Callout tone="info">
        <p className="text-pretty">{t('before.platforms')}</p>
      </Callout>
      {affected.length > 0 && (
        <Callout tone="warning" title={t('before.devices', { count: affected.length })}>
          {affected.length <= 5 ? (
            <ul className="mt-1 space-y-0.5">
              {affected.map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
            </ul>
          ) : (
            <>
              <ul className="mt-1 space-y-0.5">
                {affected.slice(0, 3).map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
              </ul>
              <Disclosure
                className="mt-2"
                label={t('before.showAllDevices', { count: affected.length })}
                panelClassName="mt-1.5 max-h-44 overflow-y-auto rounded-md border border-warning/25 bg-surface-2/60 px-2.5 py-2"
              >
                <ul className="space-y-0.5 text-small text-pn-soft">
                  {affected.map((d) => <li key={d.device_id}>{t('before.deviceSeen', { name: d.device_name, when: formatRelative(d.last_seen_at) })}</li>)}
                </ul>
              </Disclosure>
            </>
          )}
        </Callout>
      )}
      <Checkbox card label={t('before.understand')} checked={understood} onChange={(e) => setUnderstood(e.currentTarget.checked)} />
      <ButtonRow>
        <Button className="w-full justify-center" action="cancel" onClick={() => go('intro')} />
        <Button className="w-full justify-center" action="next" variant="primary" iconEnd disabled={!understood} onClick={() => go('connect')} />
      </ButtonRow>
    </div>
  );
}

export function ConnectOrNewKeyView({ view, native, webDev, fields, errors, busy, line, steps, outcome, tested, say, edit, leave, reload, runTest, saveNewKey }: {
  view: View;
  native: boolean;
  webDev: boolean;
  fields: Fields;
  errors: Partial<Record<keyof Fields, string>>;
  busy: boolean;
  line: { msg: Msg; tone?: 'danger' | 'success' } | null;
  steps: StepResult[] | null;
  outcome: TestOutcome | null;
  tested: StorageRequest | null;
  say: (m: Msg) => string;
  edit: (patch: Partial<Fields>) => void;
  leave: (to: View) => void;
  reload: () => Promise<void>;
  runTest: () => Promise<void>;
  saveNewKey: () => Promise<void>;
}) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <div className="space-y-4">
      {view === 'connect' && <StepLine n={2} name="connect" />}
      {view === 'connect' && native && (
        // PR 5 (figs 4 and 4b): the kind first. WebDAV runs only through the command, so the web dev build has S3 alone.
        <CompareTiles label={t('connect.kindGroup')} value={fields.kind} disabled={busy} onChange={(kind) => edit({ kind })} tiles={[
          { value: 's3', title: t('connected.kindS3'), rows: [{ label: t('connect.kindWhere'), text: t('connect.kindS3Body') }] },
          { value: 'webdav', title: t('connected.kindDav'), rows: [{ label: t('connect.kindWhere'), text: t('connect.kindDavBody') }] },
        ]} />
      )}
      <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-4">
        {view === 'connect' ? (
          <SectionEyebrow icon={fields.kind === 'webdav' ? FolderSimple : Cloud}>{t(fields.kind === 'webdav' ? 'connect.davTitle' : 'connect.title')}</SectionEyebrow>
        ) : (
          <SectionEyebrow icon={Key}>{t(fields.kind === 'webdav' ? 'connected.newPassword' : 'connected.newKey')}</SectionEyebrow>
        )}
        {view === 'connect' && fields.kind === 'webdav' && (
          <ButtonRow>
            <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit({ address: fields.address || t('connect.nextcloudAddress') })}>{t('connect.nextcloud')}</Button>
            <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ address: fields.address || t('connect.synologyAddress') })}>{t('connect.synology')}</Button>
            {/* Nothing to suggest: a template a preset left goes, for the address typed. */}
            <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ address: fields.address.includes('<') ? '' : fields.address })}>{t('connect.otherDav')}</Button>
          </ButtonRow>
        )}
        {view === 'connect' && fields.kind === 's3' && (
          <ButtonRow>
            <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit({ endpoint: fields.endpoint || t('connect.r2Endpoint'), region: 'auto' })}>{t('connect.r2')}</Button>
            <Button className="w-full justify-center" icon={<Cloud aria-hidden="true" />} onClick={() => edit(awsButtonFields(fields.endpoint))}>{t('connect.aws')}</Button>
            <Button className="w-full justify-center" icon={<HardDrives aria-hidden="true" />} onClick={() => edit({ region: fields.region || 'us-east-1' })}>{t('connect.other')}</Button>
          </ButtonRow>
        )}
        {fields.kind === 'webdav' ? (
          <div className="grid gap-4 @sm:grid-cols-2">
            <TextField label={t('connect.address')} hint={t('connect.addressHint')} value={fields.address} readOnly={view === 'newKey' || busy}
              inputMode="url" autoComplete="off" spellCheck={false} placeholder={t('connect.addressExample')}
              error={errors.address && t(errors.address)} onChange={(e) => edit({ address: e.currentTarget.value })} />
            <TextField label={t('connect.user')} hint={t('connect.userHint')} value={fields.user} readOnly={busy} autoComplete="off" spellCheck={false}
              error={errors.user && t(errors.user)} onChange={(e) => edit({ user: e.currentTarget.value })} />
          </div>
        ) : (
        <div className="grid gap-4 @sm:grid-cols-2">
          <TextField label={t('connect.endpoint')} hint={t('connect.endpointHint')} value={fields.endpoint} readOnly={view === 'newKey' || busy}
            inputMode="url" autoComplete="off" spellCheck={false} placeholder={t('connect.endpointExample')}
            error={errors.endpoint && t(errors.endpoint)} onChange={(e) => edit({ endpoint: e.currentTarget.value })} />
          <TextField label={t('connect.bucket')} value={fields.bucket} readOnly={view === 'newKey' || busy} autoComplete="off" spellCheck={false}
            error={errors.bucket && t(errors.bucket)} onChange={(e) => edit({ bucket: e.currentTarget.value })} />
          {view === 'connect' && (
            <TextField label={t('connect.region')} hint={t('connect.regionHint')} value={fields.region} readOnly={busy} autoComplete="off" spellCheck={false}
              error={errors.region && t(errors.region)} onChange={(e) => edit({ region: e.currentTarget.value, endpoint: endpointForRegion(fields.endpoint, e.currentTarget.value) })} />
          )}
          <TextField label={t('connect.keyId')} value={fields.keyId} readOnly={busy} autoComplete="off" spellCheck={false}
            error={errors.keyId && t(errors.keyId)} onChange={(e) => edit({ keyId: e.currentTarget.value })} />
          {webDev && (
            <TextField label={t('connect.secret')} hint={t('connect.secretHint')} type="password" value={fields.secret} readOnly={busy} autoComplete="off"
              error={errors.secret && t(errors.secret)} onChange={(e) => edit({ secret: e.currentTarget.value })} />
          )}
        </div>
        )}
      </section>
      {/* The record's line holds everywhere; the secret's window is the apps' (the web dev build keeps it in this page's memory). */}
      {(view === 'newKey' || native) && <Callout tone="info">{view === 'newKey' ? t(fields.kind === 'webdav' ? 'newKey.davBody' : 'newKey.body') : t(fields.kind === 'webdav' ? 'connect.davNote' : 'connect.note')}</Callout>}
      {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
      {view === 'newKey' && steps && (
        <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
          <SectionEyebrow icon={CheckCircle}>{t('steps.test')}</SectionEyebrow>
          <TestStepList steps={steps} say={say} />
        </section>
      )}
      {view === 'newKey' && outcome && <Callout tone={toneOf(outcome)}>{say(outcome.summary)}</Callout>}
      <ButtonRow>
        {/* Not while a test or a save runs: its window and its storage under test belong to this view. */}
        <Button className="w-full justify-center" action={view === 'newKey' ? 'cancel' : 'back'} disabled={busy} onClick={() => {
          const back = view === 'newKey';
          leave(back ? 'connected' : 'before');
          // A load during the new key left the row it began from: the card reads it again.
          if (back) void reload();
        }} />
        {view === 'newKey' && outcome?.passed && tested ? (
          <Button className="w-full justify-center" action="save" variant="primary" disabled={busy} onClick={() => saveNewKey()} />
        ) : (
          <Button className="w-full justify-center" variant="primary" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => runTest()}>
            {view === 'newKey' ? t('newKey.save') : t('connect.test')}
          </Button>
        )}
      </ButtonRow>
    </div>
  );
}

export function TestView({ steps, busy, fields, line, outcome, tested, noTable, say, dropPending, go, setOutcome, setTested, setSteps, setLine, runTest, finishSetup }: {
  steps: StepResult[] | null;
  busy: boolean;
  fields: Fields;
  line: { msg: Msg; tone?: 'danger' | 'success' } | null;
  outcome: TestOutcome | null;
  tested: StorageRequest | null;
  noTable: boolean;
  say: (m: Msg) => string;
  dropPending: () => Promise<void>;
  go: (v: View) => void;
  setOutcome: Dispatch<SetStateAction<TestOutcome | null>>;
  setTested: Dispatch<SetStateAction<StorageRequest | null>>;
  setSteps: Dispatch<SetStateAction<StepResult[] | null>>;
  setLine: Dispatch<SetStateAction<{ msg: Msg; tone?: 'danger' | 'success' } | null>>;
  runTest: () => Promise<void>;
  finishSetup: () => Promise<void>;
}) {
  const { t } = useTranslation(['ownStorage', 'settings', 'shell', 'security', 'notes', 'billing', 'auth', 'common']);
  return (
    <div className="space-y-4">
      <StepLine n={3} name="test" />
      <section className="rounded-xl border border-divider bg-surface-2 p-4 space-y-3">
        <SectionEyebrow icon={CheckCircle}>{t('steps.test')}</SectionEyebrow>
        {busy && !steps && <StatusLine busy>{t('test.testing', { host: (() => { const typed = fields.kind === 'webdav' ? fields.address : fields.endpoint; try { return new URL(typed).host; } catch { return typed; } })() })}</StatusLine>}
        {steps && <TestStepList steps={steps} say={say} />}
        {line && <StatusLine tone={line.tone}>{say(line.msg)}</StatusLine>}
      </section>
      {outcome && <Callout tone={toneOf(outcome)}>{say(outcome.summary)}</Callout>}
      <ButtonRow>
        {/* Back to the fields: the next test is a new storage under test, so this one goes (rule 2). */}
        <Button className="w-full justify-center" action="back" disabled={busy} onClick={() => { void dropPending(); go('connect'); setOutcome(null); setTested(null); setSteps(null); setLine(null); }} />
        {outcome && !outcome.passed && <Button className="w-full justify-center" variant="primary" icon={<Key aria-hidden="true" />} disabled={busy} onClick={() => runTest()}>{t('connect.test')}</Button>}
        {outcome?.passed && tested && <Button className="w-full justify-center" action="save" variant="primary" disabled={busy || noTable} onClick={() => finishSetup()}>{t('test.save')}</Button>}
      </ButtonRow>
    </div>
  );
}
