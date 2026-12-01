/**
 * Pure GPS track / route types, compact Markdown fence codec, bounds, and
 * display formatting helpers.
 *
 * Heavyweight math (Haversine, Douglas-Peucker simplification) and GPX/GeoJSON
 * exporters live in `geoTrackIO.ts` so they never land on the editor boot path.
 *
 * A track lives inside a standard ` ```map ` fence on a `track: {...}` line so
 * older clients and other Markdown apps still read line 1 (`lat, lng`) and
 * line 2 (the place name) as a normal map block.
 *
 * Spec: docs/internal/specs/note-location.md
 */
import { clipGraphemes } from './clipText';
import { measurementUnitsSetting, type MeasurementUnits } from './measurementUnits';
import {
  MAP_FENCE,
  mapFenceBody,
  parseMapFence,
  round5,
  type NoteLocation,
} from './noteLocation';

/** Maximum simplified track points persisted inside a note's ` ```map ` fence. */
export const MAX_STORED_TRACK_POINTS = 180;
/** Maximum named waypoints persisted inside a note's ` ```map ` fence. */
export const MAX_STORED_WAYPOINTS = 50;
/** Maximum name length for waypoints and file names. */
const LABEL_MAX = 160;
/** Conversion constants for imperial display. */
export const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;
const KMH_PER_MS = 3.6;
const MPH_PER_MS = 2.2369362920544;

export interface TrackWaypoint {
  lat: number;
  lng: number;
  name?: string;
  ele?: number;
}

/**
 * Compact track stored in a ` ```map ` fence (`track: {...}`) and read by
 * `PlaceMapNode`, `NoteLocationMap`, and `GraphPlacesMap`.
 */
export interface GeoTrack {
  /** Simplified coordinates: `[lat, lng]` or `[lat, lng, eleMeters]`. */
  points: Array<[number, number] | [number, number, number]>;
  /** Optional named waypoints along or near the route. */
  waypoints?: TrackWaypoint[];
  /** Total horizontal distance in meters. */
  distanceM?: number;
  /** Cumulative ascent in meters. */
  elevationGainM?: number;
  /** Cumulative descent in meters. */
  elevationLossM?: number;
  /** Minimum elevation in meters. */
  minEleM?: number;
  /** Maximum elevation in meters. */
  maxEleM?: number;
  /** Elapsed duration in seconds (when timestamps are present). */
  durationSec?: number;
  /** Active moving duration in seconds (excluding stationary pauses). */
  movingSec?: number;
  /** Average moving speed in meters per second. */
  avgSpeedMs?: number;
  /** Smoothed maximum speed in meters per second. */
  maxSpeedMs?: number;
  /** Average heart rate in beats per minute. */
  avgHr?: number;
  /** Maximum heart rate in beats per minute. */
  maxHr?: number;
  /** Average cadence (steps/min or rpm). */
  avgCadence?: number;
  /** Average power in watts. */
  avgPowerW?: number;
  /** Maximum power in watts. */
  maxPowerW?: number;
  /** Average ambient temperature in degrees Celsius. */
  avgTempC?: number;
  /** Total calories burned (kcal), when present in file metadata/extensions. */
  calories?: number;
  /** ISO 8601 start time (when timestamps are present). */
  startedAt?: string;
  /** Optional original filename (for download naming). */
  fileName?: string;
  /** Per-point elapsed seconds from `startedAt` (1:1 with `points`, optional). */
  ptDt?: number[];
  /** Per-point smoothed speed in m/s (1:1 with `points`, optional). */
  ptSpd?: number[];
  /** Per-point heart rate in bpm (1:1 with `points`, 0 = missing, optional). */
  ptHr?: number[];
  /** Per-point power in watts (1:1 with `points`, 0 = missing, optional). */
  ptPwr?: number[];
}

export interface ParsedMapBlock {
  place: NoteLocation;
  track?: GeoTrack;
}

