import { invoke } from '@tauri-apps/api/core';
import { isDemoMode } from '../demo';
import type { WidgetSnapshotPayload } from './index';

export type WidgetSession = { accountEpoch: string; contentEnabled: boolean };
type Shortcut = { kind: 'note' | 'task' | 'journal' | 'voice'; title: string };
export type WidgetLaunchAction = { kind: Shortcut['kind'] | 'search' | 'checkIn' } | { kind: 'openNote'; noteId: string };
export type WidgetOutboxEntry = { id: string; accountEpoch: string; createdAt: number } & (
  | { kind: 'blindDrop'; target: 'note' | 'journal' | 'task'; journalDay: string; title?: string; text: string }
  | { kind: 'mood'; contentEpoch: string; day: string; value: number }
  | { kind: 'taskComplete'; contentEpoch: string } & (
    | { taskKind: 'standalone'; taskId: string; expectedOccurrence: number; expectedUpdatedAt: string }
    | { taskKind: 'noteTask'; noteId: string; lineHash: string }
  )
);

export async function writeWidgetSession(session: WidgetSession | null) {
  if (!isDemoMode()) await invoke('widget_session_set', { session });
}

export async function setSnapshot(snapshot: WidgetSnapshotPayload | null) {
  if (!isDemoMode()) await invoke('widget_snapshot_set', { snapshot });
}

export async function listOutbox(): Promise<WidgetOutboxEntry[]> {
  return isDemoMode() ? [] : invoke('widget_outbox_list');
}

export async function removeEntry(id: string) {
  if (!isDemoMode()) await invoke('widget_outbox_remove', { id });
}

export async function clearOutbox() {
  if (!isDemoMode()) await invoke('widget_outbox_clear');
}

export async function takeAction(): Promise<WidgetLaunchAction | null> {
  return isDemoMode() ? null : invoke('widget_take_action');
}

export async function setShortcuts(shortcuts: Shortcut[]) {
  if (!isDemoMode()) await invoke('widget_shortcuts_set', { shortcuts });
}
