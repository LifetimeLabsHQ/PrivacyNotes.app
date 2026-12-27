import { COMMAND_PREFIX } from './commandPalette';
import { APPEND_MARK, CALCULATE_PREFIX, CREATE_PREFIX, FOLDER_PREFIX, HELP_PREFIX, SPACE_PREFIX, TAG_PREFIX, type SwitcherMode } from './switcherQuery';
import type { PaletteCommand } from './useKeyboardShortcuts';

/**
 * Single source of truth for the three Ninja settings tabs: Quick tasks,
 * Quick events and Overview (`NinjaGuideTab.tsx`). Prefixes come from
 * `switcherQuery.ts` and `commandPalette.ts`; A test runs
 * every example and token through the live parsers so no tab can drift.
 */

type NinjaDemoId = 'list' | 'plain' | 'shorthand' | 'jump';
type NinjaEventDemoId = 'timed' | 'multiday' | 'repeating' | 'span';

export interface NinjaDemoPreset<Id extends string = NinjaDemoId> {
  readonly id: Id;
  readonly labelKey: string;
  readonly sample: string;
}

export const NINJA_DEMO_PRESETS: readonly NinjaDemoPreset[] = [
  { id: 'list', labelKey: 'settings:ninjaGuide.modes.appendTitle', sample: `Call dentist tomorrow 9am p1 ${APPEND_MARK} Errands` },
  { id: 'plain', labelKey: 'settings:ninjaGuide.demo.plain', sample: `${CREATE_PREFIX}Dentist fri 3pm 1h before` },
  { id: 'shorthand', labelKey: 'settings:ninjaGuide.demo.shorthand', sample: `${CREATE_PREFIX}Meet Anna for coffee #friends @13:00 t60m p1` },
  { id: 'jump', labelKey: 'settings:ninjaGuide.demo.jump', sample: 'oct 31' },
];

export const NINJA_EVENTS_DEMO_PRESETS: readonly NinjaDemoPreset<NinjaEventDemoId>[] = [
  { id: 'timed', labelKey: 'settings:ninjaGuide.events.presetTimed', sample: `${CREATE_PREFIX}Dentist fri 3pm 1h before` },
  { id: 'multiday', labelKey: 'settings:ninjaGuide.events.presetMultiday', sample: `${CREATE_PREFIX}Conference oct 20-25 /Travel` },
  { id: 'repeating', labelKey: 'settings:ninjaGuide.events.presetRepeating', sample: `${CREATE_PREFIX}Standup every weekday 9am` },
  { id: 'span', labelKey: 'settings:ninjaGuide.demo.jump', sample: 'oct 1 to oct 25' },
];

export interface NinjaEventJumpExample {
  readonly input: string;
  readonly descKey: string;
  readonly kind: 'day' | 'span' | 'event';
}

export const NINJA_EVENT_JUMP_EXAMPLES: readonly NinjaEventJumpExample[] = [
  { input: 'oct 31', descKey: 'settings:ninjaGuide.events.jumpEx1', kind: 'day' },
  { input: 'next friday', descKey: 'settings:ninjaGuide.events.jumpEx2', kind: 'day' },
  { input: 'oct 1 to oct 25', descKey: 'settings:ninjaGuide.events.jumpEx3', kind: 'span' },
  { input: `${CREATE_PREFIX}Flight oct 31 9am alert 1d and 1h`, descKey: 'settings:ninjaGuide.events.jumpEx4', kind: 'event' },
];

export const NINJA_EVENT_ALERT_TOKENS: readonly { readonly code: string; readonly probe: string }[] = [
  { code: 'event', probe: 'event Team lunch tomorrow noon' },
  { code: '15m before', probe: 'Standup tomorrow 9am 15m before' },
  { code: '1h before', probe: 'Dentist fri 3pm 1h before' },
  { code: 'alert 1d and 1h', probe: 'Flight oct 31 9am alert 1d and 1h' },
  { code: '#tag', probe: 'Dinner tonight #friends' },
  { code: '/Folder', probe: 'Conference oct 20-25 /Travel' },
  { code: '@Space', probe: 'Quarterly review fri 2pm @work' },
];

