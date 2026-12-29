import type { SettingEntry } from './settingsSearch/registry';
import type { TrackerSetupTab } from './TrackerConfig';
import type { View } from './views';
import { credentialKey } from './demo';
import { noteRecentId, readRecentIds } from './recentIds';
import { Archive, ArrowsClockwise, ChartBar, ClipboardText, Graph, GridFour, Heartbeat, Keyboard, LockSimple, MapPin, Megaphone, PaintBrush, Palette, Paragraph, Password, Pill, Plus, Question, Repeat, Shield, Shuffle, Trash, Globe, type Icon } from './icons';

/**
 * Ninja's doors to features deep in Settings or a dialog. A settings door names
 * a settings search entry, never a section and tab: a test
 * proves each entry exists, so a moved setting fails a test, not Ninja.
 */

export type NinjaAction = 'graph' | 'placesMap' | 'passwordGenerator' | 'lorem' | 'templatesGallery' | 'lock' | 'lockProtected' | 'syncNow' | 'syncPause' | 'emptyTrash' | 'randomItem' | 'vimToggle';
type NinjaPage = '/' | '/changelog' | '/help' | '/themes';

export type NinjaDoor = {
  /** Stable: the recent list keeps it. */
  id: string;
  group: 'features' | 'commands' | 'new';
  /** Catalog keys, with their namespace. */
  label: string;
  detail?: string;
  icon: Icon;
  pro?: true;
  /** Also a Create row of "+". */
  inCreate?: true;
  to:
    | { kind: 'settings'; entry: SettingEntry['id'] }
    // Settings > Trackers at a tab, in the full window (`openTrackerSettings`).
    | { kind: 'tracker'; tab: TrackerSetupTab; entry: SettingEntry['id'] }
    | { kind: 'page'; path: NinjaPage }
    | { kind: 'action'; id: NinjaAction };
};

export const NINJA_DOORS: readonly NinjaDoor[] = [
  { id: 'feature:stats', group: 'features', label: 'notes:settings.statsLabel', detail: 'common:ninja.features.stats.detail', icon: ChartBar, to: { kind: 'settings', entry: 'section.stats' } },
  { id: 'feature:graph', group: 'features', label: 'notes:footer.graph', detail: 'common:ninja.features.graph.detail', icon: Graph, to: { kind: 'action', id: 'graph' } },
  { id: 'feature:placesMap', group: 'features', label: 'common:ninja.features.placesMap.label', detail: 'common:ninja.features.placesMap.detail', icon: MapPin, pro: true, to: { kind: 'action', id: 'placesMap' } },
  { id: 'feature:trackers', group: 'features', label: 'notes:settings.trackersLabel', detail: 'common:ninja.features.trackers.detail', icon: Heartbeat, to: { kind: 'tracker', tab: 'trackers', entry: 'trackers.setup' } },
  { id: 'feature:medication', group: 'features', label: 'common:ninja.features.medication.label', detail: 'common:ninja.features.medication.detail', icon: Pill, to: { kind: 'tracker', tab: 'medications', entry: 'trackers.medications' } },
  { id: 'feature:yearInPixels', group: 'features', label: 'common:ninja.features.yearInPixels.label', detail: 'common:ninja.features.yearInPixels.detail', icon: GridFour, to: { kind: 'settings', entry: 'stats.yearInPixels' } },
  { id: 'feature:importExport', group: 'features', label: 'notes:settings.importLabel', detail: 'common:ninja.features.importExport.detail', icon: Repeat, to: { kind: 'settings', entry: 'section.import' } },
  { id: 'feature:backup', group: 'features', label: 'notes:settings.backupLabel', detail: 'common:ninja.features.backup.detail', icon: Archive, to: { kind: 'settings', entry: 'section.backup' } },
  { id: 'feature:generator', group: 'features', label: 'common:ninja.features.generator.label', detail: 'common:ninja.features.generator.detail', icon: Password, to: { kind: 'action', id: 'passwordGenerator' } },
  { id: 'feature:lorem', group: 'features', label: 'common:ninja.features.lorem.label', detail: 'common:ninja.features.lorem.detail', icon: Paragraph, to: { kind: 'action', id: 'lorem' } },
  { id: 'feature:templatesGallery', group: 'features', label: 'common:ninja.features.templatesGallery.label', detail: 'common:ninja.features.templatesGallery.detail', icon: ClipboardText, to: { kind: 'action', id: 'templatesGallery' } },
  { id: 'feature:themes', group: 'features', label: 'common:palette.groups.themes', detail: 'common:ninja.features.themes.detail', icon: Palette, to: { kind: 'settings', entry: 'appearance.theme' } },
  // Toggle comes before the Settings door so typing "vim" in Ninja leads with toggling it.
  { id: 'cmd:vimToggle', group: 'features', label: 'editor:vim.door.toggleOn', icon: Keyboard, pro: true, to: { kind: 'action', id: 'vimToggle' } },
  { id: 'feature:vimKeys', group: 'features', label: 'editor:vim.settings.title', detail: 'editor:vim.door.ninjaDetail', icon: Keyboard, pro: true, to: { kind: 'settings', entry: 'hotkeys.vimKeys' } },

  { id: 'new:medication', group: 'new', label: 'common:ninja.new.medication', icon: Pill, inCreate: true, to: { kind: 'tracker', tab: 'medications', entry: 'trackers.medications' } },
  { id: 'new:customTracker', group: 'new', label: 'common:ninja.new.customTracker', icon: Plus, pro: true, inCreate: true, to: { kind: 'tracker', tab: 'custom', entry: 'trackers.custom' } },

  { id: 'cmd:lock', group: 'commands', label: 'notes:footer.lockApp', icon: LockSimple, to: { kind: 'action', id: 'lock' } },
  { id: 'cmd:lockProtected', group: 'commands', label: 'common:ninja.commands.lockProtected', icon: Shield, to: { kind: 'action', id: 'lockProtected' } },
  { id: 'cmd:syncNow', group: 'commands', label: 'settings:syncPanel.syncNow', icon: ArrowsClockwise, to: { kind: 'action', id: 'syncNow' } },
  // Its label and icon follow the switch: Pause sync or Resume sync.
  { id: 'cmd:syncPause', group: 'commands', label: 'settings:syncPanel.pauseSync', icon: ArrowsClockwise, to: { kind: 'action', id: 'syncPause' } },
  { id: 'cmd:randomItem', group: 'commands', label: 'common:ninja.commands.randomItem', icon: Shuffle, to: { kind: 'action', id: 'randomItem' } },
  { id: 'cmd:emptyTrash', group: 'commands', label: 'common:emptyTrash.title', icon: Trash, to: { kind: 'action', id: 'emptyTrash' } },
  { id: 'page:changelog', group: 'commands', label: 'common:ninja.commands.changelog', icon: Megaphone, to: { kind: 'page', path: '/changelog' } },
  { id: 'page:help', group: 'commands', label: 'notes:settings.helpLabel', icon: Question, to: { kind: 'page', path: '/help' } },
  { id: 'page:themes', group: 'commands', label: 'common:ninja.commands.themesPage', icon: PaintBrush, to: { kind: 'page', path: '/themes' } },
  { id: 'page:home', group: 'commands', label: 'common:ninja.commands.website', icon: Globe, to: { kind: 'page', path: '/' } },
];

