/** Saving and deleting Smart Views: only the editor writes, so this loads with it. */
import { newRegisterId, REGISTER_ID, stampAfter } from './registers';
import { liveSmartViews, normalizeSmartView, parseSmartView, SMART_VIEW_JSON_MAX, SMART_VIEW_MAX, type SavedSmartView, type SmartViewDraft, type SmartViews } from './smartViews';

export function smartViewById(views: SmartViews, id: string): SavedSmartView | null {
  const reg = Object.hasOwn(views, id) ? views[id] : undefined;
  const view = typeof reg?.v === 'string' ? parseSmartView(reg.v) : null;
  return view ? { ...view, id, at: reg!.at } : null;
}

/** Whether a new view (or an edit of `id`) fits under SMART_VIEW_MAX. */
export function canSaveSmartView(views: SmartViews, id?: string): boolean {
  if (id && smartViewById(views, id)) return true;
  return liveSmartViews(views).length < SMART_VIEW_MAX;
}

export { newRegisterId as newSmartViewId };

/** Save a new or edited view; `id` null when refused. */
export function saveSmartView(views: SmartViews, draft: SmartViewDraft, id?: string): { views: SmartViews; id: string | null } {
  const targetId = id && REGISTER_ID.test(id) ? id : newRegisterId();
  const view = normalizeSmartView(draft);
  if (!view || !canSaveSmartView(views, targetId)) return { views, id: null };
  const v = JSON.stringify(view);
  if (v.length > SMART_VIEW_JSON_MAX) return { views, id: null };
  const prev = views[targetId];
  if (prev?.v === v) return { views, id: targetId };
  return { views: { ...views, [targetId]: { v, at: stampAfter(prev?.at) } }, id: targetId };
}

/** Delete a view with a synced null tombstone. */
export function deleteSmartView(views: SmartViews, id: string): SmartViews {
  const prev = views[id];
  if (!prev || prev.v === null) return views;
  return { ...views, [id]: { v: null, at: stampAfter(prev.at) } };
}
