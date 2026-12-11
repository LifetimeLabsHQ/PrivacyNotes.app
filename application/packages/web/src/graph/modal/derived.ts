import type { TFunction } from 'i18next';
import type { LocalNote } from '../../db';
import type { LinkIndex } from '../../connectionsIndex';
import type { RelatedWhy } from '../../ConnectionsPanel';
import type { LookColor } from '../../itemStyles';
import { formatTrackDistance, formatTrackElevation } from '../../geoTrack';
import { deriveDisplayTitle } from '../../notesViewUtils';
import { listOf } from '../../scheduleText';
import { textMatcher } from '../../textMatch';
import { kindLookColor, type CanvasEdge, type CanvasNode } from '../GraphCanvas';
import type { PlacesMapItem } from '../GraphPlacesMap';
import { createdAtMsOf, isEligibleGraphItem, isGraphHiddenCheckIn, type buildExploreInbox, type buildGraphSnapshot, type computeGraphSuggestions, type GraphColorBy, type GraphNode, type PlacedItem, type RelatedWhyData } from '../graphModel';
import type { KindColorLegendItem, OptionItem, SelectedConnections } from './types';

export const REPLAY_DURATION_MS = 6000;
export const REPLAY_GRAPH_MIN_MS = 32;
export const TOAST_MS = 4000;
export const INBOX_INITIAL_ROWS = 50;

type GraphSnapshotResult = ReturnType<typeof buildGraphSnapshot>;
type ExploreInboxResult = ReturnType<typeof buildExploreInbox>;
type SuggestedEdgeItem = ReturnType<typeof computeGraphSuggestions>[number];
type TrackUnits = Parameters<typeof formatTrackDistance>[1];