export interface NinjaModeSpec {
  readonly id: string;
  /** The SwitcherMode this row documents (`'jump'` for prefix-less shortcuts). */
  readonly mode: SwitcherMode;
  readonly trigger: string;
  readonly titleKey: string;
  readonly descKey: string;
  /** Live query passed to `readSwitcherQuery` / `splitAppend` / `dayOfQuery` / `spanOfQuery` / `asWebAddress` in tests. */
  readonly probe: string;
}

export const NINJA_MODES: readonly NinjaModeSpec[] = [
  {
    id: 'search',
    mode: 'jump',
    trigger: 'abc',
    titleKey: 'settings:ninjaGuide.actions.searchTitle',
    descKey: 'settings:ninjaGuide.actions.searchDesc',
    probe: 'welcome',
  },
  {
    id: 'create',
    mode: 'create',
    trigger: CREATE_PREFIX,
    titleKey: 'shell:quickAdd.label',
    descKey: 'settings:ninjaGuide.modes.createDesc',
    probe: `${CREATE_PREFIX}Buy milk tomorrow 9am`,
  },
  {
    id: 'append',
    mode: 'jump',
    trigger: APPEND_MARK,
    titleKey: 'settings:ninjaGuide.modes.appendTitle',
    descKey: 'settings:ninjaGuide.modes.appendDesc',
    probe: `milk, eggs ${APPEND_MARK} groc`,
  },
  {
    id: 'commands',
    mode: 'commands',
    trigger: COMMAND_PREFIX,
    titleKey: 'settings:ninjaGuide.modes.commandsTitle',
    descKey: 'settings:ninjaGuide.modes.commandsDesc',
    probe: `${COMMAND_PREFIX}dark`,
  },
  {
    id: 'calculate',
    mode: 'calculate',
    trigger: CALCULATE_PREFIX,
    titleKey: 'common:quickSwitcher.calculate',
    descKey: 'settings:ninjaGuide.modes.calculateDesc',
    probe: `${CALCULATE_PREFIX}48/4`,
  },
  {
    id: 'tags',
    mode: 'tags',
    trigger: TAG_PREFIX,
    titleKey: 'settings:ninjaGuide.modes.tagsTitle',
    descKey: 'settings:ninjaGuide.modes.tagsDesc',
    probe: `${TAG_PREFIX}work`,
  },
  {
    id: 'folders',
    mode: 'folders',
    trigger: FOLDER_PREFIX,
    titleKey: 'settings:ninjaGuide.modes.foldersTitle',
    descKey: 'settings:ninjaGuide.modes.foldersDesc',
    probe: `${FOLDER_PREFIX}Travel`,
  },
  {
    id: 'spaces',
    mode: 'spaces',
    trigger: SPACE_PREFIX,
    titleKey: 'settings:ninjaGuide.modes.spacesTitle',
    descKey: 'settings:ninjaGuide.modes.spacesDesc',
    probe: `${SPACE_PREFIX}work`,
  },
  {
    id: 'help',
    mode: 'help',
    trigger: HELP_PREFIX,
    titleKey: 'common:quickSwitcher.searchHelp',
    descKey: 'settings:ninjaGuide.modes.helpDesc',
    probe: `${HELP_PREFIX}sync`,
  },
  {
    id: 'calendar',
    mode: 'jump',
    trigger: 'oct 31',
    titleKey: 'settings:ninjaGuide.modes.calendarTitle',
    descKey: 'settings:ninjaGuide.modes.calendarDesc',
    probe: 'oct 31',
  },
  {
    id: 'span',
    mode: 'jump',
    trigger: 'oct 1 to oct 25',
    titleKey: 'shell:calendar.count.tool',
    descKey: 'settings:ninjaGuide.modes.spanDesc',
    probe: 'oct 1 to oct 25',
  },
  {
    id: 'link',
    mode: 'jump',
    trigger: 'https://...',
    titleKey: 'settings:ninjaGuide.modes.linkTitle',
    descKey: 'settings:ninjaGuide.modes.linkDesc',
    probe: 'https://privacynotes.app',
  },
  {
    id: 'lorem',
    mode: 'jump',
    trigger: 'lorem 3p',
    titleKey: 'common:ninja.features.lorem.label',
    descKey: 'settings:ninjaGuide.modes.loremDesc',
    probe: 'lorem 3p',
  },
];

