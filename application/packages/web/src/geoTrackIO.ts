/**
 * Heavyweight GPS track simplification and GPX / GeoJSON serialization.
 * Kept out of `geoTrack.ts` so none of it lands on the editor boot path; only
 * lazy importers (`import/geoParse.ts`) and exporters (`export.ts`) import it.
 */
import { round5, type NoteLocation } from './noteLocation';
import { type MeasurementUnits } from './measurementUnits';
import {
  MAX_STORED_TRACK_POINTS,
  MAX_STORED_WAYPOINTS,
  METERS_PER_MILE,
  cleanTrackLabel,
  isValidTrackLatLng,
  roundTrackEle,
  serializeMapTrack,
  type GeoTrack,
  type ParsedMapBlock,
  type TrackWaypoint,
} from './geoTrack';

/** Minimum elevation delta (meters) counted toward gain/loss to filter GPS jitter. */
const ELEVATION_HYSTERESIS_M = 3;
const EARTH_RADIUS_M = 6_371_000;
/** Segments slower than 0.35 m/s (~1.26 km/h) or gaps > 60s count as paused, not moving. */
const MOVING_MIN_SPEED_MS = 0.35;
const MAX_MOVING_GAP_SEC = 60;
/** Clamp raw GPS-derived speed spikes above 45 m/s (~162 km/h); explicit `<speed>` caps at 100 m/s. */
const MAX_DERIVED_SPEED_MS = 45;
const MAX_EXPLICIT_SPEED_MS = 100;
/** Despiking median window: spans at least 5 moving samples and up to 20s (capped at 25 samples). */
const SPEED_MEDIAN_MIN_SAMPLES = 5;
const SPEED_MEDIAN_MAX_SAMPLES = 25;
const SPEED_MEDIAN_WINDOW_MS = 20_000;
/** Sustained moving window required for `maxSpeedMs` so brief GPS drift never creates Usain Bolt spikes. */
const MAX_SPEED_WINDOW_SEC = 30;
const MAX_SPEED_WINDOW_M = 100;
/**
 * Splits are drawn as one row each, with no windowing. A track longer than
 * this many kilometers (or miles) gets no Splits tab instead of a row count
 * that freezes the page: a stored line of points half the globe apart
 * would otherwise make millions of rows.
 */
const MAX_TRACK_SPLITS = 2_000;
const METERS_PER_DEG_LAT = 111_195;
/** Weight of elevation deviation relative to horizontal meters during simplification. */
const ELE_ERROR_WEIGHT = 0.5;
/** Stop subdividing once every omitted point lies within 1.5 m of the 3D simplified line. */
const SIMPLIFY_STOP_SQ_M = 1.5 * 1.5;
/** On long straight/flat telemetry tracks, keep at least one sample per ~200 m (or total/250) so charts and splits stay smooth. */
const TELEMETRY_MAX_GAP_FLOOR_M = 200;
const TELEMETRY_TARGET_SAMPLES = 250;

function medianOf(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

export interface RawTrackPoint {
  segment?: number;
  lat: number;
  lng: number;
  ele?: number;
  timeMs?: number;
  /** Explicit point speed in m/s (from `<speed>` or extension), if present. */
  speedMs?: number;
  /** Heart rate in bpm. */
  hr?: number;
  /** Cadence in spm/rpm. */
  cad?: number;
  /** Power in watts. */
  powerW?: number;
  /** Ambient temperature in degrees Celsius. */
  tempC?: number;
}

export interface TrackSplit {
  /** 1-based split index. */
  index: number;
  /** Display label such as `1 km`, `2 km`, `0.2 km` (or `1 mi`, `0.2 mi`). */
  label: string;
  /** Distance covered in this split (meters). */
  distM: number;
  /** Active split duration (seconds). */
  durationSec: number;
  /** Cumulative active time from track start through the end of this split (seconds). */
  cumulativeSec: number;
  /** Average speed in this split (m/s). */
  speedMs: number;
  /** Elevation gain inside this split (meters). */
  gainM: number;
  /** Elevation loss inside this split (meters). */
  lossM: number;
  /** Average heart rate during this split (bpm), if present. */
  avgHr?: number;
  /** Average power during this split (watts), if present. */
  avgPowerW?: number;
  /** `[lat, lng]` polyline of this split for highlighting on the map. */
  segmentPoints: Array<[number, number]>;
}

export { placesToGeoJson, trackToGpx, type GeoJsonExportItem } from './geoTrackExport';

/** Great-circle distance between two WGS84 coordinates in meters. */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

interface DpSpan {
  a: number;
  b: number;
  idx: number;
  errSq: number;
}

function heapPush(heap: DpSpan[], item: DpSpan): void {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heap[parent]!.errSq >= heap[i]!.errSq) break;
    const tmp = heap[parent]!;
    heap[parent] = heap[i]!;
    heap[i] = tmp;
    i = parent;
  }
}

function heapPop(heap: DpSpan[]): DpSpan | undefined {
  if (heap.length === 0) return undefined;
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    const len = heap.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let largest = i;
      if (left < len && heap[left]!.errSq > heap[largest]!.errSq) largest = left;
      if (right < len && heap[right]!.errSq > heap[largest]!.errSq) largest = right;
      if (largest === i) break;
      const tmp = heap[i]!;
      heap[i] = heap[largest]!;
      heap[largest] = tmp;
      i = largest;
    }
  }
  return top;
}

