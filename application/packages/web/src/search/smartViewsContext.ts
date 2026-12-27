import { createContext, useContext } from 'react';
import type { FolderDef } from '../folders';
import type { View } from '../views';
import { liveSmartViews, type SavedSmartView, type SmartViews } from '../smartViews';
import type { SmartViewContext } from '../smartViewItems';

/** What the editor opens with: a saved view, or a query to save (`id` absent). */
export type SmartViewEdit = Partial<SavedSmartView> & { query: string };

/**
 * Smart Views as the notes view hands them to the sidebar, the search strip,
 * Home and the editor: the live views, the pool their items come from
 * of the pillar each opens, and the actions. Built by notesView/useSmartViewsState;
 * a view's items are smartViewNotes(api.scope, view), which loads after boot.
 */
export interface SmartViewsApi {
  views: readonly SavedSmartView[];
  smartViews: SmartViews;
  scope: SmartViewContext;
  sidebarScope?: SmartViewContext;
  folders: readonly FolderDef[];
  view: View;
  query: string;
  /** The saved view the open list shows, if any. */
  activeId: string | null;
  setQuery: (query: string) => void;
  open: (sv: SavedSmartView) => void;
  edit: (draft: SmartViewEdit) => void;
  /** The settings are a read made while the sealed part was locked: nothing may write them. */
  locked: boolean;
}

export const SmartViewsContext = createContext<SmartViewsApi | null>(null);

export function useSmartViews(): SmartViewsApi | null {
  return useContext(SmartViewsContext);
}

/** One api per input change. */
export function buildSmartViewsApi(args: Omit<SmartViewsApi, 'views' | 'activeId'>, selected: string | null = null): SmartViewsApi {
  const views = liveSmartViews(args.smartViews);
  const q = args.query.trim();
  const matches = (sv: SavedSmartView) => sv.query === q && (sv.scopeView ?? 'home') === args.view;
  const chosen = selected ? views.find((sv) => sv.id === selected && matches(sv)) : undefined;
  const activeId = q ? (chosen ?? views.find(matches))?.id ?? null : null;
  return { ...args, views, activeId };
}
