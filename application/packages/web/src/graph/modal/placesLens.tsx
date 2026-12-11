import { Suspense } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import {
  CheckFat,
  CornersOut,
  LockSimple,
  MapPin,
  NotePencil,
  Paperclip,
  Path,
  PenNib,
  ShieldCheck,
  SidebarSimple,
  Stack,
  User,
} from '../../icons';
import {
  Badge,
  Button,
  Callout,
  Disclosure,
  EmptyState,
  FeedbackButton,
  IconButton,
  SETTINGS_HELP,
  StatusLine,
} from '../../ui';
import type { LocalNote } from '../../db';
import { lazyPart } from '../../chunkLoad';
import { readLocation, type NoteLocation } from '../../noteLocation';
import { formatTrackSummaryLine } from '../../geoTrack';
import { LocationPanel } from '../../notesView/NoteLocationChip';
import type { SpaceView } from '../../spaces';
import type { PlacesMapItem } from '../GraphPlacesMap';
import type { PlacedItem, resolvePlacedItems } from '../graphModel';
import { NoteGlyph } from './parts';
import type { FocusPinRequest, OpenNoteFn, PlacesLoadState, RenderInspectorFn } from './types';

const GraphPlacesMapLazy = lazyPart(() => import('../GraphPlacesMap').then((m) => m.default));

type PlacesResult = ReturnType<typeof resolvePlacedItems>;
type TrackUnits = Parameters<typeof formatTrackSummaryLine>[1];

export interface PlacesLensContext {
  compact: boolean;
  docked: boolean;
  dark: boolean;
  locale: string;
  units: TrackUnits;
  searchField: ReactNode;
  placesNotes: boolean;
  setPlacesNotes: Dispatch<SetStateAction<boolean>>;
  placesJournals: boolean;
  setPlacesJournals: Dispatch<SetStateAction<boolean>>;
  placesTasks: boolean;
  setPlacesTasks: Dispatch<SetStateAction<boolean>>;
  placesFiles: boolean;
  setPlacesFiles: Dispatch<SetStateAction<boolean>>;
  placesContacts: boolean;
  setPlacesContacts: Dispatch<SetStateAction<boolean>>;
  placesTracks: boolean;
  setPlacesTracks: Dispatch<SetStateAction<boolean>>;
  placesPanelOpen: boolean;
  setPlacesPanelOpen: Dispatch<SetStateAction<boolean>>;
  togglePlacesPanel: () => void;
  placesState: PlacesLoadState;
  setPlacesRetryTick: Dispatch<SetStateAction<number>>;
  placesResult: PlacesResult;
  mapItems: readonly PlacesMapItem[];
  areaItems: readonly PlacedItem[];
  areaTrackSummary: string;
  coLocatedIds: Set<string> | null;
  setCoLocatedIds: Dispatch<SetStateAction<Set<string> | null>>;
  setVisibleMapIds: Dispatch<SetStateAction<Set<string> | null>>;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedRealNote: LocalNote | null;
  focusPinRequest: FocusPinRequest | null;
  requestFocusPin: (id: string | null) => void;
  notOnMapOpen: boolean;
  setNotOnMapOpen: Dispatch<SetStateAction<boolean>>;
  editingPlaceForId: string | null;
  setEditingPlaceForId: Dispatch<SetStateAction<string | null>>;
  hasItemsInOtherSpace: boolean;
  handleSpaceFilterChange: (next: SpaceView) => void;
  openNote: OpenNoteFn;
  onSetItemLocation: (noteId: string, location: NoteLocation | undefined) => Promise<boolean>;
  renderInspector: RenderInspectorFn;
  t: TFunction;
}

