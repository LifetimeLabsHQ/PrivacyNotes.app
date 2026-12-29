import { standaloneOf } from '../tasks/standaloneProjection';
import type { LocalNote } from '../db';
import { notesById } from '../notesById';
import type { SwitcherMode } from '../switcherQuery';
import type { TextTermsMatch } from '../textMatch';
import type { QuickAddReadCtx, QuickSwitcherProps, Row } from './types';
import { FILTERS_LIMIT, FORMULA_EXAMPLES, LIMIT, SNIPPET_TYPES, TEXT_LIMIT, TEXT_MIN, TEXT_SCAN } from './types';
import { editedAtOf, isHealthOnlyJournal, journalOn, noteMatchesStrictTerms } from '../notesViewUtils';
import { indexedBodyText, indexedPlaceText, notesHolding, searchIndexReady, searchNotes } from '../search';
import { formNotesSnippet } from '../searchSnippets';
import { hasAdvancedQuerySyntax, requestSearchQuery, searchQueryModule } from '../search/lazySearch';
import { bodySnippet, dayOfQuery, spanOfQuery, textHit } from '../switcherQuery';
import { parseQuickAdd } from '../quickAdd';
import { foldForMatch, queryMatchesFields, textMatcher, textTermsMatcher } from '../textMatch';
import { toLocalIso } from '../intlFormat';
import { LOREM_PRESETS, parseLoremQuery } from '../loremIpsum';
import { normalizeTag } from '../notesRepo';
import { commandScore } from '../commandPalette';
import { evaluateTable } from '../tableFormula';
import { foldText } from '../textFold';

function lazyLookup(notes: readonly LocalNote[]) {
  let rows: ReadonlyMap<string, LocalNote> | undefined;
  return (id: string) => (rows ??= notesById(notes)).get(id);
}

export function switcherSearch(notes: readonly LocalNote[]) {
  const live = notes.filter((n) => n.trashed !== 1 && !isHealthOnlyJournal(n));
  const findLive = lazyLookup(live);
  // Plain text checks visibility after resolving the last row for an ID.
  const find = live.length === notes.length ? findLive : lazyLookup(notes);
  return { live, find, findLive };
}

export type SwitcherSearch = ReturnType<typeof switcherSearch>;

