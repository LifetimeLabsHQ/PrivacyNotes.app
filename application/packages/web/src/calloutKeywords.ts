/**
 * Callout keywords and colors, with no icons, so the export renderer
 * (markdownRender.ts) reads the same table as the editor. Colors reuse the
 * editor's palette (editorColors.ts); Fold, Box and Panel start without an accent.
 */
import { PALETTE } from './editorColors';
import { isLookColor } from './itemStyles';

export type CalloutType =
  | 'fold'
  | 'box'
  | 'panel'
  | 'info'
  | 'note'
  | 'update'
  | 'tip'
  | 'idea'
  | 'important'
  | 'warning'
  | 'caution'
  | 'danger'
  | 'success'
  | 'failure'
  | 'bug'
  | 'todo'
  | 'goal'
  | 'decision'
  | 'time'
  | 'steps'
  | 'place'
  | 'quote'
  | 'example'
  | 'abstract'
  | 'question'
  | 'definition'
  | 'seealso'
  | 'kanban'
  | 'matrix'
  | 'column';

/** Board-style callouts rendered by KanbanBoard.tsx (horizontal Kanban or 2x2 Matrix). */
export type BoardType = 'kanban' | 'matrix';

export interface CalloutColor {
  /** Accent hex, used for the border, icon, and title. Empty for Fold. */
  color: string;
  /** Space-separated rgb triple (e.g. "25 113 194") for rgb(var(--cc) / a) tints. */
  rgb: string;
}

const BLUE = { color: '#1971c2', rgb: '25 113 194' };
const TEAL = { color: '#0c8599', rgb: '12 133 153' };
const YELLOW = { color: '#f08c00', rgb: '240 140 0' };
const PURPLE = { color: '#7048e8', rgb: '112 72 232' };
const ORANGE = { color: '#e8590c', rgb: '232 89 12' };
const PINK = { color: '#c2255c', rgb: '194 37 92' };
const RED = { color: '#e03131', rgb: '224 49 49' };
const GREEN = { color: '#2f9e44', rgb: '47 158 68' };
const GRAY = { color: '#868e96', rgb: '134 142 150' };

/** Every type with its color, in picker order: rows of three grouped by
 *  meaning (fold styles, plain, ideas, warnings, outcomes, plans, practical,
 *  content, learning). An empty color marks a plain type. */
export const CALLOUT_COLORS: Record<CalloutType, CalloutColor> = {
  fold: { color: '', rgb: '' },
  box: { color: '', rgb: '' },
  panel: { color: '', rgb: '' },
  info: BLUE,
  note: BLUE,
  update: BLUE,
  tip: TEAL,
  idea: YELLOW,
  important: PURPLE,
  warning: ORANGE,
  caution: PINK,
  danger: RED,
  success: GREEN,
  failure: RED,
  bug: PINK,
  todo: BLUE,
  goal: GREEN,
  decision: PURPLE,
  time: TEAL,
  steps: GREEN,
  place: ORANGE,
  quote: GRAY,
  example: PURPLE,
  abstract: TEAL,
  question: YELLOW,
  definition: TEAL,
  seealso: GRAY,
  // A Kanban board, an Eisenhower matrix, and their columns. None are in the
  // callout picker: boards come from the + menu, and a column takes its color
  // from its metadata (`[!column|green]`), gray when it has none.
  kanban: { color: '', rgb: '' },
  matrix: { color: '', rgb: '' },
  column: GRAY,
};

/** The palette keys a Kanban column can carry as `[!column|key]`, with the
 *  same hues as the text colors and the callouts. */
export type ColumnColor = keyof typeof PALETTE;

/** Metadata token (`> [!fold|completed]- Completed`) marking the collapsible
 *  section where grouped completed tasks live. */
export const COMPLETED_FOLD_META = 'completed';

// Keep an imported metadata string intact before the optional color suffix.
export function calloutAccent(meta: string | null | undefined) {
  const suffix = meta?.match(/(?:^|-)pncolor_([a-z]+)$/);
  return suffix && isLookColor(suffix[1])
    ? { base: meta!.slice(0, suffix.index) || null, color: suffix[1] }
    : { base: meta || null, color: null };
}

/** True when a callout's canonical type and metadata mark a grouped Completed fold. */
export function isCompletedFoldCallout(type: unknown, meta: unknown): boolean {
  return type === 'fold' && calloutAccent(String(meta ?? '')).base?.toLowerCase() === COMPLETED_FOLD_META;
}

export function isColumnColor(key: string | null | undefined): key is ColumnColor {
  return isLookColor(key);
}

/** Per-board options carried in `> [!kanban|...]+` or `> [!matrix|...]+` metadata.
 *  A bare `> [!kanban]+` has checkboxes off and Done-column sync on (`check` turns
 *  checkboxes on; `nosync` turns Done-column sync off).
 *  A bare `> [!matrix]+` has checkboxes on and Done-column sync off (`nocheck` hides
 *  checkboxes; `sync` turns Done-column sync on). */
export interface KanbanBoardOptions {
  checkboxes: boolean;
  syncDone: boolean;
}

const CHECK_TOKEN = 'check';
const NOCHECK_TOKEN = 'nocheck';
const SYNC_TOKEN = 'sync';
const NOSYNC_TOKEN = 'nosync';
const DONE_TOKEN = 'done';

function metaTokens(meta: string | null | undefined): string[] {
  return meta ? meta.split('-').filter(Boolean) : [];
}

