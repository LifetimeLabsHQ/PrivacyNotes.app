/**
 * The small map of a note's place or GPS track (the place window, a map in the
 * text). Its own lazy chunk: MapLibre, the pmtiles reader and the Protomaps
 * style never load on the boot path or before the click.
 *
 * The tiles come in byte ranges from one world file on our own host
 * (`mapSource()` in noteLocation.ts, which returns `MAP_ORIGIN` in the demo
 * too), so no third party sees the request; our host sees the area. Nothing
 * about the map is stored: closing the popover removes it.
 *
 * When a `track` is supplied, the map fits its bounds, draws the route polyline
 * as a native MapLibre GeoJSON layer, renders start/finish and waypoint markers,
 * and moves a live scrubber marker whenever `scrubPoint` changes.
 *
 * Spec: docs/internal/specs/note-location.md (section 5)
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LngLatBounds, Map as MapLibreMap, Marker, type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapSource } from '../noteLocation';
import { formatTrackElevation, trackBounds, type GeoTrack } from '../geoTrack';
import { createProtomapsStyle, ensureMapLibreReady, isMapAbortEvent } from '../mapLibreSetup';
import { MagnifyingGlassMinus, MagnifyingGlassPlus } from '../icons';
import { CanvasControlBar, IconButton } from '../ui';

/** How long the first draw may take before the map counts as failed. */
const LOAD_TIMEOUT_MS = 15_000;

function makeDotElement(color: string, size: number, title?: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.borderRadius = '9999px';
  el.style.background = color;
  el.style.border = '2px solid #ffffff';
  el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.35)';
  if (title) el.title = title;
  return el;
}

