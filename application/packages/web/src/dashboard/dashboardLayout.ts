/**
 * Home's widget layout, a stamped register in the settings blob (the format
 * bar's rule, formatBar.ts: the later save wins). An unknown kind or field
 * survives a save, so an older app never removes what a newer one added.
 */
import {
  mergeRegisterMaps,
  registerMapsEqual,
  stampAfter,
  validateRegisterMap,
  type RegisterMap,
} from '../registers';
import { VIEW_NOTE_TYPES, type View } from '../views';

/** The old size letter: one column, two, or the row. Still written beside
 *  `w`, so an app from before free sizes draws the widget near its width. */
type WidgetSize = 's' | 'm' | 'l';
export type WidgetGroup = 'today' | 'notes' | 'graph' | 'stats' | 'keep';
/** What a widget points at, chosen by the person. */
export type WidgetTarget = 'note' | 'tag' | 'folder' | 'tracker' | 'types' | 'counter' | 'smartView' | 'countdown';
/** Smallest, default, largest. */
type Range = readonly [number, number, number];

export interface WidgetDef {
  group: WidgetGroup;
  /** Width in columns. */
  w: Range;
  /** Height in rows (HOME_ROW_PX each, HOME_GAP_PX between). */
  h: Range;
  /** For content whose height grows with its width (a month of days, a
   *  heatmap): the card height in pixels it needs at a card width. Home
   *  draws it at least that many rows tall. */
  heightAt?: (widthPx: number) => number;
  target?: WidgetTarget;
  /** Its content is Pro today. */
  pro?: boolean;
}

/** Most columns Home has; a widget is never wider. */
export const HOME_COLS = 4;
/** Tallest a widget can be, in rows. */
const MAX_ROWS = 12;
export const HOME_ROW_PX = 60;
export const HOME_GAP_PX = 12;
/** The narrowest column Home draws: the calendar card's header needs this
 *  width on a touch screen (the short month, two arrows and expand at 40px
 *  each); with a mouse it needs 230px. */
export const HOME_MIN_COL_PX = 244;
/** Under this content width two number cards do not fit side by side: a
 *  streak tile needs 150px, or its last line is cut. */
const PAIR_MIN_PX = 312;