/**
 * Evaluate the worst-error interior point inside `[a, b]` using combined
 * horizontal distance (meters) and weighted elevation deviation (meters).
 */
function evalDpSpan(
  points: readonly RawTrackPoint[],
  a: number,
  b: number,
  xScale: number,
): DpSpan | null {
  if (b - a <= 1) return null;
  const pa = points[a]!;
  const pb = points[b]!;
  const ax = pa.lng * xScale;
  const ay = pa.lat * METERS_PER_DEG_LAT;
  const dx = pb.lng * xScale - ax;
  const dy = pb.lat * METERS_PER_DEG_LAT - ay;
  const lenSq = dx * dx + dy * dy;
  const hasSegEle = pa.ele !== undefined && pb.ele !== undefined;
  const dEleSeg = hasSegEle ? pb.ele! - pa.ele! : 0;
  const spanCount = b - a;

  let bestIdx = -1;
  let bestErrSq = -1;

  for (let i = a + 1; i < b; i++) {
    const p = points[i]!;
    const px = p.lng * xScale;
    const py = p.lat * METERS_PER_DEG_LAT;
    let projX = ax;
    let projY = ay;
    let t: number;
    if (lenSq > 0) {
      t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
      if (t >= 1) {
        t = 1;
        projX = ax + dx;
        projY = ay + dy;
      } else if (t > 0) {
        projX = ax + dx * t;
        projY = ay + dy * t;
      } else {
        t = 0;
      }
    } else {
      t = (i - a) / spanCount;
    }
    const ex = px - projX;
    const ey = py - projY;
    let errSq = ex * ex + ey * ey;
    if (hasSegEle && p.ele !== undefined) {
      const eleErr = (p.ele - (pa.ele! + t * dEleSeg)) * ELE_ERROR_WEIGHT;
      errSq += eleErr * eleErr;
    }
    if (errSq > bestErrSq) {
      bestErrSq = errSq;
      bestIdx = i;
    }
  }
  return bestIdx > a ? { a, b, idx: bestIdx, errSq: bestErrSq } : null;
}

/**
 * Simplify a raw track to at most `maxPoints` and return the kept original
 * indices (ascending) so per-point telemetry channels stay aligned.
 * Max-heap Douglas-Peucker in meters with elevation pins, never uniform stride
 * sampling, so corners, switchbacks and summits stay sharp.
 */
function simplifyTrackIndices(
  points: readonly RawTrackPoint[],
  maxPoints = MAX_STORED_TRACK_POINTS,
): number[] {
  const n = points.length;
  if (n === 0) return [];
  if (maxPoints < 2) return [0];
  if (n <= maxPoints) return Array.from({ length: n }, (_, i) => i);

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let minEleIdx = -1;
  let maxEleIdx = -1;
  let hasTelemetry = false;

  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.ele !== undefined) {
      if (p.ele < minEle) {
        minEle = p.ele;
        minEleIdx = i;
      }
      if (p.ele > maxEle) {
        maxEle = p.ele;
        maxEleIdx = i;
      }
    }
    if (!hasTelemetry && (p.timeMs !== undefined || p.speedMs !== undefined || p.hr !== undefined || p.powerW !== undefined)) {
      hasTelemetry = true;
    }
  }

  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.max(0.05, Math.cos((midLat * Math.PI) / 180));
  const xScale = cosLat * METERS_PER_DEG_LAT;

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  let keptCount = 2;

  const pins: number[] = [0, n - 1];
  if (maxPoints >= 4) {
    if (minEleIdx > 0 && minEleIdx < n - 1 && !keep[minEleIdx]) {
      keep[minEleIdx] = 1;
      keptCount++;
      pins.push(minEleIdx);
    }
    if (maxEleIdx > 0 && maxEleIdx < n - 1 && !keep[maxEleIdx]) {
      keep[maxEleIdx] = 1;
      keptCount++;
      pins.push(maxEleIdx);
    }
  }
  // Simplification must not draw a chord across a recording gap.
  for (let i = 1; i < n && keptCount < maxPoints; i++) {
    if (points[i]!.segment === points[i - 1]!.segment) continue;
    for (const idx of [i - 1, i]) {
      if (keep[idx] || keptCount >= maxPoints) continue;
      keep[idx] = 1;
      keptCount++;
      pins.push(idx);
    }
  }
  pins.sort((a, b) => a - b);

  const heap: DpSpan[] = [];
  for (let i = 1; i < pins.length; i++) {
    const span = evalDpSpan(points, pins[i - 1]!, pins[i]!, xScale);
    if (span) heapPush(heap, span);
  }

  while (keptCount < maxPoints && heap.length > 0) {
    const top = heapPop(heap)!;
    if (top.errSq <= SIMPLIFY_STOP_SQ_M) break;
    keep[top.idx] = 1;
    keptCount++;
    const left = evalDpSpan(points, top.a, top.idx, xScale);
    if (left) heapPush(heap, left);
    const right = evalDpSpan(points, top.idx, top.b, xScale);
    if (right) heapPush(heap, right);
  }

  // On long straight/flat telemetry tracks that hit the 1.5 m stop threshold early,
  // subdivide overly long gaps so Pace, HR, Power, and Splits charts stay smooth.
  if (hasTelemetry && keptCount < maxPoints) {
    const cumDist = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      cumDist[i] = cumDist[i - 1]! + (a.segment === b.segment ? haversineMeters(a.lat, a.lng, b.lat, b.lng) : 0);
    }
    const totalDist = cumDist[n - 1]!;
    if (totalDist > TELEMETRY_MAX_GAP_FLOOR_M) {
      const maxGapM = Math.max(TELEMETRY_MAX_GAP_FLOOR_M, totalDist / TELEMETRY_TARGET_SAMPLES);
      let prevKept = 0;
      for (let i = 1; i < n && keptCount < maxPoints; i++) {
        if (!keep[i]) continue;
        const spanDist = cumDist[i]! - cumDist[prevKept]!;
        if (i - prevKept > 1 && spanDist > maxGapM) {
          const segments = Math.min(maxPoints - keptCount + 1, Math.ceil(spanDist / maxGapM));
          const stepDist = spanDist / segments;
          let scan = prevKept + 1;
          for (let s = 1; s < segments && keptCount < maxPoints; s++) {
            const target = cumDist[prevKept]! + s * stepDist;
            while (scan < i - 1 && cumDist[scan]! < target) scan++;
            if (scan > prevKept && scan < i && !keep[scan]) {
              keep[scan] = 1;
              keptCount++;
            }
          }
        }
        prevKept = i;
      }
    }
  }

  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(i);
  }
  return out;
}

