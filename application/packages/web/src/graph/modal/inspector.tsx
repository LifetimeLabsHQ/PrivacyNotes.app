import { Suspense } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import {
  ArrowsIn,
  ArrowsOut,
  ArrowsOutSimple,
  Crosshair,
  DownloadSimple,
  EnvelopeSimple,
  Folder,
  Intersect,
  LinkSimple,
  MapPin,
  Path,
  PushPinSlash,
  X,
} from '../../icons';
import {
  Badge,
  Button,
  ButtonRow,
  CloseButton,
  HoverLabel,
  IconButton,
  IconUpgrade,
  SectionEyebrow,
} from '../../ui';
import type { LocalNote } from '../../db';
import { lazyPart } from '../../chunkLoad';
import {
  contactSecondLine,
  formatAddressLines,
  isAddressEmpty,
  parseContactBody,
  smsHref,
  telHref,
} from '../../contactBody';
import type { FolderDef } from '../../folders';
import { FolderGlyph, TagMark } from '../../looks/LookGlyph';
import { googleMapsUrl, osmUrl, readLocation, type NoteLocation } from '../../noteLocation';
import { formatTrackSummaryLine, hasTrackTelemetry } from '../../geoTrack';
import { LocationPanel } from '../../notesView/NoteLocationChip';
import { checkInSummary } from '../../checkIn';
import { deriveDisplayTitle, deriveExcerpt, isCheckIn } from '../../notesViewUtils';
import type { JournalTrackerData } from '../../trackerTypes';
import { openExternal } from '../../openExternal';
import { sortTags } from '../../tagOrder';
import { isEligibleGraphItem, type GraphNode, type parseGraphSelectionId, type PlacedItem, type resolveMissingTarget, type SavedGraphLayout } from '../graphModel';
import { NoteGlyph } from './parts';
import type { GraphLens, SelectedConnections } from './types';

const TrackElevationChartLazy = lazyPart(() => import('../../notesView/TrackElevationChart').then((m) => m.default));

type ParsedSelection = ReturnType<typeof parseGraphSelectionId>;
type MissingTargetResult = ReturnType<typeof resolveMissingTarget>;
type CheckInUnitsValue = Parameters<typeof checkInSummary>[1];
type TrackUnits = Parameters<typeof formatTrackSummaryLine>[1];

export interface GraphInspectorContext {
  parsedSelection: ParsedSelection | null;
  lens: GraphLens;
  isPro: boolean;
  units: TrackUnits;
  checkInUnits: CheckInUnitsValue;
  selectedMissing: MissingTargetResult;
  selectedGraphNode: GraphNode | null;
  selectedRealNote: LocalNote | null;
  selectedConnections: SelectedConnections | null;
  notesById: ReadonlyMap<string, LocalNote>;
  foldersById: ReadonlyMap<string, FolderDef>;
  placedById: ReadonlyMap<string, PlacedItem>;
  isNoteLocked: (note: LocalNote) => boolean;
  focusNodeId: string | null;
  savedPositions: SavedGraphLayout;
  editingPlaceForId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setEditingPlaceForId: Dispatch<SetStateAction<string | null>>;
  setExpandedFolderIds: Dispatch<SetStateAction<Set<string>>>;
  setFocusNodeId: Dispatch<SetStateAction<string | null>>;
  setFocusDepth: Dispatch<SetStateAction<1 | 2>>;
  requestFocusPin: (id: string | null) => void;
  jumpToPlace: (id: string) => void;
  handleUnpinNode: (id: string) => void;
  handleLinkNotes: (sourceId: string, targetId: string, suggested?: boolean) => Promise<boolean>;
  handleDismissSuggestion: (sourceId: string, targetId: string) => void;
  onOpenNote: (noteId: string, opts?: { newTab?: boolean; sideBySide?: boolean; keepOpen?: boolean }) => void;
  onCreateMissingNote: (title: string, opts?: { keepOpen?: boolean }) => Promise<void>;
  onSetItemLocation: (noteId: string, location: NoteLocation | undefined) => Promise<boolean>;
  t: TFunction;
}

