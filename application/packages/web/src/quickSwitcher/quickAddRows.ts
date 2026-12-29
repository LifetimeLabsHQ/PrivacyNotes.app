import type { LocalNote } from '../db';
import type { QuickAdd, QuickAddType } from '../quickAdd';
import type { SwitcherMode } from '../switcherQuery';
import type { AppendTaskPreviews, BlockReason, QuickAddReadCtx, QuickSwitcherProps, Row, ShellT } from './types';
import { APPEND_LIMIT, EXAMPLES, MAKERS, SYNTAX } from './types';
import { KANBAN_BODY } from '../tasks/kanbanSync';
import { editedAtOf, journalOn } from '../notesViewUtils';
import { appendLines, splitAppend } from '../switcherQuery';
import i18n, { activeLocale } from '../i18n';
import { parseQuickAdd, readWords } from '../quickAdd';
import { quickAddContext } from '../quickAddContext';
import { parseTaskInput, previewQuickTaskWithCtx, taskPreviewOf, type TaskReading } from '../quickTaskLine';
import { foldForMatch, textTermsMatcher } from '../textMatch';
import { toLocalIso } from '../intlFormat';
import { defaultEventTimes } from '../schedule';
import { defaultAllDayAlertAt } from '../scheduleText';
import { hhmm } from '../localDate';
import { loadLocalSettings } from '../userSettings';

// The words that open the quick add as "+" does: English everywhere, and
// the reader's own from the quick add catalog.
export function buildAddWords(hasQuickAdd: boolean): string[] {
  if (!hasQuickAdd) return [];
  const bundle = (lng: string) => (i18n.getResourceBundle(lng, 'quickAdd') as { words?: Record<string, string> } | undefined)?.words;
  const english = bundle('en') ?? {};
  return [...new Set([...readWords(english, english).add, ...readWords(bundle(activeLocale()), english).add])];
}

// "milk, eggs >> groc": the Create rows read the text, the Add rows the name.
// ">>" reads the same with or without the "+": a title seldom holds it.
// A jump typed as a whole title ("Tom >> Jerry") opens that item.
export function resolveAppend(args: {
  creating: boolean;
  mode: SwitcherMode;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  quickAdd: QuickSwitcherProps['quickAdd'];
  q: string;
  notes: LocalNote[];
  titleOf: QuickSwitcherProps['titleOf'];
}): { text: string; target: string } | null {
  const { creating, mode, actionsFor, quickAdd, q, notes, titleOf } = args;
  if (!(creating || (mode === 'jump' && !actionsFor && quickAdd))) return null;
  const split = splitAppend(q);
  if (!split || creating) return split;
  const whole = foldForMatch(q);
  return notes.some((n) => n.trashed !== 1 && foldForMatch(titleOf(n).trim()) === whole) ? null : split;
}

export function buildQuickAddReadCtx(
  quickAdd: QuickSwitcherProps['quickAdd'],
  spaces?: QuickAddReadCtx['spaces'],
): QuickAddReadCtx | null {
  return quickAdd ? { ...quickAddContext(), spaces } : null;
}

// In the quick add, the items that hold the title the words leave: "+Dentist
// fri 3pm" shows the Dentist that exists, so it is opened, not made twice.
export function resolveItemText(
  creating: boolean,
  readCtx: QuickAddReadCtx | null,
  quickAdd: QuickSwitcherProps['quickAdd'],
  q: string,
  createText: string,
): string {
  if (!creating || !readCtx || !quickAdd) return q;
  return parseQuickAdd(createText, {
    ...readCtx,
    today: toLocalIso(new Date()),
    folders: quickAdd.folders,
    ...(quickAdd.allowedParts ? { only: quickAdd.allowedParts } : {}),
  }).title.trim();
}