export interface NinjaKeyRow {
  readonly id: string;
  readonly labelKey: string;
  readonly desktopOnly?: true;
  /** Key caps for Mac and non-Mac, separated by '/' when alternatives exist. */
  readonly mac: readonly (readonly string[])[];
  readonly other: readonly (readonly string[])[];
}

/** Every keyboard shortcut that opens or operates inside Ninja (`QuickSwitcher.tsx`). */
export const NINJA_ACTION_KEYS: readonly NinjaKeyRow[] = [
  { id: 'open', labelKey: 'settings:ninjaGuide.actions.keys.open', mac: [['⌘', 'K']], other: [['Ctrl', 'K']] },
  { id: 'openGlobal', labelKey: 'settings:ninjaGuide.actions.keys.openGlobal', desktopOnly: true, mac: [['⌥', '⇧', 'Space']], other: [['Alt', 'Shift', 'Space']] },
  { id: 'quickAdd', labelKey: 'settings:ninjaGuide.actions.keys.quickAdd', mac: [['Q']], other: [['Q']] },
  { id: 'commands', labelKey: 'settings:ninjaGuide.actions.keys.commands', mac: [['>'], ['⇧', '⌘', 'P']], other: [['>'], ['Ctrl', 'Shift', 'P']] },
  { id: 'quickNote', labelKey: 'settings:ninjaGuide.actions.keys.quickNote', desktopOnly: true, mac: [['⌘', 'N']], other: [['Ctrl', 'N']] },
  { id: 'move', labelKey: 'settings:ninjaGuide.actions.keys.move', mac: [['↑'], ['↓']], other: [['↑'], ['↓']] },
  { id: 'run', labelKey: 'settings:ninjaGuide.actions.keys.run', mac: [['↵']], other: [['Enter']] },
  // Hold the key to see each row's number (ninjaPickIndex in ninjaHost.ts).
  { id: 'pickRow', labelKey: 'settings:ninjaGuide.actions.keys.pickRow', desktopOnly: true, mac: [['⌘', '1–9']], other: [['Ctrl', '1–9']] },
  { id: 'openTab', labelKey: 'settings:ninjaGuide.actions.keys.openTab', mac: [['⌥', '↵']], other: [['Alt', 'Enter']] },
  { id: 'preview', labelKey: 'common:quickSwitcher.preview', mac: [['→']], other: [['→']] },
  { id: 'itemMenu', labelKey: 'settings:ninjaGuide.actions.keys.itemMenu', mac: [['Tab']], other: [['Tab']] },
  { id: 'itemMenuBack', labelKey: 'settings:ninjaGuide.actions.keys.itemMenuBack', mac: [['⇧', 'Tab']], other: [['Shift', 'Tab']] },
  { id: 'editBookmark', labelKey: 'settings:ninjaGuide.actions.keys.editBookmark', mac: [['⇧', '↵']], other: [['Shift', 'Enter']] },
  { id: 'searchAll', labelKey: 'settings:ninjaGuide.actions.keys.searchAll', mac: [['⌘', '↵']], other: [['Ctrl', 'Enter']] },
  { id: 'close', labelKey: 'settings:ninjaGuide.actions.keys.close', mac: [['Esc']], other: [['Esc']] },
];

/**
 * `PALETTE_COMMANDS` already surfaced elsewhere in the Ninja Actions tab:
 * - `quickSwitcher` opens Ninja itself (listed in `NINJA_ACTION_KEYS`).
 * - `graph` is already listed under Features via `NINJA_DOORS` with its detail line.
 */
export const NINJA_PALETTE_SKIP: ReadonlySet<PaletteCommand> = new Set(['quickSwitcher', 'graph']);