/**
 * Simplify a raw track to at most `maxPoints` while keeping start, end,
 * highest/lowest elevation points, and major turns.
 */
export function simplifyTrackPoints(
  points: readonly RawTrackPoint[],
  maxPoints = MAX_STORED_TRACK_POINTS,
): RawTrackPoint[] {
  return simplifyTrackIndices(points, maxPoints).map((idx) => points[idx]!);
}

/** Drop single-point GPS lock teleports (>45 m/s out and back while neighbors stay valid). */
function removeSinglePointTeleports(points: readonly RawTrackPoint[]): RawTrackPoint[] {
  if (points.length < 3) return [...points];
  const out: RawTrackPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const curr = points[i]!;
    if (i > 0 && i + 1 < points.length && curr.speedMs === undefined) {
      const prev = out[out.length - 1];
      const next = points[i + 1]!;
      if (prev && prev.segment === curr.segment && next.segment === curr.segment && prev.timeMs !== undefined && curr.timeMs !== undefined && next.timeMs !== undefined) {
        const dt1 = (curr.timeMs - prev.timeMs) / 1000;
        const dt2 = (next.timeMs - curr.timeMs) / 1000;
        const dtSpan = (next.timeMs - prev.timeMs) / 1000;
        if (dt1 > 0 && dt2 > 0 && dtSpan > 0) {
          const d1 = haversineMeters(prev.lat, prev.lng, curr.lat, curr.lng);
          const d2 = haversineMeters(curr.lat, curr.lng, next.lat, next.lng);
          if (d1 / dt1 > MAX_DERIVED_SPEED_MS && d2 / dt2 > MAX_DERIVED_SPEED_MS) {
            const dSpan = haversineMeters(prev.lat, prev.lng, next.lat, next.lng);
            if (dSpan / dtSpan <= MAX_DERIVED_SPEED_MS) continue;
          }
        }
      }
    }
    out.push(curr);
  }
  return out;
}

