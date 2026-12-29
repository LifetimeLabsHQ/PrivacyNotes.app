import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  ArrowsLeftRight,
  CalendarBlank,
  CheckSquare,
  CaretDoubleRight,
  Compass,
  Keyboard,
  Sparkle,
  Terminal,
} from './icons';
import { NinjaIcon } from './NinjaIcon';
import { activeLocale } from './i18n';
import { formatDay, toLocalIso } from './intlFormat';
import { hhmm } from './localDate';
import { helpPath } from './localeRoutes';
import { NINJA_DOORS } from './ninjaFeatures';
import { openNinjaHelpArticle } from './ninjaHelpOpener';
import { openExternal } from './openExternal';
import { parseQuickAdd, plainWordsHint, replaceShorthandWithPlain, type QuickAdd } from './quickAdd';
import { quickAddContext } from './quickAddContext';
import { useAuth } from './auth';
import { proUnlocked } from './demo';
import { parseTaskInput } from './quickTaskLine';
import { formatTaskReading } from './taskReminderText';
import { foldForMatch } from './textMatch';
import { loadLocalSettings } from './userSettings';
import { describeSchedule, defaultAllDayAlertAt } from './scheduleText';
import { DESKTOP_APP, KEY_OS, keyText } from './shortcutMatch';
import { isTouchOnly } from './touchOnly';
import { useIsTouchDevice } from './useIsMobile';
import { timeLabel } from './JournalCalendar';
import { siteHref } from './siteLinks';
import {
  appendLines,
  asWebAddress,
  dayOfQuery,
  readSwitcherQuery,
  spanOfQuery,
  splitAppend,
} from './switcherQuery';
import { taskPriorityLabel } from './taskPrioritySyntax';
import { PALETTE_COMMANDS, PALETTE_ICONS } from './useKeyboardShortcuts';
import {
  NINJA_ACTION_KEYS,
  NINJA_APPEND_EXAMPLES,
  NINJA_APP_FILTERS,
  NINJA_APP_SYNTAX,
  NINJA_DATE_GROUPS,
  NINJA_DEMO_PRESETS,
  NINJA_EVENT_ALERT_TOKENS,
  NINJA_EVENT_JUMP_EXAMPLES,
  NINJA_EVENTS_DEMO_PRESETS,
  NINJA_MODES,
  NINJA_PALETTE_DESKTOP_ONLY,
  NINJA_PALETTE_SKIP,
  type NinjaAppFilter,
  type NinjaDemoPreset,
  type NinjaTokenGroup,
} from './ninjaGuideData';
import { useSpaces } from './SpacesContext';
import type { SpaceId } from './spaces';
import {
  Badge,
  Button,
  Kbd,
  ProMark,
  RowTitle,
  SETTINGS_EYEBROW,
  SETTINGS_GROUP,
  SETTINGS_HELP,
  settingsChipClass,
  SettingsTabStrip,
  settingsTabClass,
} from './ui';
import type { TFunction } from 'i18next';
import { usePaneTab } from './settingsPaneTab';
import { NO_TEXT_ASSIST } from './formFields';

type NinjaTab = 'overview' | 'tasks' | 'events';