export function renderGraphInspector(
  placement: 'overlay' | 'inline',
  compact: boolean,
  docked: boolean,
  ctx: GraphInspectorContext,
): ReactNode {
  const {
    parsedSelection,
    lens,
    isPro,
    units,
    checkInUnits,
    selectedMissing,
    selectedGraphNode,
    selectedRealNote,
    selectedConnections,
    notesById,
    foldersById,
    placedById,
    isNoteLocked,
    focusNodeId,
    savedPositions,
    editingPlaceForId,
    setSelectedId,
    setEditingPlaceForId,
    setExpandedFolderIds,
    setFocusNodeId,
    setFocusDepth,
    requestFocusPin,
    jumpToPlace,
    handleUnpinNode,
    handleLinkNotes,
    handleDismissSuggestion,
    onOpenNote,
    onCreateMissingNote,
    onSetItemLocation,
    t,
  } = ctx;

  if (!parsedSelection) return null;

  const closeInspector = () => {
    setSelectedId(null);
    setEditingPlaceForId(null);
  };

  const shellClass =
    placement === 'overlay'
      ? compact
        ? 'absolute inset-x-2 bottom-2 z-30 flex max-h-[55%] flex-col gap-2.5 overflow-y-auto rounded-lg border border-divider bg-surface-2 p-3.5 shadow-lg'
        : lens === 'places'
          ? 'absolute top-3 start-3 z-30 flex w-80 max-h-[calc(100%-3rem)] flex-col gap-2.5 overflow-y-auto rounded-lg border border-divider bg-surface-2 p-3.5 shadow-lg'
          : 'absolute top-3 end-3 z-20 flex w-80 max-h-[calc(100%-4rem)] flex-col gap-2.5 overflow-y-auto rounded-lg border border-divider bg-surface-2 p-3.5 shadow-lg'
      : compact
        ? 'flex shrink-0 flex-col gap-2.5 border-b border-divider bg-surface-2 p-3.5'
        : 'flex max-h-[55%] shrink-0 flex-col gap-2.5 overflow-y-auto border-b border-divider bg-surface-2 p-3.5';

  // 1. Missing note-link node
  if (parsedSelection.kind === 'missing') {
    const title = selectedMissing?.name ?? selectedGraphNode?.title ?? parsedSelection.key;
    const referrers = (selectedMissing?.referrerIds ?? [])
      .map((id) => notesById.get(id))
      .filter((n): n is LocalNote => Boolean(n && isEligibleGraphItem(n, isNoteLocked)));
    return (
      <aside aria-label={title} className={shellClass}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <LinkSimple className="shrink-0 text-pn-muted" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-pn" dir="auto">
                {title}
              </p>
              <p className="text-small text-pn-muted">{t('notes:graph.missingHint')}</p>
            </div>
          </div>
          <CloseButton onClick={closeInspector} className="-me-1 -mt-1" />
        </div>
        {referrers.length > 0 && (
          <div className="flex flex-col gap-1">
            <SectionEyebrow>{t('notes:connections.linkedFrom')}</SectionEyebrow>
            <ul className="flex flex-col gap-0.5">
              {referrers.map((refNote) => (
                <li key={refNote.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(refNote.id)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-start text-small text-pn-soft transition hover:bg-pn/5 hover:text-pn"
                  >
                    <NoteGlyph note={refNote} />
                    <span className="min-w-0 flex-1 truncate" dir="auto">
                      {deriveDisplayTitle(refNote, false)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex items-center gap-1.5 pt-0.5">
          <Button
            action="create"
            className="w-full justify-center"
            onClick={() => void (docked ? onCreateMissingNote(title, { keepOpen: true }) : onCreateMissingNote(title))}
          >
            {t('notes:createNote.confirm')}
          </Button>
        </div>
      </aside>
    );
  }

  // 2. Collapsed folder hub node
  if (parsedSelection.kind === 'folder') {
    const folderId = selectedGraphNode?.folderId ?? parsedSelection.folderId;
    const folder = foldersById.get(folderId);
    const title = folder?.name ?? selectedGraphNode?.title ?? folderId;
    const memberCount = selectedGraphNode?.memberCount ?? 0;
    return (
      <aside aria-label={title} className={shellClass}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Folder className="shrink-0 text-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-pn" dir="auto">
                {title}
              </p>
              <Badge tone="info">{t('common:quickSwitcher.tagItems', { count: memberCount })}</Badge>
            </div>
          </div>
          <CloseButton onClick={closeInspector} className="-me-1 -mt-1" />
        </div>
        <div className="flex items-center gap-1.5 pt-0.5">
          <Button
            variant="primary"
            className="w-full justify-center"
            icon={<ArrowsOutSimple aria-hidden="true" />}
            onClick={() => {
              setExpandedFolderIds((prev) => new Set(prev).add(folderId));
              setSelectedId(null);
            }}
          >
            {t('notes:graph.expandFolder')}
          </Button>
        </div>
      </aside>
    );
  }

  // 3. Real item (in Graph lens, only inspect nodes currently present on the canvas)
  if (!selectedRealNote) return null;
  if (lens === 'graph' && !selectedGraphNode) return null;

  const note = selectedRealNote;
  const title = deriveDisplayTitle(note, false);
  const folder = note.folderId ? foldersById.get(note.folderId) : undefined;
  const exactLoc = readLocation(note.trackers);
  const placedMatch = placedById.get(note.id);
  const activeLoc = exactLoc ?? placedMatch?.location;
  const isContact = note.type === 'contact';
  const contact = isContact ? parseContactBody(note.body) : null;
  const contactSub = contact ? contactSecondLine(contact) : '';
  const firstAddr = contact?.addresses.find((a) => !isAddressEmpty(a));
  const addressSummary = placedMatch?.addressSummary ?? (firstAddr ? formatAddressLines(firstAddr).join(', ') : '');
  const checkIn = isCheckIn(note) ? checkInSummary((note.trackers ?? {}) as JournalTrackerData, checkInUnits) : null;
  const excerpt = isContact ? contactSub : deriveExcerpt(note, false) || checkIn?.text || '';
  const isFocused = focusNodeId === note.id;
  const isPinned = Boolean(savedPositions[note.id]?.pinned);
  const isEditingPlace = editingPlaceForId === note.id;
  const sortedTags = sortTags(note.tags);
  const shownTags = sortedTags.slice(0, 6);
  const hiddenTagCount = sortedTags.length - shownTags.length;

  return (
    <aside aria-label={title} className={shellClass}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <NoteGlyph note={note} />
            <p className="min-w-0 truncate text-body font-semibold text-pn" dir="auto">
              {title}
            </p>
          </div>
          {(folder || sortedTags.length > 0 || activeLoc || checkIn) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {checkIn && (
                <Badge tone="info">{t('shell:dashboard.w.checkIn.name')}</Badge>
              )}
              {folder && (
                <span className="inline-flex max-w-[12rem] items-center gap-1 rounded px-1.5 py-0.5 text-meta font-medium pn-chip text-accent-strong">
                  <FolderGlyph folderId={folder.id} size={14} className="shrink-0 text-label" />
                  <span className="truncate" dir="auto">{folder.name}</span>
                </span>
              )}
              {activeLoc && (
                <HoverLabel label={t('notes:location.showOnMap')} pro={!isPro && lens === 'graph'} position="above" className="inline-flex max-w-full">
                  <button
                    type="button"
                    aria-label={t('notes:location.showOnMap')}
                    onClick={lens === 'graph' ? () => jumpToPlace(note.id) : () => requestFocusPin(note.id)}
                    className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-meta font-medium pn-chip pn-chip-pick text-accent-strong transition"
                  >
                    <MapPin size={14} aria-hidden="true" className="shrink-0" />
                    <span className="truncate" dir="auto">
                      {activeLoc.label ?? `${activeLoc.lat.toFixed(2)}, ${activeLoc.lng.toFixed(2)}`}
                    </span>
                    {!isPro && lens === 'graph' && <IconUpgrade size={9} />}
                  </button>
                </HoverLabel>
              )}
              {placedMatch && !placedMatch.exact && (
                <Badge tone="info">{t('notes:graph.townMatchBadge')}</Badge>
              )}
              {lens === 'places' && placedMatch?.track && (
                <Badge tone="info">{t('notes:graph.trackBadge')}</Badge>
              )}
              {shownTags.map((tag) => (
                <span
                  key={tag}
                  dir="auto"
                  className="inline-flex max-w-[11rem] items-center rounded-full bg-track px-2 py-0.5 text-meta font-medium text-pn-soft"
                >
                  <TagMark tag={tag} size={14} />
                  <span className="truncate">{tag}</span>
                </span>
              ))}
              {hiddenTagCount > 0 && (
                <span className="inline-flex items-center rounded-full bg-track px-2 py-0.5 text-meta text-pn-muted">
                  {t('shell:calendar.more', { count: hiddenTagCount })}
                </span>
              )}
            </div>
          )}
        </div>
        <CloseButton onClick={closeInspector} className="-me-1.5 -mt-1 shrink-0" />
      </div>

      {excerpt && (
        <p
          className={
            note.type === 'link' || /^https?:\/\//i.test(excerpt)
              ? 'truncate text-small text-pn-muted'
              : 'line-clamp-2 text-small text-pn-soft'
          }
          dir="auto"
        >
          {excerpt}
        </p>
      )}
      {addressSummary && (
        <p className="truncate text-small text-pn-muted" dir="auto">
          {addressSummary}
        </p>
      )}
      {lens === 'places' && placedMatch?.track && (
        <div className="flex flex-col gap-1.5">
          {formatTrackSummaryLine(placedMatch.track, units) && (
            <div className="flex items-center gap-1.5 rounded-md border border-divider bg-track px-2.5 py-1.5 text-small text-pn tabular-nums">
              <Path size={15} className="shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate font-medium">{formatTrackSummaryLine(placedMatch.track, units)}</span>
            </div>
          )}
          {hasTrackTelemetry(placedMatch.track) && (
            <Suspense fallback={null}>
              <TrackElevationChartLazy track={placedMatch.track} compact />
            </Suspense>
          )}
        </div>
      )}

      {/* Two-column action grid when labels fit, stacked below each other when they do not */}
      <ButtonRow gap="gap-1.5" className="pt-0.5">
        <Button
          action="open"
          variant="primary"
          className="w-full justify-center"
          onClick={() => (docked ? onOpenNote(note.id, { keepOpen: true }) : onOpenNote(note.id))}
        >
          {t('shell:contacts.open')}
        </Button>
        {lens === 'places' && note.locked !== 1 && !isEditingPlace && (
          <Button
            icon={<MapPin aria-hidden="true" />}
            className="w-full justify-center"
            onClick={() => setEditingPlaceForId(note.id)}
          >
            {exactLoc ? t('notes:graph.editPlace') : t('notes:graph.setPlace')}
          </Button>
        )}
        {lens === 'graph' && (
          <Button
            variant={isFocused ? 'primary' : 'secondary'}
            aria-pressed={isFocused}
            icon={<Crosshair aria-hidden="true" />}
            className="w-full justify-center"
            onClick={() => {
              if (isFocused) setFocusNodeId(null);
              else {
                setFocusNodeId(note.id);
                setFocusDepth(2);
              }
            }}
          >
            {isFocused ? t('notes:graph.clearFocus') : t('notes:graph.focus2Hop')}
          </Button>
        )}
        {lens === 'graph' && isPinned && (
          <Button
            icon={<PushPinSlash aria-hidden="true" />}
            className="w-full justify-center"
            onClick={() => handleUnpinNode(note.id)}
          >
            {t('notes:graph.unpinPosition')}
          </Button>
        )}
      </ButtonRow>

      {/* External map links (OpenStreetMap + Google Maps) + GPX download for tracks */}
      {lens === 'places' && activeLoc && (
        <ButtonRow gap="gap-1.5">
          <Button
            action="open"
            className="w-full justify-center"
            aria-label={t('notes:location.openOsm')}
            onClick={() => openExternal(osmUrl(activeLoc.lat, activeLoc.lng), { browser: true })}
          >
            OpenStreetMap
          </Button>
          <Button
            action="open"
            className="w-full justify-center"
            aria-label={t('notes:location.openGoogleMaps')}
            onClick={() => openExternal(googleMapsUrl(activeLoc.lat, activeLoc.lng), { browser: true })}
          >
            Google Maps
          </Button>
          {placedMatch?.track && (
            <Button
              icon={<DownloadSimple aria-hidden="true" />}
              className="w-full justify-center"
              onClick={() => {
                const tr = placedMatch.track;
                if (!tr) return;
                void import('../../export')
                  .then(({ exportTrackGpxFile }) => exportTrackGpxFile(tr, placedMatch.title))
                  .catch(() => { /* cancelled or failed */ });
              }}
            >
              {t('notes:location.downloadGpx')}
            </Button>
          )}
        </ButtonRow>
      )}

      {/* Contact quick actions */}
      {isContact && (contact?.phones[0] || contact?.emails[0]) && (
        <ButtonRow gap="gap-1.5">
          {contact?.phones[0] && (
            <>
              <Button
                action="open"
                className="w-full justify-center"
                onClick={() => openExternal(telHref(contact.phones[0]!.value))}
              >
                {t('shell:contacts.call')}
              </Button>
              <Button
                action="open"
                className="w-full justify-center"
                onClick={() => openExternal(smsHref(contact.phones[0]!.value))}
              >
                {t('shell:contacts.message')}
              </Button>
            </>
          )}
          {contact?.emails[0] && (
            <Button
              icon={<EnvelopeSimple aria-hidden="true" />}
              className="w-full justify-center"
              onClick={() => openExternal(`mailto:${contact.emails[0]!.value}`)}
            >
              {t('shell:contacts.sendEmail')}
            </Button>
          )}
        </ButtonRow>
      )}

      {/* Inline LocationPanel editor on Places lens */}
      {lens === 'places' && isEditingPlace && (
        <div className="rounded-md border border-divider bg-surface-2 p-2">
          <LocationPanel
            place={exactLoc}
            readOnly={note.locked === 1}
            startEditing={true}
            onSave={(loc) => onSetItemLocation(note.id, loc)}
            onRemove={exactLoc ? () => onSetItemLocation(note.id, undefined) : undefined}
            onDone={() => setEditingPlaceForId(null)}
          />
        </div>
      )}

      {/* Connections summary */}
      {lens === 'graph' && selectedConnections && (
        selectedConnections.from.length > 0 ||
        selectedConnections.to.length > 0 ||
        selectedConnections.suggested.length > 0
      ) && (
        <div className="flex flex-col gap-2.5 border-t border-divider pt-2.5">
          {selectedConnections.from.length > 0 && (
            <div className="flex flex-col gap-1">
              <SectionEyebrow icon={ArrowsIn}>
                {t('notes:connections.linkedFrom')} ({selectedConnections.from.length})
              </SectionEyebrow>
              <ul className="flex flex-col gap-0.5">
                {selectedConnections.from.slice(0, 6).map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(n.id)}
                      className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-start text-small text-pn-soft transition hover:bg-pn/5 hover:text-pn"
                    >
                      <NoteGlyph note={n} />
                      <span className="min-w-0 flex-1 truncate" dir="auto">
                        {deriveDisplayTitle(n, false)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {selectedConnections.to.length > 0 && (
            <div className="flex flex-col gap-1">
              <SectionEyebrow icon={ArrowsOut}>
                {t('notes:connections.linksTo')} ({selectedConnections.to.length})
              </SectionEyebrow>
              <ul className="flex flex-col gap-0.5">
                {selectedConnections.to.slice(0, 6).map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(n.id)}
                      className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-start text-small text-pn-soft transition hover:bg-pn/5 hover:text-pn"
                    >
                      <NoteGlyph note={n} />
                      <span className="min-w-0 flex-1 truncate" dir="auto">
                        {deriveDisplayTitle(n, false)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {selectedConnections.suggested.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <SectionEyebrow icon={Intersect}>
                {t('notes:connections.related')} ({selectedConnections.suggested.length})
              </SectionEyebrow>
              <ul className="flex flex-col gap-1.5">
                {selectedConnections.suggested.slice(0, 4).map((entry) => (
                  <li
                    key={entry.key}
                    className="flex flex-col gap-1 rounded-md border border-dashed border-divider bg-surface-2 p-2"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(entry.otherNote.id)}
                      className="flex w-full items-center gap-1.5 text-start text-small font-medium text-pn hover:text-accent"
                    >
                      <NoteGlyph note={entry.otherNote} />
                      <span className="min-w-0 flex-1 truncate" dir="auto">
                        {deriveDisplayTitle(entry.otherNote, false)}
                      </span>
                    </button>
                    {entry.whyText && (
                      <p className="text-meta text-pn-muted" dir="auto">
                        {entry.whyText}
                      </p>
                    )}
                    <div className="flex items-center gap-1">
                      <Button
                        variant="primary"
                        icon={<LinkSimple aria-hidden="true" />}
                        onClick={() => void handleLinkNotes(note.id, entry.otherNote.id, true)}
                      >
                        {t('notes:graph.linkNotes')}
                      </Button>
                      <IconButton
                        label={t('notes:connections.notRelated')}
                        onClick={() => handleDismissSuggestion(note.id, entry.otherNote.id)}
                      >
                        <X aria-hidden="true" />
                      </IconButton>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