const WIDGET_DEFS = {
  // At rest the card is the question and one row of tiles, which grow with
  // the card up to a square: a fourth row would be air. The open pass asks
  // for its own rows (GROWS in Dashboard.tsx).
  checkIn: { group: 'today', w: [2, 2, 4], h: [2, 2, 3] },
  medication: { group: 'today', w: [2, 2, 4], h: [2, 3, 6] },
  quickCapture: { group: 'today', w: [2, 2, 4], h: [2, 2, 4], heightAt: (px) => (px < 360 ? 204 : 132) },
  // Measured: the month is 345px tall at every width the card takes on a
  // phone (288px to 382px of card; the days have one size), plus the card's
  // 16px of padding. An older 331px below 335px gave a five-row tile that
  // the month did not fit, and Home showed one week strip in it.
  calendar: { group: 'today', w: [1, 1, 2], h: [5, 5, 6], heightAt: () => 361 },
  upcoming: { group: 'today', w: [1, 1, 4], h: [2, 5, 12] },
  today: { group: 'today', w: [1, 2, 4], h: [2, 3, 8] },
  tasks: { group: 'today', w: [1, 1, 4], h: [2, 5, 12] },
  countdown: { group: 'today', w: [1, 1, 2], h: [2, 2, 4], target: 'countdown', pro: true },
  countdowns: { group: 'today', w: [1, 2, 4], h: [2, 4, 12], pro: true },
  recent: { group: 'notes', w: [1, 2, 4], h: [2, 5, 12] },
  pinned: { group: 'notes', w: [1, 1, 4], h: [2, 4, 12] },
  note: { group: 'notes', w: [1, 2, 4], h: [2, 5, 12], target: 'note' },
  tag: { group: 'notes', w: [1, 1, 4], h: [2, 4, 12], target: 'tag' },
  folder: { group: 'notes', w: [1, 1, 4], h: [2, 4, 12], target: 'folder', pro: true },
  types: { group: 'notes', w: [1, 2, 4], h: [2, 4, 12], target: 'types' },
  // A saved list search (smartViews.ts); its target is the view's register id alone.
  smartView: { group: 'notes', w: [1, 2, 4], h: [2, 4, 12], target: 'smartView' },
  onThisDay: { group: 'notes', w: [1, 1, 4], h: [2, 3, 12] },
  graph: { group: 'graph', w: [1, 2, 4], h: [3, 4, 8] },
  places: { group: 'graph', w: [1, 2, 4], h: [3, 4, 8], pro: true },
  rewind: { group: 'stats', w: [1, 1, 2], h: [2, 2, 3] },
  // Four tiles in a row from 512px of content (the card's @lg), else two by
  // two: measured 110px and 235px of tiles, plus the head and the padding.
  // The content box is the card less its 24px of padding and its 1px border
  // each side; a card 536 to 537px wide lays its tiles out two by two.
  week: { group: 'stats', w: [2, 2, 4], h: [2, 3, 4], heightAt: (px) => (px - 26 >= 512 ? 110 : 235) + 36 + 24 },
  streak: { group: 'stats', w: [1, 1, 2], h: [2, 2, 3] },
  checkInStreak: { group: 'stats', w: [1, 1, 2], h: [2, 2, 3] },
  // The heatmap draws as many weeks as the card's shape holds
  // (`rhythmWeeksFor` in stats/overviewParts.tsx), so it asks for no height
  // of its own: three rows hold a quarter of a year on a phone.
  rhythm: { group: 'stats', w: [2, 2, 4], h: [3, 4, 8] },
  yearPixels: { group: 'stats', w: [2, 2, 4], h: [3, 4, 8] },
  patterns: { group: 'stats', w: [2, 2, 4], h: [3, 4, 8], pro: true },
  milestone: { group: 'stats', w: [1, 1, 2], h: [2, 2, 3] },
  tracker: { group: 'stats', w: [1, 1, 4], h: [2, 2, 6], target: 'tracker' },
  counter: { group: 'stats', w: [1, 1, 2], h: [2, 2, 4], target: 'counter', pro: true },
  // Measured: the recap is 139px from 448px of content (one line each for
  // the sentence and the count), which three rows hold; narrower, both wrap
  // and the chips can take two lines (155px to 209px on a phone of 430px to
  // 320px), which four rows hold. Three rows cut the marks off a phone's card.
  weekRecap: { group: 'stats', w: [2, 2, 4], h: [3, 3, 6], pro: true, heightAt: (px) => (px - 26 >= 448 ? 204 : 276) },
  files: { group: 'keep', w: [1, 1, 4], h: [2, 4, 12] },
  bookmarks: { group: 'keep', w: [1, 1, 4], h: [2, 4, 12] },
  birthdays: { group: 'keep', w: [1, 1, 2], h: [2, 2, 6] },
  storage: { group: 'keep', w: [1, 1, 2], h: [2, 2, 3] },
  vaultScore: { group: 'keep', w: [1, 2, 2], h: [3, 3, 4], pro: true },
} as const satisfies Record<string, WidgetDef>;

export type WidgetKind = keyof typeof WIDGET_DEFS;
export const WIDGETS: Record<WidgetKind, WidgetDef> = WIDGET_DEFS;
export const WIDGET_KINDS = Object.keys(WIDGETS) as WidgetKind[];

export function isWidgetKind(k: string): k is WidgetKind {
  return Object.prototype.hasOwnProperty.call(WIDGETS, k);
}

function isItemTypeView(k: string): k is View {
  return Object.prototype.hasOwnProperty.call(VIEW_NOTE_TYPES, k);
}

/** Parse a `types` widget's comma-separated view keys. Unknown keys (for
 *  example a pillar from a newer build) are skipped rather than rejecting the
 *  whole widget. */
