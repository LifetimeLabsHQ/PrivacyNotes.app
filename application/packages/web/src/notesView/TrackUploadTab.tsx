/**
 * Lazy-loaded "Track / route" tab inside `LocationPanel` (Insert > Location).
 * Reuses the dashed upload/drop zone pattern from Custom Icons (`LookPicker`)
 * so the user can click to browse or drop a `.gpx`, `.kml`, `.kmz`, or
 * `.geojson` file straight onto the zone, preview stats, edit the label, and
 * insert an inline route map into the note.
 */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Path, Upload } from '../icons';
import { Button, ButtonRow, Callout, Checkbox, StatusLine, TextField } from '../ui';
import { formatTrackSummaryLine, type GeoTrack } from '../geoTrack';
import { makeLocation, type NoteLocation } from '../noteLocation';

export default function TrackUploadTab({
  onInsertTrack,
  hasNotePlace,
  saveText,
  onDone,
  onCancel,
}: {
  onInsertTrack: (result: { place: NoteLocation; track: GeoTrack; alsoSetNotePlace: boolean }) => Promise<boolean>;
  hasNotePlace: boolean;
  saveText?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('notes');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<{ place: NoteLocation; track: GeoTrack; fileName: string } | null>(null);
  const [trackName, setTrackName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [alsoSetPlace, setAlsoSetPlace] = useState(!hasNotePlace);
  const [saveFailed, setSaveFailed] = useState(false);

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSaveFailed(false);
    try {
      const { parseSingleGeoFileForEditor } = await import('../import/geoParse');
      const parsed = await parseSingleGeoFileForEditor(file);
      if (!parsed) {
        setDraft(null);
        setError(t('location.trackError'));
      } else {
        setDraft({ place: parsed.location, track: parsed.track, fileName: file.name });
        setTrackName(parsed.name);
      }
    } catch {
      setDraft(null);
      setError(t('location.trackError'));
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    void loadFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (busy) return;
    const file = e.dataTransfer.files?.[0];
    void loadFile(file);
  };

  async function saveTrack() {
    if (!draft) return;
    const namedPlace = makeLocation(draft.place.lat, draft.place.lng, trackName.trim() || draft.place.label);
    if (!namedPlace) return;
    const ok = await onInsertTrack({
      place: namedPlace,
      track: draft.track,
      alsoSetNotePlace: !hasNotePlace && alsoSetPlace,
    });
    if (ok) onDone();
    else setSaveFailed(true);
  }

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void saveTrack();
      }}
    >
      <label
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false);
        }}
        onDrop={handleDrop}
        className={`relative flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 transition ${
          busy
            ? 'border-divider/60 bg-surface-2/40 opacity-60 cursor-not-allowed'
            : dragOver
              ? 'border-accent bg-accent/10 cursor-pointer'
              : 'border-divider bg-surface-2/60 hover:border-accent/60 hover:bg-surface-2 cursor-pointer focus-within:ring-2 focus-within:ring-accent/40'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={/android/i.test(navigator.userAgent) ? '*/*' : '.gpx,.kml,.kmz,.geojson,.json'}
          disabled={busy}
          className="sr-only"
          onChange={handleFileChange}
        />
        <span className="w-9 h-9 rounded-lg bg-accent/10 text-accent flex items-center justify-center shrink-0" aria-hidden="true">
          <Upload size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-pn truncate">{t('location.pickTrack')}</span>
          <span className="block text-meta text-pn-muted">{t('location.pickTrackFormats')}</span>
        </span>
      </label>

      {!draft && (
        <Callout tone="info">
          {t('location.pickTrackHint')}
        </Callout>
      )}

      {error && <StatusLine tone="danger">{error}</StatusLine>}

      {draft && (
        <>
          <div className="rounded-md border border-divider bg-track px-2.5 py-2 text-small">
            <div className="flex items-center gap-1.5 font-medium text-pn">
              <Path className="shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate">{draft.fileName}</span>
            </div>
            {formatTrackSummaryLine(draft.track) && (
              <div className="mt-0.5 text-meta text-pn-muted tabular-nums">
                {formatTrackSummaryLine(draft.track)}
              </div>
            )}
          </div>
          <TextField
            label={t('location.nameLabel')}
            value={trackName}
            dir="auto"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setTrackName(e.target.value)}
          />
          {!hasNotePlace && (
            <Checkbox
              checked={alsoSetPlace}
              onChange={(e) => setAlsoSetPlace(e.target.checked)}
              label={t('location.alsoSetNotePlace')}
            />
          )}
        </>
      )}

      {saveFailed && <StatusLine tone="danger">{t('location.saveFailed')}</StatusLine>}

      <ButtonRow gap="gap-1.5" className="pt-1">
        <Button action="cancel" className="w-full justify-center" onClick={onCancel} />
        <Button
          type="submit"
          variant="primary"
          icon={<Path aria-hidden="true" />}
          disabled={!draft || busy}
          className="w-full justify-center"
        >
          {saveText ?? t('location.insertMap')}
        </Button>
      </ButtonRow>
    </form>
  );
}