export function roundTrackEle(n: number): number {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? 0 : r;
}

export function cleanTrackLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = clipGraphemes(raw.replace(/\s+/g, ' ').trim(), LABEL_MAX).trim();
  return trimmed || undefined;
}

export function isValidTrackLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/** Bounding box of a track (points + waypoints), or null when empty. */
export function trackBounds(track: GeoTrack): { minLat: number; maxLat: number; minLng: number; maxLng: number } | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pt of track.points) {
    if (pt[0] < minLat) minLat = pt[0];
    if (pt[0] > maxLat) maxLat = pt[0];
    if (pt[1] < minLng) minLng = pt[1];
    if (pt[1] > maxLng) maxLng = pt[1];
  }
  for (const w of track.waypoints ?? []) {
    if (w.lat < minLat) minLat = w.lat;
    if (w.lat > maxLat) maxLat = w.lat;
    if (w.lng < minLng) minLng = w.lng;
    if (w.lng > maxLng) maxLng = w.lng;
  }
  return Number.isFinite(minLat) ? { minLat, maxLat, minLng, maxLng } : null;
}

// ------------------------------------------------------------------
// Compact `track:` JSON codec inside ` ```map ` fences
// ------------------------------------------------------------------

const TRACK_LINE_PREFIX = 'track: ';

interface WireTrack {
  p: Array<[number, number] | [number, number, number]>;
  w?: Array<[number, number, string?, number?]>;
  d?: number;
  g?: number;
  l?: number;
  mn?: number;
  mx?: number;
  t?: number;
  mt?: number;
  as?: number;
  ms?: number;
  ah?: number;
  mh?: number;
  ac?: number;
  ap?: number;
  mp?: number;
  at?: number;
  cal?: number;
  s?: string;
  n?: string;
  dt?: number[];
  sp?: number[];
  hr?: number[];
  pw?: number[];
}

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? 0 : r;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

function parseChannel(
  raw: unknown,
  len: number,
  min: number,
  max: number,
  round: (n: number) => number,
): number[] | undefined {
  if (!Array.isArray(raw) || raw.length !== len || len < 2) return undefined;
  const out: number[] = [];
  let nonZero = 0;
  for (let i = 0; i < len; i++) {
    const v = raw[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      out.push(0);
    } else {
      const r = round(v);
      if (r > 0) nonZero++;
      out.push(r);
    }
  }
  return nonZero > 0 ? out : undefined;
}