/** Compute accurate track statistics and telemetry channels from full-resolution points before simplification. */
export function buildGeoTrack(
  rawPoints: readonly RawTrackPoint[],
  opts?: { waypoints?: readonly TrackWaypoint[]; fileName?: string; calories?: number },
): GeoTrack | undefined {
  const rawValid: RawTrackPoint[] = [];
  for (const p of rawPoints) {
    if (!isValidTrackLatLng(p.lat, p.lng)) continue;
    const ele = typeof p.ele === 'number' && Number.isFinite(p.ele) && p.ele > -12000 && p.ele < 20000 ? p.ele : undefined;
    const timeMs = typeof p.timeMs === 'number' && Number.isFinite(p.timeMs) ? p.timeMs : undefined;
    const speedMs = typeof p.speedMs === 'number' && Number.isFinite(p.speedMs) && p.speedMs >= 0 && p.speedMs <= MAX_EXPLICIT_SPEED_MS ? p.speedMs : undefined;
    const hr = typeof p.hr === 'number' && Number.isFinite(p.hr) && p.hr >= 25 && p.hr <= 250 ? p.hr : undefined;
    const cad = typeof p.cad === 'number' && Number.isFinite(p.cad) && p.cad >= 1 && p.cad <= 300 ? p.cad : undefined;
    const powerW = typeof p.powerW === 'number' && Number.isFinite(p.powerW) && p.powerW >= 0 && p.powerW <= 3000 ? p.powerW : undefined;
    const tempC = typeof p.tempC === 'number' && Number.isFinite(p.tempC) && p.tempC >= -60 && p.tempC <= 70 ? p.tempC : undefined;
    rawValid.push({
      segment: p.segment,
      lat: p.lat,
      lng: p.lng,
      ...(ele !== undefined ? { ele } : {}),
      ...(timeMs !== undefined ? { timeMs } : {}),
      ...(speedMs !== undefined ? { speedMs } : {}),
      ...(hr !== undefined ? { hr } : {}),
      ...(cad !== undefined ? { cad } : {}),
      ...(powerW !== undefined ? { powerW } : {}),
      ...(tempC !== undefined ? { tempC } : {}),
    });
  }
  const valid = removeSinglePointTeleports(rawValid);

  const waypoints: TrackWaypoint[] = [];
  for (const w of opts?.waypoints ?? []) {
    if (waypoints.length >= MAX_STORED_WAYPOINTS) break;
    if (!isValidTrackLatLng(w.lat, w.lng)) continue;
    const ele = typeof w.ele === 'number' && Number.isFinite(w.ele) && w.ele > -12000 && w.ele < 20000 ? roundTrackEle(w.ele) : undefined;
    const name = cleanTrackLabel(w.name);
    waypoints.push({
      lat: round5(w.lat),
      lng: round5(w.lng),
      ...(name ? { name } : {}),
      ...(ele !== undefined ? { ele } : {}),
    });
  }

  if (valid.length < 2 && waypoints.length === 0) return undefined;

  let distanceM = 0;
  let elevationGainM = 0;
  let elevationLossM = 0;
  let minEleM = Infinity;
  let maxEleM = -Infinity;
  let refEle: number | null = null;
  let firstTimeMs: number | null = null;
  let lastTimeMs: number | null = null;
  let movingSec = 0;

  // Sensor accumulators over full-resolution points
  let hrSum = 0;
  let hrCount = 0;
  let hrMax = 0;
  let cadSum = 0;
  let cadCount = 0;
  let pwrSum = 0;
  let pwrCount = 0;
  let pwrPosSum = 0;
  let pwrPosCount = 0;
  let pwrMax = 0;
  let tempSum = 0;
  let tempCount = 0;
  let explicitSpdSum = 0;
  let explicitSpdCount = 0;

  // Instantaneous per-point speeds (m/s) and moving segment durations (s) before despiking
  const rawSpd: Array<number | undefined> = Array.from({ length: valid.length });
  const segDt = new Float64Array(valid.length);
  const pausedAt = new Uint8Array(valid.length);

  for (let i = 0; i < valid.length; i++) {
    const p = valid[i]!;
    const startsSegment = i > 0 && p.segment !== valid[i - 1]!.segment;
    if (startsSegment) refEle = null;
    if (i > 0 && !startsSegment) {
      const prev = valid[i - 1]!;
      const segDist = haversineMeters(prev.lat, prev.lng, p.lat, p.lng);
      let isTeleport = false;

      if (prev.timeMs !== undefined && p.timeMs !== undefined) {
        const dt = (p.timeMs - prev.timeMs) / 1000;
        if (dt > 0) {
          const derivedSpd = segDist / dt;
          const maxSegSpd = p.speedMs !== undefined ? MAX_EXPLICIT_SPEED_MS : MAX_DERIVED_SPEED_MS;
          const segSpd = p.speedMs !== undefined ? p.speedMs : derivedSpd;
          isTeleport = derivedSpd > maxSegSpd;
          if (dt <= MAX_MOVING_GAP_SEC && segSpd >= MOVING_MIN_SPEED_MS && segSpd <= maxSegSpd && !isTeleport) {
            movingSec += dt;
            segDt[i] = dt;
          }
          if (dt > MAX_MOVING_GAP_SEC) {
            rawSpd[i] = 0;
            pausedAt[i] = 1;
          } else if (p.speedMs !== undefined) {
            rawSpd[i] = p.speedMs;
            if (p.speedMs < MOVING_MIN_SPEED_MS) pausedAt[i] = 1;
          } else if (derivedSpd <= MAX_DERIVED_SPEED_MS) {
            rawSpd[i] = derivedSpd;
            if (derivedSpd < MOVING_MIN_SPEED_MS) pausedAt[i] = 1;
          }
        }
      } else if (p.speedMs !== undefined) {
        rawSpd[i] = p.speedMs;
      }
      if (!isTeleport) distanceM += segDist;
    } else if (p.speedMs !== undefined) {
      rawSpd[i] = p.speedMs;
    }

    if (p.speedMs !== undefined && p.speedMs > 0) {
      explicitSpdSum += p.speedMs;
      explicitSpdCount++;
    }
    if (p.ele !== undefined) {
      if (p.ele < minEleM) minEleM = p.ele;
      if (p.ele > maxEleM) maxEleM = p.ele;
      if (refEle === null) {
        refEle = p.ele;
      } else {
        const diff = p.ele - refEle;
        if (diff >= ELEVATION_HYSTERESIS_M) {
          elevationGainM += diff;
          refEle = p.ele;
        } else if (diff <= -ELEVATION_HYSTERESIS_M) {
          elevationLossM += -diff;
          refEle = p.ele;
        }
      }
    }
    if (p.timeMs !== undefined) {
      if (firstTimeMs === null || p.timeMs < firstTimeMs) firstTimeMs = p.timeMs;
      if (lastTimeMs === null || p.timeMs > lastTimeMs) lastTimeMs = p.timeMs;
    }
    if (p.hr !== undefined) {
      hrSum += p.hr;
      hrCount++;
      if (p.hr > hrMax) hrMax = p.hr;
    }
    if (p.cad !== undefined) {
      cadSum += p.cad;
      cadCount++;
    }
    if (p.powerW !== undefined) {
      pwrSum += p.powerW;
      pwrCount++;
      if (p.powerW > 0) {
        pwrPosSum += p.powerW;
        pwrPosCount++;
      }
      if (p.powerW > pwrMax) pwrMax = p.powerW;
    }
    if (p.tempC !== undefined) {
      tempSum += p.tempC;
      tempCount++;
    }
  }

  // Despike GPS speed artifacts (cold-start lock jumps, mid-track teleports) with an
  // edge-clamped median window before backfilling point 0 or smoothing.
  const movingIdx: number[] = [];
  for (let i = 0; i < valid.length; i++) {
    if (rawSpd[i] !== undefined && !(pausedAt[i] && rawSpd[i] === 0)) {
      movingIdx.push(i);
    }
  }
  const medSpd: Array<number | undefined> = Array.from({ length: valid.length });
  for (let i = 0; i < valid.length; i++) {
    if (pausedAt[i] && rawSpd[i] === 0) medSpd[i] = 0;
  }
  if (movingIdx.length < SPEED_MEDIAN_MIN_SAMPLES) {
    for (const idx of movingIdx) medSpd[idx] = rawSpd[idx];
  } else {
    const firstT = valid[movingIdx[0]!]!.timeMs;
    const lastT = valid[movingIdx[movingIdx.length - 1]!]!.timeMs;
    const hasTimes = firstT !== undefined && lastT !== undefined && lastT > firstT;
    let lo = 0;
    let hi = 0;
    const halfSpan = SPEED_MEDIAN_WINDOW_MS / 2;
    const maxRadius = (SPEED_MEDIAN_MAX_SAMPLES - 1) >> 1;
    const buf: number[] = [];

    for (let k = 0; k < movingIdx.length; k++) {
      const idx = movingIdx[k]!;
      let wLo: number;
      let wHi: number;
      if (hasTimes && valid[idx]!.timeMs !== undefined) {
        const t = valid[idx]!.timeMs!;
        const winStart = Math.max(firstT, Math.min(t - halfSpan, lastT - SPEED_MEDIAN_WINDOW_MS));
        const winEnd = Math.min(lastT, winStart + SPEED_MEDIAN_WINDOW_MS);
        while (lo < k && (valid[movingIdx[lo]!]!.timeMs ?? winStart) < winStart) lo++;
        if (hi < k) hi = k;
        while (hi + 1 < movingIdx.length && (valid[movingIdx[hi + 1]!]!.timeMs ?? winEnd) <= winEnd) hi++;
        wLo = Math.max(lo, k - maxRadius);
        wHi = Math.min(hi, k + maxRadius);
      } else {
        wLo = Math.max(0, k - 2);
        wHi = Math.min(movingIdx.length - 1, k + 2);
      }
      // Guarantee at least SPEED_MEDIAN_MIN_SAMPLES even at track edges so cold-start jumps are outvoted.
      while (wHi - wLo + 1 < SPEED_MEDIAN_MIN_SAMPLES) {
        if (wLo > 0) wLo--;
        if (wHi - wLo + 1 < SPEED_MEDIAN_MIN_SAMPLES && wHi + 1 < movingIdx.length) wHi++;
        if (wLo === 0 && wHi === movingIdx.length - 1) break;
      }
      buf.length = 0;
      for (let m = wLo; m <= wHi; m++) {
        buf.push(rawSpd[movingIdx[m]!]!);
      }
      medSpd[idx] = medianOf(buf);
    }
  }
  // Backfill point 0 from the first despiked moving speed (never a raw cold-start spike).
  if (medSpd[0] === undefined && movingIdx.length > 0 && !pausedAt[0]) {
    medSpd[0] = medSpd[movingIdx[0]!];
  }

  // 5-point moving average over despiked speeds for a smooth chart curve.
  const smoothedSpd: Array<number | undefined> = Array.from({ length: valid.length });
  let smoothedMax = 0;
  for (let i = 0; i < valid.length; i++) {
    if (pausedAt[i] && medSpd[i] === 0) {
      smoothedSpd[i] = 0;
      continue;
    }
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(valid.length - 1, i + 2); j++) {
      if (pausedAt[j] && medSpd[j] === 0) continue;
      const v = medSpd[j];
      if (v !== undefined) {
        sum += v;
        cnt++;
      }
    }
    if (cnt > 0) {
      const avg = sum / cnt;
      smoothedSpd[i] = avg;
      if (avg > smoothedMax) smoothedMax = avg;
    }
  }

  // Sustained moving max speed over at least 30s and 100m of despiked movement.
  let sustainedMax = 0;
  let winStart = 1;
  let winTime = 0;
  let winDist = 0;
  for (let i = 1; i < valid.length; i++) {
    const dt = segDt[i]!;
    const v = medSpd[i];
    if (pausedAt[i] || dt <= 0 || v === undefined || v <= 0) {
      winStart = i + 1;
      winTime = 0;
      winDist = 0;
      continue;
    }
    winTime += dt;
    winDist += v * dt;
    while (
      winStart < i &&
      winTime - segDt[winStart]! >= MAX_SPEED_WINDOW_SEC &&
      winDist - (medSpd[winStart] ?? 0) * segDt[winStart]! >= MAX_SPEED_WINDOW_M
    ) {
      winTime -= segDt[winStart]!;
      winDist -= (medSpd[winStart] ?? 0) * segDt[winStart]!;
      winStart++;
    }
    if (winTime >= MAX_SPEED_WINDOW_SEC && winDist >= MAX_SPEED_WINDOW_M) {
      const spd = winDist / winTime;
      if (spd > sustainedMax) sustainedMax = spd;
    }
  }
  const maxSpeedMs = sustainedMax > 0 ? sustainedMax : smoothedMax;

  const keptIndices = simplifyTrackIndices(valid, MAX_STORED_TRACK_POINTS);
  const packedPoints: Array<[number, number] | [number, number, number]> = keptIndices.map((idx) => {
    const p = valid[idx]!;
    return p.ele !== undefined ? [round5(p.lat), round5(p.lng), roundTrackEle(p.ele)] : [round5(p.lat), round5(p.lng)];
  });

  const track: GeoTrack = { points: packedPoints };
  const breaks = keptIndices.flatMap((idx, i) =>
    i > 0 && valid[idx]!.segment !== valid[keptIndices[i - 1]!]!.segment ? [i] : []);
  if (breaks.length) track.breaks = breaks;
  if (waypoints.length > 0) track.waypoints = waypoints;
  if (valid.length >= 2 && distanceM > 0) track.distanceM = Math.round(distanceM);
  if (Number.isFinite(minEleM) && Number.isFinite(maxEleM)) {
    track.minEleM = Math.round(minEleM);
    track.maxEleM = Math.round(maxEleM);
    track.elevationGainM = Math.round(elevationGainM);
    track.elevationLossM = Math.round(elevationLossM);
  }
  if (firstTimeMs !== null) {
    track.startedAt = new Date(firstTimeMs).toISOString();
    if (lastTimeMs !== null && lastTimeMs > firstTimeMs) {
      const dur = Math.round((lastTimeMs - firstTimeMs) / 1000);
      track.durationSec = dur;
      const roundedMoving = Math.min(dur, Math.round(movingSec));
      if (roundedMoving > 0) track.movingSec = roundedMoving;
    }
  }

  // Average & max speed
  const activeSec = track.movingSec ?? track.durationSec;
  if (distanceM > 0 && activeSec !== undefined && activeSec >= 5) {
    const avg = distanceM / activeSec;
    if (Number.isFinite(avg) && avg > 0 && avg <= MAX_EXPLICIT_SPEED_MS) {
      track.avgSpeedMs = Math.round(avg * 100) / 100;
    }
  } else if (explicitSpdCount > 0) {
    track.avgSpeedMs = Math.round((explicitSpdSum / explicitSpdCount) * 100) / 100;
  }
  if (maxSpeedMs > 0) {
    // Ensure max speed is never lower than avg speed due to smoothing edge effects.
    const clampedMax = track.avgSpeedMs ? Math.max(maxSpeedMs, track.avgSpeedMs) : maxSpeedMs;
    track.maxSpeedMs = Math.round(clampedMax * 100) / 100;
  }

  // Sensor summary fields
  if (hrCount > 0) {
    track.avgHr = Math.round(hrSum / hrCount);
    track.maxHr = Math.round(hrMax);
  }
  if (cadCount > 0) {
    track.avgCadence = Math.round(cadSum / cadCount);
  }
  if (pwrCount > 0 && pwrMax > 0) {
    track.avgPowerW = Math.round(pwrPosCount > 0 ? pwrPosSum / pwrPosCount : pwrSum / pwrCount);
    track.maxPowerW = Math.round(pwrMax);
  }
  if (tempCount > 0) {
    track.avgTempC = Math.round((tempSum / tempCount) * 10) / 10;
  }
  if (typeof opts?.calories === 'number' && Number.isFinite(opts.calories) && opts.calories >= 1 && opts.calories <= 50000) {
    track.calories = Math.round(opts.calories);
  }

  // Per-point compact telemetry channels aligned 1:1 with `points`
  if (keptIndices.length >= 2) {
    if (firstTimeMs !== null) {
      const dtArr = keptIndices.map((idx) => {
        const tm = valid[idx]!.timeMs;
        if (tm === undefined) return -1;
        return Math.max(0, Math.round((tm - firstTimeMs!) / 1000));
      });
      if (dtArr.some((dt) => dt > 0) || (dtArr.includes(-1) && dtArr.includes(0))) track.ptDt = dtArr;
    }

    let spdPts = 0;
    const spdArr = keptIndices.map((idx) => {
      const v = smoothedSpd[idx];
      if (v === undefined) return 0;
      if (v > 0) spdPts++;
      return Math.round(v * 10) / 10;
    });
    if (spdPts >= 2) track.ptSpd = spdArr;

    let hrPts = 0;
    const hrArr = keptIndices.map((idx) => {
      const v = valid[idx]!.hr;
      if (v === undefined) return 0;
      hrPts++;
      return Math.round(v);
    });
    if (hrPts >= 2) track.ptHr = hrArr;

    let pwrPts = 0;
    const pwrArr = keptIndices.map((idx) => {
      const v = valid[idx]!.powerW;
      if (v === undefined) return 0;
      if (v > 0) pwrPts++;
      return Math.round(v);
    });
    if (pwrPts >= 2) track.ptPwr = pwrArr;
  }

  const fileName = cleanTrackLabel(opts?.fileName);
  if (fileName) track.fileName = fileName;

  return track;
}

