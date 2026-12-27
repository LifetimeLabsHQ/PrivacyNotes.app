/**
 * Settings > Trackers > Health sync section (phone apps only): the one
 * canonical setup surface, reached from a tracker pill's offer, the Apple
 * Health / Health Connect import card, and Settings > Trackers > General.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowSquareOut, ArrowsClockwise, ChartBar, Check, DownloadSimple, Heartbeat } from './icons';
import { Switch } from './Switch';
import {
  ROW_TITLE,
  SETTINGS_GROUP,
  SETTINGS_HELP,
  SectionEyebrow,
  SettingsSegmented,
  settingsChipClass,
} from './settingsUI';
import { Button, Callout, FeedbackButton, ProgressBar, StatusLine } from './ui';
import { ConfirmModal } from './ConfirmModal';
import { TRACKER_ICONS } from './trackers/icons';
import { BUILTIN_TRACKER_COLORS, enableBuiltinTracker, type TrackerSettings } from './trackerTypes';
import { formatInstant } from './intlFormat';
import { shiftDay } from './schedule';
import { toLocalIso } from './localDate';
import { canUseHealthSync, healthSyncPlatform } from './healthSyncRelease';
import {
  HEALTH_METRIC_IDS,
  type HealthMetricId,
  type HealthStatus,
} from './healthSyncTypes';

const HEALTH_BACKFILL_PRESETS = ['30d', '90d', '1y', 'all'] as const;
type HealthBackfillPreset = (typeof HEALTH_BACKFILL_PRESETS)[number];

const HEALTH_BACKFILL_DAYS: Record<HealthBackfillPreset, number> = {
  '30d': 30,
  '90d': 90,
  '1y': 365,
  all: 1095,
};
import { nativeHealthSyncPort } from './healthSyncBridge';
import { signedOutSince, signInStamp } from './liveSignIn';
import { RESTORE_WAIT_LINE, restoreGateNow, useRestoreGate } from './pullState';
import { healthSyncOwner, readHealthSyncPrefs, selectedHealthMetrics, updateHealthSyncPrefs, useHealthSyncPrefs } from './healthSyncPrefs';
import { healthSyncSummaryKind, type HealthSyncProgress, type HealthSyncRunResult } from './healthSyncEngine';

export interface HealthSyncActions {
  runManualSync: (params: {
    metrics: HealthMetricId[];
    fromDay: string;
    toDay: string;
    isBackfill: boolean;
    updateCursor?: boolean;
    /** Only from the confirmed takeover row: the offered days (spec 4.2). */
    takeOverDays?: readonly string[];
    signal?: AbortSignal;
    onProgress?: (p: HealthSyncProgress) => void;
  }) => Promise<HealthSyncRunResult>;
  /** Opens Wellness Statistics directly from a completed sync/import notice. */
  onOpenStats?: () => void;
}

type NoticeSlot = 'sync' | 'import' | 'section';

interface HealthSyncNotice {
  slot: NoticeSlot;
  tone: 'success' | 'info' | 'warning' | 'danger';
  text: string;
  showStats?: boolean;
  showOpenHealth?: boolean;
}

