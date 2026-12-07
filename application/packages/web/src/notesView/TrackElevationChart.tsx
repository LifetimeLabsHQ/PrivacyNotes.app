/**
 * Interactive telemetry panel for an inline GPX/KML/GeoJSON track map.
 * Lazy-loaded only when a track actually carries telemetry, so it adds zero
 * bytes to the boot path or plain single-pin maps.
 *
 * Shows only the stat tiles and chart tabs whose data exists in the file:
 *   - Stats strip: Moving/Elapsed time, Avg pace & speed, Ascent/Descent,
 *     Heart rate, Power/Cadence, Temperature/Calories.
 *   - Chart tabs: Elevation, Pace / Speed (with Pace | Speed toggle),
 *     Heart rate, Power, and per-km / per-mi Splits.
 *
 * Hovering or dragging across any chart scrubs a live marker along the trail
 * in `NoteLocationMap`. Clicking a Splits row highlights that exact segment on
 * the map, and clicking any named waypoint chip jumps straight to it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin } from '../icons';
import { RowChip } from '../ui';
import {
  effectiveAvgSpeedMs,
  formatSplitDuration,
  formatTrackDistance,
  formatTrackDuration,
  formatTrackElevation,
  formatTrackPace,
  formatTrackSpeed,
  formatTrackTemp,
  type GeoTrack,
} from '../geoTrack';
import { computeTrackSplits, haversineMeters } from '../geoTrackIO';
import { useMeasurementUnits } from '../intlFormat';

type TelemetryTab = 'elevation' | 'speed' | 'hr' | 'power' | 'splits';

interface PointSample {
  lat: number;
  lng: number;
  cumDistM: number;
  ele?: number;
  spd?: number;
  hr?: number;
  pwr?: number;
}

interface StatTile {
  key: string;
  label: string;
  value: string;
  sub?: string;
}

const CHART_W = 640;
const CHART_H = 60;
const PAD_Y = 6;

function buildSeriesPath(
  points: readonly { cumDistM: number; val: number }[],
  totalSpanDist: number,
  minVal: number,
  maxVal: number,
): { linePath: string; areaPath: string; coords: Array<{ x: number; y: number }> } {
  if (points.length < 2) return { linePath: '', areaPath: '', coords: [] };
  const spanDist = Math.max(1, totalSpanDist);
  const spanVal = Math.max(0.01, maxVal - minVal);
  const coords = points.map((s) => ({
    x: (s.cumDistM / spanDist) * CHART_W,
    y: CHART_H - PAD_Y - ((s.val - minVal) / spanVal) * (CHART_H - PAD_Y * 2),
  }));
  const d = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = `${d} L${coords[coords.length - 1]!.x.toFixed(1)} ${CHART_H} L${coords[0]!.x.toFixed(1)} ${CHART_H} Z`;
  return { linePath: d, areaPath: area, coords };
}

export default function TrackElevationChart({
  track,
  onScrub,
  onHighlightSegment,
  compact = false,
}: {
  track: GeoTrack;
  onScrub?: (point: [number, number] | null) => void;
  onHighlightSegment?: (segment: Array<[number, number]> | null) => void;
  /** Compact mode for the Places inspector (sparkline only, hides full tabs & waypoints). */
  compact?: boolean;
}) {
  const { t } = useTranslation('notes');
  const units = useMeasurementUnits();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const avgSpeedMs = useMemo(() => effectiveAvgSpeedMs(track), [track]);
  const preferPace = avgSpeedMs !== undefined && avgSpeedMs >= 0.4 && avgSpeedMs <= 7.5;

  const [speedMode, setSpeedMode] = useState<'pace' | 'speed'>(preferPace ? 'pace' : 'speed');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [selectedSplitIdx, setSelectedSplitIdx] = useState<number | null>(null);

  // Build aligned cumulative-distance samples across every available channel.
  const { samples, totalDist, eleSamples, spdSamples, hrSamples, pwrSamples } = useMemo(() => {
    const all: PointSample[] = [];
    const ele: Array<{ lat: number; lng: number; cumDistM: number; val: number }> = [];
    const spd: Array<{ lat: number; lng: number; cumDistM: number; val: number }> = [];
    const hr: Array<{ lat: number; lng: number; cumDistM: number; val: number }> = [];
    const pwr: Array<{ lat: number; lng: number; cumDistM: number; val: number }> = [];

    const hasPtSpd = Boolean(track.ptSpd && track.ptSpd.length === track.points.length);
    const hasPtHr = Boolean(track.ptHr && track.ptHr.length === track.points.length);
    const hasPtPwr = Boolean(track.ptPwr && track.ptPwr.length === track.points.length);

    let cum = 0;
    let prevLat: number | null = null;
    let prevLng: number | null = null;

    for (let i = 0; i < track.points.length; i++) {
      const pt = track.points[i]!;
      if (prevLat !== null && prevLng !== null) {
        cum += haversineMeters(prevLat, prevLng, pt[0], pt[1]);
      }
      prevLat = pt[0];
      prevLng = pt[1];
      const e = pt.length === 3 && pt[2] !== undefined && Number.isFinite(pt[2]) ? pt[2] : undefined;
      const s = hasPtSpd ? track.ptSpd![i] : undefined;
      const h = hasPtHr && track.ptHr![i]! > 0 ? track.ptHr![i] : undefined;
      const p = hasPtPwr && track.ptPwr![i]! > 0 ? track.ptPwr![i] : undefined;
      all.push({ lat: pt[0], lng: pt[1], cumDistM: cum, ...(e !== undefined ? { ele: e } : {}), ...(s !== undefined ? { spd: s } : {}), ...(h !== undefined ? { hr: h } : {}), ...(p !== undefined ? { pwr: p } : {}) });
      if (e !== undefined) ele.push({ lat: pt[0], lng: pt[1], cumDistM: cum, val: e });
      if (s !== undefined) spd.push({ lat: pt[0], lng: pt[1], cumDistM: cum, val: s });
      if (h !== undefined) hr.push({ lat: pt[0], lng: pt[1], cumDistM: cum, val: h });
      if (p !== undefined) pwr.push({ lat: pt[0], lng: pt[1], cumDistM: cum, val: p });
    }

    return {
      samples: all,
      totalDist: track.distanceM ?? cum,
      eleSamples: ele,
      spdSamples: spd,
      hrSamples: hr,
      pwrSamples: pwr,
    };
  }, [track]);

  const splits = useMemo(() => (compact ? [] : computeTrackSplits(track, units)), [track, units, compact]);

  // Available chart tabs in priority order.
  const tabs = useMemo<TelemetryTab[]>(() => {
    const out: TelemetryTab[] = [];
    if (eleSamples.length >= 2) out.push('elevation');
    if (spdSamples.length >= 2) out.push('speed');
    if (hrSamples.length >= 2) out.push('hr');
    if (pwrSamples.length >= 2) out.push('power');
    if (!compact && splits.length > 0) out.push('splits');
    return out;
  }, [eleSamples.length, spdSamples.length, hrSamples.length, pwrSamples.length, splits.length, compact]);

  const [tab, setTab] = useState<TelemetryTab>(() => tabs[0] ?? 'elevation');
  const activeTab: TelemetryTab | null = tabs.includes(tab) ? tab : (tabs[0] ?? null);

  // Clear split highlight when leaving Splits or switching units.
  useEffect(() => {
    if (activeTab !== 'splits') {
      setSelectedSplitIdx(null);
      onHighlightSegment?.(null);
    }
  }, [activeTab, onHighlightSegment]);

  useEffect(() => {
    setSelectedSplitIdx(null);
    onHighlightSegment?.(null);
  }, [units, track, onHighlightSegment]);

  // Build conditional stat tiles (only metrics that actually exist in the track).
  const statTiles = useMemo<StatTile[]>(() => {
    if (compact) return [];
    const tiles: StatTile[] = [];

    // 1. Moving / Elapsed time
    const moving = track.movingSec;
    const elapsed = track.durationSec;
    if (moving !== undefined && moving > 0) {
      const showElapsed = elapsed !== undefined && elapsed - moving >= 45;
      tiles.push({
        key: 'time',
        label: t('location.statMovingTime'),
        value: formatTrackDuration(moving),
        ...(showElapsed ? { sub: t('location.statElapsed', { time: formatTrackDuration(elapsed) }) } : {}),
      });
    } else if (elapsed !== undefined && elapsed > 0) {
      tiles.push({
        key: 'time',
        label: t('location.statDuration'),
        value: formatTrackDuration(elapsed),
      });
    }

    // 2. Avg pace / speed (+ max speed)
    if (avgSpeedMs !== undefined) {
      const paceStr = formatTrackPace(avgSpeedMs, units);
      const speedStr = formatTrackSpeed(avgSpeedMs, units);
      const maxStr = track.maxSpeedMs !== undefined ? formatTrackSpeed(track.maxSpeedMs, units) : '';
      if (preferPace && paceStr) {
        const subParts = [speedStr, maxStr ? t('location.statMax', { value: maxStr }) : ''].filter(Boolean);
        tiles.push({
          key: 'pace',
          label: t('location.statAvgPace'),
          value: paceStr,
          ...(subParts.length > 0 ? { sub: subParts.join(' · ') } : {}),
        });
      } else if (speedStr) {
        tiles.push({
          key: 'speed',
          label: t('location.statAvgSpeed'),
          value: speedStr,
          ...(maxStr ? { sub: t('location.statMax', { value: maxStr }) } : {}),
        });
      }
    }

    // 3. Ascent / Descent (+ max altitude)
    if (track.elevationGainM !== undefined || track.elevationLossM !== undefined) {
      const gain = formatTrackElevation(track.elevationGainM ?? 0, units);
      const loss = track.elevationLossM !== undefined && track.elevationLossM > 0
        ? ` / -${formatTrackElevation(track.elevationLossM, units)}`
        : '';
      const sub = track.maxEleM !== undefined
        ? t('location.statMax', { value: formatTrackElevation(track.maxEleM, units) })
        : undefined;
      tiles.push({
        key: 'ele',
        label: t('location.statAscentDescent'),
        value: `+${gain}${loss}`,
        ...(sub ? { sub } : {}),
      });
    }

    // 4. Heart rate
    if (track.avgHr !== undefined) {
      tiles.push({
        key: 'hr',
        label: t('trackers:labels.heartRate'),
        value: `${track.avgHr} ${t('trackers:units.bpm')}`,
        ...(track.maxHr !== undefined ? { sub: t('location.statMax', { value: `${track.maxHr} ${t('trackers:units.bpm')}` }) } : {}),
      });
    }

    // 5. Power & Cadence
    if (track.avgPowerW !== undefined || track.avgCadence !== undefined) {
      if (track.avgPowerW !== undefined && track.avgCadence !== undefined) {
        tiles.push({
          key: 'pwr',
          label: t('location.statPowerCadence'),
          value: `${track.avgPowerW} W · ${track.avgCadence} spm`,
          ...(track.maxPowerW !== undefined ? { sub: t('location.statMax', { value: `${track.maxPowerW} W` }) } : {}),
        });
      } else if (track.avgPowerW !== undefined) {
        tiles.push({
          key: 'pwr',
          label: t('location.statPower'),
          value: `${track.avgPowerW} W`,
          ...(track.maxPowerW !== undefined ? { sub: t('location.statMax', { value: `${track.maxPowerW} W` }) } : {}),
        });
      } else if (track.avgCadence !== undefined) {
        tiles.push({
          key: 'cad',
          label: t('location.statCadence'),
          value: `${track.avgCadence} spm`,
        });
      }
    }

    // 6. Temperature & Calories
    if (track.avgTempC !== undefined || track.calories !== undefined) {
      if (track.avgTempC !== undefined && track.calories !== undefined) {
        tiles.push({
          key: 'env',
          label: t('location.statTempCalories'),
          value: `${formatTrackTemp(track.avgTempC, units)} · ${track.calories} kcal`,
        });
      } else if (track.avgTempC !== undefined) {
        tiles.push({
          key: 'temp',
          label: t('location.statTemp'),
          value: formatTrackTemp(track.avgTempC, units),
        });
      } else if (track.calories !== undefined) {
        tiles.push({
          key: 'cal',
          label: t('location.statCalories'),
          value: `${track.calories} kcal`,
        });
      }
    }

    return tiles;
  }, [track, avgSpeedMs, preferPace, units, compact, t]);

  // Active SVG series for chart tabs
  const activeSeries = useMemo(() => {
    if (activeTab === 'elevation') return eleSamples;
    if (activeTab === 'speed') return spdSamples;
    if (activeTab === 'hr') return hrSamples;
    if (activeTab === 'power') return pwrSamples;
    return [];
  }, [activeTab, eleSamples, spdSamples, hrSamples, pwrSamples]);

  const seriesStats = useMemo(() => {
    if (activeSeries.length < 2) return null;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const s of activeSeries) {
      if (s.val < minV) minV = s.val;
      if (s.val > maxV) maxV = s.val;
    }
    const maxDist = samples[samples.length - 1]?.cumDistM ?? activeSeries[activeSeries.length - 1]!.cumDistM;
    // Pad speed / power floor to 0 so dips look proportional; tighten elevation & HR to data range.
    const floorV = activeTab === 'speed' || activeTab === 'power' ? Math.min(0, minV) : minV;
    return {
      minV,
      maxV,
      maxDist: Math.max(1, maxDist),
      ...buildSeriesPath(activeSeries, Math.max(1, maxDist), floorV, maxV),
    };
  }, [activeSeries, samples, activeTab]);

  if (statTiles.length === 0 && tabs.length === 0) return null;

  const pickAtClientX = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || !seriesStats || activeSeries.length === 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetDist = frac * seriesStats.maxDist;
    // `cumDistM` is monotonically non-decreasing, so binary search finds the nearest point in O(log N).
    let lo = 0;
    let hi = activeSeries.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (activeSeries[mid]!.cumDistM < targetDist) lo = mid + 1;
      else hi = mid;
    }
    let best = lo;
    if (lo > 0 && Math.abs(activeSeries[lo - 1]!.cumDistM - targetDist) <= Math.abs(activeSeries[lo]!.cumDistM - targetDist)) {
      best = lo - 1;
    }
    setActiveIdx(best);
    const s = activeSeries[best]!;
    onScrub?.([s.lat, s.lng]);
  };

  const activeSample = activeIdx !== null && activeIdx < activeSeries.length ? activeSeries[activeIdx] : null;
  const activeCoord = activeIdx !== null && seriesStats && activeIdx < seriesStats.coords.length ? seriesStats.coords[activeIdx] : null;
  const namedWaypoints = compact ? [] : (track.waypoints ?? []).filter((w) => w.name);

  // Chart palette per telemetry tab (semantic theme tokens so every palette & custom theme reads clearly).
  const seriesColors =
    activeTab === 'speed'
      ? { stroke: 'text-success', fill: 'fill-success/15' }
      : activeTab === 'hr'
        ? { stroke: 'text-danger', fill: 'fill-danger/15' }
        : activeTab === 'power'
          ? { stroke: 'text-warning', fill: 'fill-warning/15' }
          : { stroke: 'text-accent', fill: 'fill-accent/15' };

  const formatReadout = (): string => {
    if (!seriesStats) return '';
    if (activeSample) {
      const dist = formatTrackDistance(activeSample.cumDistM, units);
      if (activeTab === 'elevation') return `${dist} · ${formatTrackElevation(activeSample.val, units)}`;
      if (activeTab === 'speed') {
        const pace = formatTrackPace(activeSample.val, units);
        const spd = formatTrackSpeed(activeSample.val, units);
        if (speedMode === 'pace') return pace ? `${dist} · ${pace}${spd ? ` (${spd})` : ''}` : `${dist} · 0 ${units === 'imperial' ? 'mph' : 'km/h'}`;
        return `${dist} · ${spd || `0 ${units === 'imperial' ? 'mph' : 'km/h'}`}`;
      }
      if (activeTab === 'hr') return `${dist} · ${Math.round(activeSample.val)} ${t('trackers:units.bpm')}`;
      if (activeTab === 'power') return `${dist} · ${Math.round(activeSample.val)} W`;
    }
    if (activeTab === 'elevation') {
      return `${formatTrackElevation(seriesStats.minV, units)} - ${formatTrackElevation(seriesStats.maxV, units)} · ${formatTrackDistance(totalDist, units)}`;
    }
    if (activeTab === 'speed') {
      const avg = avgSpeedMs !== undefined
        ? (speedMode === 'pace' ? formatTrackPace(avgSpeedMs, units) || formatTrackSpeed(avgSpeedMs, units) : formatTrackSpeed(avgSpeedMs, units))
        : '';
      const maxS = formatTrackSpeed(track.maxSpeedMs ?? seriesStats.maxV, units);
      return [avg, maxS ? t('location.statMax', { value: maxS }) : ''].filter(Boolean).join(' · ');
    }
    if (activeTab === 'hr') {
      return `${Math.round(seriesStats.minV)} - ${Math.round(seriesStats.maxV)} ${t('trackers:units.bpm')}`;
    }
    if (activeTab === 'power') {
      const avgP = track.avgPowerW !== undefined ? `${track.avgPowerW} W` : '';
      return [avgP, t('location.statMax', { value: `${Math.round(seriesStats.maxV)} W` })].filter(Boolean).join(' · ');
    }
    return '';
  };

  const tabLabel = (id: TelemetryTab): string => {
    if (id === 'elevation') return t('location.tabElevation');
    if (id === 'speed') return t('location.tabPaceSpeed');
    if (id === 'hr') return t('trackers:labels.heartRate');
    if (id === 'power') return t('location.statPower');
    return t('location.tabSplits');
  };

  const showSplitEle = splits.some((s) => s.gainM > 0 || s.lossM > 0);
  const showSplitHr = splits.some((s) => s.avgHr !== undefined);
  const splitGridCols =
    showSplitEle && showSplitHr
      ? 'grid-cols-[minmax(2.8rem,1fr)_minmax(4.2rem,auto)_minmax(3.5rem,auto)_minmax(3.2rem,auto)_minmax(2rem,auto)]'
      : showSplitEle || showSplitHr
        ? 'grid-cols-[minmax(3rem,1fr)_minmax(4.2rem,auto)_minmax(3.5rem,auto)_minmax(3.2rem,auto)]'
        : 'grid-cols-[minmax(3rem,1fr)_minmax(4.2rem,auto)_minmax(3.5rem,auto)]';

  const readout = formatReadout();

  return (
    <div
      data-map-surface=""
      className={compact ? '@container rounded-md border border-divider bg-track px-2 py-1.5' : '@container flex flex-col gap-2 rounded-md border border-divider bg-surface-2 px-2.5 py-2'}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Conditional stats strip (desktop 3-col, mobile 2-col) */}
      {statTiles.length > 0 && (
        <div className={`grid gap-1.5 ${statTiles.length === 1 ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3'}`}>
          {statTiles.map((tile) => (
            <div
              key={tile.key}
              className="min-w-0 rounded border border-divider/70 bg-track/60 px-2 py-1.5"
            >
              <div className="truncate text-meta text-pn-muted">{tile.label}</div>
              <div className="truncate text-small font-semibold text-pn tabular-nums">{tile.value}</div>
              {tile.sub && (
                <div className="truncate text-meta text-pn-muted tabular-nums">{tile.sub}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Tab strip (only shown when > 1 tab exists, hidden in compact Places sidebar) */}
      {!compact && tabs.length > 1 && (
        <div
          role="tablist"
          aria-label={t('location.trackStats')}
          className="flex flex-wrap items-center gap-1 border-b border-divider/70 pb-1.5"
        >
          {tabs.map((id) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setTab(id);
                  setActiveIdx(null);
                  onScrub?.(null);
                }}
                className={`rounded-md px-2 py-0.5 text-meta font-medium transition-colors ${
                  selected
                    ? 'bg-accent/15 text-accent-strong'
                    : 'text-pn-muted hover:bg-pn/5 hover:text-pn'
                }`}
              >
                {tabLabel(id)}
              </button>
            );
          })}
        </div>
      )}

      {/* SVG chart body (Elevation / Pace-Speed / Heart rate / Power) */}
      {activeTab && activeTab !== 'splits' && seriesStats && (
        <div>
          {/* Stack the readout onto its own line below @lg (512px) instead of flex-wrapping
              by content width, so scrubbing between shorter/longer values never jumps the chart vertically. */}
          <div className="mb-1 flex flex-col gap-1 text-meta text-pn-muted @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-2">
            <div className="flex shrink-0 items-center gap-2">
              <span>{compact ? t('location.elevationProfile') : tabLabel(activeTab)}</span>
              {!compact && activeTab === 'speed' && (
                <div role="group" aria-label={t('location.tabPaceSpeed')} className="inline-flex rounded border border-divider bg-track p-0.5 text-meta">
                  <button
                    type="button"
                    aria-pressed={speedMode === 'pace'}
                    onClick={() => setSpeedMode('pace')}
                    className={`rounded-sm px-1.5 py-px transition-colors ${
                      speedMode === 'pace' ? 'bg-surface-2 font-medium text-pn shadow-xs' : 'text-pn-muted hover:text-pn'
                    }`}
                  >
                    {t('location.modePace')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={speedMode === 'speed'}
                    onClick={() => setSpeedMode('speed')}
                    className={`rounded-sm px-1.5 py-px transition-colors ${
                      speedMode === 'speed' ? 'bg-surface-2 font-medium text-pn shadow-xs' : 'text-pn-muted hover:text-pn'
                    }`}
                  >
                    {t('location.modeSpeed')}
                  </button>
                </div>
              )}
            </div>
            <span data-track-readout="" className="min-w-0 truncate font-mono text-pn tabular-nums">
              {readout || '\u00A0'}
            </span>
          </div>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={tabLabel(activeTab)}
            className={`block w-full cursor-crosshair touch-none select-none ${compact ? 'h-11' : 'h-16'}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              pickAtClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current || e.pointerType === 'mouse') {
                pickAtClientX(e.clientX);
              }
            }}
            onPointerUp={() => { draggingRef.current = false; }}
            onPointerCancel={() => { draggingRef.current = false; }}
            onPointerLeave={() => {
              if (!draggingRef.current) {
                setActiveIdx(null);
                onScrub?.(null);
              }
            }}
          >
            <path d={seriesStats.areaPath} className={seriesColors.fill} />
            <path d={seriesStats.linePath} fill="none" stroke="currentColor" strokeWidth="2" className={seriesColors.stroke} />
            {activeCoord && (
              <>
                <line
                  x1={activeCoord.x}
                  y1={0}
                  x2={activeCoord.x}
                  y2={CHART_H}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                  className={seriesColors.stroke}
                />
                <circle
                  cx={activeCoord.x}
                  cy={activeCoord.y}
                  r="4"
                  stroke="currentColor"
                  strokeWidth="2"
                  className={`fill-surface-2 ${seriesColors.stroke}`}
                />
              </>
            )}
          </svg>
        </div>
      )}

      {/* Interactive per-km / per-mi Splits list (CSS grid, not <table>/<p>, so ProseMirror note typography never bleeds in) */}
      {!compact && activeTab === 'splits' && splits.length > 0 && (
        <div className="flex flex-col gap-1">
          <div role="table" aria-label={t('location.tabSplits')} className="w-full text-meta tabular-nums">
            <div
              role="row"
              className={`grid items-center gap-1.5 border-b border-divider/70 px-1.5 py-1 font-medium text-pn-muted @md:gap-2 ${splitGridCols}`}
            >
              <div role="columnheader" className="text-start">{t('location.splitColSplit')}</div>
              <div role="columnheader" className="text-end">{preferPace ? t('location.modePace') : t('location.modeSpeed')}</div>
              <div role="columnheader" className="text-end">{t('location.splitColTotalTime')}</div>
              {showSplitEle && <div role="columnheader" className="text-end">{t('location.splitColElev')}</div>}
              {showSplitHr && <div role="columnheader" className="text-end">{t('location.splitColHr')}</div>}
            </div>
            <div className="divide-y divide-divider/50">
              {splits.map((sp) => {
                const isSelected = selectedSplitIdx === sp.index;
                const netEle = sp.gainM - sp.lossM;
                const eleLabel = netEle === 0
                  ? '0'
                  : `${netEle > 0 ? '+' : '-'}${formatTrackElevation(Math.abs(netEle), units)}`;
                const primaryRate = preferPace
                  ? (formatTrackPace(sp.speedMs, units) || formatTrackSpeed(sp.speedMs, units))
                  : formatTrackSpeed(sp.speedMs, units);
                return (
                  <button
                    key={sp.index}
                    type="button"
                    role="row"
                    aria-selected={isSelected}
                    onClick={() => {
                      if (isSelected) {
                        setSelectedSplitIdx(null);
                        onHighlightSegment?.(null);
                      } else {
                        setSelectedSplitIdx(sp.index);
                        onHighlightSegment?.(sp.segmentPoints);
                      }
                    }}
                    className={`grid w-full items-center gap-1.5 rounded-sm px-1.5 py-1 text-meta transition-colors @md:gap-2 ${splitGridCols} ${
                      isSelected
                        ? 'bg-warning/15 font-medium text-pn'
                        : 'text-pn hover:bg-pn/5'
                    }`}
                  >
                    <span role="cell" className="text-start font-medium">{sp.label}</span>
                    <span role="cell" className="text-end font-mono">{primaryRate}</span>
                    <span role="cell" className="text-end font-mono text-pn-muted">{formatSplitDuration(sp.cumulativeSec)}</span>
                    {showSplitEle && (
                      <span role="cell" className="text-end font-mono text-pn-muted">{eleLabel}</span>
                    )}
                    {showSplitHr && (
                      <span role="cell" className="text-end font-mono text-pn-muted">
                        {sp.avgHr !== undefined ? `${sp.avgHr}` : '-'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          {onHighlightSegment && (
            <div className="px-1.5 text-meta text-pn-muted">{t('location.splitClickHint')}</div>
          )}
        </div>
      )}

      {/* Waypoint jump chips */}
      {namedWaypoints.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {namedWaypoints.slice(0, 8).map((w, i) => (
            <RowChip
              key={`${w.lat}-${w.lng}-${i}`}
              icon={<MapPin className="shrink-0" aria-hidden="true" />}
              label={w.name ?? ''}
              onClick={() => onScrub?.([w.lat, w.lng])}
            >
              {w.name}
              {w.ele !== undefined ? ` (${formatTrackElevation(w.ele, units)})` : ''}
            </RowChip>
          ))}
        </div>
      )}
    </div>
  );
}