export function buildItemRows(args: {
  commandMode: boolean;
  helpMode: boolean;
  scope: 'tags' | 'folders' | null;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  itemText: string;
  search: SwitcherSearch;
  recentIds: string[];
  currentItemId?: string;
  titleOf: QuickSwitcherProps['titleOf'];
  files: QuickSwitcherProps['files'];
  markdown: QuickSwitcherProps['markdown'];
}): Row[] {
  const { commandMode, helpMode, scope, actionsFor, q, itemText, search, recentIds, titleOf, files, markdown } = args;
  if (commandMode || helpMode || scope || actionsFor || (q && !itemText)) return [];
  const { live } = search;
  const recentRank = new Map(recentIds.map((id, i) => [id, i]));
  const byRecency = (a: LocalNote, b: LocalNote) =>
    (recentRank.get(a.id) ?? Infinity) - (recentRank.get(b.id) ?? Infinity) ||
    editedAtOf(b).localeCompare(editedAtOf(a));
  if (!q) {
    // O(N) top-K selection instead of sorting the entire vault with localeCompare.
    const recent: LocalNote[] = [];
    const rankOf = (n: LocalNote) => recentRank.get(n.id) ?? Infinity;
    const isEarlier = (a: LocalNote, b: LocalNote) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra < rb;
      return editedAtOf(a) > editedAtOf(b);
    };
    for (const n of live) {
      if (recent.length === LIMIT && !isEarlier(n, recent[LIMIT - 1]!)) continue;
      let idx = Math.min(recent.length, LIMIT - 1);
      while (idx > 0 && isEarlier(n, recent[idx - 1]!)) {
        recent[idx] = recent[idx - 1]!;
        idx--;
      }
      recent[idx] = n;
    }
    // Enter switches back to the last item. Never promote a URL to the default.
    if (args.currentItemId && recent[0]?.id === args.currentItemId) {
      const previous = recent.findIndex((n, i) => i > 0 && n.type !== 'link');
      if (previous > 0) recent.unshift(...recent.splice(previous, 1));
    }
    return recent.map((n): Row => ({ kind: 'item', n, m: null }));
  }
  const match = textTermsMatcher(itemText);
  // A Markdown file has no note behind it, so it sorts after the items of
  // the same rank.
  type Hit = { row: Row; m: TextTermsMatch; n?: LocalNote; exact?: boolean };
  const hits: Hit[] = [];
  for (const n of live) {
    const title = titleOf(n);
    const m = match(title);
    // A title typed whole leads the ones it starts: "Plan" before "Planet".
    if (m) hits.push({ row: { kind: 'item', n, m }, m, n, exact: m.exactPhrase && m.start === 0 && m.end >= title.trimEnd().length });
  }
  const titled = new Set(hits.map((h) => h.n!.id));
  // Attachments only: a picture's name is made from its note's title. A
  // file that is its own item and already matched by title is not repeated.
  for (const f of files) {
    if (f.kind !== 'attachment') continue;
    const n = search.findLive(f.noteId);
    if (!n || (f.standalone && titled.has(f.noteId))) continue;
    const m = match(f.name);
    if (m) hits.push({ row: { kind: 'file', f, m }, m, n });
  }
  for (const e of markdown?.entries ?? []) {
    const title = e.relPath.slice(e.relPath.lastIndexOf('/') + 1);
    const m = match(title);
    if (m) hits.push({ row: { kind: 'markdown', e, title, m }, m });
  }
  return hits
    .sort((a, b) =>
      Number(b.m.exactPhrase) - Number(a.m.exactPhrase) ||
      b.m.rank - a.m.rank ||
      Number(!!b.exact) - Number(!!a.exact) ||
      (a.n && b.n ? byRecency(a.n, b.n) : a.n ? -1 : b.n ? 1 : 0))
    .slice(0, LIMIT)
    .map((h) => h.row);
}

