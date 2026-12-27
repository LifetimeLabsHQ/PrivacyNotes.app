/**
 * Smart Views: named list searches (`tag:work is:pinned`) kept in the sealed,
 * synced `UserSettings.smartViews` RegisterMap, as graphViews.ts keeps the
 * Graph's views. Only the register, which the settings read at boot; saving
 * is smartViewEdits.ts and a view's items smartViewItems.ts.
 */
import type { SortField } from './listPrefs';
import { mergeRegisterMaps, REGISTER_ID, registerMapsEqual, validateRegisterMap, type RegisterMap } from './registers';
import type { View } from './views';

export type SmartViews = RegisterMap;

/** Most live views per account. */
export const SMART_VIEW_MAX = 30;
export const SMART_VIEW_NAME_MAX = 60;
export const SMART_VIEW_QUERY_MAX = 300;
/** Longest serialized value of one register. */
export const SMART_VIEW_JSON_MAX = 1200;
const ICON_MAX = 16;
const COLOR = /^[a-z][a-z0-9-]{0,23}$/;
const SORT_FIELDS: readonly SortField[] = ['modified', 'created', 'title', 'size'];

/** The pillars a view can open: the ones the notes list searches. Home (`home`) is All. */
export const SMART_VIEW_SCOPES = ['home', 'all', 'journal', 'starred', 'vault', 'drawings', 'archive'] as const satisfies readonly View[];
export type SmartViewScope = (typeof SMART_VIEW_SCOPES)[number];

export interface SmartViewDraft {
  name: string;
  query: string;
  scopeView?: SmartViewScope;
  icon?: string;
  color?: string;
  pinnedToSidebar?: boolean;
  sortField?: SortField;
  sortDir?: 'asc' | 'desc';
}

export interface SavedSmartView extends SmartViewDraft {
  id: string;
  at: string;
}

const isScope = (v: unknown): v is SmartViewScope => (SMART_VIEW_SCOPES as readonly unknown[]).includes(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A view held to its rules, or null without a name or a query. Unknown fields go. */
export function normalizeSmartView(raw: SmartViewDraft | Record<string, unknown>): SmartViewDraft | null {
  const name = text(raw.name, SMART_VIEW_NAME_MAX);
  const query = text(raw.query, SMART_VIEW_QUERY_MAX);
  if (!name || !query) return null;
  const out: SmartViewDraft = { name, query };
  if (isScope(raw.scopeView)) out.scopeView = raw.scopeView;
  const icon = text(raw.icon, ICON_MAX);
  if (icon) out.icon = icon;
  if (typeof raw.color === 'string' && COLOR.test(raw.color)) out.color = raw.color;
  if (raw.pinnedToSidebar === true) out.pinnedToSidebar = true;
  if (SORT_FIELDS.includes(raw.sortField as SortField)) out.sortField = raw.sortField as SortField;
  if (raw.sortDir === 'asc' || raw.sortDir === 'desc') out.sortDir = raw.sortDir;
  return out;
}

export function parseSmartView(raw: string): SmartViewDraft | null {
  if (raw.length > SMART_VIEW_JSON_MAX) return null;
  try {
    const obj: unknown = JSON.parse(raw);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? normalizeSmartView(obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Sanitize a raw map from a settings blob, dropping what does not read. */
export function validateSmartViews(raw: unknown, now = Date.now()): SmartViews {
  const out: SmartViews = {};
  for (const [id, reg] of Object.entries(validateRegisterMap(raw, (k) => REGISTER_ID.test(k), SMART_VIEW_JSON_MAX, now))) {
    if (reg.v === null || parseSmartView(reg.v)) out[id] = reg;
  }
  return out;
}

export function mergeSmartViews(local: SmartViews, remote: SmartViews, now = Date.now()): SmartViews {
  return mergeRegisterMaps(local, remote, now);
}

export const smartViewsEqual = registerMapsEqual;

/** Live views, by name then id. */
export function liveSmartViews(views: SmartViews): SavedSmartView[] {
  const out: SavedSmartView[] = [];
  for (const [id, reg] of Object.entries(views)) {
    const view = typeof reg.v === 'string' ? parseSmartView(reg.v) : null;
    if (view) out.push({ ...view, id, at: reg.at });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
