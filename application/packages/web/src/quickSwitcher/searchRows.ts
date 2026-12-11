import type { LocalNote } from '../db';
import type { SwitcherMode } from '../switcherQuery';
import type { TextTermsMatch } from '../textMatch';
import type { QuickAddReadCtx, QuickSwitcherProps, Row } from './types';
import { FILTERS_LIMIT, LIMIT, SNIPPET_TYPES, TEXT_LIMIT, TEXT_MIN, TEXT_SCAN } from './types';
import { editedAtOf, isHealthOnlyJournal, journalOn, noteMatchesStrictTerms } from '../notesViewUtils';
import { indexedPlaceText, notesHolding, searchIndexReady, searchNotes } from '../search';
import { bodySnippet, dayOfQuery, spanOfQuery, textHit } from '../switcherQuery';
import { parseQuickAdd } from '../quickAdd';
import { queryMatchesFields, textMatcher, textTermsMatcher } from '../textMatch';
import { toLocalIso } from '../intlFormat';
import { LOREM_PRESETS, parseLoremQuery } from '../loremIpsum';
import { normalizeTag } from '../notesRepo';
import { foldText } from '../textFold';

export function buildItemRows(args: {
  commandMode: boolean;
  helpMode: boolean;
  scope: 'tags' | 'folders' | null;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  itemText: string;
  notes: LocalNote[];
  recentIds: string[];
  titleOf: QuickSwitcherProps['titleOf'];
  files: QuickSwitcherProps['files'];
  markdown: QuickSwitcherProps['markdown'];
}): Row[] {
  const { commandMode, helpMode, scope, actionsFor, q, itemText, notes, recentIds, titleOf, files, markdown } = args;
  if (commandMode || helpMode || scope || actionsFor || (q && !itemText)) return [];
  const live = notes.filter((n) => n.trashed !== 1 && !isHealthOnlyJournal(n));
  const recentRank = new Map(recentIds.map((id, i) => [id, i]));
  const byRecency = (a: LocalNote, b: LocalNote) =>
    (recentRank.get(a.id) ?? Infinity) - (recentRank.get(b.id) ?? Infinity) ||
    editedAtOf(b).localeCompare(editedAtOf(a));
  if (!q) return [...live].sort(byRecency).slice(0, LIMIT).map((n): Row => ({ kind: 'item', n, m: null }));
  const match = textTermsMatcher(itemText);
  const byId = new Map(live.map((n) => [n.id, n]));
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
    const n = byId.get(f.noteId);
    if (f.kind !== 'attachment' || !n || (f.standalone && titled.has(f.noteId))) continue;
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
// and `bodyOf` keeps its snippet out too.
export function buildTextRows(args: {
  mode: SwitcherMode;
  actionsFor: { n: LocalNote; query: string; row: number } | null;
  q: string;
  items: Row[];
  notes: LocalNote[];
  titleOf: QuickSwitcherProps['titleOf'];
  bodyOf: QuickSwitcherProps['bodyOf'];
}): Row[] {
  const { mode, actionsFor, q, items, notes, titleOf, bodyOf } = args;
  if (mode !== 'jump' || actionsFor || q.length < TEXT_MIN || !searchIndexReady()) return [];
  const titled = new Set(items.flatMap((r) => (r.kind === 'item' ? [r.n.id] : [])));
  const byId = new Map(notes.map((n) => [n.id, n]));
  const ranked = searchNotes(q);
  const seen = new Set<string>(ranked);
  const candidateIds: string[] = [...ranked];
  for (const id of notesHolding(q)) {
    if (!seen.has(id)) {
      seen.add(id);
      candidateIds.push(id);
    }
  }
  const visibleMetaMatch = queryMatchesFields(q);
  const out: Row[] = [];
  let looked = 0;
  for (const id of candidateIds) {
    // A query that is mostly markup ("[x]") hits thousands of items whose
    // match the reader cannot see; past a few dozen, stop looking.
    if (++looked > TEXT_SCAN) break;
    const n = byId.get(id);
    if (!n || n.trashed === 1 || titled.has(id) || isHealthOnlyJournal(n)) continue;
    const body = bodyOf(n);
    if (body === null) continue;
    if (!noteMatchesStrictTerms(n, q)) continue;
    // The name of its place first: it is short, and it says at once why
    // the item is listed.
    const place = bodySnippet(indexedPlaceText(n), q);
    if (place) {
      out.push({ kind: 'text', n, snippet: place, place: true });
      if (out.length >= TEXT_LIMIT) break;
      continue;
    }
    const hit = textHit(body, q, SNIPPET_TYPES.has(n.type));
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

// The item's own menu, filtered by what is typed after Tab.
export function buildActionRows(
  actionsFor: { n: LocalNote; query: string; row: number } | null,
  actionsOf: QuickSwitcherProps['actionsOf'],
  q: string,
): Row[] {
  if (!actionsFor || !actionsOf) return [];
  const match = q ? textMatcher(q) : null;
  return actionsOf(actionsFor.n).flatMap((item): Row[] => {
    if (item.type === 'separator' || item.type === 'header' || item.disabled) return [];
    const label = typeof item.label === 'string' ? item.label : '';
    return !match || (label && match(label)) ? [{ kind: 'action', item, label }] : [];
  });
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
  for (const [tag, count] of filters.tags) {
    const m = match ? match(tag) : null;
    if (match && !m) continue;
    hits.push({ row: { kind: 'tag', tag, count, favorite: filters.favoriteTags.has(tag), m }, rank: m?.rank ?? 0 });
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
  for (const f of filters.folders) {
    const m = match ? match(f.name) : null;
    if (match && !m) continue;
    hits.push({ row: { kind: 'folder', id: f.id, name: f.name, path: folderPath(f), m }, rank: m?.rank ?? 0 });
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
    const tag = normalizeTag(q);
    return tag && !filters.tags.some(([t]) => t === tag) ? [{ kind: 'newFilter', scope, name: tag }] : [];
  }
  const name = q.trim();
  return filters.folders.some((f) => foldText(f.name) === foldText(name)) ? [] : [{ kind: 'newFilter', scope, name }];
}

// Inline Lorem ipsum generator (`lorem`, `lorem 3p`, `lorem 50w`, `lorem 3s`)
// in both jump mode (Copy first) and `+` quick-add mode (New note first).
export function buildLoremRows(args: {
  lorem: QuickSwitcherProps['lorem'];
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
  if (creating) {
    if (parsed.explicit) {
      return [
        { kind: 'lorem', spec: parsed, action: 'create' },
        { kind: 'lorem', spec: parsed, action: 'copy' },
        ...(lorem.canInsert ? [{ kind: 'lorem', spec: parsed, action: 'insert' } as Row] : []),
      ];
    }
    return [
      { kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'create' },
      { kind: 'lorem', spec: { unit: 'paragraphs', count: 3 }, action: 'create' },
      { kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'copy' },
      ...(lorem.canInsert ? [{ kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'insert' } as Row] : []),
    ];
  }
  if (parsed.explicit) {
    return [
      { kind: 'lorem', spec: parsed, action: 'copy' },
      ...(lorem.canInsert ? [{ kind: 'lorem', spec: parsed, action: 'insert' } as Row] : []),
      { kind: 'lorem', spec: parsed, action: 'create' },
    ];
  }
  return [
    ...LOREM_PRESETS.map((spec): Row => ({ kind: 'lorem', spec, action: 'copy' })),
    ...(lorem.canInsert ? [{ kind: 'lorem', spec: { unit: 'paragraphs', count: 1 }, action: 'insert' } as Row] : []),
    { kind: 'lorem', spec: { unit: 'paragraphs', count: 3 }, action: 'create' },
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
