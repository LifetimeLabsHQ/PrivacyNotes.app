import { flushSync } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { traitsOf } from '../../noteTypes';
import { useHasFinePointer } from '../../useIsMobile';
import { useSuggestChipsOn } from '../../plugins/SuggestChips';
import { makeLocation, readLocation, type NoteLocation } from '../../noteLocation';
import { activeLocale } from '../../i18n';
import { isNoteEmpty } from '../../notesViewUtils';
import type { NoteEditorPaneProps } from './types';

/**
 * The tag row: when it draws, its "#" toggle, the place popover that hangs from it and the place a photo offers.
 */
export function useTagRow(args: Pick<NoteEditorPaneProps, 'selected' | 'view' | 'folderChipFor' | 'userSettings'>
  & Pick<NoteEditorPaneProps['zen'], 'zenMode'>
  & Pick<NoteEditorPaneProps['paneRefs'], 'setStickyTagRow' | 'tagInputRef'>
  & {
    traits: ReturnType<typeof traitsOf>;
    barHasHistory: boolean;
    inFullScreen: boolean;
  }) {
  const {
    selected, view, traits, folderChipFor, barHasHistory, zenMode, inFullScreen, setStickyTagRow, tagInputRef, userSettings,
  } = args;
  // The note whose place popover is open, so it closes when another note opens.
  const [locationOpenFor, setLocationOpenFor] = useState<string | null>(null);
  const [photoPlaceOffer, setPhotoPlaceOffer] = useState<{ noteId: string; location: NoteLocation; named: boolean } | null>(null);
  useEffect(() => {
    setPhotoPlaceOffer((cur) => (cur && cur.noteId !== selected.id ? null : cur));
  }, [selected.id]);

  const handlePhotoGps = useCallback((gps: { lat: number; lng: number }) => {
    const noteId = selected.id;
    if (selected.locked === 1 || view === 'trash' || !traits.tagRow) return;
    if (readLocation(selected.trackers as Record<string, unknown> | undefined)) return;
    const baseLoc = makeLocation(gps.lat, gps.lng);
    if (!baseLoc) return;
    setPhotoPlaceOffer({ noteId, location: baseLoc, named: false });
    // Resolve the nearest town/landmark offline on-device so the banner shows a friendly place name.
    void import('../../placeSearch')
      .then(async (m) => {
        const list = await m.loadPlaces(activeLocale());
        const near = m.nearestPlace(list, gps.lat, gps.lng);
        if (!near) return;
        const labeled = makeLocation(gps.lat, gps.lng, near.name);
        if (!labeled) return;
        setPhotoPlaceOffer((cur) => (cur && cur.noteId === noteId ? { noteId, location: labeled, named: true } : cur));
      })
      .catch(() => { /* keep coordinates fallback */ });
  }, [selected.id, selected.locked, selected.trackers, traits.tagRow, view]);
  // The tag row draws only when it holds something, read from the note's data
  // and never from what the row happens to render: a tag, a folder (where
  // folders are unlocked), a place, the place popover open for this note (so
  // "Add place" in the "..." menu finds its anchor), or the touch undo and
  // redo pair. A new item, still an untouched draft, shows it too, so tags go
  // in while the item is made (#1255). While suggestion chips can arrive, the
  // row always draws: a row that appeared mid-sentence would push the text
  // down. Once shown for any reason, the "#" button included, it stays for
  // the visit, so removing the last tag, or typing the first word of a new
  // item, never takes the field away under the caret.
  const finePointer = useHasFinePointer();
  const suggestChipsOn = useSuggestChipsOn();
  const [tagRowLatched, setTagRowLatched] = useState<string | null>(null);
  const [tagRowClosed, setTagRowClosed] = useState<string | null>(null);
  const folderChip = folderChipFor(selected);
  const touchHistoryInRow = !finePointer && !barHasHistory && selected.locked !== 1;
  const tagRowHolds = selected.tags.length > 0
    || (!!folderChip && !!selected.folderId)
    || !!readLocation(selected.trackers as Record<string, unknown> | undefined)
    || locationOpenFor === selected.id
    || touchHistoryInRow
    || suggestChipsOn
    || isNoteEmpty(selected, userSettings);
  const tagRowPlace = !zenMode && !inFullScreen && view !== 'trash' && traits.tagRow;
  const tagRowShown = tagRowPlace && tagRowClosed !== selected.id && (tagRowHolds || tagRowLatched === selected.id);
  // Both latches are for one visit: opening another item clears them, so coming
  // back to an untagged note finds no row and coming back to a tagged note
  // shows its tags again (the pane is kept per side, not per note).
  useEffect(() => {
    setTagRowLatched((cur) => (cur === selected.id ? cur : null));
    setTagRowClosed((cur) => (cur === selected.id ? cur : null));
  }, [selected.id]);
  useEffect(() => {
    if (tagRowPlace && tagRowHolds && tagRowClosed !== selected.id) setTagRowLatched(selected.id);
  }, [tagRowPlace, tagRowHolds, tagRowClosed, selected.id]);
  const tagRowEl = useRef<HTMLDivElement | null>(null);
  // One stable ref for the row: an inline one would detach and attach on
  // every render, and the measurer behind setStickyTagRow would start over.
  const tagRowRef = useCallback((node: HTMLDivElement | null) => {
    tagRowEl.current = node;
    setStickyTagRow(node);
  }, [setStickyTagRow]);
  // The "#" in the header toggles the tag row open or closed (#1092). Opening
  // mounts the row and puts the caret in its field inside the same tap, which
  // is what a phone needs to raise its keyboard: a focus one frame later is no
  // longer the person's gesture.
  const openTagRow = () => {
    flushSync(() => {
      setTagRowClosed(null);
      setTagRowLatched(selected.id);
    });
    tagInputRef.current?.focus();
  };
  const toggleTagRow = () => {
    if (tagRowShown) {
      setTagRowClosed(selected.id);
      setTagRowLatched(null);
    } else {
      openTagRow();
    }
  };
  // "Add place" in the "..." menu opens the place chip's popover, which hangs
  // from the chip in the tag row. So the row is there first, and in view: on
  // a phone it scrolls with the note, and a popover hung from a row above
  // the screen would open where nobody sees it.
  const addLocation = () => {
    flushSync(() => {
      setTagRowClosed(null);
      setTagRowLatched(selected.id);
    });
    tagRowEl.current?.scrollIntoView({ block: 'nearest' });
    setLocationOpenFor(selected.id);
  };
  // The format bar's switch stays in the header at every width (#1092), where
  // the tag row offered it: not on a locked note, in the trash, in zen (which
  // has its own) or in full screen.
  const toolbarSwitch = tagRowPlace && selected.locked !== 1;
  // The row can be toggled open or closed whenever its place is here and the
  // note is editable (read-only notes show their row as text only when used).
  const canToggleTagRow = tagRowPlace && selected.locked !== 1;
  return {
    locationOpenFor, setLocationOpenFor, photoPlaceOffer, setPhotoPlaceOffer, handlePhotoGps, folderChip, touchHistoryInRow,
    tagRowShown, tagRowRef, openTagRow, toggleTagRow, addLocation, toolbarSwitch, canToggleTagRow,
  };
}