// The items that hold the query in their text and not in their title, in
// the list search's own order (the same index, plus substring and compound
// matches from `notesHolding`). The index never read a body behind the PIN,
// and `bodyOf` keeps its snippet out too. A structured query (`tag:work
// encryption`, `type:task -is:archived`, `roadmap #work`) is read by the
// list's own engine instead; a leading "#" is still the tag picker.
export function buildTextRows(args: {
  mode: SwitcherMode;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  items: Row[];
  search: SwitcherSearch;
  titleOf: QuickSwitcherProps['titleOf'];
  bodyOf: QuickSwitcherProps['bodyOf'];
  folders?: readonly { id: string; name: string; parentId: string | null }[];
  isolated?: boolean;
}): Row[] {
  const { mode, actionsFor, q, items, search, titleOf, bodyOf, folders, isolated = false } = args;
  if (mode !== 'jump' || actionsFor || q.length < TEXT_MIN) return [];
  if (!isolated && !searchIndexReady()) return [];
  const titled = new Set(items.flatMap((r) => (r.kind === 'item' ? [r.n.id] : [])));
  if (hasAdvancedQuerySyntax(q)) return structuredTextRows(q, search.live, titled, bodyOf, folders, isolated);
  const visibleMetaMatch = queryMatchesFields(q);
  const out: Row[] = [];
  let looked = 0;
  if (isolated) {
    // Pure in-memory scan over the isolated room's items using redacted indexedBodyText,
    // never touching the global private MiniSearch index or raw Vault secrets.
    for (const n of search.live) {
      if (titled.has(n.id) || n.trashed === 1 || isHealthOnlyJournal(n)) continue;
      const body = bodyOf(n);
      if (body === null) continue;
      const safeBody = indexedBodyText(n);
      const placeText = indexedPlaceText(n);
      if (!visibleMetaMatch([titleOf(n), safeBody, ...n.tags, placeText])) continue;
      if (!noteMatchesStrictTerms(n, q)) continue;
      if (++looked > TEXT_SCAN) break;
      const place = bodySnippet(placeText, q);
      if (place) {
        out.push({ kind: 'text', n, snippet: place, place: true });
        if (out.length >= TEXT_LIMIT) break;
        continue;
      }
      const markdown = n.type === 'taskItem' || SNIPPET_TYPES.has(n.type);
      const hit = markdown ? textHit(safeBody, q, true) : { snippet: formNotesSnippet(n, q) };
      if (hit) {
        out.push({ kind: 'text', n, snippet: hit.snippet });
        if (out.length >= TEXT_LIMIT) break;
        continue;
      }
      if (n.tags.length > 0 && visibleMetaMatch([titleOf(n), ...n.tags])) {
        out.push({ kind: 'text', n, snippet: null });
        if (out.length >= TEXT_LIMIT) break;
      }
    }
    return out;
  }
  const ranked = searchNotes(q);
  const seen = new Set<string>(ranked);
  const candidateIds: string[] = [...ranked];
  for (const id of notesHolding(q)) {
    if (!seen.has(id)) {
      seen.add(id);
      candidateIds.push(id);
    }
  }
  for (const id of candidateIds) {
    if (titled.has(id)) continue;
    const n = search.find(id);
    if (!n || n.trashed === 1 || isHealthOnlyJournal(n)) continue;
    const body = bodyOf(n);
    if (body === null) continue;
    // Bound snippet work on markup-heavy queries after skipping unavailable rows.
    if (++looked > TEXT_SCAN) break;
    if (!noteMatchesStrictTerms(n, q)) continue;
    // The name of its place first: it is short, and it says at once why
    // the item is listed.
    const place = bodySnippet(indexedPlaceText(n), q);
    if (place) {
      out.push({ kind: 'text', n, snippet: place, place: true });
      if (out.length >= TEXT_LIMIT) break;
      continue;
    }
    const markdown = n.type === 'taskItem' || SNIPPET_TYPES.has(n.type);
    const hit = markdown ? textHit(body, q, true) : { snippet: formNotesSnippet(n, q) };
    if (hit) {
      out.push({ kind: 'text', n, snippet: hit.snippet });
      if (out.length >= TEXT_LIMIT) break;
      continue;
    }
    // Title + header tags match (e.g. one word in title, another in tags,
    // nothing in body): still visible to the reader, never hidden markup.
    if (n.tags.length > 0 && visibleMetaMatch([titleOf(n), ...n.tags])) {
      out.push({ kind: 'text', n, snippet: null });
      if (out.length >= TEXT_LIMIT) break;
    }
  }
  return out;
}

// The rows of a structured query. An item whose body `bodyOf` withholds is
// gated: the engine reads its gated copy (title and header tags, no body and
// no trackers), so no filter and no negation can tell what the gate keeps.
function structuredTextRows(
  q: string,
  notes: LocalNote[],
  titled: ReadonlySet<string>,
  bodyOf: QuickSwitcherProps['bodyOf'],
  folders: readonly { id: string; name: string; parentId: string | null }[] | undefined,
  isolated = false,
): Row[] {
  const engine = searchQueryModule();
  if (!engine) {
    requestSearchQuery();
    return [];
  }
  const isGated = (n: LocalNote) => bodyOf(n) === null;
  const folderPaths = switcherFolderPaths(folders);
  const live = titled.size ? notes.filter((n) => !titled.has(n.id)) : notes;
  const words = engine.extractPositiveSearchText(q);
  const out: Row[] = [];
  for (const n of engine.filterByQuery(q, live, { isGated, folderPaths, ...(isolated ? {} : { rank: searchNotes }) })) {
    const body = bodyOf(n);
    const markdown = n.type === 'taskItem' || SNIPPET_TYPES.has(n.type);
    const snippet = body !== null && words
      ? (markdown ? (textHit(indexedBodyText(n), words, true)?.snippet ?? null) : formNotesSnippet(n, words))
      : null;
    out.push({ kind: 'text', n, snippet });
    if (out.length >= TEXT_LIMIT) break;
  }
  return out;
}

