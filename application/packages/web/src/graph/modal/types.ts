import type { ReactNode } from 'react';
import type { LocalNote } from '../../db';
import type { LinkIndex } from '../../connectionsIndex';
import type { FolderDef } from '../../folders';
import type { ItemStyles, LookColor } from '../../itemStyles';
import type { NoteLocation } from '../../noteLocation';
import type { PlaceList } from '../../placeSearch';
import type { SpaceView } from '../../spaces';
import type { GraphViews } from '../../graphViews';


export type GraphLens = 'graph' | 'places' | 'inbox';

type UnlinkSnapshot = { before: string; after: string; updatedAt: string };

export interface UnlinkOptions {
  offerUndo?: (snapshot: UnlinkSnapshot) => void;
  restore?: UnlinkSnapshot;
}

export interface GraphModalProps {
  notes: readonly LocalNote[];
  linkIndex: LinkIndex;
  isNoteLocked: (note: LocalNote) => boolean;
  itemStyles: ItemStyles;
  folders: readonly FolderDef[];
  relatedIndexVersion: number;
  linkSuggestions: boolean;
  dismissedSuggestions: readonly string[];
  graphViews?: GraphViews;
  onGraphViewsChange?: (updater: (prev: GraphViews) => GraphViews) => void;
  initialLens?: GraphLens;
  initialFocusId?: string | null;
  initialRequestTick?: number;
  /** True when Spaces is enabled on this account (Pro or Demo with Spaces on). */
  spacesEnabled?: boolean;
  /** Currently active workspace space (`all` or any active space). */
  activeSpace?: SpaceView;
  /** True for Pro accounts (controls Places Pro mark; demo unlocks via proUnlocked). */
  isPro?: boolean;
  /** True when tabs are enabled so the node menu can offer "Open in tab". */
  canNewTab?: boolean;
  canSideBySide?: (noteId: string) => boolean;
  onOpenPlacesUpgrade?: () => void;
  onAddTag?: (noteId: string) => void;
  onOpenNote: (noteId: string, opts?: { newTab?: boolean; sideBySide?: boolean; keepOpen?: boolean }) => void;
  onLinkNotes: (sourceId: string, targetId: string, suggested?: boolean) => Promise<boolean>;
  onUnlinkNotes?: (sourceId: string, targetId: string, options?: UnlinkOptions) => Promise<boolean>;
  onCreateMissingNote: (title: string, opts?: { keepOpen?: boolean }) => Promise<void>;
  onDismissSuggestion: (sourceId: string, targetId: string) => void;
  onUndismissSuggestion?: (sourceId: string, targetId: string) => void;
  onSetItemLocation: (noteId: string, location: NoteLocation | undefined) => Promise<boolean>;
  onClose: () => void;
}

export interface GraphToast {
  message: string;
  undo?: (unlink: GraphModalProps['onUnlinkNotes']) => void;
}

export interface PlacesLoadState {
  locale: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  rows: PlaceList | null;
}

export interface FocusPinRequest {
  id: string;
  nonce: number;
}

export interface SelectedConnections {
  from: LocalNote[];
  to: LocalNote[];
  suggested: Array<{ key: string; otherNote: LocalNote; whyText: string | undefined }>;
}

export type OpenNoteFn = (noteId: string, opts?: { newTab?: boolean; sideBySide?: boolean }) => void;

export type RenderInspectorFn = (placement: 'overlay' | 'inline', compact: boolean, docked: boolean) => ReactNode;

export interface OptionItem<T extends string = string> {
  value: T;
  label: string;
}

export interface KindColorLegendItem {
  kind: string;
  color: LookColor;
  label: string;
}
