import { trackGeometry, type GeoTrack } from './geoTrack';
import type { NoteLocation } from './noteLocation';

export interface GeoJsonExportItem {
  title: string;
  kind: string;
  location: NoteLocation;
  tags?: readonly string[];
  createdAt?: string;
  track?: GeoTrack;
}

/** Export placed notes and tracks as a standard RFC 7946 GeoJSON FeatureCollection. */
export function placesToGeoJson(items: readonly GeoJsonExportItem[]): string {
  const features: Array<Record<string, unknown>> = [];
  for (const item of items) {
    const baseProps: Record<string, unknown> = {
      name: item.title || item.location.label || 'Untitled',
      kind: item.kind,
      ...(item.location.label ? { place: item.location.label } : {}),
      ...(item.tags && item.tags.length > 0 ? { tags: [...item.tags] } : {}),
      ...(item.createdAt ? { createdAt: item.createdAt } : {}),
    };
    if (item.track && item.track.points.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: trackGeometry(item.track, true),
        properties: {
          ...baseProps,
          ...(item.track.distanceM !== undefined ? { distanceMeters: item.track.distanceM } : {}),
          ...(item.track.elevationGainM !== undefined ? { elevationGainMeters: item.track.elevationGainM } : {}),
          ...(item.track.elevationLossM !== undefined ? { elevationLossMeters: item.track.elevationLossM } : {}),
          ...(item.track.durationSec !== undefined ? { durationSeconds: item.track.durationSec } : {}),
          ...(item.track.movingSec !== undefined ? { movingSeconds: item.track.movingSec } : {}),
          ...(item.track.avgSpeedMs !== undefined ? { avgSpeedMs: item.track.avgSpeedMs } : {}),
          ...(item.track.maxSpeedMs !== undefined ? { maxSpeedMs: item.track.maxSpeedMs } : {}),
          ...(item.track.avgHr !== undefined ? { avgHr: item.track.avgHr } : {}),
          ...(item.track.maxHr !== undefined ? { maxHr: item.track.maxHr } : {}),
          ...(item.track.avgCadence !== undefined ? { avgCadence: item.track.avgCadence } : {}),
          ...(item.track.avgPowerW !== undefined ? { avgPowerW: item.track.avgPowerW } : {}),
          ...(item.track.maxPowerW !== undefined ? { maxPowerW: item.track.maxPowerW } : {}),
          ...(item.track.avgTempC !== undefined ? { avgTempC: item.track.avgTempC } : {}),
          ...(item.track.calories !== undefined ? { calories: item.track.calories } : {}),
          ...(item.track.startedAt ? { startedAt: item.track.startedAt } : {}),
        },
      });
      for (const w of item.track.waypoints ?? []) {
        features.push({
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: w.ele !== undefined ? [w.lng, w.lat, w.ele] : [w.lng, w.lat],
          },
          properties: {
            name: w.name ?? item.title,
            kind: 'waypoint',
            parentTrack: item.title,
          },
        });
      }
    } else {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [item.location.lng, item.location.lat],
        },
        properties: baseProps,
      });
    }
  }
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2) + '\n';
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Export a `GeoTrack` as a clean, valid GPX 1.1 document (with timestamps & sensor extensions when present). */
export function trackToGpx(track: GeoTrack, title?: string): string {
  const safeName = title ? escapeXml(title) : 'Track';
  const hasHr = Boolean(track.ptHr && track.ptHr.length === track.points.length);
  const hasPwr = Boolean(track.ptPwr && track.ptPwr.length === track.points.length);
  const hasDt = Boolean(track.startedAt && track.ptDt && track.ptDt.length === track.points.length);
  const startMs = hasDt && track.startedAt ? Date.parse(track.startedAt) : NaN;
  const gpxAttrs = hasHr
    ? 'version="1.1" creator="PrivacyNotes" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"'
    : 'version="1.1" creator="PrivacyNotes" xmlns="http://www.topografix.com/GPX/1/1"';

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx ${gpxAttrs}>`,
    '  <metadata>',
    `    <name>${safeName}</name>`,
  ];
  if (track.startedAt) lines.push(`    <time>${escapeXml(track.startedAt)}</time>`);
  lines.push('  </metadata>');

  for (const w of track.waypoints ?? []) {
    lines.push(`  <wpt lat="${w.lat}" lon="${w.lng}">`);
    if (w.ele !== undefined) lines.push(`    <ele>${w.ele}</ele>`);
    if (w.name) lines.push(`    <name>${escapeXml(w.name)}</name>`);
    lines.push('  </wpt>');
  }

  if (track.points.length > 0) {
    lines.push('  <trk>');
    lines.push(`    <name>${safeName}</name>`);
    if (track.calories !== undefined && track.calories > 0) {
      lines.push(`    <extensions><calories>${Math.round(track.calories)}</calories></extensions>`);
    }
    lines.push('    <trkseg>');
    const breaks = new Set(track.breaks);
    for (let i = 0; i < track.points.length; i++) {
      if (breaks.has(i)) lines.push('    </trkseg>', '    <trkseg>');
      const pt = track.points[i]!;
      const inner: string[] = [];
      if (pt.length === 3 && pt[2] !== undefined) inner.push(`<ele>${pt[2]}</ele>`);
      if (hasDt && Number.isFinite(startMs) && track.ptDt![i]! >= 0) {
        inner.push(`<time>${new Date(startMs + track.ptDt![i]! * 1000).toISOString()}</time>`);
      }
      const hr = hasHr ? track.ptHr![i]! : 0;
      const pwr = hasPwr ? track.ptPwr![i]! : 0;
      if (hr > 0 || pwr > 0) {
        const extParts: string[] = [];
        if (pwr > 0) extParts.push(`<power>${pwr}</power>`);
        if (hr > 0) extParts.push(`<gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr></gpxtpx:TrackPointExtension>`);
        inner.push(`<extensions>${extParts.join('')}</extensions>`);
      }
      if (inner.length > 0) {
        lines.push(`      <trkpt lat="${pt[0]}" lon="${pt[1]}">${inner.join('')}</trkpt>`);
      } else {
        lines.push(`      <trkpt lat="${pt[0]}" lon="${pt[1]}"/>`);
      }
    }
    lines.push('    </trkseg>');
    lines.push('  </trk>');
  }

  lines.push('</gpx>');
  return lines.join('\n') + '\n';
}