/**
 * The views "Open a random item" picks in: the list on screen, opened as a
 * click on its row opens it. Only Bookmarks picks bookmarks, which open the
 * website; other lists leave them out. Not offered in Trash, Files, Markdown.
 */
const RANDOM_ITEM_VIEWS: ReadonlySet<View> = new Set<View>(['dashboard', 'home', 'all', 'starred', 'journal', 'tasks', 'calendar', 'contacts', 'drawings', 'vault', 'archive', 'bookmarks']);

/**
 * What "Open a random item" can open: the list on screen as filtered, which
 * the caller hands in as `shown`, less the open item, so every pick is new,
 * and less an item behind a shut gate, which would open on a PIN prompt.
 * Bookmarks only in Bookmarks. Empty outside `RANDOM_ITEM_VIEWS`.
 */
export function randomItemPool<T extends { id: string; type: string }>(
  view: View,
  shown: readonly T[],
  openId: string | null,
  gated: (item: T) => boolean,
): T[] {
  if (!RANDOM_ITEM_VIEWS.has(view)) return [];
  return shown.filter((n) => n.id !== openId && (n.type === 'link') === (view === 'bookmarks') && !gated(n));
}

/** One item of the pool, each as likely; none from an empty pool. */
export function pickRandom<T>(pool: readonly T[], random: () => number = Math.random): T | undefined {
  return pool[Math.floor(random() * pool.length)];
}

const RECENT_KEY = 'privacynotes.ninja.recentCommands';
/** How many commands ">" keeps as recent. */
const RECENT_COMMANDS_MAX = 5;

/** The ids of the commands run last in ">", newest first; empty when storage is closed. */
export function readRecentCommands(): string[] {
  return readRecentIds(credentialKey(RECENT_KEY), RECENT_COMMANDS_MAX);
}

/** Put a command first in the recent list. */
export function noteRecentCommand(id: string): void {
  noteRecentId(credentialKey(RECENT_KEY), id, RECENT_COMMANDS_MAX);
}

const PICKS_KEY = 'privacynotes.ninja.picks';
/** How many learned picks a device keeps; the faintest go first. */
const PICKS_MAX = 100;
/** A pick counts half as much after two weeks, so a habit that changed fades. */
const PICK_HALF_LIFE_MS = 14 * 86_400_000;

type PickRecord = { s: number; t: number };

function readPickRecords(): Record<string, PickRecord> {
  const out: Record<string, PickRecord> = Object.create(null);
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(credentialKey(PICKS_KEY)) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
      const r = v as Partial<PickRecord> | null;
      if (r && Number.isFinite(r.s) && Number.isFinite(r.t) && r.s! > 0) out[key] = { s: r.s!, t: r.t! };
    }
  } catch {
    /* Closed storage or unreadable picks leave the default order. */
  }
  return out;
}

const decayed = (r: PickRecord, now: number): number => r.s * 0.5 ** (Math.max(0, now - r.t) / PICK_HALF_LIFE_MS);

/**
 * What Ninja has learned on this device: how much each pick counts now, by
 * key (">" plus a command's id, "+" plus a Create row's type). Each pick adds
 * one and fades by half in two weeks, so both how often and how lately count.
 * Empty when storage is closed. No note text is kept, only which row was picked.
 */
export function readPicks(now: number = Date.now()): Map<string, number> {
  return new Map(Object.entries(readPickRecords()).map(([key, r]) => [key, decayed(r, now)]));
}

/** Count one pick of `key` (see readPicks). */
export function notePick(key: string, now: number = Date.now()): void {
  try {
    const records = readPickRecords();
    const prev = records[key];
    records[key] = { s: (prev ? decayed(prev, now) : 0) + 1, t: now };
    const kept = Object.entries(records)
      .sort(([, a], [, b]) => decayed(b, now) - decayed(a, now))
      .slice(0, PICKS_MAX);
    localStorage.setItem(credentialKey(PICKS_KEY), JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A private window or blocked storage: Ninja keeps its plain order.
  }
}
