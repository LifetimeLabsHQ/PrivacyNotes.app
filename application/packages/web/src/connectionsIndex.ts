import { formNotesText } from './vaultBody';
import { noteLinkEntries, noteLinkKey, noteLinkTargets, parseNoteLinkTarget } from './noteLinks';
import { extractAttachmentIds } from './mediaRefs';

/**
 * Which items link to which, read from note bodies on this device (the
 * Connections panel). A link counts only when a click would open one item, so
 * a title two notes share links to neither. A PIN-protected source is only counted.
 */

type Item = { id: string; title: string; body: string; pinProtected?: number };

export type LinkIndex = {
  /** Target id to the ids of the listable notes that link to it. */
  incoming: Map<string, string[]>;
  /** Target id to how many PIN-protected notes link to it. */
  protectedIncoming: Map<string, number>;
  /** Source id to the ids it links to, and the targets no item carries. */
  outgoing: Map<string, { ids: string[]; missing: string[] }>;
};

export type LinkResolver<T = { id: string }> = {
  hasNote: (name: string) => boolean;
  resolve: (note: string) => T[];
};

export type LinkResolverSnapshot<T extends Item = Item> = {
  readonly items: readonly T[];
  readonly gatedKey: string;
  readonly nameScheme: 'noteLinkName';
  readonly resolver: LinkResolver<T>;
};

let resolverBuilds = 0;

/** Number of title resolvers constructed; exported for unit tests. */
export function linkResolverBuildCount(): number {
  return resolverBuilds;
}

/**
 * The resolver a click runs, built once over the items: the exact title (any
 * case) first, then the key. A scan of every item per link costs half a
 * second on a library of a few thousand notes. Keep extra groups only for
 * titles whose link key differs from the exact spelling.
 */
export function linkResolver<T>(items: readonly T[], nameOf: (item: T) => string): LinkResolver<T> {
  resolverBuilds++;
  const byExact = new Map<string, T[]>();
  const byKey = new Map<string, T[]>();
  for (const item of items) {
    const name = nameOf(item);
    const exact = name.toLowerCase();
    const matches = byExact.get(exact);
    if (matches) matches.push(item);
    else byExact.set(exact, [item]);

    // Most titles are already their own key. The first spelling that folds
    // differently starts a separate group, including earlier exact matches.
    const key = noteLinkKey(name);
    if (!key) continue;
    const group = byKey.get(key);
    if (group) group.push(item);
    else if (key !== exact) {
      const earlier = byExact.get(key);
      byKey.set(key, earlier ? [...earlier, item] : [item]);
    }
  }
  function normalized(name: string) {
    const key = noteLinkKey(name);
    return key ? byKey.get(key) ?? byExact.get(key) : undefined;
  }
  const hasNote = (name: string) => normalized(name) !== undefined;
  const resolve = (note: string): T[] => byExact.get(note.toLowerCase()) ?? normalized(note) ?? [];
  return { hasNote, resolve };
}

/**
 * The items one body links to, as a click resolves them, and the targets no
 * item carries. A title two items share links to neither; a link to the
 * source itself does not count.
 */
export function linksInBody<T extends Item>(
  body: string,
  sourceId: string,
  { hasNote, resolve }: ReturnType<typeof linkResolver<T>>,
): { ids: string[]; missing: string[] } {
  const ids = new Set<string>();
  const missing = new Map<string, string>();
  for (const target of noteLinkTargets(body)) {
    const { note } = parseNoteLinkTarget(target, hasNote);
    // `[[#Heading]]` points into the note that holds it.
    if (note === '') continue;
    const matches = resolve(note);
    if (matches.length === 0) {
      const key = noteLinkKey(note);
      if (key && !missing.has(key)) missing.set(key, note);
      continue;
    }
    if (matches.length > 1) continue;
    const match = matches[0]!;
    if (match.id !== sourceId) ids.add(match.id);
  }
  return { ids: [...ids], missing: [...missing.values()] };
}

/**
 * Outgoing target ids in `body` whose note-link carries the suggested marker
 * (added via Suggested connections). Resolves by the same rules as `linksInBody`.
 */
export function suggestedLinksInBody<T extends Item>(
  body: string,
  sourceId: string,
  { hasNote, resolve }: ReturnType<typeof linkResolver<T>>,
): Set<string> {
  const out = new Set<string>();
  for (const entry of noteLinkEntries(body)) {
    if (!entry.suggested) continue;
    const { note } = parseNoteLinkTarget(entry.target, hasNote);
    if (note === '') continue;
    const matches = resolve(note);
    if (matches.length !== 1) continue;
    const match = matches[0]!;
    if (match.id !== sourceId) out.add(match.id);
  }
  return out;
}

