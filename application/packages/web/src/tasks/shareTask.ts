import type { LocalNote } from '../db';
import type { SpaceId } from '../spaceIds';
import { isSpaceId } from '../spaceIds';
import { isUuid } from '../uuid';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { KANBAN_BODY } from './kanbanSync';

export type ShareDestination =
  | { kind: 'inbox'; spaceId: SpaceId }
  | { kind: 'list' | 'document'; spaceId: SpaceId; id: string };
export interface SharedTask {
  url?: string;
  title?: string;
  text?: string;
  taskListId?: string;
  taskDestination?: ShareDestination;
  folderId?: string;
  tags?: string[];
}
export interface ShareTaskOption {
  title: string;
  id?: string;
  taskDestination?: ShareDestination;
}

export function shareKey({ id, taskDestination: d }: Pick<ShareTaskOption, 'id' | 'taskDestination'>) {
  return d ? [d.kind, d.spaceId, d.kind === 'inbox' ? '' : d.id].join('/') : id ?? '';
}

export function matchesShareTask(row: LocalNote, expected: ShareDestination, folderSpace: (id: string) => SpaceId | undefined) {
  if (expected.kind === 'inbox' || row.id !== expected.id || !isUuid(row.id) || !isSpaceId(expected.spaceId) ||
    row.locked || row.pinProtected || row.deleted || row.archived || row.trashed) return false;
  if (expected.kind === 'list') return row.type === 'taskGroup' && row.trackers?.taskSpace === expected.spaceId;
  return expected.kind === 'document' && row.type === 'task' && !KANBAN_BODY.test(row.body) &&
    (row.folderId ? folderSpace(row.folderId) : 'personal') === expected.spaceId;
}

export function splitTaskShare(input: SharedTask, fallback: string) {
  const original = input.title?.trim() || '';
  const firstLine = input.text?.split(/\r?\n/).find(line => line.trim())?.trim();
  let host = '';
  if (input.url) {
    try { host = new URL(input.url).hostname; } catch { /* Preserve the full value below. */ }
  }
  const wanted = original || firstLine || host;
  const fits = (s: string) => !!s && s.length <= TITLE_MAX_LENGTH && !/[\r\n]/.test(s);
  const title = fits(wanted) ? wanted : fits(host) ? host : fallback;
  const text = [original && original !== title ? input.title : undefined, input.text, input.url].filter(Boolean).join('\n\n');
  return { title, text };
}

export function literalNotes(text: string) {
  return text.split('\n').map(line => guardMarkdownLineStart(escapeMarkdownText(line))).join('\n');
}