export function buildCreateRows(args: {
  quickAdd: QuickSwitcherProps['quickAdd'];
  readCtx: QuickAddReadCtx | null;
  commandMode: boolean;
  helpMode: boolean;
  scope: 'tags' | 'folders' | null;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  creating: boolean;
  q: string;
  createText: string;
  /** How much each Create row was picked for plain words on this device (readPicks). */
  learned?: (type: QuickAddType) => number;
}): Row[] {
  const { quickAdd, readCtx, commandMode, helpMode, scope, actionsFor, creating, q, createText, learned } = args;
  if (!quickAdd || !readCtx || commandMode || helpMode || scope || actionsFor || (!q && !creating)) return [];
  // A cell's day and hour belong to the "+" it opened: Backspace over the
  // "+" leaves them behind, and a "+" typed again brings them back.
  const defaultDay = creating ? quickAdd.defaultDay : undefined;
  const now = new Date();
  const ctx = {
    ...readCtx,
    today: toLocalIso(now),
    now: hhmm(now),
    defaultDay,
    folders: quickAdd.folders,
    ...(quickAdd.allowedParts ? { only: quickAdd.allowedParts } : {}),
  };
  // Each row reads the words for its own type, so it shows only what that
  // type keeps: a task list takes no repeat, a journal entry no span.
  const read = (as: QuickAddType): QuickAdd => {
    const parsed = parseQuickAdd(createText, { ...ctx, as });
    // A cell gave a day (and an hour): it fills what the words leave out.
    if (!parsed.day && defaultDay) parsed.day = defaultDay;
    if (!parsed.time && defaultDay && quickAdd.time && parsed.day === defaultDay) {
      parsed.time = quickAdd.time;
      if (quickAdd.timeEnd) parsed.timeEnd = quickAdd.timeEnd;
    }
    // Single-day new events default to the next rounded hour (1h span)
    // instead of All day; multi-day spans stay All day.
    if (as === 'event' && !parsed.time && !parsed.end) {
      const slot = defaultEventTimes(now);
      parsed.time = slot.time;
      parsed.timeEnd = slot.timeEnd;
    }
    return parsed;
  };
  const plain = read('event');
  // A bare, unquoted task command opens capture. Search and the other
  // creation rows still treat the same single word as a literal title.
  const taskCommand = creating && quickAdd.tasks?.enabled && q === createText &&
    ctx.words.task.includes(foldForMatch(q.trim()));
  const reading = quickAdd.tasks?.enabled ? parseTaskInput(taskCommand ? '' : createText,
    { ...ctx, defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar) },
    !!quickAdd.alertsUnlocked, 'ninja', quickAdd) : undefined;
  // A word of a day or a time (or a calendar cell's day) makes an event
  // first. Plain words make a note first, with or without "+", unless
  // this device mostly makes something else from plain words: then that leads,
  // as Alfred learns. The note starts one pick ahead, so a single other pick
  // does not turn the habit. Priority alone points to a task list first.
  const dated = plain.parts.some((p) => p.kind !== 'tag' && p.kind !== 'folder' && p.kind !== 'space' && p.kind !== 'priority');
  const learn = !taskCommand && !plain.type && !plain.priority && !dated && !defaultDay;
  const habit = (['note', 'event', 'task', 'journal'] as const)
    .map((type, i) => ({ type, i, w: (learned?.(type) ?? 0) + (type === 'note' ? 1 : 0) }))
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .map((x) => x.type);
  const first: QuickAddType = taskCommand ? 'task' : plain.type ?? (plain.priority && !dated && !defaultDay ? 'task' : dated || defaultDay ? 'event' : habit[0]!);
  const order = learn ? habit : [first, ...(['event', 'note', 'task', 'journal'] as const).filter((x) => x !== first)];
  const allowed = quickAdd.allowedTypes ? order.filter((type) => quickAdd.allowedTypes!.has(type)) : order;
  return allowed
    .map((type, k): Row => ({ kind: 'create', type,
      parsed: type === 'event' ? plain : type === 'task' && reading ? reading.parsed : read(type),
      ...(type === 'task' && reading ? { reading } : {}), lead: k === 0, ...(learn ? { learn } : {}) }));
}

export function buildMakeRows(
  creating: boolean,
  append: { text: string; target: string } | null,
  quickAdd: QuickSwitcherProps['quickAdd'],
  createText: string,
  webAddress: string | null,
): Row[] {
  if (!creating || append || !quickAdd) return [];
  return MAKERS.filter((m) => quickAdd.makers[m.id]).map((maker): Row => ({
    kind: 'make',
    maker,
    text: maker.takes === 'url' ? (webAddress ?? '') : maker.takes === 'name' ? createText : '',
  }));
}