/**
 * Compute per-kilometer (metric) or per-mile (imperial) splits with linearly
 * interpolated boundary coordinates so clicking a split row highlights its
 * exact segment on the map.
 */
export function computeTrackSplits(track: GeoTrack, units: MeasurementUnits): TrackSplit[] {
  const pts = track.points;
  const ptDt = track.ptDt;
  if (pts.length < 2 || !ptDt || ptDt.length !== pts.length) return [];

  const bucketM = units === 'imperial' ? METERS_PER_MILE : 1000;
  let totalM = 0;
  const breaks = new Set(track.breaks);
  const distances = new Float64Array(pts.length);
  const times = ptDt.slice();
  let last = times[0]! >= 0 ? 0 : -1;
  for (let i = 1; i < pts.length; i++) {
    if (breaks.has(i)) last = -1;
    else totalM += haversineMeters(pts[i - 1]![0], pts[i - 1]![1], pts[i]![0], pts[i]![1]);
    distances[i] = totalM;
    if (times[i]! < 0) continue;
    // Interpolate for splits only, between actual observations in the same segment.
    if (last >= 0 && i > last + 1) {
      const span = totalM - distances[last]!;
      for (let j = last + 1; j < i; j++) {
        const fraction = span > 0 ? (distances[j]! - distances[last]!) / span : 0;
        times[j] = times[last]! + fraction * (times[i]! - times[last]!);
      }
    }
    last = i;
  }
  if (totalM / bucketM > MAX_TRACK_SPLITS) return [];
  const unitSuffix = units === 'imperial' ? 'mi' : 'km';
  const ptHr = track.ptHr && track.ptHr.length === pts.length ? track.ptHr : undefined;
  const ptPwr = track.ptPwr && track.ptPwr.length === pts.length ? track.ptPwr : undefined;

  const splits: TrackSplit[] = [];
  let splitIdx = 1;
  let cumSec = 0;
  let splitDist = 0;
  let splitMovingDt = 0;
  let splitRawDt = 0;
  let splitGain = 0;
  let splitLoss = 0;
  let hrWeightedSum = 0;
  let hrWeight = 0;
  let pwrWeightedSum = 0;
  let pwrWeight = 0;
  let segCoords: Array<[number, number]> = [[pts[0]![0], pts[0]![1]]];

  const minSplitM = bucketM * 0.05;
  const flushSplit = (isFinal: boolean) => {
    const dur = splitMovingDt > 0 ? splitMovingDt : splitRawDt;
    if (splitDist >= minSplitM && dur > 0) pushSplit(isFinal, dur);
    // A full split with no elapsed time (an untimed part, times past the
    // decoder's one-year range, or points joined out of order) gets no row,
    // but it is still emptied, so the loop below always moves on.
    splitIdx++;
    splitDist = 0;
    splitMovingDt = 0;
    splitRawDt = 0;
    splitGain = 0;
    splitLoss = 0;
    hrWeightedSum = 0;
    hrWeight = 0;
    pwrWeightedSum = 0;
    pwrWeight = 0;
  };

  const pushSplit = (isFinal: boolean, dur: number) => {
    cumSec += dur;
    const label = isFinal && splitDist < bucketM * 0.96
      ? `${(splitDist / bucketM).toFixed(1)} ${unitSuffix}`
      : `${splitIdx} ${unitSuffix}`;
    splits.push({
      index: splitIdx,
      label,
      distM: Math.round(splitDist),
      durationSec: Math.round(dur),
      cumulativeSec: Math.round(cumSec),
      speedMs: splitDist / dur,
      gainM: Math.round(splitGain),
      lossM: Math.round(splitLoss),
      ...(hrWeight > 0 ? { avgHr: Math.round(hrWeightedSum / hrWeight) } : {}),
      ...(pwrWeight > 0 ? { avgPowerW: Math.round(pwrWeightedSum / pwrWeight) } : {}),
      segmentPoints: segCoords,
    });
  };

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const time = times[i]!;
    const observed = times[i - 1]!;
    if (breaks.has(i)) {
      flushSplit(true);
      segCoords = [[b[0], b[1]]];
      continue;
    }
    const segDist = distances[i]! - distances[i - 1]!;
    const segRawDt = time < 0 || observed < 0 ? 0 : Math.max(0, time - observed);
    if (segDist <= 0 && segRawDt <= 0) continue;

    // Exclude long stationary pauses (> 45s at < 0.35 m/s) from moving split time.
    const isPause = segRawDt > 45 && (segDist / Math.max(1, segRawDt)) < MOVING_MIN_SPEED_MS;
    const segMoveDt = isPause ? 0 : segRawDt;
    const aEle = a.length === 3 ? a[2] : undefined;
    const bEle = b.length === 3 ? b[2] : undefined;
    const dEle = aEle !== undefined && bEle !== undefined ? bEle - aEle : 0;

    const hrVal = ptHr ? (ptHr[i]! > 0 ? ptHr[i]! : ptHr[i - 1]!) : 0;
    const pwrVal = ptPwr ? (ptPwr[i]! > 0 ? ptPwr[i]! : ptPwr[i - 1]!) : 0;

    let curLat = a[0];
    let curLng = a[1];
    let remDist = segDist;
    let remMoveDt = segMoveDt;
    let remRawDt = segRawDt;
    let remEle = dEle;

    while (remDist > 0 && splitDist + remDist >= bucketM) {
      const need = bucketM - splitDist;
      const frac = need / remDist;
      const midLat = curLat + (b[0] - curLat) * frac;
      const midLng = curLng + (b[1] - curLng) * frac;
      const partMoveDt = remMoveDt * frac;
      const partRawDt = remRawDt * frac;
      const partEle = remEle * frac;

      splitDist += need;
      splitMovingDt += partMoveDt;
      splitRawDt += partRawDt;
      if (partEle > 0) splitGain += partEle;
      else if (partEle < 0) splitLoss += -partEle;

      // Weighed by moving seconds, as the split's time is: a pause adds none.
      const w = partMoveDt;
      if (hrVal > 0 && w > 0) { hrWeightedSum += hrVal * w; hrWeight += w; }
      if (pwrVal > 0 && w > 0) { pwrWeightedSum += pwrVal * w; pwrWeight += w; }

      segCoords.push([round5(midLat), round5(midLng)]);
      flushSplit(false);
      segCoords = [[round5(midLat), round5(midLng)]];

      curLat = midLat;
      curLng = midLng;
      remDist -= need;
      remMoveDt -= partMoveDt;
      remRawDt -= partRawDt;
      remEle -= partEle;
    }

    splitDist += remDist;
    splitMovingDt += remMoveDt;
    splitRawDt += remRawDt;
    if (remEle > 0) splitGain += remEle;
    else if (remEle < 0) splitLoss += -remEle;
    const w = remMoveDt;
    if (hrVal > 0 && w > 0) { hrWeightedSum += hrVal * w; hrWeight += w; }
    if (pwrVal > 0 && w > 0) { pwrWeightedSum += pwrVal * w; pwrWeight += w; }
    segCoords.push([b[0], b[1]]);
  }

  flushSplit(true);
  // Require at least 2 splits or a split >= 250 m so tiny jitter tracks don't show a 1-row Splits tab.
  if (splits.length === 1 && splits[0]!.distM < 250) return [];
  return splits;
}

