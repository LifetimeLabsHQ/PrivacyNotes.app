import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Graph } from './icons';
import type { LocalNote } from './db';
import { notesById } from './notesById';
import { onLockWipe } from './lockWipe';
import type { FolderDef } from './folders';
import type { ItemStyles } from './itemStyles';
import { EditorSlotPill } from './EditorSlotPill';
import { useIsSmallScreen } from './useIsMobile';
import { registerEditorCommand } from './editorCommands';
import { keyText } from './shortcutMatch';
import { deriveDisplayTitle } from './notesViewUtils';
import { linkResolver, linksInBody, suggestedLinksInBody, type FileUse, type LinkIndex, type LinkResolverSnapshot } from './connectionsIndex';
import type { ConnectionLists, LinkActions, MeaningDoor, RelatedWhy } from './ConnectionsPanel';
import type { RelatedLinks, RelatedReason } from './relatedNotes';
import { relatedModule, suggestionPairKey } from './relatedLoader';
import { listOf } from './scheduleText';
import { meaningHits } from './onDeviceAi';
import { hiddenPairs } from './dismissedSuggestions';
import { buildMentionIndex, mentionsIn, type MentionIndex } from './mentions';
import { hasStructuredBody, noteLinkName } from './notesViewUtils';

/** At most this many items named in the note lead the suggestions. */
const MAX_MENTIONS = 5;

const EMPTY_BY_ID: ReadonlyMap<string, LocalNote> = new Map();
const EMPTY_OUTGOING: { ids: string[]; missing: string[] } = { ids: [], missing: [] };
const EMPTY_SUGGESTED_TO: ReadonlySet<string> = new Set();
const EMPTY_MENTION_INDEX: MentionIndex = { byFirst: new Map(), runs: [] };

// Single-slot caches survive Editor remounts across note switches without
// double-buffering old 200k maps across React fibers or surviving lock wipes.
let cachedById: { notes: readonly LocalNote[]; map: Map<string, LocalNote> } | null = null;
let cachedMention: { notes: readonly LocalNote[]; gatedKey: string; index: MentionIndex } | null = null;

function clearConnectionsCaches(): void {
  cachedById = null;
  cachedMention = null;
}

onLockWipe(clearConnectionsCaches);

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pn-pin-relock', clearConnectionsCaches);
  window.addEventListener('pn-security-clear', clearConnectionsCaches);
}

const ConnectionsPanel = lazy(() => import('./ConnectionsPanel').then((m) => ({ default: m.ConnectionsPanel })));

/**
 * The Connections pill in the editor's corner slot: the notes that link to
 * the open item, the items it links to, and related notes (relatedNotes.ts).
 * It hides when it has nothing to say; open, it becomes the panel in place.
 */