/** Folder id to its path of names (`Work/Projects`), for the structured query's `folder:`. */
export function switcherFolderPaths(folders: readonly { id: string; name: string; parentId: string | null }[] | undefined): Map<string, string> {
  const pathOf = buildFolderPathLookup(folders);
  return new Map((folders ?? []).map((f) => [f.id, [pathOf(f), f.name].filter(Boolean).join('/').replace(/\s*\/\s*/g, '/')]));
}

// Use the same body gate and allowlist as the search snippets. A structured
// record can have a human-readable list excerpt and still contain secrets.
export function previewItem(row: Row | undefined, bodyOf: QuickSwitcherProps['bodyOf']): LocalNote | null {
  if (row?.kind !== 'item' && row?.kind !== 'text') return null;
  if (row.n.type === 'taskItem') {
    if (row.n.trackers?.taskState !== 'open' || bodyOf(row.n) === null) return null;
    return standaloneOf(row.n).kind === 'task' ? row.n : null;
  }
  if (!SNIPPET_TYPES.has(row.n.type) || !bodyOf(row.n)) return null;
  return row.n;
}

// Menu parents have an empty handler. Open them in place, or find their
// children by name and extension without having to open the parent first.
export function buildActionRows(
  actionsFor: { n: LocalNote; submenu?: string } | null,
  actionsOf: QuickSwitcherProps['actionsOf'],
  q: string,
  target?: string,
): Row[] {
  if (!actionsFor || !actionsOf || (target !== undefined && q.length < 2)) return [];
  const menu = actionsOf(actionsFor.n);
  const parent = actionsFor.submenu && menu.find((item) => 'onSelect' in item && item.label === actionsFor.submenu);
  const items = actionsFor.submenu ? (parent && 'submenu' in parent && parent.submenu) || [] : menu;
  const match = q ? textTermsMatcher(q) : null;
  const folded = foldForMatch(q);
  type Action = Extract<Row, { kind: 'action' }>;
  const rows: Action[] = [];
  const add = (item: typeof menu[number], parentName = '') => {
    if (!('onSelect' in item) || item.disabled || (target !== undefined && item.destructive)) return;
    const name = typeof item.label === 'string' ? item.label : '';
    const extension = item.shortcut?.startsWith('.') ? ' ' + item.shortcut : '';
    const label = (parentName ? parentName + ' · ' : '') + name + extension;
    const m = match?.(label) ?? null;
    if (match && !m) return;
    rows.push({ kind: 'action', item, label, m, score: commandScore(m, folded === foldForMatch(name)), target });
  };
  for (const item of items) {
    add(item);
    if (!match || !('submenu' in item) || !item.submenu || item.disabled || typeof item.label !== 'string' || match(item.label)) continue;
    // In the global command list an extension alone must not start an export.
    if (target !== undefined && !folded.startsWith(foldForMatch(item.label) + ' ')) continue;
    for (const sub of item.submenu) add(sub, item.label);
  }
  return rows.sort((a, b) => b.score - a.score);
}

// Only standalone expressions belong here. There is no grid to resolve a
// cell or range against, and RAND would retain the formula in its roll cache.
export function buildCalculationRows(q: string, canInsert: boolean): Row[] {
  const out: Row[] = [];
  for (const [label, expression] of q ? [[null, q] as const] : FORMULA_EXAMPLES) {
    if (expression.length > 256 || /[a-z]\d|:|\brand\b/i.test(expression)) continue;
    const value = evaluateTable([['=' + expression]])[0]?.[0];
    if (!value || !('value' in value)) continue;
    const result = String(Number.isInteger(value.value) ? value.value : Number(value.value.toPrecision(15)));
    if (label) out.push({ kind: 'formula', label, expression, result });
    else {
      out.push({ kind: 'calculation', action: 'copy', result });
      if (canInsert) out.push({ kind: 'calculation', action: 'insert', result });
    }
  }
  return out;
}