// A reader that only knows continuous lines must see separate fences.
// The note summary still describes the full recording.
export function trackMapBlocks(place: NoteLocation, track: GeoTrack): ParsedMapBlock[] {
  const { points: samples, breaks, waypoints: pins, ptDt, ptHr, ptSpd, ptPwr, ...totals } = track;
  if (!breaks?.length) return [{ place, track }];
  const epoch = track.startedAt ? Date.parse(track.startedAt) : undefined;
  const blocks: ParsedMapBlock[] = [];
  let pending = pins;
  let first = 0;
  for (const end of [...breaks, samples.length]) {
    const points = samples.slice(first, end).map(([lat, lng, ele], offset) => {
      const i = first + offset;
      const dt = ptDt?.[i];
      return {
        lat, lng, ele, hr: ptHr?.[i], powerW: ptPwr?.[i], speedMs: ptSpd?.[i],
        timeMs: epoch !== undefined && dt !== undefined && dt >= 0 ? epoch + dt * 1000 : undefined,
      };
    });
    const { lat, lng, ele } = points[0]!;
    const waypoints = points.length === 1 ? [{ lat, lng, ele }] : pending;
    if (points.length > 1) pending = undefined;
    const part = buildGeoTrack(points, { waypoints, fileName: track.fileName })!;
    if (points.length === 1 && part.startedAt) part.ptDt = [0];
    for (const key of ['ptHr', 'ptSpd', 'ptPwr'] as const) {
      if (track[key]) part[key] = track[key].slice(first, end);
    }
    blocks.push({ place: { ...place, lat, lng }, track: part });
    first = end;
  }
  if (pending?.length) blocks.push({ place, track: { points: [], waypoints: pending } });
  blocks.forEach((block, i) => { block.track!.part = [i, blocks.length]; });
  // Retain totals from the original samples, before simplification and rounding.
  blocks[0]!.track!.totals = totals;
  return blocks;
}

export function trackMapAttrs(place: NoteLocation, track: GeoTrack) {
  return trackMapBlocks(place, track).map(({ place: pin, track: part }) => ({
    lat: pin.lat, lng: pin.lng, label: pin.label ?? null, track: part ? serializeMapTrack(part) : null,
  }));
}