export function ConnectionsPill({
  note,
  notes,
  index,
  getGatedKey,
  resolverSnapshot,
  getResolver,
  fileUse,
  relatedIndexVersion,
  linkSuggestions,
  dismissedSuggestions,
  liveBody,
  onHideSuggestions,
  linkActions,
  onDismissSuggestion,
  onRestoreSuggestion,
  meaningDoor,
  itemStyles,
  folders,
  isPro,
  onOpenFullGraph,
  pinnedCenterId,
  onPinnedCenterChange,
  isNoteLocked,
  onOpen,
  open,
  onOpenChange,
  tabIndex,
  idle = false,
}: {
  note: LocalNote;
  notes: readonly LocalNote[];
  index: LinkIndex;
  /** Live gate reader for `notes`, O(1) when unchanged and immediate on PIN expiry. */
  getGatedKey?: (items: readonly LocalNote[], isNoteLocked?: (n: LocalNote) => boolean) => string;
  /** Shared title resolver, reused only for identical `(notes, gatedKey, noteLinkName)`. */
  resolverSnapshot?: LinkResolverSnapshot<LocalNote> | null;
  /** Lazy reader for the latest shared title resolver (avoids fiber double-buffering). */
  getResolver?: () => LinkResolverSnapshot<LocalNote> | null;
  /**
   * For a file item, the notes that use it: those that hold its file
   * and those that link to it. The panel lists them as "Used in".
   */
  fileUse?: FileUse;
  /** Bumps after each write to the related-notes index. */
  relatedIndexVersion: number;
  /** The Link suggestions setting: off, no related notes and the old pill. */
  linkSuggestions: boolean;
  /** "Not related" pairs with their versions (dismissedSuggestions.ts); a hidden pair is not suggested. */
  dismissedSuggestions: readonly string[];
  /**
   * The open note's text as the editor holds it now. A save of the open note
   * does not refresh the notes state (useNoteEditing keeps typing fast), so
   * the index lags; the open note's own links are read from this instead.
   */
  liveBody: string;
  onHideSuggestions: () => void;
  /** How a suggestion becomes a link; absent when the open note is read-only. */
  linkActions?: LinkActions;
  onDismissSuggestion: (n: LocalNote) => void;
  /** Undo or Restore: suggests the pair again. */
  onRestoreSuggestion: (n: LocalNote) => void;
  /** The panel's line that offers the meaning model (Offline AI). */
  meaningDoor: MeaningDoor;
  itemStyles: ItemStyles;
  folders: readonly FolderDef[];
  isPro: boolean;
  onOpenFullGraph?: (focusNoteId: string) => void;
  pinnedCenterId?: string | null;
  onPinnedCenterChange?: (id: string | null) => void;
  isNoteLocked: (n: LocalNote) => boolean;
  onOpen: (n: LocalNote) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tabIndex?: number;
  /** The other side of two items side by side: the key stays with the
   *  focused side. */
  idle?: boolean;
}) {
  const { t } = useTranslation('notes');
  const isPhone = useIsSmallScreen();
  const [localPinnedId, setLocalPinnedId] = useState<string | null>(null);
  const pinnedId = onPinnedCenterChange ? (pinnedCenterId ?? null) : localPinnedId;
  const setPinnedId = onPinnedCenterChange ?? setLocalPinnedId;

  const lockCheckRef = useRef(isNoteLocked);
  lockCheckRef.current = isNoteLocked;
  const gatedKey = getGatedKey
    ? getGatedKey(notes, isNoteLocked)
    : notes.filter(isNoteLocked).map((n) => n.id).join(' ');
  const needsResolver = liveBody.includes('[[');
  const snapshot = resolverSnapshot ?? getResolver?.() ?? null;
  const sharedResolver =
    snapshot
    && snapshot.items === notes
    && snapshot.gatedKey === gatedKey
    && snapshot.nameScheme === 'noteLinkName'
      ? snapshot.resolver
      : null;
  const resolver = useMemo(() => {
    void gatedKey;
    if (!needsResolver) return null;
    if (sharedResolver) return sharedResolver;
    return linkResolver(notes, (n) => noteLinkName(n, lockCheckRef.current(n)));
  }, [needsResolver, sharedResolver, notes, gatedKey]);
  const out = useMemo(
    () => (resolver ? linksInBody(liveBody, note.id, resolver) : EMPTY_OUTGOING),
    [liveBody, note.id, resolver],
  );
  const suggestedTo = useMemo(
    () => (resolver ? suggestedLinksInBody(liveBody, note.id, resolver) : EMPTY_SUGGESTED_TO),
    [liveBody, note.id, resolver],
  );

  // The ranking module loads with the first index build; until then, none.
  const ranking = relatedModule();
  const suggests = linkSuggestions && !hasStructuredBody(note.type) && !isNoteLocked(note);
  const fromIds = fileUse ? fileUse.ids : index.incoming.get(note.id);
  const needsById = open
    || pinnedId !== null
    || (fromIds !== undefined && fromIds.length > 0)
    || out.ids.length > 0
    || (suggests && (ranking !== null || dismissedSuggestions.length > 0));
  const byId = useMemo((): ReadonlyMap<string, LocalNote> => {
    if (!needsById) {
      if (cachedById && cachedById.notes !== notes) cachedById = null;
      return EMPTY_BY_ID;
    }
    if (cachedById && cachedById.notes === notes) return cachedById.map;
    cachedById = null;
    const map = notesById(notes);
    cachedById = { notes, map };
    return map;
  }, [needsById, notes]);

  const pinnedNote = useMemo(() => {
    if (!pinnedId) return null;
    const found = byId.get(pinnedId);
    if (!found || found.trashed !== 0 || found.pinProtected === 1 || isNoteLocked(found)) return null;
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; gatedKey carries what it reads.
  }, [pinnedId, byId, gatedKey]);

  const baseLists = useMemo(() => {
    const pick = (ids: readonly string[] | undefined) =>
      (ids ?? [])
        .map((id) => byId.get(id))
        .filter((n): n is LocalNote => !!n)
        .sort((a, b) => deriveDisplayTitle(a, isNoteLocked(a)).localeCompare(deriveDisplayTitle(b, isNoteLocked(b))));
    const liveNote = { ...note, body: liveBody };
    const links: RelatedLinks = {
      incoming: index.incoming,
      outgoing: { get: (id) => (id === note.id ? out : index.outgoing.get(id)) },
    };
    // A related note must be one the panel may show: live, markdown, not
    // behind a PIN. The index holds only such notes, but a link signal can
    // reach any item.
    const dismissed = hiddenPairs(dismissedSuggestions);
    const mayList = (n: LocalNote | undefined): n is LocalNote =>
      !!n && n.trashed === 0 && n.pinProtected !== 1 && !isNoteLocked(n);
    const isListable = (id: string) => { const n = byId.get(id); return mayList(n) && !hasStructuredBody(n.type) && !dismissed.has(suggestionPairKey(note.id, id)); };
    const titleOf = (id: string) => {
      const n = byId.get(id);
      return n ? deriveDisplayTitle(n, isNoteLocked(n)) : '';
    };
    const whyOf = (reason: RelatedReason): RelatedWhy => {
      switch (reason.kind) {
        case 'words': {
          const words = listOf(reason.words);
          return { kind: 'words', text: words, sentence: t('connections.relatedWords', { words }) };
        }
        case 'linksTo': {
          const title = titleOf(reason.via);
          return { kind: 'link', text: title, sentence: t('connections.relatedLinksTo', { title }) };
        }
        case 'linkedFrom': {
          const title = titleOf(reason.via);
          return { kind: 'link', text: title, sentence: t('connections.relatedLinkedFrom', { title }) };
        }
        case 'tag': return { kind: 'tag', text: reason.tag, sentence: t('connections.relatedTag', { tag: reason.tag }) };
        case 'meaning': {
          const sentence = t('connections.relatedMeaning');
          return { kind: 'meaning', text: sentence, sentence };
        }
      }
    };
    const relatedHits = !ranking || !suggests
      ? []
      : ranking.relatedNotes(liveNote, links, isListable, (skip, limit) => meaningHits(liveNote, skip, limit)).map((hit) => ({ note: byId.get(hit.id)!, why: whyOf(hit.reason) }));
    return {
      from: pick(fromIds),
      usedIn: !!fileUse,
      to: pick(out.ids),
      suggestedTo,
      missing: out.missing,
      hidden: fileUse ? fileUse.hidden : index.protectedIncoming.get(note.id) ?? 0,
      templateCount: fileUse?.templateIds?.length ?? 0,
      relatedHits,
      dismissed,
      liveNote,
      // The pairs of this note marked "Not related", so Restore can bring one back.
      notRelated: suggests
        ? [...dismissed].flatMap((key) => {
          const [a, b] = key.split('|');
          const other = a === note.id ? b : b === note.id ? a : undefined;
          const n = other ? byId.get(other) : undefined;
          return mayList(n) ? [n] : [];
        })
        : [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; gatedKey carries what it reads.
  }, [index, fileUse, fromIds, byId, out, suggestedTo, note, liveBody, ranking, suggests, relatedIndexVersion, dismissedSuggestions, gatedKey, t]);

  const otherVisible =
    baseLists.from.length
    + baseLists.to.length
    + baseLists.missing.length
    + baseLists.relatedHits.length
    + baseLists.notRelated.length
    + baseLists.hidden
    + baseLists.templateCount > 0
    || pinnedNote !== null;
  // Skip mention indexing when suggestions are off, the ranking module is not
  // loaded yet, or the closed pill is already visible from another signal.
  const needsMentionIndex = Boolean(ranking && suggests && (open || !otherVisible));
  const mentionIndex = useMemo((): MentionIndex => {
    if (!needsMentionIndex) {
      if (cachedMention && (!linkSuggestions || cachedMention.notes !== notes || cachedMention.gatedKey !== gatedKey)) {
        cachedMention = null;
      }
      return EMPTY_MENTION_INDEX;
    }
    if (cachedMention && cachedMention.notes === notes && cachedMention.gatedKey === gatedKey) {
      return cachedMention.index;
    }
    cachedMention = null;
    // The items a note can suggest by name (mentions.ts): every item that is
    // not markdown (a contact, a bookmark, a vault item, a drawing), never one
    // behind a PIN. Only the name is read.
    const items: Array<{ id: string; name: string }> = [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i]!;
      if (hasStructuredBody(n.type) && n.pinProtected !== 1 && !lockCheckRef.current(n)) {
        items.push({ id: n.id, name: noteLinkName(n, false) });
      }
    }
    const built = buildMentionIndex(items);
    cachedMention = { notes, gatedKey, index: built };
    return built;
  }, [needsMentionIndex, linkSuggestions, notes, gatedKey]);

  const lists = useMemo((): ConnectionLists => {
    // Items the note names come first: a name is the strongest reason. Then
    // the ranking of notes (words, links, tags, meaning).
    const mentioned = !needsMentionIndex || !ranking
      ? []
      : mentionsIn(ranking.plainNoteText(baseLists.liveNote), mentionIndex, new Set([note.id, ...out.ids]))
        .filter((m) => !baseLists.dismissed.has(suggestionPairKey(note.id, m.id)))
        .slice(0, MAX_MENTIONS)
        .map((m) => {
          const sentence = t('connections.relatedMention', { name: m.name });
          return { note: byId.get(m.id)!, why: { kind: 'mention' as const, text: sentence, sentence } };
        });
    return {
      from: baseLists.from,
      usedIn: baseLists.usedIn,
      to: baseLists.to,
      suggestedTo: baseLists.suggestedTo,
      missing: baseLists.missing,
      hidden: baseLists.hidden,
      templateCount: baseLists.templateCount,
      related: mentioned.length > 0 ? [...mentioned, ...baseLists.relatedHits] : baseLists.relatedHits,
      notRelated: baseLists.notRelated,
    };
  }, [baseLists, needsMentionIndex, ranking, mentionIndex, note.id, out.ids, byId, t]);

  const activeCenterNote = pinnedNote ?? note;
  const effectiveIndex = useMemo((): LinkIndex => {
    if (!open) return index;
    const outgoing = new Map(index.outgoing);
    outgoing.set(note.id, out);
    return {
      incoming: index.incoming,
      protectedIncoming: index.protectedIncoming,
      outgoing,
    };
  }, [open, index, note.id, out]);
  const centerRelated = useMemo((): { note: LocalNote; why: RelatedWhy }[] => {
    if (!open) return [];
    if (activeCenterNote.id === note.id) return lists.related;
    const ranking = relatedModule();
    if (!ranking || !linkSuggestions || hasStructuredBody(activeCenterNote.type) || isNoteLocked(activeCenterNote)) return [];
    const dismissed = hiddenPairs(dismissedSuggestions);
    const isListable = (id: string) => {
      const n = byId.get(id);
      return !!n && n.trashed === 0 && n.pinProtected !== 1 && !isNoteLocked(n) && !hasStructuredBody(n.type) && !dismissed.has(suggestionPairKey(activeCenterNote.id, id));
    };
    const links: RelatedLinks = {
      incoming: effectiveIndex.incoming,
      outgoing: { get: (id) => effectiveIndex.outgoing.get(id) },
    };
    return ranking
      .relatedNotes(activeCenterNote, links, isListable, (skip, limit) => meaningHits(activeCenterNote, skip, limit))
      .map((hit) => ({
        note: byId.get(hit.id)!,
        why: { kind: 'meaning' as const, text: '', sentence: '' },
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; gatedKey carries what it reads.
  }, [open, activeCenterNote, note.id, lists.related, linkSuggestions, dismissedSuggestions, byId, effectiveIndex, relatedIndexVersion, gatedKey]);

  const shown = lists.from.length + lists.to.length + lists.missing.length + lists.related.length + lists.notRelated.length;
  const visible = shown + lists.hidden + (lists.templateCount ?? 0) > 0 || pinnedNote !== null;

  // The key (Mod+Shift+X) runs this toggle, and only while the pill is on screen.
  useEffect(() => {
    if (!visible || idle) return;
    return registerEditorCommand('connections', () => onOpenChange(!open));
  }, [visible, idle, open, onOpenChange]);

  if (!visible) return null;

  const panel = open && (
    <Suspense fallback={null}>
      <ConnectionsPanel
        lists={lists}
        openNoteId={note.id}
        centerNote={activeCenterNote}
        notes={notes}
        byId={byId}
        linkIndex={effectiveIndex}
        itemStyles={itemStyles}
        folders={folders}
        centerRelated={centerRelated}
        pinned={pinnedNote !== null}
        pinnedTitle={pinnedNote ? deriveDisplayTitle(pinnedNote, isNoteLocked(pinnedNote)) : null}
        onTogglePin={() => setPinnedId(pinnedNote ? null : activeCenterNote.id)}
        isPro={isPro}
        onOpenFullGraph={onOpenFullGraph}
        onHideSuggestions={onHideSuggestions}
        linkActions={linkActions}
        onDismissSuggestion={onDismissSuggestion}
        onRestoreSuggestion={onRestoreSuggestion}
        meaningDoor={meaningDoor}
        isNoteLocked={isNoteLocked}
        onOpen={onOpen}
        onClose={() => onOpenChange(false)}
      />
    </Suspense>
  );

  // The phone sheet returns focus to its opener. The inline panel takes its place.
  return (
    <>
      {(!open || isPhone) && (
        <EditorSlotPill label={t('connections.title')} keys={keyText('connections')} onClick={() => onOpenChange(true)} tabIndex={tabIndex}>
          <Graph />
        </EditorSlotPill>
      )}
      {panel}
    </>
  );
}
