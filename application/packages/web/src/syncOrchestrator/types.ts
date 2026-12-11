import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import type { AttachmentStore } from '../attachmentStore';
import type { AuthState } from '../auth';
import type { LocalNote } from '../db';
import type { consumeLastSyncTick } from '../devices';
import type { ImageStore } from '../imageStore';
import type { UserSettings } from '../userSettings';

export type Authed = Extract<AuthState, { status: 'authenticated' }>;

export type SyncTickRecord = NonNullable<ReturnType<typeof consumeLastSyncTick>>;

export type SyncOrchestratorProps = {
  auth: Authed;
  supabase: SupabaseClient;
  forceSignOut: (reason?: string) => Promise<void>;
  setUserSettings: Dispatch<SetStateAction<UserSettings>>;
  setNotes: Dispatch<SetStateAction<LocalNote[]>>;
  flushEditingBodyRef: MutableRefObject<() => void>;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  selectedId: string | null;
  editingBodyRef: { readonly current: Map<string, string> };
  setEditorRevision: Dispatch<SetStateAction<number>>;
  /** Called right before a pass remounts the open editor for another
   *  device's version: the view notes the caret, so a focused editor gets
   *  its focus back where it was. */
  keepFocusOnRemount: () => void;
  /** The view's lock predicate, for the conflict copy below. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** Keep a new copy gated until the next unlock, as a duplicate is. */
  gateCopy: (id: string) => void;
  /** Optional listener receiving the raw array each `refresh()` loads from IndexedDB. */
  onNotesLoaded?: (all: LocalNote[]) => void;
};