export function NinjaPane({ initialTab, sharedSpaceOnly = false }: { initialTab?: string; sharedSpaceOnly?: boolean }) {
  const { t } = useTranslation(['settings', 'common', 'stats']);
  const [tab, setTab] = usePaneTab<NinjaTab>('ninja', initialTab === 'tasks' || initialTab === 'events' ? initialTab : 'overview');
  const tabs = [
    { id: 'overview', label: t('stats:tabs.overview'), icon: <Compass aria-hidden="true" /> },
    { id: 'tasks', label: t('settings:ninjaGuide.tasksTab'), icon: <CheckSquare aria-hidden="true" /> },
    { id: 'events', label: t('settings:ninjaGuide.eventsTab'), icon: <CalendarBlank aria-hidden="true" /> },
  ] as const;
  return (
    <div className="flex-1 min-h-0 flex flex-col text-pn">
      <SettingsTabStrip role="tablist" aria-label={t('common:quickSwitcher.jumpTo')} className="shrink-0 px-4 sm:px-6">
        {tabs.map(({ id, label, icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(id)} className={settingsTabClass(tab === id)}>
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </SettingsTabStrip>
      {/* Keep the existing search IDs so translated keywords still find each guide. */}
      <div key={tab} className="flex-1 overflow-y-auto px-4 sm:px-6 text-body">
        {tab === 'tasks' ? (
          <NinjaGuideTab setting="tasks.ninja" sharedSpaceOnly={sharedSpaceOnly} onOpenAllActions={() => setTab('overview')} />
        ) : tab === 'events' ? (
          <NinjaEventsTab setting="date.ninja" sharedSpaceOnly={sharedSpaceOnly} onOpenQuickTasks={() => setTab('tasks')} onOpenAllActions={() => setTab('overview')} />
        ) : (
          <div data-setting="hotkeys.ninja">
            <NinjaActionsTab sharedSpaceOnly={sharedSpaceOnly} onOpenQuickAdd={() => setTab('tasks')} onOpenQuickEvents={() => setTab('events')} />
          </div>
        )}
      </div>
    </div>
  );
}

type LiveChip = {
  tone: 'info' | 'danger' | 'success' | 'warning' | 'neutral';
  text: string;
};

const CODE_CHIP =
  'inline-flex items-center gap-1 rounded-md border border-divider bg-surface-2 px-1.5 py-0.5 font-mono text-small text-pn';
const INLINE_CODE =
  'rounded bg-surface-2 px-1 py-0.5 font-mono text-small text-pn border border-divider/60';

function priorityTone(p: 1 | 2 | 3): LiveChip['tone'] {
  return p === 1 ? 'danger' : p === 2 ? 'warning' : 'info';
}

function priorityChipText(p: 1 | 2 | 3, t: TFunction): string {
  return `${taskPriorityLabel(p)} · ${t(`shell:taskPriority.level.${p}`)}`;
}

function scheduleSummary(parsed: QuickAdd, t: TFunction): string | null {
  if (!parsed.day && !parsed.time && !parsed.repeat && !parsed.end) return null;
  if (parsed.repeat) {
    // describeSchedule reads repeat keys from the `shell` namespace and
    // already formats the day, time, and repeat rule in one line.
    const tShell = ((key: string, opts?: Record<string, unknown>) =>
      t(key, { ns: 'shell', ...opts })) as unknown as TFunction;
    const desc = describeSchedule(
      {
        day: parsed.day ?? toLocalIso(new Date()),
        end: parsed.end,
        time: parsed.time,
        timeEnd: parsed.timeEnd,
        repeat: parsed.repeat,
        alerts: [],
      },
      tShell,
    );
    if (desc) return desc;
  }
  const parts: string[] = [];
  if (parsed.day) {
    parts.push(
      parsed.end
        ? `${formatDay(parsed.day, 'dayMonth')} - ${formatDay(parsed.end, 'dayMonth')}`
        : formatDay(parsed.day, 'dayMonth'),
    );
  }
  if (parsed.time) {
    const day = parsed.day ?? toLocalIso(new Date());
    const startLabel = timeLabel(day, parsed.time);
    parts.push(parsed.timeEnd ? `${startLabel} - ${timeLabel(day, parsed.timeEnd)}` : startLabel);
  }
  return parts.join(' · ') || null;
}

function openNinjaHelp(slug: string) {
  if (!openNinjaHelpArticle(slug)) {
    void openExternal(siteHref(`${helpPath(activeLocale())}/${slug}`));
  }
}

type LiveEvaluation = {
  title: string;
  additional?: string[];
  chips: LiveChip[];
  whisper: string | null;
  applyPlain: (() => string) | null;
};

function evaluateNinjaDraft(draft: string, t: TFunction, paid: boolean, spaces?: readonly { id: SpaceId; name: string }[]): LiveEvaluation | null {
  const trimmed = draft.trim();
  if (!trimmed) return null;
  const now = new Date();
  const today = toLocalIso(now);
  const { words, engine } = quickAddContext();
  const q = readSwitcherQuery(trimmed, true, words.add);
  const ctx = { words, engine, today, now: hhmm(now), folders: [{ id: 'travel', name: 'Travel' }], spaces };
  function tasks(lines: string[], target?: string): LiveEvaluation {
    const defaultAlertTime = defaultAllDayAlertAt(loadLocalSettings().calendar);
    const readings = lines.map(line => parseTaskInput(line, { ...ctx, defaultAlertTime }, paid, target == null ? 'ninja' : 'item'));
    const [title, ...additional] = readings.map(read => formatTaskReading(read, t));
    const single = readings.length === 1 && readings[0];
    return {
      title: title ?? '',
      additional,
      chips: [{ tone: 'success', text: target ?? t('shell:standalone.inbox') }],
      whisper: single ? plainWordsHint(single.parsed) : null,
      applyPlain: single ? () => replaceShorthandWithPlain(trimmed, single.parsed) : null,
    };
  }

  // 1. `text >> list` capture
  const append = splitAppend(q.mode === 'create' ? q.text : trimmed);
  if (append) return tasks(appendLines(append.text, true), append.target);

  // 2. `+` / `add ` quick add
  if (q.mode === 'create' && q.text) {
    const parsed = parseQuickAdd(q.text, ctx);
    if (words.task.includes(foldForMatch(q.text))) return tasks(['']);
    if (parsed.type === 'task') return tasks([q.text]);
    const chips: LiveChip[] = [];
    const when = scheduleSummary(parsed, t);
    if (when) chips.push({ tone: 'info', text: when });
    if (parsed.alerts.length > 0) {
      chips.push({ tone: 'warning', text: t('settings:ninjaGuide.liveAlert', { count: parsed.alerts.length }) });
    }
    if (parsed.priority) {
      chips.push({ tone: priorityTone(parsed.priority), text: priorityChipText(parsed.priority, t) });
    }
    for (const tag of parsed.tags) chips.push({ tone: 'neutral', text: `#${tag}` });
    if (parsed.folderId) chips.push({ tone: 'success', text: '/Travel' });
    if (parsed.space) chips.push({ tone: 'neutral', text: `@${spaces?.find((s) => s.id === parsed.space)?.name ?? parsed.space}` });
    if (parsed.type) chips.push({ tone: 'neutral', text: parsed.type });
    return {
      title: parsed.title.trim() || q.text,
      chips,
      whisper: plainWordsHint(parsed),
      applyPlain: () => replaceShorthandWithPlain(trimmed, parsed),
    };
  }

  // 3. `>` commands, `#` tags, `/` folders
  if (q.mode === 'commands') {
    return {
      title: q.text || t('settings:ninjaGuide.modes.commandsTitle'),
      chips: [{ tone: 'info', text: t('settings:ninjaGuide.liveCommand') }],
      whisper: null,
      applyPlain: null,
    };
  }
  if (q.mode === 'tags') {
    return {
      title: `#${q.text}`,
      chips: [{ tone: 'neutral', text: t('settings:ninjaGuide.modes.tagsTitle') }],
      whisper: null,
      applyPlain: null,
    };
  }
  if (q.mode === 'folders') {
    return {
      title: `/${q.text}`,
      chips: [{ tone: 'success', text: t('settings:ninjaGuide.modes.foldersTitle') }],
      whisper: null,
      applyPlain: null,
    };
  }

  // 4. Bare date, day span, or web link
  const jumpParsed = parseQuickAdd(trimmed, { words, engine, today, now: hhmm(now) });
  const span = spanOfQuery(jumpParsed);
  if (span) {
    return {
      title: `${formatDay(span.from, 'dayMonth')} - ${formatDay(span.to, 'dayMonth')}`,
      chips: [{ tone: 'info', text: t('shell:calendar.count.tool') }],
      whisper: null,
      applyPlain: null,
    };
  }
  const day = dayOfQuery(jumpParsed, today);
  if (day) {
    return {
      title: formatDay(day, 'weekdayDate'),
      chips: [{ tone: 'info', text: t('settings:ninjaGuide.liveCalendar') }],
      whisper: null,
      applyPlain: null,
    };
  }
  const url = asWebAddress(trimmed);
  if (url) {
    return {
      title: url,
      chips: [{ tone: 'success', text: t('settings:ninjaGuide.modes.linkTitle') }],
      whisper: null,
      applyPlain: null,
    };
  }

  // 5. Fallback: plain task / note search or inline quick-task line
  const taskParsed = parseQuickAdd(trimmed, { words, engine, today, now: hhmm(now), as: 'event' });
  const chips: LiveChip[] = [];
  const when = scheduleSummary(taskParsed, t);
  if (when) chips.push({ tone: 'info', text: when });
  if (taskParsed.priority) chips.push({ tone: priorityTone(taskParsed.priority), text: priorityChipText(taskParsed.priority, t) });
  return {
    title: chips.length > 0 ? taskParsed.title.trim() || trimmed : trimmed,
    chips: chips.length > 0 ? chips : [{ tone: 'neutral', text: t('settings:ninjaGuide.liveSearch') }],
    whisper: chips.length > 0 ? plainWordsHint(taskParsed) : null,
    applyPlain: chips.length > 0 ? () => replaceShorthandWithPlain(trimmed, taskParsed) : null,
  };
}

/** Shared live playground card used by Quick tasks and Quick events. */
function NinjaPlaygroundCard<Id extends string>({
  cardRef,
  title,
  desc,
  presets,
  draft,
  setDraft,
  sharedSpaceOnly = false,
  t,
}: {
  cardRef: RefObject<HTMLElement | null>;
  title: string;
  desc: string;
  presets: readonly NinjaDemoPreset<Id>[];
  draft: string;
  setDraft: (next: string) => void;
  sharedSpaceOnly?: boolean;
  t: TFunction;
}) {
  const isMac = KEY_OS === 'mac';
  const modKey = isMac ? '⌘' : 'Ctrl';
  const isTouch = useIsTouchDevice();
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // The reader's own spaces, so "@Recipes" reads here as it does in Ninja.
  const { spacesOn, liveSpaces } = useSpaces();
  const { auth } = useAuth();
  const paid = proUnlocked(auth.status === 'authenticated' && auth.isPro);
  const live = useMemo(
    () => evaluateNinjaDraft(draft, t, paid, !sharedSpaceOnly && spacesOn ? liveSpaces : undefined),
    [draft, t, paid, sharedSpaceOnly, spacesOn, liveSpaces],
  );
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;
  }, [draft]);
  return (
    <section ref={cardRef} className="rounded-lg border border-divider bg-surface-1 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <NinjaIcon size={22} tone="real" className="shrink-0" />
          <p className="text-body font-semibold text-pn">{title}</p>
        </div>
        {!isTouch && (
          <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
            <Kbd>{`${modKey}${isMac ? 'K' : '+K'}`}</Kbd>
            <Kbd>Q</Kbd>
          </div>
        )}
      </div>
      <p className={SETTINGS_HELP}>{desc}</p>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('settings:ninjaGuide.tryExamples')}>
        {presets.map((preset) => {
          const active = draft.trim() === preset.sample;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => setDraft(preset.sample)}
              className={settingsChipClass(active)}
            >
              {t(preset.labelKey)}
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-divider bg-surface-2 px-3 py-2.5 space-y-2">
        <label className="flex items-start gap-2 text-body" dir="ltr">
          <span className="font-mono text-body font-semibold text-accent select-none leading-snug" aria-hidden="true">&gt;</span>
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/\n/g, ''))}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            aria-label={t('settings:ninjaGuide.tryInputLabel')}
            placeholder={presets[0]!.sample}
            {...NO_TEXT_ASSIST}
            className="flex-1 min-w-0 resize-none overflow-hidden bg-transparent font-mono text-small leading-snug text-pn placeholder:text-pn-muted focus:outline-none"
          />
        </label>
        {live && (
          <div data-ninja-reads-as="" className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-divider pt-2">
            <span className={`${SETTINGS_EYEBROW} me-0.5`}>
              {t('settings:ninjaGuide.readsAs')}
            </span>
            <div className="min-w-0 text-small font-semibold text-pn [overflow-wrap:anywhere]">
              <div dir="auto">{live.title}</div>
              {live.additional?.map((line, index) => <div dir="auto" key={index}>{line}</div>)}
            </div>
            {live.chips.map((chip, idx) => (
              <Badge key={idx} tone={chip.tone}>{chip.text}</Badge>
            ))}
          </div>
        )}
        {live?.whisper && live.applyPlain && (
          <div className="flex flex-wrap items-center gap-1.5 text-meta text-pn-muted">
            <span>{t('settings:ninjaGuide.noSymbolsNeeded')}</span>
            <button
              type="button"
              onClick={() => setDraft(live.applyPlain!())}
              className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-meta text-accent-strong hover:bg-accent/15 transition"
              dir="ltr"
            >
              {live.whisper}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

const EVENT_DATE_GROUPS: readonly Omit<NinjaTokenGroup, 'id'>[] = [
  ...NINJA_DATE_GROUPS.filter((g) => g.id !== 'filing'),
  { labelKey: 'settings:ninjaGuide.events.alertsTitle', tokens: NINJA_EVENT_ALERT_TOKENS, wide: true },
];

function NinjaDateTokens({ groups, pickSample, t }: {
  groups: readonly Omit<NinjaTokenGroup, 'id'>[];
  pickSample: (sample: string) => void;
  t: TFunction;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RowTitle icon={CalendarBlank}>{t('settings:ninjaGuide.dates.title')}</RowTitle>
        <span className="inline-flex items-center gap-1.5 text-meta text-pn-muted">
          <span>{t('settings:calendar.groupReminders')}</span>
          <ProMark />
        </span>
      </div>
      <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.dates.desc')}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {groups.map((group) => (
          <div
            key={group.labelKey}
            className={`rounded-lg border border-divider bg-surface-1 p-3 space-y-2${group.wide ? ' sm:col-span-2' : ''}`}
          >
            <div className={SETTINGS_EYEBROW}>{t(group.labelKey)}</div>
            <div className="flex flex-wrap gap-1.5" dir="ltr">
              {group.tokens.map((tok) => (
                <button
                  key={tok.code}
                  type="button"
                  onClick={() => pickSample(`+${tok.probe}`)}
                  className={`${CODE_CHIP} hover:border-accent/50 transition`}
                >
                  <span>{tok.code}</span>
                  {tok.hintKey && (
                    <span className="font-sans text-meta text-pn-muted">
                      {t(tok.hintKey)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function NinjaGuideFooter({ note, onTasks, onEvents, onActions, spaced }: {
  note: string;
  onTasks?: () => void;
  onEvents?: () => void;
  onActions?: () => void;
  spaced?: boolean;
}) {
  const { t } = useTranslation('settings');
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-divider bg-surface-1 px-3 py-2.5${spaced ? ' mt-3' : ''}`}>
      <p className="text-meta text-pn-soft">{note}</p>
      <div className="flex flex-wrap gap-2">
        {onTasks && (
          <Button icon={<ArrowRight aria-hidden="true" />} onClick={onTasks}>
            {t('settings:ninjaGuide.tasksTab')}
          </Button>
        )}
        {onEvents && (
          <Button icon={<ArrowRight aria-hidden="true" />} onClick={onEvents}>
            {t('settings:ninjaGuide.eventsTab')}
          </Button>
        )}
        {onActions && (
          <Button icon={<ArrowRight aria-hidden="true" />} onClick={onActions}>
            {t('settings:ninjaGuide.actions.allActionsBtn')}
          </Button>
        )}
        <Button icon={<NinjaIcon size={16} tone="real" />} onClick={() => openNinjaHelp('ninja-short-syntax')}>
          {t('settings:ninjaGuide.apps.helpBtn')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Settings > Ninja > Quick tasks: interactive quick-add playground, `>>` list
 * capture, natural-language dates/times/repeats/filing, and other apps'
 * shorthand syntax. Runs the real `parseQuickAdd` / `readSwitcherQuery` /
 * `splitAppend` / `dayOfQuery` parsers live so it can never drift.
 */
function NinjaGuideTab({
  setting,
  sharedSpaceOnly = false,
  onOpenAllActions,
}: {
  setting?: string;
  sharedSpaceOnly?: boolean;
  onOpenAllActions?: () => void;
}) {
  const { t } = useTranslation(['settings', 'common', 'shell', 'notes', 'quickAdd', 'calendar', 'importExport', 'stats']);
  const isTouch = useIsTouchDevice();
  const [draft, setDraft] = useState<string>(NINJA_DEMO_PRESETS[0]!.sample);
  const [appFilter, setAppFilter] = useState<NinjaAppFilter>('all');
  const playgroundRef = useRef<HTMLElement>(null);

  const pickSample = (sample: string) => {
    setDraft(sample);
    playgroundRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const visibleApps = appFilter === 'all'
    ? NINJA_APP_SYNTAX
    : NINJA_APP_SYNTAX.filter((c) => c.filter === appFilter);

  return (
    <div {...(setting ? { 'data-setting': setting } : {})} className="space-y-5 py-4 text-pn">
      {/* 1. Interactive live Quick-tasks playground */}
      <NinjaPlaygroundCard
        cardRef={playgroundRef}
        title={t('settings:ninjaGuide.heroTitle')}
        desc={t(isTouch ? 'settings:ninjaGuide.heroDescTouch' : 'settings:ninjaGuide.heroDesc')}
        presets={NINJA_DEMO_PRESETS}
        draft={draft}
        setDraft={setDraft}
        sharedSpaceOnly={sharedSpaceOnly}
        t={t}
      />

      {/* 2. Add to a list (>>) */}
      <section className="space-y-2.5 border-t border-divider pt-4">
        <div className="flex items-center justify-between gap-2">
          <RowTitle icon={CaretDoubleRight}>{t('settings:ninjaGuide.append.title')}</RowTitle>
          <span className={CODE_CHIP} dir="ltr">&gt;&gt;</span>
        </div>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.append.tasks')}</p>
        <div className={SETTINGS_GROUP}>
          {NINJA_APPEND_EXAMPLES.map((ex) => (
            <button
              key={ex.input}
              type="button"
              onClick={() => pickSample(ex.input)}
              className="w-full grid grid-cols-1 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-center gap-2 px-3 py-2.5 text-start hover:bg-surface-1 transition"
            >
              <span className="min-w-0" dir="ltr">
                <span className={`${INLINE_CODE} break-words`}>{ex.input}</span>
              </span>
              <span className="text-small text-pn-soft">{t(ex.descKey === 'settings:ninjaGuide.append.ex2'
                ? 'settings:ninjaGuide.append.timed' : ex.descKey)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-2.5 border-t border-divider pt-4">
        <NinjaDateTokens groups={NINJA_DATE_GROUPS} pickSample={pickSample} t={t} />
      </section>

      {/* 4. Shortcuts from other apps */}
      <section className="space-y-2.5 border-t border-divider pt-4">
        <RowTitle icon={ArrowsLeftRight}>{t('settings:ninjaGuide.apps.title')}</RowTitle>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.apps.desc')}</p>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('settings:ninjaGuide.apps.filterLabel')}>
          {NINJA_APP_FILTERS.map((f) => {
            const label = f.id === 'all'
              ? t('shell:filesList.filterAll')
              : f.id === 'more'
                ? t('settings:ninjaGuide.apps.more')
                : f.label!;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={appFilter === f.id}
                onClick={() => setAppFilter(f.id)}
                className={settingsChipClass(appFilter === f.id)}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {visibleApps.map((card) => (
            <div key={card.id} className="rounded-lg border border-divider bg-surface-1 p-3 space-y-2">
              <div className="text-small font-semibold text-pn">{card.app}</div>
              <div className="flex flex-wrap gap-1.5" dir="ltr">
                {card.tokens.map((tok) => (
                  <button
                    key={tok.code}
                    type="button"
                    onClick={() => pickSample(`+${tok.probe}`)}
                    className={`${CODE_CHIP} hover:border-accent/50 transition`}
                  >
                    {tok.code}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <NinjaGuideFooter note={t('settings:ninjaGuide.apps.safeNote')} onActions={onOpenAllActions} />
      </section>
    </div>
  );
}

/**
 * Settings > Ninja > Quick events: interactive event & calendar playground,
 * day jumps / day-span counts, dates/times/ranges/repeats, and timed reminders.
 */
function NinjaEventsTab({
  setting,
  sharedSpaceOnly = false,
  onOpenQuickTasks,
  onOpenAllActions,
}: {
  setting?: string;
  sharedSpaceOnly?: boolean;
  onOpenQuickTasks?: () => void;
  onOpenAllActions?: () => void;
}) {
  const { t } = useTranslation(['settings', 'common', 'shell', 'notes', 'quickAdd', 'calendar', 'importExport', 'stats']);
  const isTouch = useIsTouchDevice();
  const [draft, setDraft] = useState<string>(NINJA_EVENTS_DEMO_PRESETS[0]!.sample);
  const playgroundRef = useRef<HTMLElement>(null);

  const pickSample = (sample: string) => {
    setDraft(sample);
    playgroundRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <div {...(setting ? { 'data-setting': setting } : {})} className="space-y-5 py-4 text-pn">
      {/* 1. Interactive live Quick-events playground */}
      <NinjaPlaygroundCard
        cardRef={playgroundRef}
        title={t('settings:ninjaGuide.events.heroTitle')}
        desc={t(isTouch ? 'settings:ninjaGuide.events.heroDescTouch' : 'settings:ninjaGuide.events.heroDesc')}
        presets={NINJA_EVENTS_DEMO_PRESETS}
        draft={draft}
        setDraft={setDraft}
        sharedSpaceOnly={sharedSpaceOnly}
        t={t}
      />

      {/* 2. Jump to a day & count days */}
      <section className="space-y-2.5 border-t border-divider pt-4">
        <RowTitle icon={Compass}>{t('settings:ninjaGuide.events.jumpTitle')}</RowTitle>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.events.jumpDesc')}</p>
        <div className={SETTINGS_GROUP}>
          {NINJA_EVENT_JUMP_EXAMPLES.map((ex) => (
            <button
              key={ex.input}
              type="button"
              onClick={() => pickSample(ex.input)}
              className="w-full grid grid-cols-1 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-center gap-2 px-3 py-2.5 text-start hover:bg-surface-1 transition"
            >
              <span className="min-w-0" dir="ltr">
                <span className={`${INLINE_CODE} break-words`}>{ex.input}</span>
              </span>
              <span className="text-small text-pn-soft">{t(ex.descKey)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-2.5 border-t border-divider pt-4">
        <NinjaDateTokens groups={EVENT_DATE_GROUPS} pickSample={pickSample} t={t} />
        <NinjaGuideFooter note={t('settings:ninjaGuide.events.moreNote')} onTasks={onOpenQuickTasks} onActions={onOpenAllActions} />
      </section>
    </div>
  );
}

/**
 * Settings > Ninja > Overview: reference of every action, shortcut, input mode,
 * feature door (`NINJA_DOORS`), and palette command (`PALETTE_COMMANDS`).
 * Driven from the live registries, so a changed Ninja action updates this tab.
 */
function NinjaActionsTab({
  sharedSpaceOnly = false,
  onOpenQuickAdd,
  onOpenQuickEvents,
}: {
  sharedSpaceOnly?: boolean;
  onOpenQuickAdd?: () => void;
  onOpenQuickEvents?: () => void;
}) {
  const { t } = useTranslation(['settings', 'common', 'shell', 'notes']);
  const isMac = KEY_OS === 'mac';
  const touchOnly = isTouchOnly();
  const { spacesOn } = useSpaces();

  const keyRows = useMemo(
    () => NINJA_ACTION_KEYS.filter((row) => !row.desktopOnly || DESKTOP_APP),
    [],
  );
  const featureDoors = useMemo(
    () => NINJA_DOORS.filter((d) => d.group === 'features'),
    [],
  );
  const commandItems = useMemo(() => {
    const palette = PALETTE_COMMANDS
      .filter((id) => !NINJA_PALETTE_SKIP.has(id) && (DESKTOP_APP || !NINJA_PALETTE_DESKTOP_ONLY.has(id)))
      .map((id) => ({
        id: `palette:${id}`,
        icon: PALETTE_ICONS[id],
        label: t(`common:palette.commands.${id}`),
        keys: id === 'clearFilters' ? '' : keyText(id),
      }));
    const doors = NINJA_DOORS
      .filter((d) => d.group === 'commands')
      .map((d) => ({
        id: d.id,
        icon: d.icon,
        label: t(d.label),
        keys: '',
      }));
    return [...palette, ...doors];
  }, [t]);

  return (
    <div className="space-y-6 py-4 text-pn">
      {/* 1. Overview header */}
      <section className="rounded-lg border border-divider bg-surface-1 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <NinjaIcon size={22} tone="real" className="shrink-0" />
            <p className="text-body font-semibold text-pn">{t('settings:ninjaGuide.actions.heroTitle')}</p>
          </div>
          {!touchOnly && (
            <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
              <Kbd>{keyText('quickSwitcher') || (isMac ? '⌘K' : 'Ctrl+K')}</Kbd>
              <Kbd>Q</Kbd>
              <Kbd>&gt;</Kbd>
            </div>
          )}
        </div>
        <p className={SETTINGS_HELP}>{t(touchOnly ? 'settings:ninjaGuide.actions.heroDescTouch' : 'settings:ninjaGuide.actions.heroDesc')}</p>
      </section>

      {/* 2. Keys inside Ninja */}
      {!touchOnly && (
        <section className="space-y-2.5">
          <RowTitle icon={Keyboard}>{t('settings:ninjaGuide.actions.keysTitle')}</RowTitle>
          <div className="@container">
            <div className="@2xl:columns-2 @2xl:gap-8">
              <div className="divide-y divide-divider">
                {keyRows.map((row) => {
                  const combos = row.id === 'preview' && document.dir === 'rtl' ? [['←']] : isMac ? row.mac : row.other;
                  return (
                    <div key={row.id} className="break-inside-avoid flex items-center justify-between py-1.5 gap-4">
                      <span className="text-pn-soft text-small">{t(row.labelKey)}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap" dir="ltr">
                        {combos.map((caps, ci) => (
                          <span key={ci} className="inline-flex items-center gap-1">
                            {ci > 0 && <span className="text-meta text-pn-muted">/</span>}
                            <span className="inline-flex gap-0.5">
                              {caps.map((cap, ki) => <Kbd key={ki}>{cap}</Kbd>)}
                            </span>
                          </span>
                        ))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 3. What you can type (all Ninja modes & smart queries) */}
      <section className={`space-y-2.5${touchOnly ? '' : ' border-t border-divider pt-4'}`}>
        <RowTitle icon={Compass}>{t('shell:quickAdd.syntax.group')}</RowTitle>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.actions.modesDesc')}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {NINJA_MODES.filter((m) => m.mode !== 'spaces' || (!sharedSpaceOnly && spacesOn)).map((m) => (
            <div
              key={m.id}
              className={`rounded-lg border border-divider bg-surface-1 px-3 py-2.5 flex items-start gap-2.5${m.id === 'search' ? ' sm:col-span-2' : ''}`}
            >
              <span className={`${CODE_CHIP} shrink-0 mt-0.5 font-semibold text-accent-strong`} dir="ltr">
                {m.trigger}
              </span>
              <span className="min-w-0">
                <span className="block text-small font-semibold text-pn">{t(m.titleKey)}</span>
                <span className="block text-meta text-pn-soft mt-0.5">{t(m.descKey)}</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Features Ninja opens (`>`, live from NINJA_DOORS) */}
      <section className="space-y-2.5 border-t border-divider pt-4">
        <RowTitle icon={Sparkle}>{t('settings:ninjaGuide.actions.featuresTitle')}</RowTitle>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.actions.featuresDesc')}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {featureDoors.map((door) => {
            const Glyph = door.icon;
            return (
              <div
                key={door.id}
                className="rounded-lg border border-divider bg-surface-1 px-3 py-2.5 flex items-start gap-2.5"
              >
                <Glyph size={16} className="shrink-0 mt-0.5 text-accent" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-small font-semibold text-pn">
                    <span>{t(door.label)}</span>
                    {door.pro && <ProMark />}
                  </div>
                  {door.detail && (
                    <p className="text-meta text-pn-soft mt-0.5">{t(door.detail)}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Commands & actions (`>`, live from PALETTE_COMMANDS + NINJA_DOORS) */}
      <section className="space-y-2.5 border-t border-divider pt-4">
        <RowTitle icon={Terminal}>{t('settings:ninjaGuide.actions.commandsTitle')}</RowTitle>
        <p className={SETTINGS_HELP}>{t('settings:ninjaGuide.actions.commandsDesc')}</p>
        <div className="@container">
          <div className="@2xl:columns-2 @2xl:gap-8">
            <div className="divide-y divide-divider">
              {commandItems.map((cmd) => {
                const Glyph = cmd.icon;
                return (
                  <div key={cmd.id} className="break-inside-avoid flex items-center justify-between py-1.5 gap-3">
                    <span className="inline-flex items-center gap-2 min-w-0 text-small text-pn-soft">
                      <Glyph size={15} className="shrink-0 text-accent" aria-hidden="true" />
                      <span className="truncate">{cmd.label}</span>
                    </span>
                    {!touchOnly && cmd.keys && (
                      <span className="shrink-0" dir="ltr">
                        <Kbd>{cmd.keys}</Kbd>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <NinjaGuideFooter note={t('settings:ninjaGuide.actions.moreNote')} onTasks={onOpenQuickAdd} onEvents={onOpenQuickEvents} spaced />
      </section>
    </div>
  );
}
