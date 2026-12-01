/**
 * Heavyweight GPS track construction, simplification, and GPX / GeoJSON
 * serialization helpers. Kept separate from `geoTrack.ts` so Haversine,
 * Douglas-Peucker, and XML/GeoJSON builders never land on the editor boot path;
 * only lazy importers (`import/geoParse.ts`) and exporters (`export.ts`) import
 * this module.
 *
 * Spec: docs/internal/specs/note-location.md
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
  type GeoTrack,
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

function medianOf(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

export interface RawTrackPoint {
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

export interface GeoJsonExportItem {
  title: string;
  kind: string;
  location: NoteLocation;
  tags?: readonly string[];
  createdAt?: string;
  track?: GeoTrack;
}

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

/** Perpendicular distance squared (in degrees^2, equirectangular-scaled) from P to segment AB. */
function sqSegDist(p: RawTrackPoint, a: RawTrackPoint, b: RawTrackPoint, cosLat: number): number {
  let x = a.lng * cosLat;
  let y = a.lat;
  let dx = (b.lng - a.lng) * cosLat;
  let dy = b.lat - a.lat;
  const px = p.lng * cosLat;
  const py = p.lat;

  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b.lng * cosLat;
      y = b.lat;
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

/** Iterative Douglas-Peucker returning indices to keep (never overflows stack on 50k-point GPX). */
function dpIndices(points: readonly RawTrackPoint[], sqTolerance: number, cosLat: number): number[] {
  const n = points.length;
  if (n <= 2) return n === 2 ? [0, 1] : n === 1 ? [0] : [];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDist = sqTolerance;
    let index = -1;
    const a = points[first]!;
    const b = points[last]!;
    for (let i = first + 1; i < last; i++) {
      const d = sqSegDist(points[i]!, a, b, cosLat);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index > first) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(i);
  }
  return out;
}

/**
 * Simplify a raw track to at most `maxPoints` and return the kept original
 * indices (ascending) so per-point telemetry channels stay aligned.
 */
function simplifyTrackIndices(
  points: readonly RawTrackPoint[],
  maxPoints = MAX_STORED_TRACK_POINTS,
): number[] {
  const n = points.length;
  if (n <= maxPoints) return Array.from({ length: n }, (_, i) => i);

  const cosLat = Math.cos(((points[0]?.lat ?? 0) * Math.PI) / 180);
  let lo = 0;
  let hi = 0.05;
  let best = dpIndices(points, hi * hi, cosLat);

  if (best.length <= maxPoints) {
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) / 2;
      const cand = dpIndices(points, mid * mid, cosLat);
      if (cand.length > maxPoints) {
        lo = mid;
      } else {
        best = cand;
        hi = mid;
      }
    }
  } else {
    best = [];
    const step = (n - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i++) {
      best.push(Math.min(n - 1, Math.round(i * step)));
    }
  }

  return best;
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