/** Desktop-only `PALETTE_COMMANDS` hidden in browser views. */
export const NINJA_PALETTE_DESKTOP_ONLY: ReadonlySet<PaletteCommand> = new Set(['zoomIn', 'zoomOut', 'zoomReset']);

export interface NinjaAppendExample {
  readonly input: string;
  readonly descKey: string;
  readonly expectedLines: number;
  readonly expectedTarget: string;
}

export const NINJA_APPEND_EXAMPLES: readonly NinjaAppendExample[] = [
  {
    input: `milk, eggs ${APPEND_MARK} groc`,
    descKey: 'settings:ninjaGuide.append.ex1',
    expectedLines: 2,
    expectedTarget: 'groc',
  },
  {
    input: `Call dentist tomorrow 9am p1 ${APPEND_MARK} Errands`,
    descKey: 'settings:ninjaGuide.append.ex2',
    expectedLines: 1,
    expectedTarget: 'Errands',
  },
  {
    input: `"socks, warm", charger ${APPEND_MARK} packing`,
    descKey: 'settings:ninjaGuide.append.ex3',
    expectedLines: 2,
    expectedTarget: 'packing',
  },
];

export interface NinjaTokenGroup {
  readonly id: 'days' | 'times' | 'repeats' | 'filing';
  readonly labelKey: string;
  readonly wide?: boolean;
  readonly tokens: readonly { readonly code: string; readonly probe: string; readonly hintKey?: string }[];
}

export const NINJA_DATE_GROUPS: readonly NinjaTokenGroup[] = [
  {
    id: 'days',
    labelKey: 'stats:wellness.report.columnDays',
    tokens: [
      { code: 'tonight', probe: 'Dinner tonight' },
      { code: 'this saturday', probe: 'Hike this saturday' },
      { code: 'day after tomorrow', probe: 'Call day after tomorrow' },
      { code: 'in 3 days', probe: 'Follow up in 3 days' },
      { code: 'oct 31', probe: 'Party oct 31' },
      { code: '2026-12-24', probe: 'Dinner 2026-12-24' },
    ],
  },
  {
    id: 'times',
    labelKey: 'settings:ninjaGuide.dates.times',
    tokens: [
      { code: 'noon', probe: 'Lunch tomorrow noon' },
      { code: '3pm', probe: 'Dentist fri 3pm' },
      { code: '9-5', probe: 'Workshop mon 9-5' },
      { code: '3pm for 30m', probe: 'Sync tomorrow 3pm for 30m' },
      { code: 'fri to sun', probe: 'Trip fri to sun' },
      { code: 'oct 20-25', probe: 'Conference oct 20-25' },
    ],
  },
  {
    id: 'repeats',
    labelKey: 'importExport:importCalendar.repeats',
    wide: true,
    tokens: [
      { code: 'every weekday', probe: 'Standup every weekday 9am' },
      { code: 'every other friday', probe: 'Retro every other friday 2pm' },
      { code: 'last friday of every month', probe: 'Report last friday of every month' },
      { code: 'every friday until dec 20', probe: 'Class every friday until dec 20' },
      { code: 'every monday 10 times', probe: 'Physio every monday 10 times' },
    ],
  },
  {
    id: 'filing',
    labelKey: 'settings:ninjaGuide.dates.filing',
    wide: true,
    tokens: [
      { code: 'task', probe: 'task Buy coffee' },
      { code: 'note', probe: 'note Meeting ideas' },
      { code: 'journal', probe: 'journal Quiet morning' },
      { code: 'p1', probe: 'Ship fix p1', hintKey: 'shell:taskPriority.level.1' },
      { code: 'p2', probe: 'Review PR p2', hintKey: 'shell:taskPriority.level.2' },
      { code: 'p3', probe: 'Tidy desk p3', hintKey: 'shell:taskPriority.level.3' },
      { code: '1h before', probe: 'Dentist fri 3pm 1h before' },
      { code: 'alert 1d and 1h', probe: 'Flight oct 31 9am alert 1d and 1h' },
      { code: '#tag', probe: 'Read book #reading' },
      { code: '/Folder', probe: 'Passport /Travel' },
      { code: '@work', probe: 'Roadmap @work', hintKey: 'settings:ninjaGuide.dates.anySpace' },
    ],
  },
];