// A folder's place in the tree, so two folders of one name read apart.
export function buildFolderPathLookup(
  folders: readonly { id: string; name: string; parentId: string | null }[] | undefined,
): (f: { parentId: string | null }) => string {
  const byId = new Map((folders ?? []).map((f) => [f.id, f]));
  return (f: { parentId: string | null }) => {
    const names: string[] = [];
    for (let p = f.parentId ? byId.get(f.parentId) : undefined; p && names.length < 8; p = p.parentId ? byId.get(p.parentId) : undefined) {
      names.unshift(p.name);
    }
    return names.join(' / ');
  };
}

export function buildTagRows(
  filters: QuickSwitcherProps['filters'],
  commandMode: boolean,
  helpMode: boolean,
  scope: 'tags' | 'folders' | null,
  q: string,
): Row[] {
  if (!filters || commandMode || helpMode || scope === 'folders' || (!scope && !q)) return [];
  const match = q ? textMatcher(q) : null;
  const hits: { row: Row; rank: number }[] = [];
  const folded = foldForMatch(q);
  for (const [tag, count] of filters.tags) {
    const m = match ? match(tag) : null;
    if (match && !m) continue;
    hits.push({ row: { kind: 'tag', tag, count, favorite: filters.favoriteTags.has(tag), m }, rank: commandScore(m, !!m && foldForMatch(tag) === folded) });
  }
  // The sidebar's order among equal ranks: the sort is stable.
  const rows = hits.sort((a, b) => b.rank - a.rank).slice(0, scope ? LIMIT : FILTERS_LIMIT).map((h) => h.row);
  // Untagged closes the list, as it closes the sidebar's tags, and only while
  // a note has no tag.
  const untagged = filters.untagged;
  const um = untagged && match ? match(untagged.label) : null;
  if (untagged && untagged.count > 0 && (!match || um)) rows.push({ kind: 'untagged', label: untagged.label, count: untagged.count, m: um });
  return rows;
}

export function buildFolderRows(
  filters: QuickSwitcherProps['filters'],
  commandMode: boolean,
  helpMode: boolean,
  scope: 'tags' | 'folders' | null,
  q: string,
  folderPath: (f: { parentId: string | null }) => string,
): Row[] {
  if (!filters || commandMode || helpMode || scope === 'tags' || (!scope && !q)) return [];
  const match = q ? textMatcher(q) : null;
  const hits: { row: Row; rank: number }[] = [];
  const folded = foldForMatch(q);
  for (const f of filters.folders) {
    const m = match ? match(f.name) : null;
    if (match && !m) continue;
    hits.push({ row: { kind: 'folder', id: f.id, name: f.name, path: folderPath(f), m }, rank: commandScore(m, !!m && foldForMatch(f.name) === folded) });
  }
  return hits.sort((a, b) => b.rank - a.rank).slice(0, scope ? LIMIT : FILTERS_LIMIT).map((h) => h.row);
}

// A name no tag or folder has yet, offered under the hits in "#" and "/".
export function buildNewFilterRows(
  filters: QuickSwitcherProps['filters'],
  scope: 'tags' | 'folders' | null,
  q: string,
): Row[] {
  if (!filters || !scope || !q) return [];
  if (scope === 'tags') {
    if (!filters.onCreateTag) return [];
    const tag = normalizeTag(q);
    return tag && !filters.tags.some(([t]) => t === tag) ? [{ kind: 'newFilter', scope, name: tag }] : [];
  }
  if (!filters.onCreateFolder) return [];
  const name = q.trim();
  return filters.folders.some((f) => foldText(f.name) === foldText(name)) ? [] : [{ kind: 'newFilter', scope, name }];
}