export function parseItemTypes(r: string | undefined): View[] {
  if (!r) return [];
  const seen = new Set<View>();
  const out: View[] = [];
  for (const part of r.split(',')) {
    const k = part.trim();
    if (!isItemTypeView(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

/** Serialize chosen item-type view keys into a `types` widget's `r` target. */
export function formatItemTypes(views: readonly View[]): string {
  const seen = new Set<View>();
  const out: View[] = [];
  for (const v of views) {
    if (!isItemTypeView(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out.join(',');
}

/** One widget on Home. `k` is a string: a kind from a newer app is kept. */
export interface Widget {
  i: string;
  k: string;
  /** Width in columns, 1 to HOME_COLS. */
  w: number;
  /** Height in rows. */
  h: number;
  r?: string;
  /** Fields a newer app wrote that this one does not know, kept as they are. */
  x?: Record<string, unknown>;
}

const ID = /^[a-z0-9]{1,12}$/;
const KIND = /^[A-Za-z]{1,24}$/;
const SIZES: readonly WidgetSize[] = ['s', 'm', 'l'];
const TARGET_MAX = 200;
/** Most widgets one layout holds. */
export const MAX_WIDGETS = 40;
// The reader drops a register over this length whole, so the writer refuses
// a longer list rather than let one device's save read as stock on another.
// It may only ever grow.
const JSON_MAX = 16384;
const KNOWN_FIELDS = new Set(['i', 'k', 's', 'w', 'h', 'r']);

const clamp = (n: number, [lo, , hi]: Range) => Math.max(lo, Math.min(hi, n));
const WIDTH_OF: Record<WidgetSize, number> = { s: 1, m: 2, l: HOME_COLS };
/** The letter an older app reads: the nearest of one column, two, or the row. */
const sizeLetter = (w: number): WidgetSize => (w <= 1 ? 's' : w === 2 ? 'm' : 'l');
const count = (v: unknown, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : null);

/** A widget's width and height held to what its kind allows. */
export function fitSize(k: string, w: number, h: number): { w: number; h: number } {
  if (!isWidgetKind(k)) return { w: Math.max(1, Math.min(HOME_COLS, w)), h: Math.max(1, Math.min(MAX_ROWS, h)) };
  const def = WIDGETS[k];
  return { w: clamp(w, def.w), h: clamp(h, def.h) };
}

function readWidget(raw: unknown): Widget | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.i !== 'string' || !ID.test(o.i)) return null;
  if (typeof o.k !== 'string' || !KIND.test(o.k)) return null;
  const s = typeof o.s === 'string' && (SIZES as readonly string[]).includes(o.s) ? (o.s as WidgetSize) : null;
  let wide = count(o.w, HOME_COLS);
  // An app from before free sizes changed the letter and kept our `w` as a
  // field it does not know: its letter is the newer choice.
  if (wide !== null && s && sizeLetter(wide) !== s) wide = WIDTH_OF[s];
  const known = isWidgetKind(o.k);
  if (wide === null && s) wide = WIDTH_OF[s];
  if (wide === null && !known) return null;
  const def = known ? WIDGETS[o.k as WidgetKind] : null;
  const w: Widget = { i: o.i, k: o.k, ...fitSize(o.k, wide ?? def!.w[1], count(o.h, MAX_ROWS) ?? def?.h[1] ?? 3) };
  if (o.r !== undefined) {
    if (typeof o.r !== 'string' || o.r.length < 1 || o.r.length > TARGET_MAX) return null;
    w.r = o.r;
  }
  const extra = Object.entries(o).filter(([key]) => !KNOWN_FIELDS.has(key));
  if (extra.length) w.x = Object.fromEntries(extra);
  return w;
}

/** A widget list read from storage: bad entries and duplicate ids dropped, the cap applied. */
function readList(raw: unknown): Widget[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: Widget[] = [];
  for (const item of raw) {
    const w = readWidget(item);
    if (!w || seen.has(w.i)) continue;
    seen.add(w.i);
    out.push(w);
    if (out.length >= MAX_WIDGETS) break;
  }
  return out;
}

function toStored(w: Widget): Record<string, unknown> {
  return { ...w.x, i: w.i, k: w.k, s: sizeLetter(w.w), w: w.w, h: w.h, ...(w.r !== undefined ? { r: w.r } : {}) };
}

// ------------------------------------------------------------------
// The stock layout and the layouts a person can start from
// ------------------------------------------------------------------

export type LayoutId = 'everyday' | 'journal' | 'planner' | 'writer' | 'wellness';
export const LAYOUT_IDS: readonly LayoutId[] = ['everyday', 'journal', 'planner', 'writer', 'wellness'];

/** [id, kind, width, height] */
type Spec = readonly (readonly [string, WidgetKind, number, number])[];
const fromSpec = (spec: Spec): Widget[] => spec.map(([i, k, w, h]) => ({ i, k, w, h }));

// The ids are fixed, so two devices that both hold a stock layout write the
// same list. Each fills its rows at four columns with no hole; the packer
// fills what narrower panes leave.
const LAYOUTS: Record<LayoutId, Spec> = {
  everyday: [
    ['e1', 'checkIn', 2, 2], ['e10', 'rewind', 1, 2], ['e2', 'calendar', 1, 6],
    ['e3', 'upcoming', 1, 6], ['e4', 'week', 2, 3],
    ['e5', 'recent', 2, 5], ['e6', 'tasks', 1, 6], ['e7', 'pinned', 1, 4],
    ['e8', 'streak', 1, 2], ['e9', 'onThisDay', 1, 2],
  ],
  journal: [
    ['j1', 'checkIn', 2, 2], ['j2', 'calendar', 1, 5], ['j3', 'onThisDay', 1, 5],
    ['j4', 'today', 2, 3],
    ['j5', 'checkInStreak', 1, 2], ['j6', 'streak', 1, 2], ['j7', 'rhythm', 2, 4],
    ['j8', 'recent', 2, 2],
  ],
  // The month card draws six rows at every width (`heightAt`), so a layout
  // gives it six: with five, Planner left a hole at three columns.
  planner: [
    ['p1', 'upcoming', 2, 5], ['p3', 'birthdays', 1, 5], ['p2', 'calendar', 1, 6],
    ['p4', 'tasks', 2, 6], ['p6', 'recent', 1, 6], ['p5', 'pinned', 1, 5],
  ],
  // The two numbers first: at three columns the week tiles then take the row
  // under them whole, where they left a hole beside them.
  writer: [
    ['w2', 'streak', 1, 3], ['w3', 'milestone', 1, 3], ['w1', 'week', 2, 3],
    ['w4', 'recent', 2, 4], ['w5', 'rhythm', 2, 4],
  ],
  // The medication card is as tall as the doses it lists (two rows to six
  // and more): beside it sit cards that grow with it, never a number card,
  // which does not. Checked for two to six rows at four, three and two columns.
  wellness: [
    ['h1', 'checkIn', 2, 2], ['h3', 'calendar', 1, 6], ['h2', 'medication', 2, 2],
    ['h4', 'yearPixels', 2, 5], ['h5', 'checkInStreak', 1, 2], ['h6', 'today', 1, 4],
    ['h7', 'patterns', 2, 3], ['h8', 'rhythm', 4, 4],
  ],
};

/** Curated showcase Home seeded only for the public demo (?demo=1), filling
 *  four, three and two columns with zero holes so every signature widget
 *  shines on first sight: in the order before this one a 1280px window (three
 *  columns) drew a hole three rows tall and Coming up twelve rows tall. */
export function demoShowcaseDashboard(counterId: string): Widget[] {
  return [
    { i: 'd1', k: 'checkIn', w: 2, h: 2 },
    { i: 'd16', k: 'rewind', w: 1, h: 2 },
    { i: 'd2', k: 'quickCapture', w: 2, h: 2 },
    { i: 'd3', k: 'medication', w: 2, h: 3 },
    { i: 'd4', k: 'tasks', w: 1, h: 3 },
    { i: 'd5', k: 'counter', w: 1, h: 2, r: counterId },
    { i: 'd6', k: 'storage', w: 1, h: 3 },
    { i: 'd10', k: 'places', w: 2, h: 4 },
    { i: 'd8', k: 'checkInStreak', w: 1, h: 2 },
    { i: 'd9', k: 'graph', w: 2, h: 4 },
    { i: 'd7', k: 'streak', w: 1, h: 2 },
    { i: 'd11', k: 'yearPixels', w: 2, h: 6 },
    { i: 'd14', k: 'patterns', w: 2, h: 4 },
    { i: 'd12', k: 'calendar', w: 1, h: 6 },
    { i: 'd13', k: 'upcoming', w: 1, h: 6 },
    { i: 'd15', k: 'types', w: 2, h: 4, r: 'all,journal' },
  ];
}

export function layoutWidgets(id: LayoutId): Widget[] {
  return fromSpec(LAYOUTS[id]);
}

export function stockDashboard(): Widget[] {
  return layoutWidgets('everyday');
}

function sameList(a: readonly Widget[], b: readonly Widget[]): boolean {
  return JSON.stringify(a.map(toStored)) === JSON.stringify(b.map(toStored));
}

export function isStockDashboard(list: readonly Widget[]): boolean {
  return sameList(list, stockDashboard());
}

// ------------------------------------------------------------------
// Edits. Each returns a new list; the caller writes it.
// ------------------------------------------------------------------

/** An id not in the list. */
export function newWidgetId(list: readonly Widget[], random: () => number = Math.random): string {
  const taken = new Set(list.map((w) => w.i));
  for (;;) {
    const id = Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
    if (!taken.has(id)) return id;
  }
}

/** Add a widget at the start or the end. Refused (same list back) when the
 *  result would not fit the register. */
export function addWidget(
  list: readonly Widget[],
  k: WidgetKind,
  opts: { r?: string; at?: 'start' | 'end'; id?: string } = {},
): Widget[] {
  const def = WIDGETS[k];
  const w: Widget = { i: opts.id ?? newWidgetId(list), k, w: def.w[1], h: def.h[1] };
  if (opts.r !== undefined) w.r = opts.r.slice(0, TARGET_MAX);
  const next = opts.at === 'start' ? [w, ...list] : [...list, w];
  return fitsDashboard(next) ? next : (list as Widget[]);
}

export function removeWidget(list: readonly Widget[], id: string): Widget[] {
  return list.filter((w) => w.i !== id);
}

export function moveWidget(list: readonly Widget[], id: string, to: number): Widget[] {
  const from = list.findIndex((w) => w.i === id);
  if (from < 0) return list as Widget[];
  const out = list.filter((w) => w.i !== id);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, list[from]!);
  return out;
}

/** Set a widget's width and height, held to what its kind allows. */
export function resizeWidget(list: readonly Widget[], id: string, w: number, h: number): Widget[] {
  return list.map((x) => (x.i === id ? { ...x, ...fitSize(x.k, w, h) } : x));
}

export function retargetWidget(list: readonly Widget[], id: string, r: string): Widget[] {
  return list.map((w) => (w.i === id ? { ...w, r: r.slice(0, TARGET_MAX) } : w));
}

/** The widget that already shows this target, if any. */
export function widgetFor(list: readonly Widget[], k: WidgetKind, r: string): Widget | undefined {
  return list.find((w) => w.k === k && w.r === r);
}

/** Sync a repeatable target widget kind (`note`, `tag`, `folder`, `tracker`,
 *  `counter` or `smartView`) to a chosen set of targets: existing widgets for kept targets
 *  stay in place with their ids and sizes, unchecked ones leave, and new ones
 *  append in order. Refused (same list back) when the result would not fit the
 *  register or nothing changed. */
export function syncTargetWidgets(
  list: readonly Widget[],
  k: Exclude<WidgetTarget, 'types'>,
  selectedTargets: readonly string[],
): Widget[] {
  const ordered: string[] = [];
  const wanted = new Set<string>();
  for (const raw of selectedTargets) {
    const r = raw.slice(0, TARGET_MAX);
    if (!r || wanted.has(r)) continue;
    wanted.add(r);
    ordered.push(r);
  }
  const keptTargets = new Set<string>();
  let removed = false;
  const kept: Widget[] = [];
  for (const w of list) {
    if (w.k !== k) {
      kept.push(w);
      continue;
    }
    if (w.r && wanted.has(w.r)) {
      keptTargets.add(w.r);
      kept.push(w);
    } else {
      removed = true;
    }
  }
  const toAdd = ordered.filter((r) => !keptTargets.has(r));
  if (!removed && toAdd.length === 0) return list as Widget[];
  let next: Widget[] = kept;
  for (const r of toAdd) {
    const added = addWidget(next, k, { r });
    if (added === next) return list as Widget[];
    next = added;
  }
  return fitsDashboard(next) ? next : (list as Widget[]);
}

// ------------------------------------------------------------------
// Placement: where each widget sits for a number of columns
// ------------------------------------------------------------------

export interface Box {
  id: string;
  /** Column and row, from 0. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Columns for the grid's content width: as many as fit at HOME_MIN_COL_PX
 *  each, up to HOME_COLS, so no column is narrower than the narrowest card.
 *  `narrow` is a pane two such columns do not fit (every phone, 360 to 430
 *  CSS px wide): every widget takes the row except two numbers side by side,
 *  which is what its two columns are for; under PAIR_MIN_PX it has one. */
export function columnsFor(width: number): { cols: number; narrow: boolean } {
  const fit = Math.floor((width + HOME_GAP_PX) / (HOME_MIN_COL_PX + HOME_GAP_PX));
  if (fit < 2) return { cols: width < PAIR_MIN_PX ? 1 : 2, narrow: true };
  return { cols: Math.min(HOME_COLS, fit), narrow: false };
}

/**
 * Place boxes on a grid of `cols` columns, in list order: each takes the
 * first free place that fits, row by row. A later small box fills a hole an
 * earlier large one left. The result is sorted by row, then column: the
 * reading and Tab order.
 */
export function packBoxes(items: readonly { id: string; w: number; h: number }[], cols: number): Box[] {
  const taken: boolean[][] = [];
  const free = (x: number, y: number, w: number, h: number) => {
    for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (taken[r]?.[c]) return false;
    return true;
  };
  const out: Box[] = [];
  for (const item of items) {
    const w = Math.max(1, Math.min(cols, item.w));
    const h = Math.max(1, item.h);
    let y = 0;
    let x = -1;
    for (; x < 0; y++) {
      for (let c = 0; c + w <= cols; c++) {
        if (free(c, y, w, h)) {
          x = c;
          break;
        }
      }
    }
    y--;
    for (let r = y; r < y + h; r++) {
      taken[r] ??= [];
      for (let c = x; c < x + w; c++) taken[r]![c] = true;
    }
    out.push({ id: item.id, x, y, w, h });
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Close the holes packing leaves: each box grows down while the row under it
 * is free across its width and inside the grid's height; then sideways, toward
 * the end and then the start, while that column is free along its height.
 * Growth stops at `limits`. Only how Home draws; the saved size is unchanged.
 */
export function fillHoles(
  boxes: readonly Box[],
  cols: number,
  limits?: ReadonlyMap<string, { maxW: number; maxH: number; exactOnly?: boolean }>,
): Box[] {
  const rows = boxes.reduce((n, b) => Math.max(n, b.y + b.h), 0);
  const taken = new Set<string>();
  const mark = (b: Box) => {
    for (let r = b.y; r < b.y + b.h; r++) for (let c = b.x; c < b.x + b.w; c++) taken.add(`${c},${r}`);
  };
  const freeRow = (r: number, x: number, w: number) => {
    for (let c = x; c < x + w; c++) if (taken.has(`${c},${r}`)) return false;
    return r < rows;
  };
  const freeCol = (c: number, y: number, h: number) => {
    for (let r = y; r < y + h; r++) if (taken.has(`${c},${r}`)) return false;
    return c >= 0 && c < cols;
  };
  boxes.forEach(mark);
  const out = boxes.map((b) => ({ ...b }));
  for (const b of out) {
    const lim = limits?.get(b.id);
    const maxH = lim?.maxH ?? Infinity;
    if (lim?.exactOnly) {
      // Only close an exact gap (up to maxH) that lands flush against another
      // card or the bottom of the grid; never stretch into an open-ended void.
      let gap = 0;
      while (b.h + gap < maxH && freeRow(b.y + b.h + gap, b.x, b.w)) gap++;
      if (gap > 0 && !freeRow(b.y + b.h + gap, b.x, b.w)) {
        b.h += gap;
        mark(b);
      }
      continue;
    }
    while (b.h < maxH && freeRow(b.y + b.h, b.x, b.w)) {
      b.h++;
      mark(b);
    }
  }
  for (const b of out) {
    const maxW = limits?.get(b.id)?.maxW ?? Infinity;
    while (b.w < maxW && freeCol(b.x + b.w, b.y, b.h)) {
      b.w++;
      mark(b);
    }
    while (b.w < maxW && freeCol(b.x - 1, b.y, b.h)) {
      b.x--;
      b.w++;
      mark(b);
    }
  }
  return out;
}

/** Fixed-content cards that should not stretch vertically more than one row
 *  when `fillHoles` closes grid gaps: stretching a 1x2 counter or storage card
 *  across a tall empty column leaves a giant dead void instead of letting
 *  neighboring wide cards expand sideways. */
const COMPACT_FILL: ReadonlySet<string> = new Set<WidgetKind>([
  'checkIn', 'quickCapture', 'rewind', 'streak', 'checkInStreak', 'milestone', 'storage', 'vaultScore', 'counter', 'countdown', 'week', 'weekRecap',
]);

/** The rows a kind needs at a card width (`heightAt`), 0 when it asks for none. */
export function rowsAt(k: string, widthPx: number): number {
  const need = isWidgetKind(k) ? WIDGETS[k].heightAt?.(widthPx) : undefined;
  return need === undefined ? 0 : Math.ceil((need + HOME_GAP_PX) / (HOME_ROW_PX + HOME_GAP_PX));
}

/** The numbers short enough for half a phone's width: two of them share a
 *  row there. The milestone's "3,129 of 5,000" is not. */
const PAIRS: ReadonlySet<string> = new Set<WidgetKind>(['streak', 'checkInStreak']);
/** The cards whose content opens in place and can outgrow their rows:
 *  the check-in card's pass, the medication card's doses, the month card's day. */
export const GROWS: ReadonlySet<string> = new Set<WidgetKind>(['checkIn', 'medication', 'calendar']);
/** Minimum rows for a Home calendar card folded to one week (132px holds
 *  header, weekday labels, one week of day buttons and the card's frame). */
const CALENDAR_WEEK_ROWS = 2;
const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * The size each widget shows at a grid width, before packing: held to the
 * column count; on a phone the whole row except two numbers side by side; as
 * tall as its width asks (`heightAt`) and as its open content measures
 * (`grown`, the cards in GROWS).
 */
export function sizeWidgets(
  widgets: readonly Widget[],
  width: number,
  resizing: { id: string; w: number; h: number } | null = null,
  grown: Readonly<Record<string, number>> = {},
  compact: ReadonlySet<string> = EMPTY_IDS,
) {
  const { cols, narrow } = columnsFor(width);
  // One column and its gap, in pixels.
  const colStep = (width - (cols - 1) * HOME_GAP_PX) / cols + HOME_GAP_PX;
  const shown = widgets.filter((w) => isWidgetKind(w.k));
  const items = shown.map((w, n) => {
    const live = resizing?.id === w.i ? resizing : w;
    const paired = PAIRS.has(w.k) && (PAIRS.has(shown[n - 1]?.k ?? '') || PAIRS.has(shown[n + 1]?.k ?? ''));
    const wide = narrow ? (paired ? 1 : cols) : Math.min(live.w, cols);
    if (w.k === 'calendar' && compact.has(w.i)) {
      return { id: w.i, w: wide, h: Math.max(CALENDAR_WEEK_ROWS, grown[w.i] ?? 0) };
    }
    let high = Math.max(live.h, rowsAt(w.k, wide * colStep - HOME_GAP_PX));
    if (GROWS.has(w.k)) high = Math.max(high, grown[w.i] ?? 0);
    // On a phone nothing sits beside the check-in card, so it is as tall as
    // what it shows: one row for its folded line, where two left the line
    // in the middle of an empty tile (the question at rest fills its box
    // and measures nothing, so it keeps the saved rows).
    if (narrow && w.k === 'checkIn' && grown[w.i]) high = grown[w.i]!;
    return { id: w.i, w: wide, h: high };
  });
  return { cols, narrow, items };
}

/**
 * The boxes Home draws for sized cards: packed in list order, then grown
 * into the holes beside them within each kind's own bounds. A compact card
 * grows at most one row, only to close a gap exactly; a `fixedHeight` card
 * never grows taller. `packed` is the pre-growth size, where a resize starts.
 */
export function drawBoxes(
  items: readonly { id: string; w: number; h: number }[],
  kindOf: (id: string) => string | undefined,
  cols: number,
  fixedHeight?: ReadonlySet<string>,
): { packed: Box[]; boxes: Box[] } {
  const packed = packBoxes(items, cols);
  const limits = new Map(packed.map((b) => {
    const k = kindOf(b.id);
    const def = k !== undefined && isWidgetKind(k) ? WIDGETS[k] : null;
    if (!def) return [b.id, { maxW: cols, maxH: Infinity }] as const;
    if (fixedHeight?.has(b.id)) return [b.id, { maxW: def.w[2], maxH: b.h }] as const;
    const compact = COMPACT_FILL.has(k!);
    const maxH = compact ? Math.min(def.h[2], b.h + 1) : def.h[2];
    return [b.id, { maxW: def.w[2], maxH, ...(compact ? { exactOnly: true } : {}) }] as const;
  }));
  const result = { packed, boxes: fillHoles(packed, cols, limits) };
  // A card straddling unequal columns can trap a gap that no whole edge
  // can grow into. Try one full-width row, keeping the original resize sizes.
  const bottom = Array<number>(cols).fill(0);
  const bridge = result.boxes.find(({ x, y, w, h }) => {
    for (let c = x; c < x + w; c++) {
      if (bottom[c]! < y) return true;
      bottom[c] = y + h;
    }
    return false;
  });
  if (!bridge || bridge.w === cols || limits.get(bridge.id)!.maxW < cols) return result;

  const retry = packBoxes(items.map(item => item.id === bridge.id ? { ...item, w: cols } : item), cols);
  if (retry.some((b, i) => b.id !== packed[i]!.id)) return result;
  const boxes = fillHoles(retry, cols, limits);
  const rows = Math.max(...boxes.map(b => b.y + b.h));
  const area = boxes.reduce((sum, b) => sum + b.w * b.h, 0);
  return area === rows * cols ? { packed, boxes } : result;
}

/**
 * Where each row goes when a wide card lays its rows out in columns: down
 * the first column, then the next; `tracks` is the rows a column holds. A
 * label (a day's name) never ends a column, and a day that fits one column
 * is not cut in two. With one track there is no room for a label.
 */
export function placeInColumns(labels: readonly boolean[], cols: number, tracks: number): ([number, number] | null)[] {
  const out: ([number, number] | null)[] = labels.map(() => null);
  let col = 0;
  let row = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i]) {
      if (tracks < 2) continue;
      // The label and the rows under it, up to the next label.
      let group = 1;
      while (i + group < labels.length && !labels[i + group]) group++;
      const whole = group <= tracks && row + group > tracks;
      if (row > 0 && (row > tracks - 2 || whole)) { col++; row = 0; }
    } else if (row >= tracks) {
      col++;
      row = 0;
    }
    if (col >= cols) break;
    out[i] = [col, row];
    row++;
  }
  return out;
}

// ------------------------------------------------------------------
// Storage: one register in the settings blob
// ------------------------------------------------------------------

/** The settings field: a register map. `layout` is the shared Home (All,
 *  Spaces off, and a space without its own); `personal` and `work`, when they
 *  hold a list, are that space's own Home. */
export type DashboardSetting = RegisterMap;
export type HomeSpace = 'personal' | 'work';
export type HomeKey = 'layout' | HomeSpace;
const KEYS: ReadonlySet<string> = new Set<HomeKey>(['layout', 'personal', 'work']);

export function validateDashboardSetting(raw: unknown, now = Date.now()): DashboardSetting {
  return validateRegisterMap(raw, (k) => KEYS.has(k), JSON_MAX, now);
}

export function mergeDashboardSettings(local: DashboardSetting, remote: DashboardSetting, now = Date.now()): DashboardSetting {
  return mergeRegisterMaps(local, remote, now);
}

export const dashboardSettingsEqual = registerMapsEqual;

/** Whether a space has its own Home: its register holds a list. A null there
 *  (switched off) or no register is no own Home. */
export function hasOwnHome(setting: DashboardSetting | undefined, space: HomeSpace): boolean {
  return typeof setting?.[space]?.v === 'string';
}

/** Whether any space has its own Home. */
export function hasAnyOwnHome(setting: DashboardSetting | undefined): boolean {
  return hasOwnHome(setting, 'personal') || hasOwnHome(setting, 'work');
}

/** The register the open view's Home reads and writes: the open space's own
 *  when it has one, else the shared one (All and Spaces off pass null). */
export function homeKeyFor(setting: DashboardSetting | undefined, space: HomeSpace | null): HomeKey {
  return space && hasOwnHome(setting, space) ? space : 'layout';
}

/** The saved list, or null for stock (no register, a reset, or a bad value). */
export function readDashboardSetting(setting: DashboardSetting | undefined, key: HomeKey = 'layout'): Widget[] | null {
  const v = setting?.[key]?.v;
  if (typeof v !== 'string') return null;
  try {
    const parsed = JSON.parse(v) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return readList((parsed as Record<string, unknown>).w);
  } catch {
    return null;
  }
}

/** The list Home draws. */
export function dashboardWidgets(setting: DashboardSetting | undefined, key: HomeKey = 'layout'): Widget[] {
  return readDashboardSetting(setting, key) ?? stockDashboard();
}

/** Whether a list fits the register: the widget cap and the stored length. */
export function fitsDashboard(list: readonly Widget[]): boolean {
  return list.length <= MAX_WIDGETS && JSON.stringify({ w: list.map(toStored) }).length <= JSON_MAX;
}

/** Save a list; null is the stock list. In the shared register the stock
 *  list is saved as a reset (null). In a space's register a null means "no
 *  own Home", so there the stock list is saved as a list. A list that does
 *  not fit is refused, never trimmed. Refused or unchanged comes back as the
 *  same object. */
export function writeDashboardSetting(setting: DashboardSetting, next: readonly Widget[] | null, key: HomeKey = 'layout'): DashboardSetting {
  const prev = setting[key];
  const own = key !== 'layout';
  const list = next ?? (own ? stockDashboard() : null);
  let v: string | null = null;
  if (list && (own || !isStockDashboard(list))) {
    if (!fitsDashboard(list)) return setting;
    v = JSON.stringify({ w: list.map(toStored) });
  }
  if (prev ? prev.v === v : v === null) return setting;
  return { ...setting, [key]: { v, at: stampAfter(prev?.at) } };
}

/** A space's own Home off: a stamped null, so it shows the shared Home. */
export function clearOwnHome(setting: DashboardSetting, space: HomeSpace): DashboardSetting {
  const prev = setting[space];
  if (!prev || prev.v === null) return setting;
  return { ...setting, [space]: { v: null, at: stampAfter(prev.at) } };
}

/** Local millisecond timestamp for a floating `YYYY-MM-DD` + `HH:MM` reminder. */
function reminderEpoch(day: string, time: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y || 0, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0).getTime();
}

function isoDayOfMs(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Due-first comparator for open tasks: overdue earliest first, then scheduled
 *  soonest first, then undated newest-edited note first. Pure and DOM-free. */
export function sortTasksDueFirst<T extends { editedAt: string; reminder?: { day: string; start?: string; time?: string; alertDay?: string } }>(
  tasks: readonly T[],
  nowMs = Date.now(),
): T[] {
  const today = isoDayOfMs(nowMs);
  const rank = (t: T): [number, number] => {
    if (!t.reminder) return [2, 0];
    if (!t.reminder.time || (t.reminder.alertDay && t.reminder.alertDay !== t.reminder.day)) {
      const overdue = t.reminder.day < today;
      const sortDay = !overdue && t.reminder.start && t.reminder.start <= today ? today : t.reminder.day;
      return [overdue ? 0 : 1, reminderEpoch(sortDay, overdue ? '00:00' : '23:59')];
    }
    const at = reminderEpoch(t.reminder.day, t.reminder.time);
    return [at < nowMs ? 0 : 1, at];
  };
  return [...tasks].sort((a, b) => {
    const [ra, ta] = rank(a);
    const [rb, tb] = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra < 2 && ta !== tb) return ta - tb;
    return b.editedAt.localeCompare(a.editedAt);
  });
}
