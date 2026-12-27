import { defaultAllDayAlertAt } from '../scheduleText';
import { literalNotes } from './shareTask';
import { hhmm } from '../localDate';
import { toLocalIso } from '../intlFormat';
import { quickAddContext } from '../quickAddContext';
import { parseTaskInput, type QuickTaskCtx, type TaskReading } from '../quickTaskLine';
import { newItemTags } from '../newItem';
import { loadLocalSettings } from '../userSettings';
import type { LocalNote } from '../db';
import type { SpaceId } from '../spaceIds';
import { foldForMatch } from '../textMatch';
import { standaloneOf } from './standaloneProjection';
import { TaskError } from './taskError';
import { createTasks, type NewTask, type TaskScope } from './taskCommands';

export type CaptureContext = {
  current: SpaceId;
  tags: string[];
  spaces?: QuickTaskCtx['spaces'];
  folders?: QuickTaskCtx['folders'];
};

export type CaptureTarget = { kind: 'inbox'; spaceId: SpaceId }
  | { kind: 'list'; group: LocalNote }
  | { kind: 'new'; title: string; spaceId: SpaceId; id: string };

export type CaptureRequest = {
  entries: { id: string; reading: TaskReading; shortTitle?: string; literal?: boolean }[];
  target: CaptureTarget;
  literal?: boolean;
};

export function taskContext(context: CaptureContext, now = new Date()): QuickTaskCtx {
  return { ...quickAddContext(), today: toLocalIso(now), now: hhmm(now),
    defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar), spaces: context.spaces, folders: context.folders };
}

// IDs belong to the preview. A second submit of the same draft cannot
// turn an uncertain reply into a duplicate, even for identical titles.
export function draftCapture(input: string, context: CaptureContext, paid: boolean, target?: CaptureTarget): CaptureRequest {
  return { entries: [{ id: crypto.randomUUID(), reading: parseTaskInput(input, taskContext(context), paid, 'item') }],
    target: target ?? { kind: 'inbox', spaceId: context.current } };
}

function captureRows(scope: TaskScope, context: CaptureContext, request: CaptureRequest): NewTask[] {
  const gate = scope.access();
  if (!gate) throw new TaskError('access');
  const { target } = request;
  const rows: NewTask[] = [];
  let spaceId: SpaceId;
  let groupId: string | null = null;
  if (target.kind === 'list') {
    const d = standaloneOf(target.group);
    if (d.kind !== 'group' || !gate.canRead(target.group) || target.group.trashed || target.group.deleted ||
      target.group.locked) throw new TaskError('destination');
    spaceId = d.value.spaceId;
    groupId = target.group.id;
  } else {
    spaceId = target.spaceId;
    if (target.kind === 'new') {
      groupId = target.id;
      rows.push({ id: groupId, title: target.title, type: 'taskGroup', spaceId });
    }
  }
  for (const { id, reading, shortTitle, literal = request.literal } of request.entries) {
    if (!literal && (reading.lossy || reading.paid !== gate.paid)) throw new TaskError('invalid');
    const q = literal ? undefined : reading.parsed;
    const folder = q?.folderId;
    const folderSpace = folder ? gate.folderSpace(folder) : undefined;
    const explicit = q?.space ?? folderSpace;
    if ((folder && !folderSpace) || (q?.space && folderSpace && q.space !== folderSpace) ||
      (groupId && explicit && explicit !== spaceId)) throw new TaskError('destination');
    rows.push({ id, type: 'taskItem', title: shortTitle ?? q?.title ?? reading.raw, spaceId: explicit ?? spaceId, groupId,
      ...(shortTitle && { notes: literalNotes(reading.raw) }),
      ...(q?.priority && { priority: q.priority }), ...(!literal && reading.reminder && { reminder: reading.reminder }),
      folderId: folder ?? null, tags: newItemTags(context.tags, q?.tags ?? []) });
  }
  return rows;
}

export async function saveCapture(scope: TaskScope, context: CaptureContext, request: CaptureRequest, receipt?: () => Promise<void>) {
  const rows = captureRows(scope, context, request);
  const { target } = request;
  return createTasks(scope, rows, receipt, target.kind === 'list' ? { group: target.group }
    : target.kind === 'new' ? { missing: (row) => (row.type === 'taskGroup' ||
      (!!request.entries.length && (row.type === 'task' || row.type === 'note' || row.type === 'journal'))) && foldForMatch(row.title.trim()) === foldForMatch(target.title.trim()) }
      : undefined);
}
