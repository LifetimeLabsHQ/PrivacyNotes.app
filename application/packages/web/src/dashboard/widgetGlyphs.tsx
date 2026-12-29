/** The glyph of each Home widget: its card head, the catalog row, the menus. */
import {
  CalendarCheck, CalendarDots, Cake, ChartLineUp, CheckCircle, CheckFat, ClockCounterClockwise, FilmStrip, Fire, Flag, Folder, Graph, GridFour, HardDrives, Hash, Heartbeat, Hourglass, HourglassMedium, ShieldCheck,
  Lightning, ListBullets, ListMagnifyingGlass, MapPin, NotePencil, PenNib, Pill, Pulse, PushPin, Smiley, Sparkle, SquaresFour, Tag, PILLAR_GLYPHS, type Icon,
} from '../icons';
import type { LayoutId, WidgetGroup, WidgetKind } from './dashboardLayout';

export const WIDGET_GLYPH: Record<WidgetKind, Icon> = {
  checkIn: Smiley,
  medication: Pill,
  quickCapture: Lightning,
  calendar: CalendarDots,
  upcoming: CalendarCheck,
  today: PenNib,
  tasks: CheckFat,
  countdown: Hourglass,
  countdowns: HourglassMedium,
  recent: ClockCounterClockwise,
  pinned: PushPin,
  note: NotePencil,
  tag: Tag,
  folder: Folder,
  types: ListBullets,
  smartView: ListMagnifyingGlass,
  onThisDay: ClockCounterClockwise,
  graph: Graph,
  places: MapPin,
  rewind: FilmStrip,
  week: ChartLineUp,
  streak: Fire,
  checkInStreak: CheckCircle,
  rhythm: SquaresFour,
  yearPixels: GridFour,
  patterns: Sparkle,
  milestone: Flag,
  tracker: Pulse,
  counter: Hash,
  weekRecap: CalendarCheck,
  files: PILLAR_GLYPHS.files,
  bookmarks: PILLAR_GLYPHS.bookmarks,
  birthdays: Cake,
  storage: HardDrives,
  vaultScore: ShieldCheck,
};

/** The key of each widget's name. A widget named as a view or a Statistics
 *  block already is takes that key, so the two never drift apart. */
const NAME_KEY: Partial<Record<WidgetKind, string>> = {
  medication: 'trackers:labels.medication',
  calendar: 'shell:tagsRail.calendar',
  pinned: 'shell:tagsRail.pinned',
  graph: 'notes:footer.graph',
  places: 'common:ninja.features.placesMap.label',
  bookmarks: 'shell:tagsRail.bookmarks',
  birthdays: 'shell:calendar.birthdays',
  storage: 'notes:settings.storageLabel',
  rewind: 'stats:rewind.title',
  week: 'stats:overview.thisWeek',
  streak: 'stats:overview.streak',
  checkInStreak: 'stats:overview.checkInStreak',
  yearPixels: 'common:ninja.features.yearInPixels.label',
  patterns: 'stats:wellness.subTabs.patterns',
  counter: 'trackers:custom.typeLabels.counter',
  weekRecap: 'notes:weekReview.title',
};

export function widgetNameKey(kind: WidgetKind): string {
  return NAME_KEY[kind] ?? `shell:dashboard.w.${kind}.name`;
}

/** The catalog groups' headings; three are words the app has already. */
export const GROUP_KEY: Record<WidgetGroup, string> = {
  today: 'shell:backfillPopover.today',
  notes: 'shell:quickAdd.items',
  graph: 'shell:dashboard.groups.graph',
  stats: 'notes:settings.statsLabel',
  keep: 'shell:dashboard.groups.keep',
};

export function WidgetGlyph({ kind }: { kind: WidgetKind }) {
  const Glyph = WIDGET_GLYPH[kind];
  return <Glyph aria-hidden="true" />;
}

const LAYOUT_GLYPH: Record<LayoutId, Icon> = {
  everyday: PILLAR_GLYPHS.dashboard,
  journal: PenNib,
  planner: CalendarCheck,
  writer: NotePencil,
  wellness: Heartbeat,
};

export function LayoutGlyph({ id }: { id: LayoutId }) {
  const Glyph = LAYOUT_GLYPH[id];
  return <Glyph aria-hidden="true" />;
}