/** Count sorted ascending timestamps that are `<= cutoffMs`. */
export function countAtOrBefore(sorted: readonly number[], cutoffMs: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= cutoffMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function resolveColorBy(node: GraphNode, colorBy: GraphColorBy): LookColor | null {
  if (colorBy === 'looks') return node.colorKey;
  if (colorBy === 'kind') {
    if (node.kind === 'missing' || node.kind === 'folderHub') return node.colorKey;
    if (node.kind === 'note') return 'blue';
    return kindLookColor(node.kind) ?? node.colorKey;
  }
  if (node.degree >= 5) return 'orange';
  if (node.degree >= 2) return 'blue';
  return null;
}

export function formatWhyText(why: RelatedWhyData | RelatedWhy | undefined, t: TFunction): string | undefined {
  if (!why) return undefined;
  if ('sentence' in why) return why.sentence;
  switch (why.kind) {
    case 'words':
      return t('notes:connections.relatedWords', { words: listOf(why.words) });
    case 'linksTo':
      return t('notes:connections.relatedLinksTo', { title: why.viaTitle });
    case 'linkedFrom':
      return t('notes:connections.relatedLinkedFrom', { title: why.viaTitle });
    case 'tag':
      return t('notes:connections.relatedTag', { tag: why.tag });
    case 'meaning':
      return t('notes:connections.relatedMeaning');
  }
}

export function collectReplayTimestamps(
  scopedNotes: readonly LocalNote[],
  linkIndex: LinkIndex,
  isNoteLocked: (note: LocalNote) => boolean,
  showNotes: boolean,
  showJournals: boolean,
  showCheckIns: boolean,
  focusNodeId: string | null,
  keepCheckInId: string | null,
): number[] {
  const eligible: LocalNote[] = [];
  const eligibleIds = new Set<string>();
  for (const note of scopedNotes) {
    if (!isEligibleGraphItem(note, isNoteLocked)) continue;
    eligible.push(note);
    eligibleIds.add(note.id);
  }
  const list: number[] = [];
  for (const note of eligible) {
    const isJournal = note.type === 'journal';
    if (isJournal && !showJournals) continue;
    if (!isJournal && !showNotes) continue;
    if (isGraphHiddenCheckIn(note, linkIndex, showCheckIns, focusNodeId, eligibleIds, keepCheckInId)) continue;
    list.push(createdAtMsOf(note));
  }
  list.sort((a, b) => a - b);
  return list;
}

export function snapReplayCutoff(
  replayOpen: boolean,
  replayCutoffMs: number | null,
  replayTimestamps: readonly number[],
): number | null {
  if (!replayOpen || replayCutoffMs === null) return null;
  if (replayTimestamps.length === 0) return replayCutoffMs;
  const count = countAtOrBefore(replayTimestamps, replayCutoffMs);
  return count > 0 ? replayTimestamps[count - 1]! : replayCutoffMs;
}

export function toCanvasNodes(nodes: readonly GraphNode[], colorBy: GraphColorBy): CanvasNode[] {
  return nodes.map((node) => ({
    id: node.id,
    noteId: node.noteId,
    folderId: node.folderId,
    title: node.title,
    kind: node.kind,
    colorKey: resolveColorBy(node, colorBy),
    tags: node.tags,
    degree: node.degree,
    inCount: node.inCount,
    outCount: node.outCount,
    memberCount: node.memberCount,
    snippet: node.snippet,
  }));
}

export function toCanvasEdges(edges: GraphSnapshotResult['edges'], t: TFunction): CanvasEdge[] {
  return edges.map((edge) => ({
    key: edge.key,
    source: edge.source,
    target: edge.target,
    kind: edge.kind,
    why: edge.why,
    whyText: edge.kind === 'smart' ? formatWhyText(edge.why, t) : undefined,
  }));
}

export function toMapItems(placed: readonly PlacedItem[]): PlacesMapItem[] {
  return placed.map((item) => ({
    id: item.id,
    title: item.title,
    kind: item.kind,
    lat: item.location.lat,
    lng: item.location.lng,
    label: item.location.label,
    exact: item.exact,
    initials: item.initials,
    colorKey: item.colorKey,
    ...(item.track ? { track: item.track } : {}),
  }));
}

export function formatAreaTrackSummary(areaItems: readonly PlacedItem[], units: TrackUnits): string {
  let count = 0;
  let distM = 0;
  let gainM = 0;
  for (const item of areaItems) {
    if (!item.track) continue;
    count++;
    distM += item.track.distanceM ?? 0;
    gainM += item.track.elevationGainM ?? 0;
  }
  if (count === 0) return '';
  const parts = [`${count} ${count === 1 ? 'track' : 'tracks'}`];
  if (distM > 0) parts.push(formatTrackDistance(distM, units));
  if (gainM > 0) parts.push(`+${formatTrackElevation(gainM, units)}`);
  return parts.join(' · ');
}

export function filterExploreInbox(
  exploreInbox: ExploreInboxResult | null,
  deferredSearchQuery: string,
  t: TFunction,
): ExploreInboxResult {
  if (!exploreInbox) return { suggested: [], missing: [], orphans: [], hubs: [] };
  const q = deferredSearchQuery.trim();
  if (!q) return exploreInbox;
  const match = textMatcher(q);
  return {
    suggested: exploreInbox.suggested.filter(
      (pair) =>
        Boolean(match(pair.sourceTitle)) ||
        Boolean(match(pair.targetTitle)) ||
        Boolean(formatWhyText(pair.why, t) && match(formatWhyText(pair.why, t)!)),
    ),
    missing: exploreInbox.missing.filter((m) => Boolean(match(m.name))),
    orphans: exploreInbox.orphans.filter(
      (n) => Boolean(match(n.title)) || Boolean(match(n.snippet)) || n.tags.some((tag) => Boolean(match(tag))),
    ),
    hubs: exploreInbox.hubs.filter(
      (n) => Boolean(match(n.title)) || Boolean(match(n.snippet)) || n.tags.some((tag) => Boolean(match(tag))),
    ),
  };
}

export function computeGraphStats(
  nodes: readonly GraphNode[],
  edges: GraphSnapshotResult['edges'],
): { realCount: number; linkCount: number; smartCount: number } {
  let realCount = 0;
  for (const n of nodes) {
    if (n.kind === 'folderHub') realCount += n.memberCount ?? 0;
    else if (n.kind !== 'missing') realCount += 1;
  }
  let linkCount = 0;
  let smartCount = 0;
  for (const e of edges) {
    if (e.kind === 'smart') smartCount += 1;
    else linkCount += 1;
  }
  return { realCount, linkCount, smartCount };
}

export function computeSelectedConnections(
  selectedRealNote: LocalNote | null,
  linkIndex: LinkIndex,
  notesById: ReadonlyMap<string, LocalNote>,
  isNoteLocked: (note: LocalNote) => boolean,
  suggestedEdges: readonly SuggestedEdgeItem[],
  t: TFunction,
): SelectedConnections | null {
  if (!selectedRealNote) return null;
  const isVisible = (n: LocalNote | undefined): n is LocalNote =>
    Boolean(n && isEligibleGraphItem(n, isNoteLocked));
  const outgoingIds = linkIndex.outgoing.get(selectedRealNote.id)?.ids ?? [];
  const incomingIds = linkIndex.incoming.get(selectedRealNote.id) ?? [];
  const linkedSet = new Set<string>([...outgoingIds, ...incomingIds]);
  const from = incomingIds
    .map((id) => notesById.get(id))
    .filter(isVisible);
  const to = outgoingIds
    .map((id) => notesById.get(id))
    .filter(isVisible);
  const seenPairs = new Set<string>();
  const suggested = suggestedEdges
    .filter((edge) => edge.sourceId === selectedRealNote.id || edge.targetId === selectedRealNote.id)
    .map((edge) => {
      const otherId = edge.sourceId === selectedRealNote.id ? edge.targetId : edge.sourceId;
      if (otherId === selectedRealNote.id || linkedSet.has(otherId) || seenPairs.has(edge.key)) return null;
      const otherNote = notesById.get(otherId);
      if (!otherNote || !isVisible(otherNote)) return null;
      seenPairs.add(edge.key);
      return { key: edge.key, otherNote, whyText: formatWhyText(edge.why, t) };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  return { from, to, suggested };
}

export function filterLinkPickerCandidates(
  linkPickerSource: LocalNote | null,
  linkIndex: LinkIndex,
  linkPickerQuery: string,
  scopedNotes: readonly LocalNote[],
  isNoteLocked: (note: LocalNote) => boolean,
): LocalNote[] {
  if (!linkPickerSource) return [];
  const existingOut = new Set(linkIndex.outgoing.get(linkPickerSource.id)?.ids ?? []);
  const q = linkPickerQuery.trim();
  const match = q ? textMatcher(q) : null;
  return scopedNotes
    .filter((n) => {
      if (n.id === linkPickerSource.id) return false;
      if (!isEligibleGraphItem(n, isNoteLocked)) return false;
      if (existingOut.has(n.id)) return false;
      if (match && !match(deriveDisplayTitle(n, false))) return false;
      return true;
    })
    .slice(0, 30);
}

export function buildColorByOptions(t: TFunction): OptionItem<GraphColorBy>[] {
  return [
    { value: 'looks' as const, label: t('notes:graph.colorLooks') },
    { value: 'kind' as const, label: t('notes:graph.colorKind') },
    { value: 'hubs' as const, label: t('notes:graph.colorHubs') },
  ];
}

export function buildKindColorLegend(t: TFunction): readonly KindColorLegendItem[] {
  return [
    { kind: 'note', color: 'blue' as const, label: t('notes:newMenu.note') },
    { kind: 'journal', color: 'purple' as const, label: t('notes:newMenu.journal') },
    { kind: 'task', color: 'green' as const, label: t('notes:newMenu.task') },
    { kind: 'contact', color: 'teal' as const, label: t('notes:newMenu.contact') },
    { kind: 'event', color: 'orange' as const, label: t('notes:newMenu.event') },
    { kind: 'drawing', color: 'pink' as const, label: t('notes:newMenu.drawing') },
    { kind: 'link', color: 'indigo' as const, label: t('notes:newMenu.bookmark') },
    { kind: 'file', color: 'gray' as const, label: t('shell:fileTypes.file') },
  ] as const;
}

export function buildDepthOptions(t: TFunction): OptionItem<'1' | '2'>[] {
  return [
    { value: '1' as const, label: t('notes:graph.hop1') },
    { value: '2' as const, label: t('notes:graph.hop2') },
  ];
}
