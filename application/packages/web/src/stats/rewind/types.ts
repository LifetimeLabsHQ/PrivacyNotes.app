import type { LinkIndex } from '../../connectionsIndex';
import type { LedgerRow } from '../../dayLedger';
import type { LocalNote } from '../../db';
import type { FactorDef, MedicationTemplate, TrackerSettings } from '../../trackerTypes';

export type RewindSource = {
  notes: LocalNote[];
  isNoteLocked: (note: LocalNote) => boolean;
  linkIndex: LinkIndex;
  writingDays?: readonly string[];
  trackerSettings?: TrackerSettings;
  medications?: MedicationTemplate[];
  factors?: FactorDef[];
  notesCreated?: number;
  firstSeenAt?: string | null;
  trackersVisible?: boolean;
  isPro?: boolean;
};

export type PillarKey =
  | 'notes'
  | 'tasks'
  | 'bookmarks'
  | 'journal'
  | 'files'
  | 'visuals'
  | 'calendar'
  | 'contacts'
  | 'vault';

export type PillarSlice = { key: PillarKey; count: number };

export type PulseBar = {
  from: string;
  to: string;
  items: number;
  words: number;
  activeDays: number;
  score: number;
};

export type WeekStack = {
  from: string;
  to: string;
  total: number;
  slices: PillarSlice[];
};

export type LeaderRace = {
  pillars: PillarKey[];
  /** Winning pillar per day/bucket across the window (null when quiet). */
  dailyWinner: (PillarKey | null)[];
  /** Total days/buckets won per pillar, sorted descending. */
  wins: PillarSlice[];
  topPillar: PillarKey;
  topWins: number;
  switches: number;
};

export type SignatureWord = {
  word: string;
  count: number;
  notes: number;
};

export type ToolkitKind = 'clips' | 'drawings' | 'files' | 'code' | 'tables' | 'checklists' | 'notes';

export type ToolkitSlice = {
  kind: ToolkitKind;
  count: number;
  pct: number;
};

export type QuietWindow = {
  fromHour: number;
  toHour: number;
  spanHours: number;
};

export type PunchcardData = {
  /** 7 rows (Mon=0..Sun=6) x 24 hours. */
  grid: number[][];
  maxCell: number;
  /** 0=Mon..6=Sun weekday total activity across items & edits. */
  weekdayTotals: number[];
  bestWeekday: number;
  quietWeekday: number;
  bestHour: number;
};

export type TaskMomentum = {
  done: number;
  total: number;
  pct: number;
  open: { id: string; title: string }[];
  oldestOpen?: { id: string; title: string; daysWaiting: number };
};

export type LapSegment = {
  id: string;
  label: string;
  /** Length in lap units (e.g. 1/7 of a week, or fraction of a 24h dial). */
  laps: number;
  day?: string;
};

export type LapsScene = {
  kind: 'streak' | 'meds' | 'reading';
  totalLaps: number;
  headlineCount: number;
  centerPrimary: string;
  centerSub: string;
  segments: LapSegment[];
};

export type PlacePoint = {
  name: string;
  lat: number;
  lng: number;
  count: number;
  firstDay: string;
};

export type PlacesScene = {
  places: PlacePoint[];
  distanceKm: number;
  totalLocated: number;
};

export type MoodLifter = {
  trackerId: string;
  tag?: string;
  delta: number;
  lag: 0 | 1;
  withN: number;
  withoutN: number;
};

export type TrackerShift = {
  trackerId: string;
  delta: number;
  share: number;
};

export type MoodScene = {
  points: { date: string; mood: number }[];
  avgMood: number | null;
  avgSleepHours: number | null;
  topEmotions: { key: string; count: number }[];
  loggedDays: number;
  bestWeekday?: { day: number; avg: number };
  worstWeekday?: { day: number; avg: number };
  lifter?: MoodLifter;
  shifts: TrackerShift[];
};

export type SankeyNode = {
  id: string;
  label: string;
  total: number;
  color: string;
  pillar?: PillarKey;
};

export type SankeyLink = {
  from: number;
  to: number;
  value: number;
};

export type SankeyScene = {
  kind: 'tags' | 'domains';
  left: SankeyNode[];
  right: SankeyNode[];
  links: SankeyLink[];
  headlineLabel: string;
  headlineCount: number;
  sampleId?: string;
  breakoutTag?: { tag: string; now: number; before: number };
};

export type ComebackScene = {
  id: string;
  title: string;
  day: string;
  daysGap: number;
  links: number;
  sources: { id: string; title: string }[];
  revivedEdit: boolean;
  starredGem: boolean;
};

export type DeepestScene = {
  id: string;
  title: string;
  words: number;
  minutes: number;
  /** Alternating tonal chunks for the serpentine hairpin snake (one block per chunk). */
  chunks: { tone: 0 | 1; words: number; label: string }[];
};

export type CityDay = {
  day: string;
  items: number;
  words: number;
  score: number;
};

export type CityScene = {
  days: CityDay[];
  recordDay: string;
  recordItems: number;
  recordWords: number;
};

export type ArchetypeId =
  | 'finisher'
  | 'collector'
  | 'connector'
  | 'chronicler'
  | 'nightOwl'
  | 'earlyBird'
  | 'deepDiver'
  | 'polymath'
  | 'sprinter'
  | 'builder';

export type RewindSceneId =
  | 'cover'
  | 'pulse'
  | 'shift'
  | 'race'
  | 'book'
  | 'words'
  | 'snake'
  | 'toolkit'
  | 'rhythm'
  | 'tasks'
  | 'laps'
  | 'places'
  | 'mood'
  | 'flow'
  | 'comeback'
  | 'city'
  | 'poster'
  | 'empty';

export type RewindStory = {
  from: string;
  today: string;
  span: number;
  scenes: RewindSceneId[];
  totalItems: number;
  previousItems: number;
  mix: PillarSlice[];
  words: number;
  recordedWords: boolean;
  minutes: number;
  novels: number;
  milestonesReached: number;
  bestDay?: LedgerRow;
  noteCount: number;
  textNotes: number;
  active: number;
  written: boolean;
  longest: number;
  streakStart: string;
  streakEnd: string;
  pulse: PulseBar[];
  pulseBucket: number;
  peakPulse: number;
  weeks: WeekStack[];
  race?: LeaderRace;
  signatureWords: SignatureWord[];
  toolkit: ToolkitSlice[];
  toolkitTotal: number;
  hours: number[];
  peak: number;
  totalEdits: number;
  quietWindow?: QuietWindow;
  punch: PunchcardData;
  tasks?: TaskMomentum;
  laps?: LapsScene;
  places?: PlacesScene;
  mood?: MoodScene;
  flow?: SankeyScene;
  connections: number;
  edges: [number, number][];
  comeback?: ComebackScene;
  deepest?: DeepestScene;
  city?: CityScene;
  archetype: ArchetypeId;
};