/** Reads board options from `> [!kanban|<meta>]+` or `> [!matrix|<meta>]+`. */
export function parseKanbanMeta(meta: string | null | undefined, type: BoardType = 'kanban'): KanbanBoardOptions {
  const tokens = metaTokens(meta).map((t) => t.toLowerCase());
  if (type === 'matrix') {
    return {
      checkboxes: tokens.includes(CHECK_TOKEN) || !tokens.includes(NOCHECK_TOKEN),
      syncDone: tokens.includes(SYNC_TOKEN) && !tokens.includes(NOSYNC_TOKEN),
    };
  }
  return {
    checkboxes: tokens.includes(CHECK_TOKEN),
    syncDone: !tokens.includes(NOSYNC_TOKEN),
  };
}

/** Serializes board options back into callout metadata, preserving any unknown tokens. */
export function formatKanbanMeta(
  opts: KanbanBoardOptions,
  existing?: string | null,
  type: BoardType = 'kanban',
): string | null {
  const rest = metaTokens(existing).filter((t) => {
    const low = t.toLowerCase();
    return low !== CHECK_TOKEN && low !== NOCHECK_TOKEN && low !== SYNC_TOKEN && low !== NOSYNC_TOKEN;
  });
  if (type === 'matrix') {
    if (!opts.checkboxes) rest.push(NOCHECK_TOKEN);
    if (opts.syncDone) rest.push(SYNC_TOKEN);
  } else {
    if (opts.checkboxes) rest.push(CHECK_TOKEN);
    if (!opts.syncDone) rest.push(NOSYNC_TOKEN);
  }
  return rest.length ? rest.join('-') : null;
}

/** True when a column's metadata explicitly marks it as the board's Done column. */
export function isColumnMarkedDone(meta: string | null | undefined): boolean {
  return metaTokens(meta).some((t) => t.toLowerCase() === DONE_TOKEN);
}

/** Serializes a column's color and Done flag into callout metadata, preserving unknown tokens. */
export function formatColumnMeta(color: string | null, done: boolean, existing?: string | null): string | null {
  const rest = metaTokens(existing).filter((t) => {
    const low = t.toLowerCase();
    return !isColumnColor(low) && low !== DONE_TOKEN;
  });
  const out: string[] = [];
  if (color) out.push(color);
  out.push(...rest);
  if (done) out.push(DONE_TOKEN);
  return out.length ? out.join('-') : null;
}

/** The palette color carried by a column's metadata (`green`, `green-done`), or null. */
export function columnColorOf(meta: string | null | undefined): ColumnColor | null {
  for (const token of metaTokens(meta)) {
    const low = token.toLowerCase();
    if (isColumnColor(low)) return low;
  }
  return null;
}

/** Boards have their own metadata. Ordinary callouts may override their preset. */
export function calloutColorOf(type: CalloutType, meta: string | null | undefined): CalloutColor {
  const key = type === 'column' ? columnColorOf(meta) : type === 'kanban' || type === 'matrix' ? null : calloutAccent(meta).color;
  if (key) {
    const color = PALETTE[key];
    const rgb = color.slice(1).match(/../g)!.map(pair => parseInt(pair, 16)).join(' ');
    return { color, rgb };
  }
  return CALLOUT_COLORS[type];
}

/**
 * Keyword -> canonical type: Obsidian's aliases, GitHub's five alerts (matched
 * case-insensitively) and a few other editors' keywords. Anything unknown falls
 * back to `info`; the node keeps the keyword, so it saves back as written.
 */
const CALLOUT_ALIASES: Record<string, CalloutType> = {
  fold: 'fold',
  toggle: 'fold',
  details: 'fold',
  collapse: 'fold',
  box: 'box',
  frame: 'box',
  panel: 'panel',
  card: 'panel',
  info: 'info',
  note: 'note',
  update: 'update',
  edit: 'update',
  updated: 'update',
  tip: 'tip',
  hint: 'tip',
  idea: 'idea',
  important: 'important',
  pinned: 'important',
  warning: 'warning',
  warn: 'warning',
  attention: 'warning',
  caution: 'caution',
  danger: 'danger',
  error: 'danger',
  success: 'success',
  check: 'success',
  done: 'success',
  failure: 'failure',
  fail: 'failure',
  missing: 'failure',
  bug: 'bug',
  todo: 'todo',
  goal: 'goal',
  decision: 'decision',
  time: 'time',
  deadline: 'time',
  date: 'time',
  due: 'time',
  steps: 'steps',
  howto: 'steps',
  'how-to': 'steps',
  place: 'place',
  location: 'place',
  address: 'place',
  quote: 'quote',
  cite: 'quote',
  example: 'example',
  abstract: 'abstract',
  summary: 'abstract',
  tldr: 'abstract',
  question: 'question',
  help: 'question',
  faq: 'question',
  definition: 'definition',
  seealso: 'seealso',
  'see-also': 'seealso',
  related: 'seealso',
  kanban: 'kanban',
  matrix: 'matrix',
  column: 'column',
};

/** Fold a raw callout keyword (Obsidian alias or our own) to a canonical type. */
export function canonicalCalloutType(raw: string): CalloutType {
  const key = raw.trim().toLowerCase();
  // Own-property only: `constructor` and `__proto__` are already lower case.
  return Object.hasOwn(CALLOUT_ALIASES, key) ? CALLOUT_ALIASES[key]! : 'info';
}
