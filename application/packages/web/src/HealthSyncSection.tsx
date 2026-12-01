/**
 * Settings > Trackers > Health sync section (phone apps only).
 *
 * The one canonical setup surface reached from all three doors:
 *   1. Contextual offer inside a supported tracker pill
 *   2. Apple Health / Health Connect live-import card in Settings > Transfer > Import
 *   3. Settings > Trackers > General
 *
 * Follows `docs/contrib/design/RULES.md` (all controls from `./ui` and
 * `./settingsUI`, type-scale roles only).
 * Spec: docs/internal/plans/health-sync.md (section 6)
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowSquareOut, ArrowsClockwise, Check, DownloadSimple, Heartbeat } from './icons';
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
import { readHealthSyncPrefs, updateHealthSyncPrefs, useHealthSyncPrefs } from './healthSyncPrefs';
import type { HealthSyncProgress, HealthSyncRunResult } from './healthSyncEngine';

export interface HealthSyncActions {
  runManualSync: (params: {
    metrics: HealthMetricId[];
    fromDay: string;
    toDay: string;
    isBackfill: boolean;
    updateCursor?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: HealthSyncProgress) => void;
  }) => Promise<HealthSyncRunResult>;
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
  const platform = healthSyncPlatform();
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [preset, setPreset] = useState<HealthBackfillPreset>('1y');
  const [busy, setBusy] = useState<'sync' | 'import' | null>(null);
  const [progress, setProgress] = useState<HealthSyncProgress | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'warning' | 'danger'; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sectionRef = useRef<HTMLDivElement | null>(null);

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

  // If opened from Door 1 on a specific metric, add that metric ONCE and clear
  // the parent's preselect state so unticking or switching tabs never re-adds it.
  // When Health Sync is already enabled, also enable its tracker pill, request
  // OS permission, and run a 7-day single-metric sync (matching toggleMetric).
  const appliedPreselectRef = useRef<HealthMetricId | undefined>(undefined);
  const activateMetricRef = useRef<(metric: HealthMetricId) => Promise<void>>(async () => {});
  useEffect(() => {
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
  }, [preselectMetric, onConsumePreselect]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  if (!canUseHealthSync() || !platform) return null;

  const isIos = platform === 'ios';
  const title = isIos ? t('healthSync.titleIos') : t('healthSync.titleAndroid');
  const unsupportedSet = new Set<HealthMetricId>(status?.unsupportedMetrics ?? []);
  const supportedMetricIds: HealthMetricId[] = HEALTH_METRIC_IDS.filter((m) => !unsupportedSet.has(m));
  const defaultMetrics = (): HealthMetricId[] => {
    const active = prefs.metrics.filter((m) => !unsupportedSet.has(m));
    if (active.length > 0) return active;
    return [...supportedMetricIds];
  };

  async function ensureMetricsEnabled(metrics: HealthMetricId[]): Promise<void> {
    let next = settings;
    for (const m of metrics) next = enableBuiltinTracker(next, m);
    if (next !== settings) onSettingsChange(next);
  }

  async function runSyncWithStatus(
    mode: 'sync' | 'import',
    metrics: HealthMetricId[],
    permStatus: HealthStatus,
    wantHistory: boolean,
    updateCursor = true,
  ): Promise<void> {
    if (!actions || metrics.length === 0) return;
    const today = toLocalIso(new Date());
    const daysBack = mode === 'import' ? HEALTH_BACKFILL_DAYS[preset] : 7;
    const fromDay = shiftDay(today, -(daysBack - 1));
    const historyLimited = !isIos && wantHistory && permStatus.historyGranted === false;

    setBusy(mode);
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
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      if (res.status === 'ok') {
        const parts: string[] = [];
        parts.push(
          res.daysUpdated > 0
            ? t('healthSync.updatedSummary', { count: res.daysUpdated })
            : t('healthSync.noNewData'),
        );
        if (historyLimited) parts.push(t('healthSync.androidHistoryLimit'));
        if (res.quotaStopped) parts.push(t('healthSync.quotaStopped'));
        setNotice({
          tone: res.daysUpdated > 0 ? 'success' : 'info',
          text: parts.join(' '),
        });
      } else if (res.status === 'busy') {
        setNotice({ tone: 'info', text: t('healthSync.syncing') });
      } else if (res.status === 'paused') {
        setNotice({
          tone: 'info',
          text: res.errorCode === 'rate-limited'
            ? t('healthSync.pausedRateLimit')
            : t('healthSync.pausedBackground'),
        });
      } else if (res.status === 'locked') {
        setNotice({ tone: 'warning', text: t('healthSync.errorLocked') });
      } else if (res.status === 'denied') {
        setNotice({ tone: 'warning', text: t('healthSync.errorDenied') });
      } else if (res.status !== 'cancelled') {
        setNotice({ tone: 'danger', text: t('healthSync.errorGeneric') });
      }
    } catch {
      setNotice({ tone: 'danger', text: t('healthSync.errorGeneric') });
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
      updateHealthSyncPrefs({ enabled: false });
      return;
    }
    if (busy) return;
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
      setStatus(nextStatus);
      if (!nextStatus.available) {
        updateHealthSyncPrefs({ enabled: false });
        return;
      }
      if (!isIos && nextStatus.grantedMetrics && nextStatus.grantedMetrics.length === 0) {
        setNotice({ tone: 'warning', text: t('healthSync.errorDenied') });
        updateHealthSyncPrefs({ enabled: false, metrics: defaultMetrics() });
        return;
      }
      let targetMetrics: HealthMetricId[];
      if (!isIos && nextStatus.grantedMetrics) {
        const grantedOrdered = HEALTH_METRIC_IDS.filter((m) => nextStatus.grantedMetrics!.includes(m));
        if (prefs.metrics.length === 0) {
          targetMetrics = grantedOrdered;
        } else {
          const kept = prefs.metrics.filter((m) => nextStatus.grantedMetrics!.includes(m));
          targetMetrics = kept.length > 0 ? prefs.metrics : grantedOrdered;
        }
      } else {
        targetMetrics = defaultMetrics();
      }
      await ensureMetricsEnabled(targetMetrics);
      updateHealthSyncPrefs({ enabled: true, metrics: targetMetrics });
      if (actions) {
        await runSyncWithStatus(initialMode, targetMetrics, nextStatus, wantHistory);
      }
    } catch {
      setNotice({ tone: 'danger', text: t('healthSync.errorGeneric') });
    }
  }

  async function enableMetricWithPermission(metric: HealthMetricId): Promise<void> {
    if (unsupportedSet.has(metric)) return;
    const current = readHealthSyncPrefs();
    const nextMetrics = current.metrics.includes(metric) ? current.metrics : [...current.metrics, metric];
    updateHealthSyncPrefs({ metrics: nextMetrics });
    await ensureMetricsEnabled([metric]);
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
          setStatus(nextStatus);
        }
        const grantedForMetric = isIos || (nextStatus?.grantedMetrics?.includes(metric) ?? false);
        if (nextStatus?.available && grantedForMetric && actions && !busy) {
          // Single-metric sync skips advancing global lastSyncDay so other metrics keep their catch-up window.
          await runSyncWithStatus('sync', [metric], nextStatus, false, false);
        }
      } catch {
        setNotice({ tone: 'warning', text: t('healthSync.errorDenied') });
      }
    }
  }
  activateMetricRef.current = enableMetricWithPermission;

  async function toggleMetric(metric: HealthMetricId): Promise<void> {
    setNotice(null);
    const has = prefs.metrics.includes(metric);
    if (has) {
      updateHealthSyncPrefs({ metrics: prefs.metrics.filter((m) => m !== metric) });
      return;
    }
    await enableMetricWithPermission(metric);
  }

  async function executeSync(mode: 'sync' | 'import'): Promise<void> {
    if (!actions || busy) return;
    const metrics = defaultMetrics();
    if (metrics.length === 0) return;
    setNotice(null);

    const daysBack = mode === 'import' ? HEALTH_BACKFILL_DAYS[preset] : 7;
    const wantHistory = mode === 'import' && daysBack > 30;

    try {
      // Request permissions (including Android READ_HEALTH_DATA_HISTORY when >30d).
      const permStatus = await nativeHealthSyncPort.requestPermissions(
        metrics,
        wantHistory && status?.historySupported !== false,
      );
      setStatus(permStatus);
      if (!permStatus.available) return;
      if (!isIos && permStatus.grantedMetrics && permStatus.grantedMetrics.length === 0) {
        setNotice({ tone: 'warning', text: t('healthSync.errorDenied') });
        return;
      }
      await ensureMetricsEnabled(metrics);
      if (!prefs.enabled) updateHealthSyncPrefs({ enabled: true, metrics });
      await runSyncWithStatus(mode, metrics, permStatus, wantHistory);
    } catch {
      setNotice({ tone: 'danger', text: t('healthSync.errorGeneric') });
    }
  }

  const deniedAndroidMetrics = !isIos && status?.grantedMetrics
    ? prefs.metrics.filter((m) => !unsupportedSet.has(m) && !status.grantedMetrics!.includes(m))
    : [];

  const presetOptions = HEALTH_BACKFILL_PRESETS.map((p) => ({
    value: p,
    label: p === '30d' ? t('stats:range.30d') : t(`healthSync.preset${p === 'all' ? 'All' : p}`),
  }));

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

      {(!status || status.available) && (
        <div className={SETTINGS_GROUP}>
          <div className="px-4 py-3.5">
            <Switch
              labelClassName={ROW_TITLE}
              label={t('healthSync.toggleLabel')}
              description={t('healthSync.toggleHelp')}
              checked={prefs.enabled}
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

              <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <StatusLine>
                  {busy === 'sync'
                    ? t('healthSync.syncing')
                    : prefs.lastSyncAt
                      ? t('healthSync.lastSynced', { time: formatInstant(prefs.lastSyncAt, 'dateTime') })
                      : t('healthSync.neverSynced')}
                </StatusLine>
                <Button
                  variant="secondary"
                  icon={<ArrowsClockwise aria-hidden="true" />}
                  disabled={busy !== null || prefs.metrics.length === 0 || !actions}
                  onClick={() => void executeSync('sync')}
                >
                  {t('settings:syncPanel.syncNow')}
                </Button>
              </div>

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
                      disabled={busy !== null || prefs.metrics.length === 0 || !actions}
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
              </div>

              <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                {isIos && <p className={`${SETTINGS_HELP} flex-1 min-w-[14rem]`}>{t('healthSync.iosAccessHint')}</p>}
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

      {notice && <Callout tone={notice.tone}>{notice.text}</Callout>}
    </div>
  );
}