// "text >> name": the items the text can go into, best match first. With no
// name yet, the day's journal entry and the task lists opened last.
export function buildAppendRows(args: {
  readCtx?: QuickAddReadCtx | null;
  append: { text: string; target: string } | null;
  quickAdd: QuickSwitcherProps['quickAdd'];
  notes: LocalNote[];
  recentIds: string[];
  titleOf: QuickSwitcherProps['titleOf'];
  bodyOf: QuickSwitcherProps['bodyOf'];
}): Row[] {
  const { append, quickAdd, notes, recentIds, titleOf, bodyOf } = args;
  if (!append || !quickAdd) return [];
  // Keep quotes on task lines so `formatQuickTask` honors keep-as-text quotes,
  // unless plainAppend writes straight text without a downstream task parser.
  const lines = appendLines(append.text, !quickAdd.plainAppend);
  if (!lines.length) return [];
  const recentRank = new Map(recentIds.map((id, i) => [id, i]));
  const byRecency = (a: LocalNote, b: LocalNote) =>
    (recentRank.get(a.id) ?? Infinity) - (recentRank.get(b.id) ?? Infinity) ||
    editedAtOf(b).localeCompare(editedAtOf(a));
  // ">>" writes only into a note, a task list or a journal entry it may
  // change. A Kanban board is a task too, but its cards live in columns: a
  // line added at its end would land outside the board.
  const blockedWhy = (n: LocalNote): BlockReason | null => {
    if (n.trashed === 1) return 'trash';
    const body = bodyOf(n);
    if (body === null) return 'pin';
    if (n.type === 'taskGroup' && !quickAdd.tasks?.enabled) return 'readOnly';
    if (n.locked === 1) return 'readOnly';
    if (KANBAN_BODY.test(body) || quickAdd.isBoard?.(n)) return 'board';
    if (n.archived === 1) return 'archived';
    return null;
  };
  const sources = quickAdd.tasks ? [...notes.filter(n => n.type !== 'taskGroup'), ...quickAdd.tasks.groups] : notes;
  const kinds = sources.flatMap((n) => (
    (n.type === 'note' || n.type === 'task' || n.type === 'journal' || (quickAdd.tasks && n.type === 'taskGroup'))
    && (!quickAdd.allowedTypes || (n.type !== 'taskGroup' && quickAdd.allowedTypes.has(n.type)))
      ? [{ n, why: blockedWhy(n) }]
      : []
  ));
  const now = new Date();
  const ctx = quickAdd.tasks ? { ...(args.readCtx ?? quickAddContext()), folders: quickAdd.folders, today: toLocalIso(now), now: hhmm(now),
    defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar) } : null;
  const cache = new Map<boolean, TaskReading[]>();
  function readings(list: boolean) {
    if (!ctx) return;
    const cached = cache.get(list);
    if (cached) return cached;
    const result = lines.map(line => parseTaskInput(line, ctx, !!quickAdd?.alertsUnlocked, list ? 'item' : 'line'));
    cache.set(list, result);
    return result;
  }
  const open = kinds.flatMap((k) => (k.why ? [] : [k.n]));
  let targets: { n: LocalNote; why: BlockReason | null; exact?: boolean }[];
  if (append.target) {
    // A named item that takes no text is listed too, with the reason, in
    // its rank: Enter on it adds nothing, and never makes a second list of
    // the same name that would hold the text without its protection.
    const match = textTermsMatcher(append.target);
    const want = foldForMatch(append.target);
    const exact = (n: LocalNote) => foldForMatch(titleOf(n).trim()) === want;
    targets = kinds
      .flatMap((k) => {
        const m = match(titleOf(k.n));
        return m ? [{ ...k, rank: m.rank, exactPhrase: m.exactPhrase, exact: exact(k.n) }] : [];
      })
      .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.exactPhrase) - Number(a.exactPhrase) || b.rank - a.rank || Number(!!a.why) - Number(!!b.why) || byRecency(a.n, b.n));
    // A name no item has: the list it names, made with the lines in it, so
    // the ">>" never ends in nothing (unless task lists are disabled in this Space).
    if (!targets.some((h) => !h.why || h.exact)) {
      if (quickAdd.allowedTypes && !quickAdd.allowedTypes.has('task')) {
        return targets.length
          ? targets.slice(0, APPEND_LIMIT).map((h): Row => ({ kind: 'appendBlocked', n: h.n, why: h.why! }))
          : [{ kind: 'appendNone' }];
      }
      return [{ kind: 'appendNew', title: append.target, lines, ...(ctx && { readings: readings(true) }) }, ...targets.slice(0, APPEND_LIMIT - 1).map((h): Row => ({ kind: 'appendBlocked', n: h.n, why: h.why! }))];
    }
  } else {
    const today = journalOn(open, toLocalIso(new Date()));
    targets = [...(today ? [today] : []), ...open.filter((n) => n.type === 'task' || n.type === 'taskGroup').sort(byRecency)].map((n) => ({ n, why: null }));
  }
  // No name, and nothing that takes text: say so, and how a list is made.
  if (!targets.length) return [{ kind: 'appendNone' }];
  const ambiguous = ctx && append.target && targets.filter(target => target.exact).length > 1;
  return targets.slice(0, APPEND_LIMIT).map(({ n, why, exact }): Row => {
    if (why) return { kind: 'appendBlocked', n, why };
    const asTasks = n.type === 'task' || n.type === 'taskGroup';
    return { kind: 'append', n, lines: asTasks ? lines : [append.text], asTasks,
      ...(ambiguous && exact && { clarify: true }), ...(ctx && asTasks && { readings: readings(n.type === 'taskGroup') }) };
  });
}