// Inline Lorem ipsum generator (`lorem`, `lorem 3p`, `lorem 50w`, `lorem 3s`)
// in both jump mode (Copy first) and `+` quick-add mode (New note first).
export function buildLoremRows(args: {
  lorem: QuickSwitcherProps['textTools'];
  mode: SwitcherMode;
  creating: boolean;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  append: { text: string; target: string } | null;
  q: string;
}): Row[] {
  const { lorem, mode, creating, actionsFor, append, q } = args;
  if (!lorem || !(mode === 'jump' || creating) || actionsFor || append || !q) return [];
  const parsed = parseLoremQuery(q);
  if (!parsed) return [];
  const canCreate = Boolean(lorem.onCreate);
  if (creating) {
    if (parsed.explicit) {
      return [
        ...(canCreate ? [{ kind: 'lorem', spec: parsed, action: 'create' } as Row] : []),
        { kind: 'lorem', spec: parsed, action: 'copy' },
        ...(lorem.canInsert ? [{ kind: 'lorem', spec: parsed, action: 'insert' } as Row] : []),
      ];
    }
    return [
      ...(canCreate ? [
        { kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'create' } as Row,
        { kind: 'lorem', spec: { unit: 'paragraphs', count: 3 }, action: 'create' } as Row,
      ] : []),
      { kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'copy' },
      ...(lorem.canInsert ? [{ kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'insert' } as Row] : []),
    ];
  }
  if (parsed.explicit) {
    return [
      { kind: 'lorem', spec: parsed, action: 'copy' },
      ...(lorem.canInsert ? [{ kind: 'lorem', spec: parsed, action: 'insert' } as Row] : []),
      ...(canCreate ? [{ kind: 'lorem', spec: parsed, action: 'create' } as Row] : []),
    ];
  }
  return [
    ...LOREM_PRESETS.map((spec): Row => ({ kind: 'lorem', spec, action: 'copy' })),
    ...(lorem.canInsert ? [{ kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'insert' } as Row] : []),
    ...(canCreate ? [{ kind: 'lorem', spec: { unit: 'paragraphs', count: 3 }, action: 'create' } as Row] : []),
  ];
}

// A query that is a date and nothing else ("fri", "oct 24", "12/24")
// goes to that day: the calendar, then the day's journal entry.
export function buildDayRows(
  mode: SwitcherMode,
  actionsFor: { n: LocalNote; query: string; row: number } | null,
  q: string,
  readCtx: QuickAddReadCtx | null,
  onGoToDay: QuickSwitcherProps['onGoToDay'],
  notes: LocalNote[],
): Row[] {
  if (mode !== 'jump' || actionsFor || !q || !readCtx || !onGoToDay) return [];
  const today = toLocalIso(new Date());
  const day = dayOfQuery(parseQuickAdd(q, { ...readCtx, today, folders: [] }), today);
  if (!day) return [];
  const journal = journalOn(notes.filter((n) => n.trashed !== 1), day);
  return [{ kind: 'day', day }, ...(journal ? [{ kind: 'item', n: journal, m: null } as Row] : [])];
}

// A span and nothing else ("mar 3 to dec 25") counts the days between,
// and opens the calendar's day counter on them.
export function buildCountRows(
  mode: SwitcherMode,
  actionsFor: { n: LocalNote; query: string; row: number } | null,
  q: string,
  readCtx: QuickAddReadCtx | null,
  onCountDays: QuickSwitcherProps['onCountDays'],
): Row[] {
  if (mode !== 'jump' || actionsFor || !q || !readCtx || !onCountDays) return [];
  const span = spanOfQuery(parseQuickAdd(q, { ...readCtx, today: toLocalIso(new Date()), folders: [] }));
  return span ? [{ kind: 'count', ...span }] : [];
}
