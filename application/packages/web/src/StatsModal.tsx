import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FilmStrip, Heartbeat, PencilSimple, SquaresFour } from './icons';
import type { LocalNote } from './db';
import { computeStats } from './stats';
import { useToday } from './ListGroupHeader';
import { NO_FACTORS, type FactorDef, type MedicationTemplate, type TrackerSettings } from './trackerTypes';
import { StatsPage, type StatsView } from './stats/StatsPage';
import { OverviewTab } from './stats/OverviewTab';
import { WritingTab } from './stats/WritingTab';
import { SettingsTabStrip, settingsTabClass } from './settingsUI';
import { IconButton, Modal } from './ui';
import { usePaneTab } from './settingsPaneTab';
import { useSpaces } from './SpacesContext';

type Props = {
  notes: LocalNote[];
  /** The view's lock predicate: the wellness readers leave out a journal
   *  whose gate is closed, and count it again once the gate opens. */
  isNoteLocked: (n: LocalNote) => boolean;
  medications: MedicationTemplate[];
  isPro: boolean;
  onOpenUpgrade?: () => void;
  onClose: () => void;
  onOpenRewind?: () => void;
  /** Current week's reflection text (from Monday journal entry). */
  weekReflection?: string;
  /** Save reflection to the Monday journal entry. */
  onWeekReflectionChange?: (text: string) => void;
  /** Render inline as a settings pane (no overlay, no own header/footer/escape). */
  embedded?: boolean;
  /** Which page to open on. Defaults to the one page. */
  initialTab?: Tab;
  trackerSettings: TrackerSettings;
  /** The person's own factor names, for the Factors charts and the export. */
  factors?: FactorDef[];
  /** Opens the journal entry of a day picked on a chart; absent in the modal path. */
  onOpenDay?: (date: string) => void;
  /** Opens Settings > Import & Export on its Wellness tab. */
  onOpenWellnessExport?: () => void;
  /** Items created in the app, the honest count behind the notes milestones. */
  notesCreated: number;
  writingDays: readonly string[] | undefined;
  /** When the account was first seen; null on an account older than the stamp. */
  firstSeenAt: string | null;
  /** A tracker page to open on: a door from Journals or the Calendar. */
  initialTracker?: string;
  /** A tracker page's doors back: its days in Journals, and on the Calendar. */
  onShowEntries?: (id: string) => void;
  onShowInCalendar?: (id: string) => void;
  /** Override tracker visibility (defaults to current Space's visibility). */
  trackersVisible?: boolean;
};

/** Where Statistics opens: a tab, or a page of the Trackers tab. */
type Tab = 'overview' | 'wellness' | 'writing' | 'medication' | 'mood';

/**
 * The Statistics pane: one page of days logged, what stands out, every
 * tracker and the writing numbers; a row opens its own page.
 */
export function StatsModal({ notes, isNoteLocked, onClose, onOpenRewind, medications, isPro, onOpenUpgrade, weekReflection, onWeekReflectionChange, embedded = false, initialTab = 'overview', notesCreated, writingDays, firstSeenAt, trackerSettings, factors = NO_FACTORS, onOpenDay, onOpenWellnessExport, initialTracker, onShowEntries, onShowInCalendar, trackersVisible }: Props) {
  const { t } = useTranslation('stats');
  const spaces = useSpaces();
  const showTrackers = trackersVisible ?? spaces.trackersVisible;
  const today = useToday();
  // The lock predicate is a fresh function each render: the memo keys on
  // which notes it shuts. A shut note's words are not counted.
  const gatedKey = notes.filter(isNoteLocked).map((n) => n.id).join(' ');
  const stats = useMemo(() => {
    const gated = new Set(gatedKey.split(' '));
    return computeStats(notes, (n) => gated.has(n.id), writingDays, today);
  }, [notes, gatedKey, writingDays, today]);

  const [rawTab, setTab] = usePaneTab<'overview' | 'wellness' | 'writing'>(
    'stats',
    showTrackers && initialTracker ? 'wellness' : initialTab === 'writing' ? 'writing' : showTrackers && (initialTab === 'wellness' || initialTab === 'medication' || initialTab === 'mood') ? 'wellness' : 'overview',
  );
  const tab = !showTrackers && rawTab === 'wellness' ? 'overview' : rawTab;
  const initialView: StatsView = initialTracker ? { kind: 'tracker', id: initialTracker }
    : initialTab === 'medication' ? { kind: 'medication' }
    : initialTab === 'mood' ? { kind: 'tracker', id: 'mood' }
    : { kind: 'home' };
  // Literal markers: the settings search test reads them from the source.
  const tabs = [
    { id: 'overview' as const, icon: SquaresFour, label: t('tabs.overview'), setting: undefined },
    ...(showTrackers ? [{ id: 'wellness' as const, icon: Heartbeat, label: t('notes:settings.trackersLabel'), setting: undefined }] : []),
    { id: 'writing' as const, icon: PencilSimple, label: t('tabs.writing'), setting: 'stats.writing' },
  ];

  return (
    <Modal
      embedded={embedded}
      embeddedClassName="flex-1 min-h-0 overflow-hidden flex flex-col text-pn"
      onClose={onClose}
      title={t('notes:settings.statsLabel')}
      header="bar"
      className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col"
    >
      <div className="shrink-0 flex items-end justify-between gap-2 border-b border-divider px-4 sm:px-6 pt-2">
        <SettingsTabStrip className="min-w-0 flex-1 border-b-0">
          {tabs.map(({ id, icon: Icon, label, setting }) => (
            <button key={id} type="button" data-setting={setting} aria-pressed={tab === id} className={settingsTabClass(tab === id)} onClick={() => setTab(id)}>
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </SettingsTabStrip>
        {onOpenRewind && (
          <div className="shrink-0 pb-1.5">
            <IconButton data-setting="stats.rewind" label={t('rewind.title')} onClick={onOpenRewind}>
              <FilmStrip />
            </IconButton>
          </div>
        )}
      </div>
      {/* Keyed on the tab, so a tab opens at its top. */}
      <div key={tab} className="@container/stats flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tab === 'overview' && (
          <OverviewTab
            notes={notes}
            stats={stats}
            isNoteLocked={isNoteLocked}
            trackerSettings={trackerSettings}
            factors={factors}
            medications={medications}
            notesCreated={notesCreated}
            firstSeenAt={firstSeenAt}
            trackersVisible={showTrackers}
            onOpenTrackers={() => setTab('wellness')}
          />
        )}
        {showTrackers && tab === 'wellness' && (
          <StatsPage
            notes={notes}
            isNoteLocked={isNoteLocked}
            trackerSettings={trackerSettings}
            factors={factors}
            medications={medications}
            isPro={isPro}
            onOpenUpgrade={onOpenUpgrade}
            weekReflection={weekReflection}
            onWeekReflectionChange={onWeekReflectionChange}
            onOpenDay={onOpenDay}
            onOpenExport={onOpenWellnessExport}
            initialView={initialView}
            onShowEntries={onShowEntries}
            onShowInCalendar={onShowInCalendar}
          />
        )}
        {tab === 'writing' && <WritingTab notes={notes} stats={stats} isNoteLocked={isNoteLocked} notesCreated={notesCreated} firstSeenAt={firstSeenAt} />}
      </div>
    </Modal>
  );
}