export function HealthSyncSection({
  settings,
  onSettingsChange,
  scrollIntoViewOnMount = false,
  preselectMetric,
  onConsumePreselect,
  actions,
}: {
  settings: TrackerSettings;
  onSettingsChange: (next: TrackerSettings) => void;
  scrollIntoViewOnMount?: boolean;
  preselectMetric?: HealthMetricId;
  onConsumePreselect?: () => void;
  actions?: HealthSyncActions;
}) {
  const { t } = useTranslation('trackers');
  const prefs = useHealthSyncPrefs();
  const restoreGate = useRestoreGate();
  const waiting = restoreGate !== 'open';
  const platform = healthSyncPlatform();
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [preset, setPreset] = useState<HealthBackfillPreset>('1y');
  const [busy, setBusy] = useState<'sync' | 'import' | 'takeover' | null>(null);
  const [progress, setProgress] = useState<HealthSyncProgress | null>(null);
  const [notice, setNotice] = useState<HealthSyncNotice | null>(null);
  const [confirmTakeOver, setConfirmTakeOver] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!canUseHealthSync()) return;
    let alive = true;
    void nativeHealthSyncPort.status().then((s) => { if (alive) setStatus(s); }).catch(() => {
      if (alive) setStatus({ available: false, platform: platform ?? 'unsupported', reason: 'unsupported-device' });
    });
    return () => { alive = false; };
  }, [platform]);

  useEffect(() => {
    if (scrollIntoViewOnMount && sectionRef.current) {
      sectionRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [scrollIntoViewOnMount]);

  useEffect(() => {
    if (notice && noticeRef.current) {
      noticeRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [notice]);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // If opened from Door 1 on a specific metric, add that metric ONCE and clear
  // the parent's preselect state so unticking or switching tabs never re-adds it.
  // When Health Sync is already enabled, also enable its tracker pill, request
  // OS permission, and run a 7-day single-metric sync (matching toggleMetric).
  const appliedPreselectRef = useRef<HealthMetricId | undefined>(undefined);
  const activateMetricRef = useRef<(metric: HealthMetricId) => Promise<void>>(async () => {});
  useEffect(() => {
    if (waiting) return;
    if (!preselectMetric) {
      appliedPreselectRef.current = undefined;
      return;
    }
    if (appliedPreselectRef.current === preselectMetric) return;
    appliedPreselectRef.current = preselectMetric;
    const current = readHealthSyncPrefs();
    onConsumePreselect?.();
    if (!current.metrics.includes(preselectMetric)) {
      if (current.enabled) {
        void activateMetricRef.current(preselectMetric);
      } else {
        updateHealthSyncPrefs({ metrics: [...current.metrics, preselectMetric] });
      }
    }
  }, [preselectMetric, onConsumePreselect, waiting]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  // The native permission sheet can outlive Settings or the sign-in that
  // requested it. Tests cover both in healthSyncConsent.test.ts.
  function permissionSession() {
    const stamp = signInStamp();
    const owner = healthSyncOwner();
    return () => mounted.current && !!owner && !signedOutSince(stamp)
      && healthSyncOwner() === owner && restoreGateNow() === 'open';
  }

  if (!canUseHealthSync() || !platform) return null;

  const isIos = platform === 'ios';
  const title = isIos ? t('healthSync.titleIos') : t('healthSync.titleAndroid');
  const unsupportedSet = new Set<HealthMetricId>(status?.unsupportedMetrics ?? []);
  const supportedMetricIds: HealthMetricId[] = HEALTH_METRIC_IDS.filter((m) => !unsupportedSet.has(m));
  const defaultMetrics = () => selectedHealthMetrics()?.filter((m) => !unsupportedSet.has(m)) ?? supportedMetricIds;

  function ensureMetricsEnabled(metrics: HealthMetricId[]): void {
    const current = settingsRef.current;
    let next = current;
    for (const m of metrics) next = enableBuiltinTracker(next, m);
    if (next !== current) onSettingsChange(next);
  }

  async function runSyncWithStatus(
    mode: 'sync' | 'import',
    metrics: HealthMetricId[],
    permStatus: HealthStatus,
    wantHistory: boolean,
    updateCursor = true,
    takeOverDays?: readonly string[],
  ): Promise<void> {
    if (!actions || metrics.length === 0) return;
    const today = toLocalIso(new Date());
    const daysBack = mode === 'import' ? HEALTH_BACKFILL_DAYS[preset] : 7;
    const fromDay = takeOverDays?.[0] ?? shiftDay(today, -(daysBack - 1));
    const historyLimited = !isIos && wantHistory && permStatus.historyGranted === false;

    setBusy(takeOverDays ? 'takeover' : mode);
    setProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await actions.runManualSync({
        metrics,
        fromDay,
        toDay: today,
        isBackfill: mode === 'import',
        updateCursor,
        ...(takeOverDays ? { takeOverDays } : {}),
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      if (res.status === 'ok') {
        const parts: string[] = [];
        const kind = healthSyncSummaryKind(res);
        const iosEmpty = isIos && kind === 'empty';
        if (kind === 'updated') parts.push(t('healthSync.updatedSummary', { count: res.daysUpdated }));
        else if (kind === 'kept') parts.push(t('healthSync.keptSummary'));
        else if (kind === 'upToDate') parts.push(t('healthSync.upToDate'));
        else if (kind === 'empty') parts.push(isIos ? t('healthSync.noDataIos') : t('healthSync.noNewData'));
        if (historyLimited) parts.push(t('healthSync.androidHistoryLimit'));
        if (res.quotaStopped) parts.push(t('healthSync.quotaStopped'));
        setNotice({
          slot: mode,
          tone: res.daysUpdated > 0 ? 'success' : iosEmpty ? 'warning' : 'info',
          text: parts.join(' '),
          showStats: res.daysUpdated > 0 || res.daysKept > 0,
          showOpenHealth: iosEmpty,
        });
      } else if (res.status === 'cancelled' && res.daysUpdated > 0) {
        setNotice({ slot: mode, tone: 'info', text: t('healthSync.updatedSummary', { count: res.daysUpdated }) });
      } else if (res.status === 'busy') {
        setNotice({ slot: mode, tone: 'info', text: t('healthSync.syncing') });
      } else if (res.status === 'paused') {
        setNotice({
          slot: mode,
          tone: 'info',
          text: res.errorCode === 'rate-limited'
            ? t('healthSync.pausedRateLimit')
            : t('healthSync.pausedBackground'),
        });
      } else if (res.status === 'locked') {
        setNotice({ slot: mode, tone: 'warning', text: t('healthSync.errorLocked') });
      } else if (res.status === 'denied') {
        setNotice({ slot: mode, tone: 'warning', text: t('healthSync.errorDenied'), showOpenHealth: true });
      } else if (res.status !== 'cancelled') {
        setNotice({ slot: mode, tone: 'danger', text: t('healthSync.errorGeneric') });
      }
    } catch {
      setNotice({ slot: mode, tone: 'danger', text: t('healthSync.errorGeneric') });
    } finally {
      abortRef.current = null;
      setBusy(null);
      setProgress(null);
    }
  }

  async function toggleMaster(nextOn: boolean): Promise<void> {
    setNotice(null);
    if (!nextOn) {
      abortRef.current?.abort();
      updateHealthSyncPrefs({ enabled: false, lastReadEmpty: false });
      return;
    }
    const current = permissionSession();
    if (busy || !current()) return;
    const allMetrics: HealthMetricId[] = [...supportedMetricIds];
    const initialMode: 'import' | 'sync' = prefs.initialBackfillDone ? 'sync' : 'import';
    const wantHistory = initialMode === 'import' && HEALTH_BACKFILL_DAYS[preset] > 30;
    try {
      // Request all supported metrics in one OS sheet so toggling individual
      // chips later never triggers a cascade of repeated system prompts.
      const nextStatus = await nativeHealthSyncPort.requestPermissions(
        allMetrics,
        wantHistory && status?.historySupported !== false,
      );
      if (!current()) return;
      setStatus(nextStatus);
      if (!nextStatus.available) return;
      const grants = !isIos ? nextStatus.grantedMetrics : undefined;
      const saved = selectedHealthMetrics();
      if (grants && (!grants.length || (saved?.length && !saved.some((m) => grants.includes(m))))) {
        setNotice({ slot: 'section', tone: 'warning', text: t('healthSync.errorDenied'), showOpenHealth: true });
        return;
      }
      const targetMetrics = saved ?? (grants ? HEALTH_METRIC_IDS.filter((m) => grants.includes(m)) : allMetrics);
      ensureMetricsEnabled(targetMetrics);
      if (!current()) return;
      updateHealthSyncPrefs({ enabled: true, metrics: targetMetrics });
      if (actions) {
        await runSyncWithStatus(initialMode, targetMetrics, nextStatus, wantHistory);
      }
    } catch {
      setNotice({ slot: 'section', tone: 'danger', text: t('healthSync.errorGeneric') });
    }
  }

  async function enableMetricWithPermission(metric: HealthMetricId): Promise<void> {
    const session = permissionSession();
    if (unsupportedSet.has(metric) || !session()) return;
    const current = readHealthSyncPrefs();
    const nextMetrics = current.metrics.includes(metric) ? current.metrics : [...current.metrics, metric];
    updateHealthSyncPrefs({ metrics: nextMetrics });
    ensureMetricsEnabled([metric]);
    if (current.enabled) {
      try {
        let nextStatus = status;
        const alreadyGrantedAndroid = !isIos && (status?.grantedMetrics?.includes(metric) ?? false);
        if (!alreadyGrantedAndroid) {
          // On iOS, requesting all supported types is a silent no-op once asked
          // and upgrades older installs in one sheet; on Android, only missing
          // permissions open Health Connect.
          nextStatus = await nativeHealthSyncPort.requestPermissions(
            isIos ? [...HEALTH_METRIC_IDS] : nextMetrics.filter((m) => !unsupportedSet.has(m)),
            false,
          );
          if (!session()) return;
          setStatus(nextStatus);
        }
        const grantedForMetric = isIos || (nextStatus?.grantedMetrics?.includes(metric) ?? false);
        if (nextStatus?.available && grantedForMetric && actions && !busy) {
          // Single-metric sync skips advancing global lastSyncDay so other metrics keep their catch-up window.
          await runSyncWithStatus('sync', [metric], nextStatus, false, false);
        }
      } catch {
        setNotice({ slot: 'sync', tone: 'warning', text: t('healthSync.errorDenied'), showOpenHealth: true });
      }
    }
  }
  activateMetricRef.current = enableMetricWithPermission;

  async function toggleMetric(metric: HealthMetricId): Promise<void> {
    setNotice(null);
    const has = prefs.metrics.includes(metric);
    if (has) {
      const metrics = prefs.metrics.filter((m) => m !== metric);
      updateHealthSyncPrefs({ metrics, emptySelection: metrics.length ? undefined : true });
      return;
    }
    await enableMetricWithPermission(metric);
  }

  /** `takeOverDays`: the offered days (sorted) of the confirmed takeover (spec 4.2). */
  async function executeSync(mode: 'sync' | 'import', takeOverDays?: readonly string[]): Promise<void> {
    const current = permissionSession();
    if (!actions || busy || !current()) return;
    const metrics = defaultMetrics();
    if (metrics.length === 0) return;
    setNotice(null);

    const daysBack = mode === 'import' ? HEALTH_BACKFILL_DAYS[preset] : 7;
    // A takeover reaching past 30 days needs Android's history access, as an import does.
    const wantHistory = takeOverDays?.[0]
      ? takeOverDays[0] < shiftDay(toLocalIso(new Date()), -29)
      : mode === 'import' && daysBack > 30;

    try {
      // Request permissions (including Android READ_HEALTH_DATA_HISTORY when >30d).
      const permStatus = await nativeHealthSyncPort.requestPermissions(
        metrics,
        wantHistory && status?.historySupported !== false,
      );
      if (!current()) return;
      setStatus(permStatus);
      if (!permStatus.available) return;
      if (!isIos && permStatus.grantedMetrics && permStatus.grantedMetrics.length === 0) {
        setNotice({ slot: prefs.enabled ? mode : 'section', tone: 'warning', text: t('healthSync.errorDenied'), showOpenHealth: true });
        return;
      }
      if (!prefs.enabled) {
        ensureMetricsEnabled(metrics);
        updateHealthSyncPrefs({ enabled: true, metrics });
      }
      await runSyncWithStatus(mode, metrics, permStatus, wantHistory, true, takeOverDays);
    } catch {
      setNotice({ slot: prefs.enabled ? mode : 'section', tone: 'danger', text: t('healthSync.errorGeneric') });
    }
  }

  const deniedAndroidMetrics = !isIos && status?.grantedMetrics
    ? prefs.metrics.filter((m) => !unsupportedSet.has(m) && !status.grantedMetrics!.includes(m))
    : [];

  const takeOverDays = prefs.otherWriterDays?.length ?? 0;

  const presetOptions = HEALTH_BACKFILL_PRESETS.map((p) => ({
    value: p,
    label: p === '30d' ? t('stats:range.30d') : t(`healthSync.preset${p === 'all' ? 'All' : p}`),
  }));

  function renderNotice(n: HealthSyncNotice) {
    const action = n.showOpenHealth ? (
      <FeedbackButton
        icon={<ArrowSquareOut aria-hidden="true" />}
        onClick={() => void nativeHealthSyncPort.openSettings()}
      >
        {isIos ? t('healthSync.openAppleHealth') : t('healthSync.managePermissions')}
      </FeedbackButton>
    ) : n.showStats && actions?.onOpenStats ? (
      <FeedbackButton icon={<ChartBar aria-hidden="true" />} onClick={actions.onOpenStats}>
        {t('notes:settings.statsLabel')}
      </FeedbackButton>
    ) : undefined;
    return (
      <div ref={noticeRef}>
        <Callout tone={n.tone} action={action}>
          {n.text}
        </Callout>
      </div>
    );
  }

  return (
    <div ref={sectionRef} data-setting="trackers.healthSync" className="pt-6 flex flex-col gap-3">
      <SectionEyebrow icon={Heartbeat}>{title}</SectionEyebrow>

      {status && !status.available && status.reason === 'update-required' && (
        <Callout
          tone="warning"
          action={
            <FeedbackButton
              icon={<ArrowSquareOut aria-hidden="true" />}
              onClick={() => void nativeHealthSyncPort.openSettings()}
            >
              {t('healthSync.openPlayStore')}
            </FeedbackButton>
          }
        >
          {t('healthSync.androidUpdateNeeded')}
        </Callout>
      )}

      {status && !status.available && status.reason !== 'update-required' && (
        <Callout tone="info">{t('healthSync.unsupportedDevice')}</Callout>
      )}

      {waiting && (!status || status.available) && <Callout>{t(RESTORE_WAIT_LINE[restoreGate])}</Callout>}
      {(!status || status.available) && (
        <div className={SETTINGS_GROUP}>
          <div className="px-4 py-3.5">
            <Switch
              labelClassName={ROW_TITLE}
              label={t('healthSync.toggleLabel')}
              description={t('healthSync.toggleHelp')}
              checked={prefs.enabled}
              disabled={waiting && !prefs.enabled}
              onChange={(on) => void toggleMaster(on)}
            />
          </div>

          {prefs.enabled && (
            <>
              <div className="px-4 py-3.5 flex flex-col gap-3">
                <div>
                  <p className={`${SETTINGS_HELP} mb-2`}>{t('healthSync.metricsHelp')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {supportedMetricIds.map((metric) => {
                      const on = prefs.metrics.includes(metric);
                      return (
                        <button
                          key={metric}
                          type="button"
                          aria-pressed={on}
                          disabled={waiting && !on}
                          onClick={() => void toggleMetric(metric)}
                          className={`${settingsChipClass(on)} gap-1.5`}
                        >
                          {on && <Check size={12} aria-hidden="true" />}
                          <span aria-hidden="true" className="inline-flex shrink-0" style={{ color: BUILTIN_TRACKER_COLORS[metric] }}>
                            {TRACKER_ICONS[metric]}
                          </span>
                          {t(`labels.${metric}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {deniedAndroidMetrics.length > 0 && (
                  <Callout
                    tone="warning"
                    action={
                      <FeedbackButton
                        icon={<ArrowSquareOut aria-hidden="true" />}
                        onClick={() => void nativeHealthSyncPort.openSettings()}
                      >
                        {t('healthSync.managePermissions')}
                      </FeedbackButton>
                    }
                  >
                    {t('healthSync.deniedMetrics')}
                  </Callout>
                )}
              </div>

              <div className="px-4 py-3.5 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusLine>
                    {busy === 'sync' || busy === 'takeover'
                      ? t('healthSync.syncing')
                      : prefs.lastSyncAt
                        ? t('healthSync.lastSynced', { time: formatInstant(prefs.lastSyncAt, 'dateTime') })
                        : t('healthSync.neverSynced')}
                  </StatusLine>
                  <Button
                    variant="secondary"
                    icon={<ArrowsClockwise aria-hidden="true" />}
                    disabled={waiting || busy !== null || prefs.metrics.length === 0 || !actions}
                    onClick={() => void executeSync('sync')}
                  >
                    {t('settings:syncPanel.syncNow')}
                  </Button>
                </div>
                {notice?.slot === 'sync' && renderNotice(notice)}
                {!notice && busy === null && isIos && prefs.lastReadEmpty && (
                  <Callout
                    tone="warning"
                    action={
                      <FeedbackButton
                        icon={<ArrowSquareOut aria-hidden="true" />}
                        onClick={() => void nativeHealthSyncPort.openSettings()}
                      >
                        {t('healthSync.openAppleHealth')}
                      </FeedbackButton>
                    }
                  >
                    {t('healthSync.noDataIos')}
                  </Callout>
                )}
              </div>

              {(takeOverDays > 0 || busy === 'takeover') && (
                <div className="px-4 py-3.5">
                  {busy === 'takeover' ? (
                    <Button action="cancel" onClick={() => abortRef.current?.abort()} />
                  ) : (
                    <Button
                      variant="secondary"
                      icon={<ArrowsClockwise aria-hidden="true" />}
                      disabled={waiting || busy !== null || prefs.metrics.length === 0 || !actions}
                      onClick={() => setConfirmTakeOver(true)}
                    >
                      {t('healthSync.takeOverLabel')}
                    </Button>
                  )}
                </div>
              )}

              <div className="px-4 py-3.5 flex flex-col gap-2.5">
                <div className={ROW_TITLE}>{t('healthSync.importHeading')}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <SettingsSegmented
                    label={t('healthSync.importHeading')}
                    value={preset}
                    onChange={setPreset}
                    options={presetOptions}
                  />
                  {busy === 'import' ? (
                    <Button action="cancel" onClick={() => abortRef.current?.abort()} />
                  ) : (
                    <Button
                      variant="primary"
                      icon={<DownloadSimple aria-hidden="true" />}
                      disabled={waiting || busy !== null || prefs.metrics.length === 0 || !actions}
                      onClick={() => void executeSync('import')}
                    >
                      {t('healthSync.importButton')}
                    </Button>
                  )}
                </div>
                {busy === 'import' && progress && (
                  <div className="flex flex-col gap-1">
                    <ProgressBar
                      value={progress.totalChunks > 0 ? Math.round((progress.completedChunks / progress.totalChunks) * 100) : undefined}
                      label={t('healthSync.progressLabel')}
                    />
                    <p className={SETTINGS_HELP}>
                      {t('healthSync.importingProgress', {
                        done: progress.completedChunks,
                        total: progress.totalChunks,
                        days: progress.daysUpdated,
                      })}
                    </p>
                  </div>
                )}
                {notice?.slot === 'import' && renderNotice(notice)}
              </div>

              <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                {(isIos || prefs.metrics.includes('steps')) && (
                  <p className={`${SETTINGS_HELP} flex-1 min-w-[14rem]`}>
                    {isIos ? t('healthSync.iosAccessHint') : t('healthSync.androidStepsHint')}
                  </p>
                )}
                <Button
                  variant="secondary"
                  icon={<ArrowSquareOut aria-hidden="true" />}
                  onClick={() => void nativeHealthSyncPort.openSettings()}
                >
                  {isIos ? t('healthSync.openAppleHealth') : t('healthSync.managePermissions')}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {notice && (!prefs.enabled || notice.slot === 'section') && renderNotice(notice)}

      {confirmTakeOver && (
        <ConfirmModal
          title={t('healthSync.takeOverLabel')}
          confirmLabel={t('common:actions.confirm')}
          variant="info"
          onConfirm={() => {
            const days = readHealthSyncPrefs().otherWriterDays;
            if (days) void executeSync('sync', days);
          }}
          onClose={() => setConfirmTakeOver(false)}
        >
          {t('healthSync.takeOverBody', { count: takeOverDays, source: title })}
        </ConfirmModal>
      )}
    </div>
  );
}
