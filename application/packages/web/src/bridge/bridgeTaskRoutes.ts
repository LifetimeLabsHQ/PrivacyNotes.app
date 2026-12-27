import { db, type LocalNote } from '../db';
import { isTime } from '../schedule';
import { inSection } from '../sectionLock';
import { normalizeTag } from '../notesRepo';
import { keepCurrentText } from '../replacedCopies';
import { isValidIsoDay } from '../taskReminderSyntax';
import { standaloneOf } from '../tasks/standaloneProjection';
import { projectedTask } from '../tasks/readableTask';
import { createTasks, changeTasks, type NewTask } from '../tasks/taskCommands';
import { TaskError } from '../tasks/taskError';
import { allowedFolderIds, folderInScope, type BridgeRoute } from './bridgePolicy';
import { appendBridgeLog } from './bridgeStore';
import { BRIDGE_MAX_BODY_BYTES, BRIDGE_MAX_TAGS_PER_NOTE } from './bridgeLimits';
import { asString, asStringArray, BLOB_SCHEME_RE, bodyRev, BridgeError, CONTROL_CHARS_RE,
  resolveFolderParam, utf8Bytes, type CallCtx } from './bridgeHostShared';

// Generic Markdown and picture routes must never be given a task as a note.
// The wire projection contains only the current occurrence, no list identity.
function inScope(row: LocalNote, ctx: CallCtx, allowed?: ReadonlySet<string>) {
  return row.type === 'taskItem' && !row.deleted && !row.trashed && !row.pinProtected &&
    !inSection(row, ctx.app.protectedViews ?? []) && folderInScope(row.folderId, ctx.settings, ctx.app.folders, allowed);
}

export function readableTask(row: LocalNote, ctx: CallCtx, completed?: boolean, allowed?: ReadonlySet<string>) {
  if (!inScope(row, ctx, allowed)) return false;
  const d = standaloneOf(row);
  return d.kind === 'task' && (completed === undefined || d.value.checked === completed);
}

export function taskWire(row: LocalNote, full = false) {
  const d = standaloneOf(row);
  if (d.kind !== 'task') throw new BridgeError('not_found');
  const { checked, priority, reminder, steps, occurrence, notes, done, suppression } = d.value;
  return {
    completed: checked, priority, occurrence, due: reminder?.day, start: reminder?.start, time: reminder?.time,
    alertDay: reminder?.alertDay, repeat: reminder?.repeat, ...(suppression && { alertPaused: true }), done,
    ...(full && { notes, steps: steps?.map(s => ({ title: s.title, checked: s.checked })) }),
  };
}

export function taskReading(row: LocalNote) { return projectedTask(row, false).body; }

export async function checkTaskReply(ctx: CallCtx, items: { id: string; rev: string }[]) {
  if (!items.length) return;
  await db.transaction('r', db.notes, db.kv, async () => {
    const rows = await db.notes.bulkGet(items.map(r => r.id));
    const current = { ...ctx, ...await ctx.host.livePolicy(ctx.req) };
    const allowed = allowedFolderIds(current.settings, current.app.folders);
    rows.forEach((row, i) => {
      if (!row || !readableTask(row, current, undefined, allowed) || bodyRev(row.body) !== items[i]!.rev) {
        throw new BridgeError('not_found');
      }
    });
  });
}

function guardEdit(ctx: CallCtx, row: LocalNote) {
  const cb = ctx.host.cb;
  if (row.locked || row.archived) throw new BridgeError('read_only');
  if (cb.openNoteIds().has(row.id) || cb.hasBufferedTyping(row.id)) throw new BridgeError('in_use');
}

async function record(ctx: CallCtx, row: LocalNote, before?: LocalNote) {
  const { host, req } = ctx;
  if (before) await keepCurrentText(before, ctx.now, { by: 'bridge' });
  await appendBridgeLog(host.cb.account, { at: new Date(ctx.now).toISOString(), method: req.method,
    ids: [row.id], outcome: 'ok', client: req.client });
  const current = { ...ctx, ...await host.livePolicy(req) };
  if (!inScope(row, current) || (!before && req.params.folder == null && row.folderId !== current.settings.home)) {
    throw new BridgeError('not_found');
  }
  if (before) guardEdit(current, before);
}

async function reply(ctx: CallCtx, row: LocalNote, previous?: LocalNote) {
  ctx.host.recordCommittedWrite(ctx);
  try {
    if (previous) ctx.host.cb.recordEdit(row.id, previous, row.body);
  } finally { await ctx.host.afterWrite(); }
  const rev = bodyRev(row.body);
  await checkTaskReply(ctx, [{ id: row.id, rev }]);
  return { id: row.id, type: row.type, title: row.title, rev, task: taskWire(row), via: 'app' };
}