export function renderPlacesLens(ctx: PlacesLensContext): ReactNode {
  const {
    compact,
    docked,
    dark,
    locale,
    units,
    searchField,
    placesNotes,
    setPlacesNotes,
    placesJournals,
    setPlacesJournals,
    placesTasks,
    setPlacesTasks,
    placesFiles,
    setPlacesFiles,
    placesContacts,
    setPlacesContacts,
    placesTracks,
    setPlacesTracks,
    placesPanelOpen,
    setPlacesPanelOpen,
    togglePlacesPanel,
    placesState,
    setPlacesRetryTick,
    placesResult,
    mapItems,
    areaItems,
    areaTrackSummary,
    coLocatedIds,
    setCoLocatedIds,
    setVisibleMapIds,
    selectedId,
    setSelectedId,
    selectedRealNote,
    focusPinRequest,
    requestFocusPin,
    notOnMapOpen,
    setNotOnMapOpen,
    editingPlaceForId,
    setEditingPlaceForId,
    hasItemsInOtherSpace,
    handleSpaceFilterChange,
    openNote,
    onSetItemLocation,
    renderInspector,
    t,
  } = ctx;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Search + Places filter strip + collapsible In this area toggle */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-divider bg-surface-2 px-4 py-2">
        {searchField}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {compact ? (
            <>
              <IconButton
                label={t('shell:tagsRail.notes')}
                tone={placesNotes ? 'accent' : 'quiet'}
                aria-pressed={placesNotes}
                className={placesNotes ? 'bg-accent/12' : ''}
                onClick={() => setPlacesNotes((v) => !v)}
              >
                <NotePencil aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t('shell:tagsRail.journals')}
                tone={placesJournals ? 'accent' : 'quiet'}
                aria-pressed={placesJournals}
                className={placesJournals ? 'bg-accent/12' : ''}
                onClick={() => setPlacesJournals((v) => !v)}
              >
                <PenNib aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t('shell:tagsRail.tasks')}
                tone={placesTasks ? 'accent' : 'quiet'}
                aria-pressed={placesTasks}
                className={placesTasks ? 'bg-accent/12' : ''}
                onClick={() => setPlacesTasks((v) => !v)}
              >
                <CheckFat aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t('shell:tagsRail.files')}
                tone={placesFiles ? 'accent' : 'quiet'}
                aria-pressed={placesFiles}
                className={placesFiles ? 'bg-accent/12' : ''}
                onClick={() => setPlacesFiles((v) => !v)}
              >
                <Paperclip aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t('shell:tagsRail.contacts')}
                tone={placesContacts ? 'accent' : 'quiet'}
                aria-pressed={placesContacts}
                className={placesContacts ? 'bg-accent/12' : ''}
                onClick={() => setPlacesContacts((v) => !v)}
              >
                <User aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t('notes:graph.tracksFilter')}
                tone={placesTracks ? 'accent' : 'quiet'}
                aria-pressed={placesTracks}
                className={placesTracks ? 'bg-accent/12' : ''}
                onClick={() => setPlacesTracks((v) => !v)}
              >
                <Path aria-hidden="true" />
              </IconButton>
            </>
          ) : (
            <>
              <Button
                variant={placesNotes ? 'primary' : 'secondary'}
                aria-pressed={placesNotes}
                icon={<NotePencil aria-hidden="true" />}
                onClick={() => setPlacesNotes((v) => !v)}
              >
                {t('shell:tagsRail.notes')}
              </Button>
              <Button
                variant={placesJournals ? 'primary' : 'secondary'}
                aria-pressed={placesJournals}
                icon={<PenNib aria-hidden="true" />}
                onClick={() => setPlacesJournals((v) => !v)}
              >
                {t('shell:tagsRail.journals')}
              </Button>
              <Button
                variant={placesTasks ? 'primary' : 'secondary'}
                aria-pressed={placesTasks}
                icon={<CheckFat aria-hidden="true" />}
                onClick={() => setPlacesTasks((v) => !v)}
              >
                {t('shell:tagsRail.tasks')}
              </Button>
              <Button
                variant={placesFiles ? 'primary' : 'secondary'}
                aria-pressed={placesFiles}
                icon={<Paperclip aria-hidden="true" />}
                onClick={() => setPlacesFiles((v) => !v)}
              >
                {t('shell:tagsRail.files')}
              </Button>
              <Button
                variant={placesContacts ? 'primary' : 'secondary'}
                aria-pressed={placesContacts}
                icon={<User aria-hidden="true" />}
                onClick={() => setPlacesContacts((v) => !v)}
              >
                {t('shell:tagsRail.contacts')}
              </Button>
              <Button
                variant={placesTracks ? 'primary' : 'secondary'}
                aria-pressed={placesTracks}
                icon={<Path aria-hidden="true" />}
                onClick={() => setPlacesTracks((v) => !v)}
              >
                {t('notes:graph.tracksFilter')}
              </Button>
            </>
          )}
        </div>

        <div className="ms-auto flex shrink-0 items-center gap-1.5">
          {compact ? (
            <IconButton
              label={
                coLocatedIds
                  ? t('notes:graph.coLocatedTitle', { count: areaItems.length })
                  : t('notes:graph.inThisArea', { count: areaItems.length })
              }
              tone={placesPanelOpen ? 'accent' : 'quiet'}
              aria-pressed={placesPanelOpen}
              className={placesPanelOpen ? 'bg-accent/12' : ''}
              onClick={togglePlacesPanel}
            >
              <SidebarSimple aria-hidden="true" />
            </IconButton>
          ) : (
            <Button
              variant={placesPanelOpen ? 'primary' : 'secondary'}
              aria-pressed={placesPanelOpen}
              icon={<SidebarSimple aria-hidden="true" />}
              onClick={togglePlacesPanel}
            >
              <span>{coLocatedIds ? t('notes:graph.coLocatedLabel') : t('notes:graph.inThisAreaLabel')}</span>
              <span className="mx-0.5 h-3.5 w-px bg-current/25" aria-hidden="true" />
              <span className="tabular-nums">{areaItems.length}</span>
            </Button>
          )}
        </div>
      </div>

      <div className={`flex min-h-0 flex-1 ${compact ? 'flex-col' : 'flex-col sm:flex-row'}`}>
        {/* Map stage */}
        <div className="relative min-h-[14rem] flex-1 bg-surface-0">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center p-6">
                <StatusLine busy>{t('notes:location.mapLoading')}</StatusLine>
              </div>
            }
          >
            <GraphPlacesMapLazy
              items={mapItems}
              selectedId={selectedId}
              focusItemId={focusPinRequest?.id ?? null}
              focusRequest={focusPinRequest}
              placesLoaded={placesState.locale === locale && placesState.status === 'ready'}
              dark={dark}
              lang={locale}
              onSelectItem={(id) => {
                setCoLocatedIds(null);
                setSelectedId(id);
                setEditingPlaceForId(null);
              }}
              onOpenItem={(id) => openNote(id)}
              onSelectCoLocated={(group) => {
                setCoLocatedIds(new Set(group.map((g) => g.id)));
                setSelectedId(compact ? null : (group[0]?.id ?? null));
                setEditingPlaceForId(null);
                if (!placesPanelOpen) setPlacesPanelOpen(true);
              }}
              onVisibleIdsChange={setVisibleMapIds}
              onUserMove={() => setCoLocatedIds(null)}
              labels={{
                mapLabel: t('common:ninja.features.placesMap.label'),
                zoomIn: t('media:viewer.zoomIn'),
                zoomOut: t('media:viewer.zoomOut'),
                fitAll: t('notes:graph.fitAllPins'),
                myLocation: t('notes:location.useCurrent'),
                locating: t('notes:location.locating'),
                mapFailed: t('notes:location.mapFailed'),
                osmCredit: t('notes:graph.osmCredit'),
                retry: t('auth:signIn.tryAgain'),
                locateError: (err) =>
                  t(
                    err === 'denied'
                      ? 'notes:location.errorDenied'
                      : err === 'off'
                        ? 'notes:location.errorOff'
                        : 'notes:location.errorTimeout',
                  ),
              }}
            />
          </Suspense>
          {!placesPanelOpen && selectedRealNote && renderInspector('overlay', compact, docked)}
        </div>

        {/* Collapsible side list column (wide) / bottom panel (phone or docked).
            In compact mode the inspector and list share one scroll region so the list is never crushed to 0px. */}
        {placesPanelOpen && (
        <div className={`flex min-h-0 flex-col border-divider bg-surface-2 ${compact ? 'max-h-[48%] border-t' : 'max-sm:max-h-[48%] max-sm:border-t sm:w-80 sm:shrink-0 sm:border-s'}`}>
          {!compact && selectedRealNote && renderInspector('inline', compact, docked)}

          {/* Area header (sticky above list in wide mode; scrolls with inspector in compact mode) */}
          {!compact && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-divider px-3 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-small font-semibold text-pn">
                    {coLocatedIds
                      ? t('notes:graph.coLocatedLabel')
                      : t('notes:graph.inThisAreaLabel')}
                  </span>
                  <span className="h-3 w-px bg-divider" aria-hidden="true" />
                  <span className="text-meta font-semibold text-pn-muted tabular-nums">
                    {areaItems.length}
                  </span>
                </div>
                {areaTrackSummary && (
                  <span className="mt-0.5 flex items-center gap-1 truncate text-meta text-accent-strong tabular-nums">
                    <Path size={12} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{areaTrackSummary}</span>
                  </span>
                )}
              </div>
              {coLocatedIds && (
                <Button
                  icon={<CornersOut aria-hidden="true" />}
                  onClick={() => setCoLocatedIds(null)}
                >
                  {t('notes:graph.showAllInArea')}
                </Button>
              )}
            </div>
          )}

          {/* Scrollable visible pins + unplaced contacts repair section */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {compact && selectedRealNote && renderInspector('inline', compact, docked)}
            {compact && (
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-divider bg-surface-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-small font-semibold text-pn">
                      {coLocatedIds
                        ? t('notes:graph.coLocatedLabel')
                        : t('notes:graph.inThisAreaLabel')}
                    </span>
                    <span className="h-3 w-px bg-divider" aria-hidden="true" />
                    <span className="text-meta font-semibold text-pn-muted tabular-nums">
                      {areaItems.length}
                    </span>
                  </div>
                  {areaTrackSummary && (
                    <span className="mt-0.5 flex items-center gap-1 truncate text-meta text-accent-strong tabular-nums">
                      <Path size={12} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{areaTrackSummary}</span>
                    </span>
                  )}
                </div>
                {coLocatedIds && (
                  <Button
                    icon={<CornersOut aria-hidden="true" />}
                    onClick={() => setCoLocatedIds(null)}
                  >
                    {t('notes:graph.showAllInArea')}
                  </Button>
                )}
              </div>
            )}
            {placesState.status === 'error' && (
              <div className="border-b border-divider p-2.5">
                <Callout
                  tone="danger"
                  action={
                    <FeedbackButton action="retry" onClick={() => setPlacesRetryTick((n) => n + 1)}>
                      {t('auth:signIn.tryAgain')}
                    </FeedbackButton>
                  }
                >
                  {t('notes:graph.townsLoadFailed')}
                </Callout>
              </div>
            )}
            {placesResult.placed.length === 0 && placesResult.unplacedContacts.length === 0 ? (
              <EmptyState
                icon={<MapPin weight="duotone" aria-hidden="true" />}
                title={t('notes:graph.emptyPlacesTitle')}
                actions={
                  hasItemsInOtherSpace ? (
                    <Button icon={<Stack aria-hidden="true" />} onClick={() => handleSpaceFilterChange('all')}>
                      {t('shell:spaces.switchToAll')}
                    </Button>
                  ) : undefined
                }
              >
                {t('notes:graph.emptyPlacesHint')}
              </EmptyState>
            ) : areaItems.length === 0 ? (
              <EmptyState compact>{t('notes:graph.emptyAreaHint')}</EmptyState>
            ) : (
              <ul className="divide-y divide-divider">
                {areaItems.map((item) => {
                  const isSel = selectedId === item.id;
                  const trackMeta = item.track ? formatTrackSummaryLine(item.track, units) : '';
                  const subtitle = trackMeta || item.location.label || item.addressSummary || '';
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-pressed={isSel}
                        onClick={() => {
                          setSelectedId(item.id);
                          requestFocusPin(item.id);
                          setEditingPlaceForId(null);
                        }}
                        className={`flex w-full items-start gap-2.5 px-3 py-2 text-start transition ${
                          isSel ? 'bg-accent/10' : 'hover:bg-pn/5'
                        }`}
                      >
                        {item.kind === 'contact' && item.initials ? (
                          <span
                            aria-hidden="true"
                            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-meta font-semibold text-accent-strong"
                          >
                            {item.initials}
                          </span>
                        ) : item.track ? (
                          <span
                            aria-hidden="true"
                            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent/12 text-accent"
                          >
                            <Path size={14} />
                          </span>
                        ) : (
                          <span className="mt-0.5 flex shrink-0">
                            <NoteGlyph note={item.note} />
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-body font-medium text-pn" dir="auto">
                              {item.title}
                            </span>
                            {item.track && (
                              <Badge tone="info">{t('notes:graph.trackBadge')}</Badge>
                            )}
                            {!item.exact && (
                              <Badge tone="info">{t('notes:graph.townMatchBadge')}</Badge>
                            )}
                          </span>
                          {subtitle && (
                            <span className={`block truncate text-small text-pn-muted${item.track ? ' tabular-nums' : ''}`} dir="auto">
                              {subtitle}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Folded "Not on the map (N)" repair section (hidden while offline town list failed to load) */}
            {placesState.status !== 'error' && placesResult.unplacedContacts.length > 0 && (
              <div className="border-t border-divider bg-surface-2 px-3 py-2">
                <Disclosure
                  open={notOnMapOpen}
                  onOpenChange={setNotOnMapOpen}
                  label={t('notes:graph.notOnMapCount', { count: placesResult.unplacedContacts.length })}
                  panelClassName="mt-2 flex flex-col gap-2 pb-1"
                >
                  <p className={SETTINGS_HELP}>{t('notes:graph.notOnMapHint')}</p>
                  <ul className="flex flex-col gap-2">
                    {placesResult.unplacedContacts.map((c) => {
                      const isEditing = editingPlaceForId === c.id;
                      const isReadOnly = c.note.locked === 1;
                      return (
                        <li
                          key={c.id}
                          className="flex flex-col gap-2 rounded-md border border-divider bg-surface-2 p-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-body font-medium text-pn" dir="auto">
                                {c.title}
                              </p>
                              <p className="truncate text-small text-pn-muted" dir="auto">
                                {c.addressSummary}
                              </p>
                            </div>
                            {!isEditing && !isReadOnly && (
                              <Button
                                icon={<MapPin aria-hidden="true" />}
                                onClick={() => setEditingPlaceForId(c.id)}
                              >
                                {t('notes:graph.setPlace')}
                              </Button>
                            )}
                            {isReadOnly && (
                              <LockSimple size={14} aria-hidden="true" className="mt-1 shrink-0 text-pn-muted" />
                            )}
                          </div>
                          {isEditing && !isReadOnly && (
                            <LocationPanel
                              place={readLocation(c.note.trackers)}
                              readOnly={false}
                              startEditing={true}
                              onSave={async (loc) => {
                                const ok = await onSetItemLocation(c.id, loc);
                                if (ok) {
                                  setSelectedId(c.id);
                                  requestFocusPin(c.id);
                                }
                                return ok;
                              }}
                              onDone={() => setEditingPlaceForId(null)}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </Disclosure>
              </div>
            )}
          </div>

          {/* Privacy notice at foot */}
          <p className={`flex shrink-0 items-start gap-1.5 border-t border-divider px-3 py-2 ${SETTINGS_HELP}`}>
            <ShieldCheck className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t('notes:location.mapNotice')}</span>
          </p>
        </div>
        )}
      </div>
    </div>
  );
}
