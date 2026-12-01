/**
 * Lazy-loaded track card for a ` ```map ` block carrying a `track: {...}` line.
 * Keeps `geoTrack.ts`, route icons (`Path`, `Mountains`, `DownloadSimple`), and
 * `TrackElevationChart` completely off the editor boot path for plain notes and
 * single-pin maps.
 */
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DownloadSimple, Mountains, Path } from '../icons';
import { IconButton } from '../ui';
import { lazyPart } from '../chunkLoad';
import { formatTrackSummaryLine, hasTrackTelemetry, parseMapTrack } from '../geoTrack';
import { useMeasurementUnits } from '../intlFormat';
import { formatCoordinates, osmUrl, type NoteLocation } from '../noteLocation';
import { openExternal } from '../openExternal';
import { ShownMap } from './NoteLocationChip';

const TrackElevationChartLazy = lazyPart(() => import('./TrackElevationChart').then((m) => m.default));

export default function PlaceTrackView({
  place,
  rawTrack,
  height,
  resizeOverlay,
}: {
  place: NoteLocation;
  rawTrack: string;
  height: number;
  resizeOverlay: ReactNode;
}) {
  const { t } = useTranslation('notes');
  const units = useMeasurementUnits();
  const track = useMemo(() => parseMapTrack(rawTrack), [rawTrack]);
  const hasTelemetry = useMemo(() => Boolean(track && hasTrackTelemetry(track)), [track]);
  const summaryLine = useMemo(() => (track ? formatTrackSummaryLine(track, units) : ''), [track, units]);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [scrubPoint, setScrubPoint] = useState<[number, number] | null>(null);
  const [highlightSegment, setHighlightSegment] = useState<Array<[number, number]> | null>(null);

  const handleDownloadGpx = async () => {
    if (!track) return;
    const title = place.label ?? track.fileName?.replace(/\.[^.]+$/, '') ?? 'track';
    try {
      const { exportTrackGpxFile } = await import('../export');
      await exportTrackGpxFile(track, title);
    } catch {
      // Save dialog error handled by native layer; keep inline block clean.
    }
  };

  return (
    <>
      <div data-drag-handle className="flex cursor-grab items-center justify-between gap-2 text-small text-pn-muted active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-1.5">
          <Path className="shrink-0 text-accent" aria-hidden="true" />
          <a
            href={osmUrl(place.lat, place.lng)}
            draggable={false}
            className="truncate underline"
            dir="auto"
            onClick={(e) => {
              if (e.defaultPrevented) return;
              e.preventDefault();
              openExternal(osmUrl(place.lat, place.lng), { browser: true });
            }}
          >
            {place.label ?? formatCoordinates(place)}
          </a>
          {summaryLine && (
            <span className="shrink-0 text-meta text-pn-muted tabular-nums">
              · {summaryLine}
            </span>
          )}
        </div>
        {track && (
          <div
            data-map-surface=""
            className="flex shrink-0 items-center gap-0.5"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {hasTelemetry && (
              <IconButton
                label={t('location.trackStats')}
                active={showTelemetry}
                onClick={() => {
                  setShowTelemetry((v) => {
                    if (v) {
                      setScrubPoint(null);
                      setHighlightSegment(null);
                    }
                    return !v;
                  });
                }}
              >
                <Mountains aria-hidden="true" />
              </IconButton>
            )}
            <IconButton label={t('location.downloadGpx')} onClick={() => void handleDownloadGpx()}>
              <DownloadSimple aria-hidden="true" />
            </IconButton>
          </div>
        )}
      </div>
      <div
        className="relative"
        data-map-surface=""
        onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      >
        <ShownMap
          place={place}
          track={track}
          scrubPoint={scrubPoint}
          highlightSegment={highlightSegment}
          height={height}
        />
        {resizeOverlay}
      </div>
      {track && hasTelemetry && showTelemetry && (
        <Suspense fallback={null}>
          <TrackElevationChartLazy
            track={track}
            onScrub={setScrubPoint}
            onHighlightSegment={setHighlightSegment}
          />
        </Suspense>
      )}
    </>
  );
}
