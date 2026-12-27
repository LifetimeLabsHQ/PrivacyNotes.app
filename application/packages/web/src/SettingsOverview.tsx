import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { readingRows } from './appearanceSheet/editorDisplayRows';
import { readingButtons } from './appearanceSheet/segmentButtons';
import { useLineNumbersPref } from './editorPrefs';
import { writingRows } from './appearanceSheet/editorBehaviorRows';
import { canReadPosition } from './currentPosition';
import { useAutoBackupState } from './autoBackup/store';
import { formatBytes } from './formatBytes';
import {
  ArrowSquareOut, ArrowsClockwise, Bell, Brain, Browser, CalendarBlank, CalendarCheck,
  CaretRight, ChartPieSlice, Clock, ClockCounterClockwise, Devices, DownloadSimple, EnvelopeSimple,
  Fingerprint, HardDrives, Heartbeat, IdentificationCard, Image as Picture, Key, Keyhole, Lock,
  MapPin, Microphone, Plug, Pulse, Ruler, Scan, Sparkle,
  TextUnderline, Timer, Translate, TrayArrowDown, TrayArrowUp, type Icon,
} from './icons';
import { isDemoMode } from './demo';
import { useSyncPaused } from './syncPause';
import { usePluginState, type PluginId } from './plugins/pluginState';
import { activeLocale } from './i18n';
import { formatInstantWith } from './intlFormat';
import { LANGUAGE_META } from './languageData';
import { Ring, usedPct } from './QuotaRing';
import { LinkPreferences } from './LinkPreferences';
import { pluginsShown } from './onDeviceAi';
import { LeakChecks, WebsiteIcons } from './PrivacySettings';
import type { SettingsCategory, SettingsShellProps } from './SettingsShell';
import type { SectionId } from './settingsSearch/registry';
import { SETTINGS_EYEBROW, SETTINGS_GROUP } from './settingsUI';
import { useTheme } from './theme';
import { TOUCH_ROW } from './touchTarget';
import { UpdateDot } from './UpdateDot';
import type { BindSetting } from './userSettings';

type Navigate = (id: string, tab?: string, setting?: string) => void;
type Cue = { label: string; open: () => void };
export type Topic = {
  id: string;
  label: string;
  icon: ReactNode;
  panes: readonly string[];
  cues: Cue[];
  groups: ReactNode;
};

const arrow = <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />;

function PluginStatus({ id }: { id: PluginId }) {
  const { t } = useTranslation('settings');
  const { status } = usePluginState(id);
  if (status === 'on') return <span className="text-success">{t('appearance.spellCheckOn')}</span>;
  if (status === 'kept') return t('plugins.onDevice');
  return null;
}

/** Browsing and searching mount the same rows. Complex actions stay inside
 * their panes, including all platform, account and confirmation gates. */