export type NinjaAppFilter = 'all' | 'todoist' | 'superProductivity' | 'ticktick' | 'obsidian' | 'more';

export interface NinjaAppSyntaxCard {
  readonly id: string;
  readonly filter: Exclude<NinjaAppFilter, 'all'>;
  readonly app: string;
  readonly tokens: readonly { readonly code: string; readonly probe: string }[];
}

export const NINJA_APP_FILTERS: readonly { readonly id: NinjaAppFilter; readonly label?: string }[] = [
  { id: 'all' },
  { id: 'todoist', label: 'Todoist' },
  { id: 'superProductivity', label: 'Super Productivity' },
  { id: 'ticktick', label: 'TickTick' },
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'more' },
];

export const NINJA_APP_SYNTAX: readonly NinjaAppSyntaxCard[] = [
  {
    id: 'todoist',
    filter: 'todoist',
    app: 'Todoist',
    tokens: [
      { code: 'p1-p3', probe: 'Pay rent p1' },
      { code: 'tod / tom', probe: 'Call mom tom' },
      { code: 'ev fri', probe: 'Backup ev fri' },
      { code: '{fri}', probe: 'Submit report {fri}' },
      { code: 'for 30m', probe: 'Walk tomorrow 5pm for 30m' },
    ],
  },
  {
    id: 'superProductivity',
    filter: 'superProductivity',
    app: 'Super Productivity',
    tokens: [
      { code: '@13:00', probe: 'Coffee @13:00' },
      { code: '@tomorrow', probe: 'Invoice @tomorrow' },
      { code: '@every fri', probe: 'Clean desk @every fri' },
      { code: '!fri', probe: 'Ship build !fri' },
      { code: 't60m', probe: 'Deep work @10:00 t60m' },
      { code: '+Folder', probe: 'Packing list +Travel' },
    ],
  },
  {
    id: 'ticktick',
    filter: 'ticktick',
    app: 'TickTick',
    tokens: [
      { code: '!high / !med / !low', probe: 'Fix crash !high' },
      { code: '~Folder', probe: 'Tickets ~Travel' },
      { code: '#tag', probe: 'Sketch ideas #design' },
    ],
  },
  {
    id: 'obsidian',
    filter: 'obsidian',
    app: 'Obsidian Tasks',
    tokens: [
      { code: '🔺 / ⏫ / 🔼 / 🔽', probe: 'Ship update ⏫' },
      { code: '📅 2026-12-12', probe: 'Renew passport 📅 2026-12-12' },
      { code: '🔁 every week', probe: 'Water plants 🔁 every week' },
      { code: '#tag', probe: 'Draft outline #writing' },
    ],
  },
  {
    id: 'thingsVikunja',
    filter: 'more',
    app: 'Things 3 & Vikunja',
    tokens: [
      { code: 'tod / tom', probe: 'Groceries tod' },
      { code: 'this evening', probe: 'Call dad this evening' },
      { code: '+Folder', probe: 'Hotel booking +Travel' },
      { code: '#tag', probe: 'Buy gift #family' },
    ],
  },
  {
    id: 'rtmSunsamaAkiflow',
    filter: 'more',
    app: 'RTM, Sunsama, Akiflow & todo.txt',
    tokens: [
      { code: '^fri', probe: 'Send deck ^fri' },
      { code: '<fri', probe: 'Budget review <fri' },
      { code: '=30m / ~30m', probe: 'Standup tomorrow 10am =30m' },
      { code: '!1-!3', probe: 'Urgent call !1' },
      { code: '(A)', probe: '(A) File taxes' },
      { code: 'due:2026-12-12', probe: 'Renew license due:2026-12-12' },
    ],
  },
];

/** Tokens that must stay untouched as literal title text (never turned into chips). */
export const NINJA_SAFE_EXAMPLES = ['max@example.com', 'Fix P1', 'mp3', 'Done!'] as const;