// Live preview of priority, reminder, repeat, and plain-words hints for ">>" task rows.
export function buildAppendTaskPreviews(
  append: { text: string; target: string } | null,
  quickAdd: QuickSwitcherProps['quickAdd'],
  readCtx: QuickAddReadCtx | null,
  rows?: Row[],
): AppendTaskPreviews | null {
  if (!append || !quickAdd || !readCtx || quickAdd.plainAppend) return null;
  const rawLines = appendLines(append.text, true);
  if (!rawLines.length) return null;
  const plainLines = appendLines(append.text);
  const nowDate = new Date();
  const today = toLocalIso(nowDate);
  const ctx = { ...readCtx, today, now: hhmm(nowDate), defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar) };
  const allowReminder = quickAdd.alertsUnlocked ?? true;
  const source = rows?.find(row => row.kind === 'append' && row.n.type === 'task' && row.readings);
  const readings = source?.kind === 'append' && source.readings;
  const items = rawLines.map((raw, idx) => {
    const saved = readings && readings[idx];
    const preview = saved ? taskPreviewOf(saved, today) : previewQuickTaskWithCtx(raw, ctx, allowReminder);
    const fullReminder = !allowReminder ? (previewQuickTaskWithCtx(raw, ctx, true)?.reminder ?? null) : null;
    const lockedReminder = fullReminder?.time ? fullReminder : null;
    return { raw, plain: plainLines[idx] ?? raw, preview, lockedReminder };
  });
  const hasAny = items.some((x) => x.preview || x.lockedReminder);
  const parts = items.flatMap((x) => x.preview?.shownParts ?? []);
  const hints = items.map((x) => x.preview?.hint).filter((h): h is string => !!h);
  return { items, today, hasAny, parts, plainHint: hints.length ? hints.join(', ') : null };
}

// Whole sentences, each with what it becomes: a click types it.
export function buildExampleRows(
  creating: boolean,
  quickAdd: QuickSwitcherProps['quickAdd'],
  q: string,
  readCtx: QuickAddReadCtx | null,
  tShell: ShellT,
): Row[] {
  if (!creating || !quickAdd || q || !readCtx) return [];
  const only = quickAdd.allowedParts;
  return Array.from({ length: EXAMPLES }, (_, k): Row => {
    const text = tShell(`quickAdd.examples.${k + 1}`);
    const parsed = parseQuickAdd(text, { ...readCtx, today: toLocalIso(new Date()), folders: quickAdd.folders, ...(only ? { only } : {}) });
    return { kind: 'example', n: k + 1, text, parsed };
  });
}

export function buildSyntaxRows(
  creating: boolean,
  quickAdd: QuickSwitcherProps['quickAdd'],
  q: string,
): Row[] {
  if (!creating || !quickAdd || q) return [];
  const allowed = quickAdd.allowedParts ? new Set(quickAdd.allowedParts) : null;
  return [
    ...SYNTAX
      .filter((s) => (
        (s.id !== 'space' || quickAdd.spaces)
        && (!allowed || ((s.id !== 'alert' || allowed.has('alert')) && (s.id !== 'priority' || allowed.has('priority'))))
      ))
      .map((s): Row => ({ kind: 'syntax', id: s.id })),
    { kind: 'syntaxApps' },
  ];
}