/** Compute accurate track statistics and telemetry channels from full-resolution points before simplification. */
export function buildGeoTrack(
  rawPoints: readonly RawTrackPoint[],
  opts?: { waypoints?: readonly TrackWaypoint[]; fileName?: string; calories?: number },
): GeoTrack | undefined {
  const valid: RawTrackPoint[] = [];
  for (const p of rawPoints) {
    if (!isValidTrackLatLng(p.lat, p.lng)) continue;
    const ele = typeof p.ele === 'number' && Number.isFinite(p.ele) && p.ele > -12000 && p.ele < 20000 ? p.ele : undefined;
    const timeMs = typeof p.timeMs === 'number' && Number.isFinite(p.timeMs) ? p.timeMs : undefined;
    const speedMs = typeof p.speedMs === 'number' && Number.isFinite(p.speedMs) && p.speedMs >= 0 && p.speedMs <= MAX_EXPLICIT_SPEED_MS ? p.speedMs : undefined;
    const hr = typeof p.hr === 'number' && Number.isFinite(p.hr) && p.hr >= 25 && p.hr <= 250 ? p.hr : undefined;
    const cad = typeof p.cad === 'number' && Number.isFinite(p.cad) && p.cad >= 1 && p.cad <= 300 ? p.cad : undefined;
    const powerW = typeof p.powerW === 'number' && Number.isFinite(p.powerW) && p.powerW >= 0 && p.powerW <= 3000 ? p.powerW : undefined;
    const tempC = typeof p.tempC === 'number' && Number.isFinite(p.tempC) && p.tempC >= -60 && p.tempC <= 70 ? p.tempC : undefined;
    valid.push({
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
  const rawSpd: Array<number | undefined> = new Array(valid.length);
  const segDt = new Float64Array(valid.length);
  const pausedAt = new Uint8Array(valid.length);

  for (let i = 0; i < valid.length; i++) {
    const p = valid[i]!;
    if (i > 0) {
      const prev = valid[i - 1]!;
      const segDist = haversineMeters(prev.lat, prev.lng, p.lat, p.lng);
      distanceM += segDist;

      if (prev.timeMs !== undefined && p.timeMs !== undefined) {
        const dt = (p.timeMs - prev.timeMs) / 1000;
        if (dt > 0) {
          const derivedSpd = segDist / dt;
          const segSpd = p.speedMs !== undefined ? p.speedMs : derivedSpd;
          if (dt <= MAX_MOVING_GAP_SEC && segSpd >= MOVING_MIN_SPEED_MS && segSpd <= MAX_EXPLICIT_SPEED_MS) {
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
    } else if (p.speedMs !== undefined) {
      rawSpd[0] = p.speedMs;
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
  const medSpd: Array<number | undefined> = new Array(valid.length);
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
  const smoothedSpd: Array<number | undefined> = new Array(valid.length);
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
      let timePts = 0;
      const dtArr = keptIndices.map((idx) => {
        const tm = valid[idx]!.timeMs;
        if (tm === undefined) return 0;
        timePts++;
        return Math.max(0, Math.round((tm - firstTimeMs!) / 1000));
      });
      if (timePts >= 2 && dtArr[dtArr.length - 1]! > 0) track.ptDt = dtArr;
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

  const flushSplit = (isFinal: boolean) => {
    if (splitDist < 50) return;
    const dur = splitMovingDt > 0 ? splitMovingDt : splitRawDt;
    if (dur <= 0) return;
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

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    let segDist = haversineMeters(a[0], a[1], b[0], b[1]);
    let segRawDt = Math.max(0, ptDt[i]! - ptDt[i - 1]!);
    if (segDist <= 0 && segRawDt <= 0) continue;

    // Exclude long stationary pauses (> 45s at < 0.35 m/s) from moving split time.
    const isPause = segRawDt > 45 && (segDist / Math.max(1, segRawDt)) < MOVING_MIN_SPEED_MS;
    let segMoveDt = isPause ? 0 : segRawDt;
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

      const w = partMoveDt > 0 ? partMoveDt : need;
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
    const w = remMoveDt > 0 ? remMoveDt : remDist;
    if (hrVal > 0 && w > 0) { hrWeightedSum += hrVal * w; hrWeight += w; }
    if (pwrVal > 0 && w > 0) { pwrWeightedSum += pwrVal * w; pwrWeight += w; }
    segCoords.push([b[0], b[1]]);
  }

  flushSplit(true);
  // Require at least 2 splits or a split >= 250 m so tiny jitter tracks don't show a 1-row Splits tab.
  if (splits.length === 1 && splits[0]!.distM < 250) return [];
  return splits;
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
    for (let i = 0; i < track.points.length; i++) {
      const pt = track.points[i]!;
      const inner: string[] = [];
      if (pt.length === 3 && pt[2] !== undefined) inner.push(`<ele>${pt[2]}</ele>`);
      if (hasDt && Number.isFinite(startMs)) {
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
        geometry: {
          type: 'LineString',
          coordinates: item.track.points.map((pt) =>
            pt.length === 3 && pt[2] !== undefined ? [pt[1], pt[0], pt[2]] : [pt[1], pt[0]],
          ),
        },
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