export default function NoteLocationMap({
  lat,
  lng,
  track,
  scrubPoint,
  highlightSegment,
  dark,
  lang,
  source,
  label,
  pin,
  scrollZoom,
  bleed,
  height,
  onFail,
}: {
  lat: number;
  lng: number;
  /** Optional GPS route / waypoints to draw on top of the basemap. */
  track?: GeoTrack;
  /** Live `[lat, lng]` coordinate highlighted while scrubbing a telemetry chart. */
  scrubPoint?: [number, number] | null;
  /** Optional highlighted `[lat, lng][]` polyline segment (e.g. a selected km/mi split). */
  highlightSegment?: Array<[number, number]> | null;
  dark: boolean;
  /** The app language; labels fall back to English where Protomaps has no names in it. */
  lang: string;
  source: MapSource;
  /** The accessible name of the map. */
  label: string;
  /** The accessible name of the pin. */
  pin: string;
  /** Every gesture moves the map (the place window). Off in a note's text, where one finger and the plain wheel scroll the note. */
  scrollZoom: boolean;
  /** Edge to edge with no frame: the place window, where the map spans the panel. */
  bleed: boolean;
  /** In CSS pixels: a map in a note keeps the height its corner handle gave it. '100%' fills the large map. */
  height: number | '100%';
  /** No WebGL, offline, or the host did not answer before the first draw. */
  onFail: () => void;
}) {
  const { t } = useTranslation('media');
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const scrubMarkerRef = useRef<Marker | null>(null);
  const highlightRef = useRef<Array<[number, number]> | null>(highlightSegment ?? null);
  highlightRef.current = highlightSegment ?? null;
  const failRef = useRef(onFail);
  failRef.current = onFail;

  // Serialize track identity so useEffect only tears down MapLibre when the route actually changes.
  const trackKey = track ? `${track.points.length}:${track.points[0]?.[0] ?? ''}:${track.points[track.points.length - 1]?.[0] ?? ''}:${track.waypoints?.length ?? 0}` : '';

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let map: MapLibreMap | undefined;
    let loaded = false;
    let failed = false;
    let gone = false;
    const fail = (event?: object) => {
      if (failed || loaded || gone) return;
      if (isMapAbortEvent(event)) return;
      failed = true;
      failRef.current();
    };
    try {
      ensureMapLibreReady();
      map = new MapLibreMap({
        container: el,
        style: createProtomapsStyle(dark, lang, source),
        center: [lng, lat],
        zoom: 14,
        attributionControl: false,
        scrollZoom: true,
        cooperativeGestures: !scrollZoom,
        locale: {
          'Map.Title': label,
          'Marker.Title': pin,
          'CooperativeGesturesHandler.WindowsHelpText': t('notes:location.gestureCtrl'),
          'CooperativeGesturesHandler.MacHelpText': t('notes:location.gestureMac'),
          'CooperativeGesturesHandler.MobileHelpText': t('notes:location.gestureTouch'),
        },
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
      map.touchZoomRotate.disableRotation();

      const hasRoute = Boolean(track && track.points.length >= 2);
      const hasWaypoints = Boolean(track && track.waypoints && track.waypoints.length > 0);

      if (!hasRoute && !hasWaypoints) {
        new Marker().setLngLat([lng, lat]).addTo(map);
      } else if (track) {
        const bounds = trackBounds(track);
        if (bounds && (bounds.maxLat - bounds.minLat > 0.0002 || bounds.maxLng - bounds.minLng > 0.0002)) {
          map.fitBounds(
            new LngLatBounds([bounds.minLng, bounds.minLat], [bounds.maxLng, bounds.maxLat]),
            { padding: 28, maxZoom: 15, duration: 0 },
          );
        }
        if (hasRoute) {
          const start = track.points[0]!;
          const end = track.points[track.points.length - 1]!;
          const isLoop = Math.abs(start[0] - end[0]) < 0.0002 && Math.abs(start[1] - end[1]) < 0.0002;
          if (isLoop) {
            new Marker({ element: makeDotElement('linear-gradient(135deg, #16a34a 50%, #dc2626 50%)', 13, 'Start / Finish') })
              .setLngLat([start[1], start[0]])
              .addTo(map);
          } else {
            new Marker({ element: makeDotElement('#16a34a', 12, 'Start') })
              .setLngLat([start[1], start[0]])
              .addTo(map);
            new Marker({ element: makeDotElement('#dc2626', 12, 'Finish') })
              .setLngLat([end[1], end[0]])
              .addTo(map);
          }
        }
        for (const w of track.waypoints ?? []) {
          const tip = w.name ? (w.ele !== undefined ? `${w.name} (${formatTrackElevation(w.ele)})` : w.name) : undefined;
          new Marker({ element: makeDotElement('#f59e0b', 10, tip) })
            .setLngLat([w.lng, w.lat])
            .addTo(map);
        }
      }

      mapRef.current = map;
      map.on('load', () => {
        loaded = true;
        if (track && track.points.length >= 2 && map) {
          const coords = track.points.map((pt) => [pt[1], pt[0]]);
          const lineColor = dark ? '#60a5fa' : '#2563eb';
          map.addSource('pn-track', {
            type: 'geojson',
            data: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: coords },
            },
          });
          map.addLayer({
            id: 'pn-track-casing',
            type: 'line',
            source: 'pn-track',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': lineColor, 'line-width': 7, 'line-opacity': 0.24 },
          });
          map.addLayer({
            id: 'pn-track-line',
            type: 'line',
            source: 'pn-track',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': lineColor, 'line-width': 3 },
          });
          const hlCoords = (highlightRef.current ?? []).map((pt) => [pt[1], pt[0]]);
          map.addSource('pn-track-highlight', {
            type: 'geojson',
            data: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: hlCoords },
            },
          });
          map.addLayer({
            id: 'pn-track-highlight-casing',
            type: 'line',
            source: 'pn-track-highlight',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#f59e0b', 'line-width': 10, 'line-opacity': 0.3 },
          });
          map.addLayer({
            id: 'pn-track-highlight-line',
            type: 'line',
            source: 'pn-track-highlight',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#f59e0b', 'line-width': 4.5 },
          });
        }
      });
      map.on('error', fail);
    } catch {
      fail();
    }
    const timer = setTimeout(() => fail(), LOAD_TIMEOUT_MS);
    const sized = new ResizeObserver(() => {
      if (!map) return;
      map.resize();
      if (map.isStyleLoaded()) map.redraw();
    });
    sized.observe(el);
    return () => {
      gone = true;
      sized.disconnect();
      clearTimeout(timer);
      scrubMarkerRef.current?.remove();
      scrubMarkerRef.current = null;
      mapRef.current = null;
      map?.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lng, trackKey, dark, lang, label, pin, scrollZoom, source.tiles, source.glyphs, source.sprite, t]);

  // Sync live scrubber dot along the trail without re-initializing the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !scrubPoint) {
      scrubMarkerRef.current?.remove();
      scrubMarkerRef.current = null;
      return;
    }
    if (!scrubMarkerRef.current) {
      scrubMarkerRef.current = new Marker({ element: makeDotElement('#2563eb', 14) })
        .setLngLat([scrubPoint[1], scrubPoint[0]])
        .addTo(map);
    } else {
      scrubMarkerRef.current.setLngLat([scrubPoint[1], scrubPoint[0]]);
    }
  }, [scrubPoint]);

  // Sync highlighted split segment on top of the trail without re-initializing the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !track || typeof map.getStyle !== 'function' || typeof map.getSource !== 'function') return;
    const syncHighlight = () => {
      if (!map.getStyle()) return;
      const src = map.getSource('pn-track-highlight') as GeoJSONSource | undefined;
      if (!src) return;
      const coords = (highlightSegment ?? []).map((pt) => [pt[1], pt[0]]);
      src.setData({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: coords },
      });
    };
    syncHighlight();
    if (typeof map.on === 'function') map.on('styledata', syncHighlight);
    return () => {
      if (typeof map.off === 'function') map.off('styledata', syncHighlight);
    };
  }, [highlightSegment, track]);

  return (
    <div className={`relative${height === '100%' ? ' h-full' : ''}`}>
      <div ref={ref} role="img" aria-label={label} style={{ height }} className={`w-full overflow-hidden ${bleed ? 'border-y border-divider' : 'rounded-md border border-divider'}`} />
      <CanvasControlBar orientation="vertical" className="absolute top-1.5 end-1.5 z-10 !p-0.5">
        <IconButton label={t('viewer.zoomIn')} position="start" onClick={() => mapRef.current?.zoomIn()}>
          <MagnifyingGlassPlus aria-hidden="true" />
        </IconButton>
        <IconButton label={t('viewer.zoomOut')} position="end" onClick={() => mapRef.current?.zoomOut()}>
          <MagnifyingGlassMinus aria-hidden="true" />
        </IconButton>
      </CanvasControlBar>
    </div>
  );
}