export function useSettingsOverview(
  categories: SettingsCategory[], bind: BindSetting | undefined,
  openTopic: (topic: string, setting?: string) => void, navigate: Navigate, overview: SettingsShellProps['overview'],
) {
  const { t } = useTranslation('settings');
  const theme = useTheme();
  const category = (id: SectionId) => categories.find(c => c.id === id);
  const label = (id: SectionId) => category(id)?.label ?? '';
  const lineNumbers = useLineNumbersPref();
  const spacing = bind?.('lineSpacing');
  const controls: Record<string, ReactNode> = bind && spacing ? {
    ...readingRows(t, theme, lineNumbers, readingButtons(t, theme, { lineSpacing: spacing.value, onLineSpacingChange: spacing.onChange })),
    ...writingRows(t, bind, theme),
    'appearance.showLinks': <LinkPreferences links={bind('showLinks')} only="appearance.showLinks" />,
    'appearance.linkModifier': <LinkPreferences links={bind('showLinks')} only="appearance.linkModifier" />,
    'appearance.favicons': <WebsiteIcons />,
    'appearance.leakChecks': <LeakChecks bind={bind} />,
    'appearance.confirmLeakCheck': <LeakChecks bind={bind} prompt />,
  } : {};

  function row(id: SectionId, { name, tab, setting, icon: Glyph, detail }: {
    name?: string; tab?: string; setting?: string; icon?: Icon; detail?: ReactNode;
  } = {}) {
    const pane = category(id);
    if (!pane) return null;
    return (
      <button type="button" data-destination={id}
        className="flex w-full items-center gap-3 py-2.5 text-start hover:text-accent"
        onClick={() => navigate(id, tab, setting)}>
        <span className="shrink-0 text-accent">{Glyph ? <Glyph size={18} aria-hidden="true" /> : pane.icon}</span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
          <span className="font-medium">{name ?? pane.label}</span>
          {detail && <span className="inline-flex items-center gap-1.5 text-help text-pn-soft">{detail}</span>}
        </span>
        {arrow}
      </button>
    );
  }
  function group(title: string, ...rows: ReactNode[]) {
    const visible = rows.filter(Boolean);
    if (!visible.length) return null;
    return (
      <section className="space-y-2">
        <h3 className={SETTINGS_EYEBROW}>{title}</h3>
        <div className={`${SETTINGS_GROUP} px-4 bg-surface-1`}>
          {visible.map((item, i) => <div key={i}>{item}</div>)}
        </div>
      </section>
    );
  }
  const cue = (name: string, id: SectionId, tab?: string, setting?: string): Cue => ({
    label: name, open: () => navigate(id, tab, setting),
  });
  const jump = (name: string, id: string, setting: string): Cue => ({
    label: name, open: () => openTopic(id, setting),
  });

  const icons = t('appearance.faviconsTitle');
  const pins = t('security:modal.tabPin');
  const devices = t('billing:upgrade.pass.devices');
  const restore = t('importExport:shell.tabRestore');
  const read = t('importExport:shell.tabImport');
  const write = t('importExport:shell.tabExport');

  const plugins = t('notes:settings.pluginsLabel');
  const extension = t('shell:apps.railLabel');
  const apps = t('downloads.appsTab');
  const spell = t('appearance.spellCheckTitle');
  const state = (on: boolean) => t(on ? 'appearance.spellCheckOn' : 'appearance.spellCheckOff');
  const { config } = useAutoBackupState();
  const schedule = !config.on ? state(false) : config.period === 'day'
    ? t('shell:repeat.dailySingle') : t(`importExport:auto.period.${config.period}`);
  const paused = useSyncPaused();
  const syncStatus = isDemoMode() ? t('syncStatus.demoAria') : overview?.localOnly ? t('syncStatus.localOnly')
    : paused ? t('syncPanel.rhythmPaused') : undefined;
  const plan = !isDemoMode() && overview && (overview.isPro ? t('billing:checkout.stepPro') : t('shell:filesList.free'));
  const usage = overview && <>
    {!!overview.maxBytes && <Ring pct={usedPct(overview.usedBytes, overview.maxBytes)} stroke={12} size={16} />}
    <bdi>{formatBytes(overview.usedBytes)}{overview.maxBytes ? ` / ${formatBytes(overview.maxBytes)}` : ''}</bdi>
  </>;
  const prefs = bind && { order: bind('dateOrder').value, clock: bind('clock').value };

  const dateFormat = row('date', { name: t('language.dateFormat'), icon: CalendarBlank, tab: 'format',
    detail: prefs && formatInstantWith(prefs, new Date(), 'date') });
  const spelling = row('language', { name: spell, setting: 'language.spellCheck', icon: TextUnderline, detail: state(theme.spellcheck) });
  const connections = row('downloads', { name: t('onDeviceAi.title'), tab: 'plugins', setting: 'plugins.smartConnections', detail: <PluginStatus id="smartConnections" />, icon: Sparkle });
  const topics: Topic[] = [
    {
      panes: ['security', 'autofill'],
      id: 'privacy', label: t('overview.privacy'), icon: category('security')?.icon,
      cues: [cue(pins, 'security', 'pin'), jump(icons, 'privacy', 'appearance.favicons'),
        jump(t('auth:loginForm.leakChecksLabel'), 'privacy', 'appearance.leakChecks')],
      groups: <>
        {group(t('overview.privacyTab'), controls['appearance.favicons'], controls['appearance.leakChecks'])}
        {group(label('security'), row('security', { name: pins, tab: 'pin', icon: Lock }),
          row('security', { name: t('security:biometricTab.appLockHeading'), tab: 'biometric', icon: Fingerprint }),
          row('security', { name: t('security:modal.tabPhraseShort'), tab: 'phrase', icon: Key }),
          row('security', { name: t('security:modal.tabTwoFactor'), tab: 'twoFactor' }), row('autofill', { icon: IdentificationCard }))}
        {group(t('overview.personalInfo'),
          row('storage', { name: t('images.photoLocationTitle'), tab: 'images', setting: 'images.photoLocation', icon: MapPin }),
          canReadPosition() && row('editor', { name: t('appearance.autoLocationTitle'), tab: 'behavior', setting: 'appearance.autoLocationNotes' }),
          row('date', { name: t('calendar.reminderTitles'), tab: 'calendar', setting: 'calendar.reminderTitles', icon: Bell,
            detail: bind && state(bind('calendar').value.reminderTitles) }))}
      </>,
    },
    {
      panes: ['plan', 'me'],
      id: 'account', label: t('overview.account'), icon: category('me')?.icon,
      cues: [cue(devices, 'plan', 'overview', 'plan.devices'), cue(t('tabs.sync'), 'me'), cue(t('overview.billing'), 'plan')],
      groups: <>
        {group(label('plan'),
          row('plan', { name: t('devices.heading'), tab: 'overview', setting: 'plan.devices', icon: Devices }),
          row('plan', { name: t('overview.planBilling'), detail: plan }),
          row('plan', { name: t('security:connectedAccounts.title'), tab: 'connectedAccounts', icon: EnvelopeSimple, detail: t('overview.accountAccess') }),
          row('plan', { name: t('security:accountTabs.keyCustody'), tab: 'keyCustody', icon: Keyhole }))}
        {group(t('tabs.sync'), row('me', { name: t('overview.syncOptions'), icon: ArrowsClockwise, detail: syncStatus }),
          row('me', { name: t('accountId.heading'), tab: 'overview', setting: 'me.accountId', icon: IdentificationCard }),
          row('me', { name: t('syncPanel.activity'), tab: 'overview', setting: 'me.activity', icon: Pulse }),
          row('me', { name: t('dms.tab'), tab: 'dms', icon: Timer, detail: t('dms.title') }))}
      </>,
    },
    {
      panes: ['backup', 'import', 'storage'],
      id: 'backup', label: t('overview.backup'), icon: category('storage')?.icon,
      cues: [cue(restore, 'backup', 'restore'), cue(read, 'import', 'import'), cue(write, 'import', 'export')],
      groups: <>
        {group(label('backup'),
          row('backup', { name: t('importExport:auto.title'), tab: 'automatic', icon: CalendarCheck, detail: schedule }),
          row('backup', { name: t('overview.manualBackup'), tab: 'manual', icon: DownloadSimple, detail: t('overview.backupChoices') }),
          row('backup', { name: t('overview.restoreBackup'), tab: 'restore', icon: ClockCounterClockwise, detail: t('overview.fromFile') }))}
        {group(label('import'),
          row('import', { name: t('overview.importData'), tab: 'import', icon: TrayArrowDown }),
          row('import', { name: t('importExport:shell.exportTitle'), tab: 'export', icon: TrayArrowUp, detail: t('overview.formats') }),
          category('trackers') && row('import', { name: t('stats:wellness.export.openExport'), tab: 'wellness', icon: Heartbeat }))}
        {group(label('storage'),
          row('storage', { name: t('overview.storageSpace'), icon: HardDrives, detail: usage }),
          row('storage', { name: t('storage.seeBreakdown'), tab: 'usage', icon: ChartPieSlice }),
          row('storage', { name: t('notes:settings.imagesLabel'), tab: 'images', icon: Picture, detail: bind?.('imageSpaceSaver').value === 'on' ? t(`images.level.${bind('imageSpaceSaverLevel').value}`) : t('images.compressionTitle') }))}
      </>,
    },
    {
      panes: ['language', 'system', 'hotkeys'],
      id: 'device', label: t('devices.thisDevice'), icon: (category('system') ?? category('language'))?.icon,
      cues: [cue(label('language'), 'language'),
        category('hotkeys') ? cue(label('hotkeys'), 'hotkeys') : cue(spell, 'language', undefined, 'language.spellCheck'),
        cue(t('overview.startup'), 'lists', 'general', 'appearance.startView')],
      groups: <>
        {group(t('overview.languageRegion'), row('language', { detail: LANGUAGE_META[activeLocale()]?.native }), spelling,
          dateFormat, row('date', { name: t('language.clock'), tab: 'format', setting: 'language.clock', icon: Clock,
            detail: prefs && formatInstantWith(prefs, new Date(), 'time') }),
          row('date', { name: t('language.units'), tab: 'format', setting: 'language.units', icon: Ruler,
            detail: t(bind?.('measurementUnits').value === 'imperial' ? 'language.unitsImperial' : 'language.unitsMetric') }))}
        {group(t('devices.thisDevice'), row('hotkeys'), row('autofill'), row('system'),
          row('lists', { name: t('appearance.startViewTitle'), tab: 'general', setting: 'appearance.startView' }))}
      </>,
    },
    {
      panes: ['commandLine', 'downloads'],
      id: 'apps', label: t('overview.apps'), icon: category('downloads')?.icon,
      cues: [cue(extension, 'downloads', 'extension'), ...(pluginsShown() ? [cue(plugins, 'downloads', 'plugins')] : []),
        category('commandLine') ? cue(label('commandLine'), 'commandLine') : cue(apps, 'downloads', 'apps')],
      groups: <>
        {group(label('downloads'),
          row('downloads', { name: t('shell:apps.title'), tab: 'extension', icon: Browser, detail: t('overview.extensionUse') }),
          row('downloads', { name: apps, tab: 'apps', icon: Devices, detail: t('overview.platforms') }), row('commandLine'))}
        {pluginsShown() && group(plugins,
          row('downloads', { name: t('overview.managePlugins'), tab: 'plugins', icon: Plug }), connections,
          row('downloads', { name: t('plugins.ocr.title'), tab: 'plugins', setting: 'plugins.ocr', detail: <PluginStatus id="ocr" />, icon: Scan }),
          row('downloads', { name: t('plugins.translate.title'), tab: 'plugins', setting: 'plugins.translate', detail: <PluginStatus id="translate" />, icon: Translate }),
          row('downloads', { name: t('plugins.voice.title'), tab: 'plugins', setting: 'plugins.voice', detail: <PluginStatus id="voice" />, icon: Microphone }),
          row('downloads', { name: t('plugins.cleanup.title'), tab: 'plugins', setting: 'plugins.cleanup', detail: <PluginStatus id="cleanup" />, icon: Brain }))}
      </>,
    },
  ];
  return { controls, topics: topics.filter((topic) => topic.panes.some((id) => Boolean(category(id as SectionId)))) };
}