/** Serialize a `GeoTrack` into a single compact JSON string (safe for Markdown fence lines). */
export function serializeMapTrack(track: GeoTrack): string {
  const pts = track.points.slice(0, MAX_STORED_TRACK_POINTS);
  const wire: WireTrack = { p: pts };
  if (track.waypoints && track.waypoints.length > 0) {
    wire.w = track.waypoints.slice(0, MAX_STORED_WAYPOINTS).map((w) => {
      const row: [number, number, string?, number?] = [round5(w.lat), round5(w.lng)];
      if (w.name || w.ele !== undefined) row.push(w.name ?? '');
      if (w.ele !== undefined) row.push(roundTrackEle(w.ele));
      return row;
    });
  }
  if (typeof track.distanceM === 'number' && Number.isFinite(track.distanceM) && track.distanceM >= 0) {
    wire.d = Math.round(track.distanceM);
  }
  if (typeof track.elevationGainM === 'number' && Number.isFinite(track.elevationGainM) && track.elevationGainM >= 0) {
    wire.g = Math.round(track.elevationGainM);
  }
  if (typeof track.elevationLossM === 'number' && Number.isFinite(track.elevationLossM) && track.elevationLossM >= 0) {
    wire.l = Math.round(track.elevationLossM);
  }
  if (typeof track.minEleM === 'number' && Number.isFinite(track.minEleM)) wire.mn = Math.round(track.minEleM);
  if (typeof track.maxEleM === 'number' && Number.isFinite(track.maxEleM)) wire.mx = Math.round(track.maxEleM);
  if (typeof track.durationSec === 'number' && Number.isFinite(track.durationSec) && track.durationSec > 0) {
    wire.t = Math.round(track.durationSec);
  }
  if (typeof track.movingSec === 'number' && Number.isFinite(track.movingSec) && track.movingSec > 0) {
    wire.mt = Math.round(track.movingSec);
  }
  if (typeof track.avgSpeedMs === 'number' && Number.isFinite(track.avgSpeedMs) && track.avgSpeedMs > 0) {
    wire.as = round2(track.avgSpeedMs);
  }
  if (typeof track.maxSpeedMs === 'number' && Number.isFinite(track.maxSpeedMs) && track.maxSpeedMs > 0) {
    wire.ms = round2(track.maxSpeedMs);
  }
  if (typeof track.avgHr === 'number' && Number.isFinite(track.avgHr) && track.avgHr > 0) {
    wire.ah = Math.round(track.avgHr);
  }
  if (typeof track.maxHr === 'number' && Number.isFinite(track.maxHr) && track.maxHr > 0) {
    wire.mh = Math.round(track.maxHr);
  }
  if (typeof track.avgCadence === 'number' && Number.isFinite(track.avgCadence) && track.avgCadence > 0) {
    wire.ac = Math.round(track.avgCadence);
  }
  if (typeof track.avgPowerW === 'number' && Number.isFinite(track.avgPowerW) && track.avgPowerW > 0) {
    wire.ap = Math.round(track.avgPowerW);
  }
  if (typeof track.maxPowerW === 'number' && Number.isFinite(track.maxPowerW) && track.maxPowerW > 0) {
    wire.mp = Math.round(track.maxPowerW);
  }
  if (typeof track.avgTempC === 'number' && Number.isFinite(track.avgTempC)) {
    wire.at = round1(track.avgTempC);
  }
  if (typeof track.calories === 'number' && Number.isFinite(track.calories) && track.calories > 0) {
    wire.cal = Math.round(track.calories);
  }
  if (track.startedAt) wire.s = track.startedAt;
  if (track.fileName) wire.n = track.fileName;
  if (track.ptDt && track.ptDt.length === pts.length) {
    wire.dt = track.ptDt.map((v) => Math.max(0, Math.round(v)));
  }
  if (track.ptSpd && track.ptSpd.length === pts.length) {
    wire.sp = track.ptSpd.map((v) => Math.max(0, round1(v)));
  }
  if (track.ptHr && track.ptHr.length === pts.length) {
    wire.hr = track.ptHr.map((v) => Math.max(0, Math.round(v)));
  }
  if (track.ptPwr && track.ptPwr.length === pts.length) {
    wire.pw = track.ptPwr.map((v) => Math.max(0, Math.round(v)));
  }
  return JSON.stringify(wire).replace(/`{3,}/g, '``');
}

/** Validate and deserialize a `track:` JSON string. Never throws; returns undefined on bad input. */
export function parseMapTrack(raw: string): GeoTrack | undefined {
  if (!raw || raw.length > 65_536) return undefined;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const rec = obj as Record<string, unknown>;
  if (!Array.isArray(rec.p)) return undefined;

  const points: Array<[number, number] | [number, number, number]> = [];
  for (const item of rec.p) {
    if (points.length >= MAX_STORED_TRACK_POINTS) break;
    if (!Array.isArray(item) || item.length < 2) continue;
    const lat = item[0];
    const lng = item[1];
    if (!isValidTrackLatLng(lat, lng)) continue;
    const ele = item[2];
    if (typeof ele === 'number' && Number.isFinite(ele) && ele > -12000 && ele < 20000) {
      points.push([round5(lat), round5(lng), roundTrackEle(ele)]);
    } else {
      points.push([round5(lat), round5(lng)]);
    }
  }

  const waypoints: TrackWaypoint[] = [];
  if (Array.isArray(rec.w)) {
    for (const item of rec.w) {
      if (waypoints.length >= MAX_STORED_WAYPOINTS) break;
      if (!Array.isArray(item) || item.length < 2) continue;
      const lat = item[0];
      const lng = item[1];
      if (!isValidTrackLatLng(lat, lng)) continue;
      const name = cleanTrackLabel(item[2]);
      const ele = typeof item[3] === 'number' && Number.isFinite(item[3]) && item[3] > -12000 && item[3] < 20000 ? roundTrackEle(item[3]) : undefined;
      waypoints.push({
        lat: round5(lat),
        lng: round5(lng),
        ...(name ? { name } : {}),
        ...(ele !== undefined ? { ele } : {}),
      });
    }
  }

  if (points.length < 2 && waypoints.length === 0) return undefined;

  const track: GeoTrack = { points };
  if (waypoints.length > 0) track.waypoints = waypoints;
  if (typeof rec.d === 'number' && Number.isFinite(rec.d) && rec.d >= 0) track.distanceM = Math.round(rec.d);
  if (typeof rec.g === 'number' && Number.isFinite(rec.g) && rec.g >= 0) track.elevationGainM = Math.round(rec.g);
  if (typeof rec.l === 'number' && Number.isFinite(rec.l) && rec.l >= 0) track.elevationLossM = Math.round(rec.l);
  if (typeof rec.mn === 'number' && Number.isFinite(rec.mn)) track.minEleM = Math.round(rec.mn);
  if (typeof rec.mx === 'number' && Number.isFinite(rec.mx)) track.maxEleM = Math.round(rec.mx);
  if (typeof rec.t === 'number' && Number.isFinite(rec.t) && rec.t > 0) track.durationSec = Math.round(rec.t);
  if (typeof rec.mt === 'number' && Number.isFinite(rec.mt) && rec.mt > 0) track.movingSec = Math.round(rec.mt);
  if (typeof rec.as === 'number' && Number.isFinite(rec.as) && rec.as > 0 && rec.as <= 150) track.avgSpeedMs = round2(rec.as);
  if (typeof rec.ms === 'number' && Number.isFinite(rec.ms) && rec.ms > 0 && rec.ms <= 150) track.maxSpeedMs = round2(rec.ms);
  if (typeof rec.ah === 'number' && Number.isFinite(rec.ah) && rec.ah >= 20 && rec.ah <= 260) track.avgHr = Math.round(rec.ah);
  if (typeof rec.mh === 'number' && Number.isFinite(rec.mh) && rec.mh >= 20 && rec.mh <= 260) track.maxHr = Math.round(rec.mh);
  if (typeof rec.ac === 'number' && Number.isFinite(rec.ac) && rec.ac > 0 && rec.ac <= 350) track.avgCadence = Math.round(rec.ac);
  if (typeof rec.ap === 'number' && Number.isFinite(rec.ap) && rec.ap > 0 && rec.ap <= 3000) track.avgPowerW = Math.round(rec.ap);
  if (typeof rec.mp === 'number' && Number.isFinite(rec.mp) && rec.mp > 0 && rec.mp <= 3000) track.maxPowerW = Math.round(rec.mp);
  if (typeof rec.at === 'number' && Number.isFinite(rec.at) && rec.at >= -60 && rec.at <= 75) track.avgTempC = round1(rec.at);
  if (typeof rec.cal === 'number' && Number.isFinite(rec.cal) && rec.cal > 0 && rec.cal <= 50000) track.calories = Math.round(rec.cal);
  if (typeof rec.s === 'string' && !Number.isNaN(Date.parse(rec.s))) track.startedAt = rec.s;
  const fileName = cleanTrackLabel(rec.n);
  if (fileName) track.fileName = fileName;

  const ptDt = parseChannel(rec.dt, points.length, 0, 31_536_000, Math.round);
  if (ptDt) track.ptDt = ptDt;
  const ptSpd = parseChannel(rec.sp, points.length, 0, 150, round1);
  if (ptSpd) track.ptSpd = ptSpd;
  const ptHr = parseChannel(rec.hr, points.length, 0, 260, Math.round);
  if (ptHr) track.ptHr = ptHr;
  const ptPwr = parseChannel(rec.pw, points.length, 0, 3000, Math.round);
  if (ptPwr) track.ptPwr = ptPwr;

  return track;
}

/**
 * Build the text inside a ` ```map ` fence: line 1 coordinates, optional line 2
 * place name, and optional `track: {...}` line.
 */
export function mapFenceBodyWithTrack(place: NoteLocation, track?: GeoTrack): string {
  const base = mapFenceBody(place);
  if (!track) return base;
  return `${base}\n${TRACK_LINE_PREFIX}${serializeMapTrack(track)}`;
}

/**
 * Parse a ` ```map ` fence body into its place and optional track.
 * Falls back cleanly to single-pin `parseMapFence` when no `track:` line exists.
 */
export function parseMapFenceWithTrack(text: string): ParsedMapBlock | undefined {
  const lines = text.trim().split('\n');
  let trackRaw: string | undefined;
  const placeLines: string[] = [];
  for (const line of lines) {
    if (trackRaw === undefined && line.startsWith(TRACK_LINE_PREFIX)) {
      trackRaw = line.slice(TRACK_LINE_PREFIX.length).trim();
    } else {
      placeLines.push(line);
    }
  }
  const place = parseMapFence(placeLines.join('\n'));
  if (!place) return undefined;
  const track = trackRaw ? parseMapTrack(trackRaw) : undefined;
  return track ? { place, track } : { place };
}

/**
 * Fast O(1)-guarded scan for the first track inside a note's Markdown body.
 * Skips notes without `track: {` in nanoseconds so `resolvePlacedItems` stays fast.
 */
export function extractFirstTrackFromBody(body: string): GeoTrack | undefined {
  if (!body || !body.includes(`${TRACK_LINE_PREFIX}{`)) return undefined;
  const lines = body.split('\n');
  let inMapFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!inMapFence) {
      const m = /^(`{3,}|~{3,})\s*(\S*)/.exec(trimmed);
      if (m) {
        const lang = (m[2] ?? '').toLowerCase();
        if (lang === MAP_FENCE) {
          inMapFence = true;
          fenceChar = m[1]![0]!;
          fenceLen = m[1]!.length;
        }
      }
      continue;
    }
    if (trimmed.length >= fenceLen && trimmed[0] === fenceChar && new RegExp(`^\\${fenceChar}{${fenceLen},}$`).test(trimmed)) {
      inMapFence = false;
      continue;
    }
    if (rawLine.startsWith(TRACK_LINE_PREFIX)) {
      const parsed = parseMapTrack(rawLine.slice(TRACK_LINE_PREFIX.length).trim());
      if (parsed) return parsed;
    }
  }
  return undefined;
}

// ------------------------------------------------------------------
// Display formatting (Metric default; Imperial when switched in Settings)
// ------------------------------------------------------------------

export function formatTrackDistance(
  meters: number,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  if (!Number.isFinite(meters) || meters < 0) return units === 'imperial' ? '0 ft' : '0 m';
  if (units === 'imperial') {
    const miles = meters / METERS_PER_MILE;
    if (miles < 0.1) return `${Math.round(meters * FEET_PER_METER)} ft`;
    return `${miles.toFixed(miles >= 100 ? 0 : 1)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 100_000 ? 0 : 1)} km`;
}

export function formatTrackElevation(
  meters: number,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  if (!Number.isFinite(meters)) return units === 'imperial' ? '0 ft' : '0 m';
  if (units === 'imperial') return `${Math.round(meters * FEET_PER_METER)} ft`;
  return `${Math.round(meters)} m`;
}

export function formatTrackSpeed(
  ms: number,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (units === 'imperial') return `${(ms * MPH_PER_MS).toFixed(1)} mph`;
  return `${(ms * KMH_PER_MS).toFixed(1)} km/h`;
}

export function formatTrackPace(
  ms: number,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  if (!Number.isFinite(ms) || ms < 0.15) return '';
  const secPerUnit = Math.round((units === 'imperial' ? METERS_PER_MILE : 1000) / ms);
  const min = Math.floor(secPerUnit / 60);
  const sec = secPerUnit % 60;
  if (min > 99) return '';
  return `${min}:${String(sec).padStart(2, '0')} ${units === 'imperial' ? '/mi' : '/km'}`;
}

export function formatTrackTemp(
  celsius: number,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  if (!Number.isFinite(celsius)) return '';
  if (units === 'imperial') return `${Math.round((celsius * 9) / 5 + 32)} °F`;
  return `${Math.round(celsius)} °C`;
}

export function formatTrackDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${Math.max(1, m)}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatSplitDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Resolve average speed from stored `avgSpeedMs`, or derive it from distance & time for older tracks. */
export function effectiveAvgSpeedMs(track: GeoTrack): number | undefined {
  if (typeof track.avgSpeedMs === 'number' && Number.isFinite(track.avgSpeedMs) && track.avgSpeedMs > 0) {
    return track.avgSpeedMs;
  }
  const sec = track.movingSec ?? track.durationSec;
  if (
    typeof track.distanceM === 'number' &&
    track.distanceM > 0 &&
    typeof sec === 'number' &&
    sec >= 5
  ) {
    const v = track.distanceM / sec;
    if (Number.isFinite(v) && v > 0 && v <= 150) return v;
  }
  return undefined;
}

/** Whether a track carries any telemetry worth expanding into the stats/chart drawer. */
export function hasTrackTelemetry(track: GeoTrack): boolean {
  const elePts = track.points.filter((p) => p.length === 3 && p[2] !== undefined).length;
  if (elePts >= 2) return true;
  if (effectiveAvgSpeedMs(track) !== undefined) return true;
  if (track.ptSpd && track.ptSpd.length >= 2) return true;
  if (track.ptHr && track.ptHr.length >= 2) return true;
  if (track.ptPwr && track.ptPwr.length >= 2) return true;
  if (
    track.avgHr !== undefined ||
    track.avgPowerW !== undefined ||
    track.avgCadence !== undefined ||
    track.avgTempC !== undefined ||
    track.calories !== undefined
  ) {
    return true;
  }
  return false;
}

export function formatTrackSummaryLine(
  track: GeoTrack,
  units: MeasurementUnits = measurementUnitsSetting(),
): string {
  const parts: string[] = [];
  if (track.distanceM !== undefined && track.distanceM > 0) parts.push(formatTrackDistance(track.distanceM, units));
  if (track.elevationGainM !== undefined && track.elevationGainM > 0) parts.push(`+${formatTrackElevation(track.elevationGainM, units)}`);
  const displayDur = track.movingSec ?? track.durationSec;
  if (displayDur !== undefined && displayDur > 0) parts.push(formatTrackDuration(displayDur));
  const avgSpd = effectiveAvgSpeedMs(track);
  if (avgSpd !== undefined) {
    // Foot-speed activities (walking/hiking/running <= 27 km/h) lead with pace; faster (cycling/driving) lead with speed.
    const metricStr = avgSpd >= 0.4 && avgSpd <= 7.5
      ? formatTrackPace(avgSpd, units)
      : formatTrackSpeed(avgSpd, units);
    if (metricStr) parts.push(metricStr);
  }
  if (parts.length === 0 && track.waypoints && track.waypoints.length > 0) {
    parts.push(`${track.waypoints.length} ${track.waypoints.length === 1 ? 'waypoint' : 'waypoints'}`);
  }
  return parts.join(' · ');
}