function scopeOf(ctx: CallCtx) {
  const scope = ctx.host.cb.taskScope?.();
  if (!scope || scope.owner !== ctx.host.cb.account) throw new BridgeError('not_allowed');
  const access = scope.access;
  return { ...scope, access: () => {
    ctx.host.assertAlive(ctx.req);
    if (!ctx.host.cb.isPro()) throw new BridgeError('not_pro');
    return access();
  } };
}

function only(params: Record<string, unknown>, permitted: string[]) {
  if (Object.keys(params).some(k => k !== 'account' && !permitted.includes(k))) throw new BridgeError('bad_request');
}

function refusal(error: unknown): never {
  if (error instanceof BridgeError) throw error;
  if (error instanceof TaskError) {
    if (error.reason === 'quota') throw new BridgeError('quota_exceeded');
    if (error.reason === 'stale') throw new BridgeError('conflict');
    if (error.reason === 'steps' || error.reason === 'invalid') throw new BridgeError('bad_request');
  }
  if (error instanceof TypeError) throw new BridgeError('bad_request');
  throw new BridgeError('not_found');
}

export const BRIDGE_TASK_ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'tasks.create', needs: 'add',
    handler: async (params, ctx) => {
      only(params, ['title', 'folder', 'notes', 'priority', 'due', 'time', 'start', 'steps', 'tags']);
      const scope = scopeOf(ctx);
      const title = asString(params.title)?.trim();
      const notes = params.notes === undefined ? '' : asString(params.notes);
      const { priority, due, start, time } = params;
      const tags = params.tags === undefined ? [] : asStringArray(params.tags);
      const steps = params.steps === undefined ? [] : asStringArray(params.steps);
      if (!title || title.replace(CONTROL_CHARS_RE, '') !== title || notes === null || !tags || !steps ||
        tags.length > BRIDGE_MAX_TAGS_PER_NOTE || steps.some(s => !s.trim() || s.replace(CONTROL_CHARS_RE, '') !== s) ||
        (priority !== undefined && priority !== 1 && priority !== 2 && priority !== 3) ||
        (due !== undefined && (typeof due !== 'string' || !isValidIsoDay(due))) ||
        (start !== undefined && (!due || typeof start !== 'string' || !isValidIsoDay(start) || start >= due)) ||
        (time !== undefined && (!due || !isTime(time))) ||
        (params.folder !== undefined && typeof params.folder !== 'string')) throw new BridgeError('bad_request');
      if (utf8Bytes(notes) > BRIDGE_MAX_BODY_BYTES) throw new BridgeError('too_large');
      if (notes && (notes.replace(BLOB_SCHEME_RE, '') !== notes || !(await import('@notes/clipper')).isSafeInboxMarkdown(notes))) {
        throw new BridgeError('bad_markdown');
      }
      const { app, settings } = await ctx.host.livePolicy(ctx.req);
      const folderId = typeof params.folder === 'string'
        ? resolveFolderParam(params.folder, settings, app.folders, allowedFolderIds(settings, app.folders)) : settings.home;
      const spaceId = folderId ? scope.access()?.folderSpace(folderId) : 'personal';
      if (!spaceId || !folderInScope(folderId, settings, app.folders) ||
          inSection({ type: 'taskItem', trashed: 0 }, app.protectedViews ?? [])) throw new BridgeError('not_found');
      const task: NewTask = { type: 'taskItem', id: crypto.randomUUID(), title, spaceId, folderId, notes, priority,
        tags: [...new Set(tags.map(normalizeTag).filter(Boolean))],
        steps: steps.map(text => ({ id: crypto.randomUUID(), title: text.trim(), checked: false })),
        ...(due && { reminder: { day: due, start, time } }) };
      ctx.host.checkWriteRate(ctx.now, 1);
      const [row] = await createTasks(scope, [task], rows => record(ctx, rows[0]!)).catch(refusal);
      return reply(ctx, row!);
    },
  },
  {
    method: 'tasks.complete', needs: 'edit',
    handler: async (params, ctx) => {
      only(params, ['id', 'base', 'finishSteps']);
      const scope = scopeOf(ctx);
      const id = asString(params.id)?.trim();
      const base = asString(params.base);
      if (!id || !base || (params.finishSteps !== undefined && typeof params.finishSteps !== 'boolean')) {
        throw new BridgeError('bad_request');
      }
      const before = await db.notes.get(id);
      if (!before || !readableTask(before, ctx)) throw new BridgeError('not_found');
      guardEdit(ctx, before);
      const rev = bodyRev(before.body);
      if (rev !== base || taskWire(before).completed) throw new BridgeError('conflict', { rev });
      ctx.host.checkWriteRate(ctx.now, 1);
      const result = await changeTasks(scope, [before], { kind: 'complete', finishSteps: params.finishSteps === true },
        new Date(ctx.now), rows => record(ctx, rows[0]!, before)).catch(refusal);
      return reply(ctx, result.rows[0]!, before);
    },
  },
];