export function buildLinkIndexWithResolver<T extends Item>(
  items: readonly T[],
  {
    nameOf,
    isSource,
    textOf,
  }: {
    /** The name a note-link finds the item by (`noteLinkName`). */
    nameOf: (item: T) => string;
    /** False for an item that holds no text a note-link can sit in. */
    isSource: (item: T) => boolean;
    /** The text that holds its links: the body (the default), or a form's notes field. */
    textOf?: (item: T) => string;
  },
): { index: LinkIndex; resolver: LinkResolver<T> | null } {
  const incoming = new Map<string, string[]>();
  const protectedIncoming = new Map<string, number>();
  const outgoing = new Map<string, { ids: string[]; missing: string[] }>();
  // Fast scan: if no source holds `[[`, skip building the title resolver.
  const sources: Array<{ source: T; text: string }> = [];
  for (const source of items) {
    if (!isSource(source)) continue;
    const text = textOf ? textOf(source) : source.body;
    if (!text.includes('[[')) continue;
    sources.push({ source, text });
  }
  if (sources.length === 0) return { index: { incoming, protectedIncoming, outgoing }, resolver: null };
  const resolver = linkResolver(items, nameOf);

  for (const { source, text } of sources) {
    const isProtected = source.pinProtected === 1;
    const out = linksInBody(text, source.id, resolver);
    outgoing.set(source.id, out);
    for (const id of out.ids) {
      if (isProtected) {
        protectedIncoming.set(id, (protectedIncoming.get(id) ?? 0) + 1);
      } else {
        const list = incoming.get(id);
        if (list) list.push(source.id);
        else incoming.set(id, [source.id]);
      }
    }
  }
  return { index: { incoming, protectedIncoming, outgoing }, resolver };
}

export function buildLinkIndex<T extends Item>(
  items: readonly T[],
  opts: {
    /** The name a note-link finds the item by (`noteLinkName`). */
    nameOf: (item: T) => string;
    /** False for an item that holds no text a note-link can sit in. */
    isSource: (item: T) => boolean;
    /** The text that holds its links: the body (the default), or a form's notes field. */
    textOf?: (item: T) => string;
  },
): LinkIndex {
  return buildLinkIndexWithResolver(items, opts).index;
}

/** The notes that use one file item, PIN-protected counts, and template ids referencing it. */
export type FileUse = { ids: string[]; hidden: number; templateIds?: string[] };

/**
 * Which items use each file item: holders of its `pn:file/<uuid>` and note-links
 * to it. PIN-protected users are only counted. Templates referencing a file
 * keep it out of Unused via `templateIds`, with no backlink rows.
 */
export function buildFileUses<T extends Item & { type?: string }>(
  items: readonly T[],
  index: Pick<LinkIndex, 'incoming' | 'protectedIncoming'>,
  templates: readonly T[] = [],
): Map<string, FileUse> {
  const uses = new Map<string, { ids: Set<string>; hidden: Set<string>; protectedLinks: number; templateIds: Set<string> }>();
  const filesOf = new Map<string, string[]>();
  for (const item of items) {
    if (item.type !== 'file') continue;
    uses.set(item.id, {
      ids: new Set(index.incoming.get(item.id)),
      hidden: new Set(),
      protectedLinks: index.protectedIncoming.get(item.id) ?? 0,
      templateIds: new Set(),
    });
    for (const uuid of extractAttachmentIds(item.body)) {
      const list = filesOf.get(uuid);
      if (list) list.push(item.id);
      else filesOf.set(uuid, [item.id]);
    }
  }
  if (uses.size === 0) return new Map();
  for (const item of items) {
    if (item.type === 'taskGroup' || !item.body.includes('pn:file/')) continue;
    const text = item.type === 'taskItem' ? formNotesText(item) : item.body;
    for (const uuid of extractAttachmentIds(text)) {
      for (const fileId of filesOf.get(uuid) ?? []) {
        if (fileId === item.id) continue;
        const use = uses.get(fileId)!;
        if (item.pinProtected === 1) use.hidden.add(item.id);
        else use.ids.add(item.id);
      }
    }
  }
  for (const tpl of templates) {
    if (!tpl.body.includes('pn:file/')) continue;
    for (const uuid of extractAttachmentIds(tpl.body)) {
      for (const fileId of filesOf.get(uuid) ?? []) {
        uses.get(fileId)!.templateIds.add(tpl.id);
      }
    }
  }
  const out = new Map<string, FileUse>();
  for (const [id, use] of uses) {
    out.set(id, {
      ids: [...use.ids],
      hidden: use.hidden.size + use.protectedLinks,
      ...(use.templateIds.size > 0 ? { templateIds: [...use.templateIds] } : {}),
    });
  }
  return out;
}