// Direct panes and topics share one order across the sidebar, docks and phones.
const menuGroups = [
  ['stats'],
  ['design', 'editor', 'formatBar', 'lists', 'templates'],
  ['date', 'tasks', 'trackers'],
  ['privacy', 'account', 'backup'],
  ['device', 'apps'],
  ['ninja', 'about', 'help'],
] as const;

type MenuItem = Topic | SettingsCategory;

export function SettingsMenu({ topics, categories, sidebar, current, onSelect, footer }: {
  topics: Topic[];
  categories: SettingsCategory[];
  sidebar: boolean;
  current?: string;
  onSelect: (item: MenuItem) => void;
  footer?: ReactNode;
}) {
  const { t } = useTranslation('settings');
  const row = `flex items-center text-start text-body transition ${TOUCH_ROW} ` + (sidebar
    ? 'w-full rounded-md px-2.5 gap-2.5 min-h-6'
    : 'min-h-[2.125rem] gap-2 py-1 after:absolute after:inset-0');
  const rest = sidebar ? 'text-pn-soft hover:bg-surface-1 hover:text-pn' : 'hover:text-accent';

  function entry(item: MenuItem, utility: boolean) {
    const selected = current === item.id;
    const badge = 'badgeTip' in item && item.badgeTip;
    const label = (
      <>
        <span className="relative inline-flex shrink-0 text-accent">{item.icon}{badge && <UpdateDot ring="ring-surface-2" />}</span>
        <span className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">{item.label}</span>
      </>
    );
    if ('href' in item && item.href) {
      return <a data-settings-id={item.id} className={`${row} ${rest}`} href={item.href} target="_blank" rel="noopener noreferrer">
        {label}<ArrowSquareOut className="shrink-0 text-accent" />
      </a>;
    }
    return (
      <>
        <button type="button" data-settings-id={item.id} data-topic={'panes' in item ? item.id : undefined}
          aria-current={selected ? 'page' : undefined} title={badge || undefined}
          aria-label={badge ? `${item.label} - ${badge}` : undefined}
          onClick={() => onSelect(item)}
          className={`${row} ${selected ? 'bg-accent/10 text-accent-strong font-medium' : rest}`}>
          {label}
        </button>
        {!sidebar && 'panes' in item && (
          <div className="ms-auto hidden @min-[26rem]:flex max-w-[58%] flex-wrap justify-end gap-x-4 text-small text-pn-soft">
            {item.cues.map((cue, i) => (
              <button key={i} type="button" onClick={cue.open} className={`relative py-1 text-start hover:text-accent hover:underline ${TOUCH_ROW}`}>
                {i > 0 && <span aria-hidden="true" className="absolute -start-2.5 text-pn-muted/60">·</span>}
                {cue.label}
              </button>
            ))}
          </div>
        )}
        {!sidebar && !utility && <span className={`ms-auto shrink-0 ${'panes' in item ? '@min-[26rem]:ms-0' : ''}`}>{arrow}</span>}
      </>
    );
  }
  const groups = menuGroups.map(ids => {
    // Prefer the Backup & storage topic over its nested Backup pane.
    const items = ids.map(id => topics.find(topic => topic.id === id) ?? categories.find(c => c.id === id))
      .filter(item => item !== undefined);
    if (!items.length) return null;
    const utility = ids[0] === 'ninja';
    const compactGroup = utility ? 'flex flex-wrap justify-center gap-x-2 text-pn-soft'
      : 'divide-y divide-divider rounded-xl border border-divider bg-surface-1';
    return (
      <div key={ids[0]} data-settings-group={ids[0]} className={sidebar
        ? 'contents before:my-[3px] before:border-t before:border-divider first:before:hidden' : compactGroup}>
        {items.map(item => (
          <div key={item.id} className={sidebar ? 'flex basis-8' : 'relative flex items-center gap-2 px-2.5'}>
            {entry(item, utility)}
          </div>
        ))}
      </div>
    );
  });
  if (!sidebar) return <div className="@container space-y-2">{groups}{footer}</div>;
  return (
    <nav aria-label={t('shell:contextMenu.settings')} className="flex w-max min-w-56 lg:min-w-60 max-w-[min(30%,18rem)] shrink-0 flex-col border-e border-divider px-3 py-2">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pn-scrollbar-none">{groups}</div>
      {footer && <div className="mt-2 border-t border-divider pt-2">{footer}</div>}
    </nav>
  );
}
