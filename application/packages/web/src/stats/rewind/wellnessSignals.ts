import type { LocalNote } from '../../db';
import { adherenceOn, logMedicationId } from '../../medicationDoses';
import { weekdayOf } from '../../schedule';
import { compareAll } from '../../trackerCompare';
import { buildRegistry, visibleInUi } from '../../trackerRegistry';
import { buildSeries, previousWindow } from '../../trackerSeries';
import { extractEntries, type JournalEntry } from '../../trackerStats';
import type { RangeId, TrackerDescriptor } from '../../wellnessTypes';
import { spreadOf } from '../statsParts';
import type { LapsScene, LapSegment, MoodLifter, MoodScene, RewindSource, TrackerShift } from './types';

const LIFTER_MIN_DELTA = 0.4;
const SHIFT_MIN_DAYS = 3;
const SHIFT_MIN_SHARE = 0.05;
const SHIFT_MAX = 3;
const MED_MIN_LOGGED_DOSES = 5;
const round1 = (n: number) => Math.round(n * 10) / 10;

function numericAvg(points: { value?: unknown }[]): number | null {
  let sum = 0, n = 0;
  for (const p of points) {
    if (typeof p.value === 'number') { sum += p.value; n++; }
  }
  return n >= SHIFT_MIN_DAYS ? sum / n : null;
}

function pickBestLifter(
  entries: JournalEntry[],
  registry: TrackerDescriptor[],
  moodDesc: TrackerDescriptor,
  range: { from: string; to: string },
): MoodLifter | undefined {
  const byId = new Map(registry.map((d) => [d.id, d]));
  const rows = [
    ...compareAll(entries, registry, moodDesc, range, 0),
    ...compareAll(entries, registry, moodDesc, range, 1),
  ].filter((r) => {
    const d = byId.get(r.trackerId);
    return r.delta !== null && Math.abs(r.delta) >= LIFTER_MIN_DELTA && r.trackerId !== 'emotions' && Boolean(d && visibleInUi(d));
  });
  if (!rows.length) return undefined;
  rows.sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!) || a.lag - b.lag);
  const best = rows[0]!;
  return {
    trackerId: best.trackerId,
    ...(best.tag !== undefined ? { tag: best.tag } : {}),
    delta: round1(best.delta!),
    lag: best.lag,
    withN: best.a.n,
    withoutN: best.b.n,
  };
}

function computeShifts(
  allEntries: JournalEntry[],
  registry: TrackerDescriptor[],
  from: string,
  today: string,
  range: RangeId,
): TrackerShift[] {
  if (range === 'all') return [];
  const prev = previousWindow({ from, to: today });
  const out: TrackerShift[] = [];
  for (const d of registry) {
    if ((d.kind !== 'scale' && d.kind !== 'measure') || d.id === 'mood' || !visibleInUi(d)) continue;
    const nowSeries = buildSeries(allEntries, d, { from, to: today });
    const prevSeries = buildSeries(allEntries, d, prev);
    const now = numericAvg(nowSeries.points);
    const before = numericAvg(prevSeries.points);
    if (now === null || before === null) continue;
    const delta = now - before;
    const share = Math.abs(delta) / spreadOf(d, { from: prev.from, to: today, points: [...prevSeries.points, ...nowSeries.points] });
    if (share >= SHIFT_MIN_SHARE) out.push({ trackerId: d.id, delta: round1(delta), share: Math.round(share * 1000) / 1000 });
  }
  return out.sort((a, b) => b.share - a.share || Math.abs(b.delta) - Math.abs(a.delta)).slice(0, SHIFT_MAX);
}

function buildMedicationLaps(
  source: RewindSource,
  allEntries: JournalEntry[],
  inRange: JournalEntry[],
  today: string,
): LapsScene | undefined {
  const medications = source.medications;
  if (!medications?.length || !inRange.length) return undefined;
  const firstLogged = new Map<string, string>();
  for (const e of allEntries) {
    for (const log of e.data.medications ?? []) {
      const medId = logMedicationId(log.medicationId);
      if (!firstLogged.has(medId)) firstLogged.set(medId, e.date);
    }
  }
  if (!firstLogged.size) return undefined;

  let loggedDoses = 0, totalExpected = 0, totalTaken = 0;
  const now = new Date(`${today}T23:59:59`);
  const segments: LapSegment[] = [];
  for (const e of inRange) {
    loggedDoses += e.data.medications?.length ?? 0;
    let dayExpected = 0, dayTaken = 0;
    for (const med of medications) {
      const first = firstLogged.get(med.id);
      if (!first || e.date < (med.startedAt > first ? med.startedAt : first)) continue;
      const day = adherenceOn(med, e.data.medications, e.date, now);
      dayExpected += day.expected;
      dayTaken += day.taken;
    }
    if (dayExpected > 0) {
      totalExpected += dayExpected;
      totalTaken += dayTaken;
      segments.push({ id: e.date, label: `${dayTaken}/${dayExpected}`, laps: Math.max(0.04, (dayTaken / dayExpected) / 7), day: e.date });
    }
  }
  if (loggedDoses < MED_MIN_LOGGED_DOSES || !totalExpected || !segments.length) return undefined;
  const pct = Math.round((totalTaken / totalExpected) * 100);
  const totalLaps = Math.max(0.1, round1(segments.reduce((s, seg) => s + seg.laps, 0)));
  return { kind: 'meds', totalLaps, headlineCount: pct, centerPrimary: `${pct}%`, centerSub: `${totalTaken}/${totalExpected}`, segments };
}

/**
 * Local wellness analytics for Rewind (mood curve, weekday high/low, mood lifter,
 * tracker shifts, and medication adherence laps). Weekday indices follow JS
 * `Date.getDay()` (`0 = Sun .. 6 = Sat`) to match `weekdayDate`.
 */
export function buildWellnessSignals(
  source: RewindSource,
  from: string,
  today: string,
  range: RangeId,
): { mood?: MoodScene; medLaps?: LapsScene } {
  if (source.trackersVisible === false) return {};
  const isGated = (n: LocalNote) =>
    n.deleted === 1 || n.trashed === 1 || n.archived === 1 || n.pinProtected === 1 || source.isNoteLocked(n);

  const allEntries = extractEntries(source.notes, isGated, true).filter((e) => e.date <= today);
  const inRange = allEntries.filter((e) => e.date >= from);
  const medLaps = buildMedicationLaps(source, allEntries, inRange, today);

  const points: { date: string; mood: number }[] = [];
  const sleepVals: number[] = [];
  const emotionCounts = new Map<string, number>();
  // Weekday buckets indexed 0=Sun..6=Sat matching Date.getDay() and weekdayDate.
  const wdSum = Array<number>(7).fill(0);
  const wdCount = Array<number>(7).fill(0);
  for (const entry of inRange) {
    if (typeof entry.data.mood === 'number') {
      points.push({ date: entry.date, mood: entry.data.mood });
      const wd = weekdayOf(entry.date);
      wdSum[wd] = wdSum[wd]! + entry.data.mood;
      wdCount[wd] = wdCount[wd]! + 1;
    }
    if (typeof entry.data.sleep?.hours === 'number') sleepVals.push(entry.data.sleep.hours);
    for (const emo of entry.data.emotions ?? []) emotionCounts.set(emo, (emotionCounts.get(emo) ?? 0) + 1);
  }

  const topEmotions = [...emotionCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([key, count]) => ({ key, count }));
  if (points.length < 2 && topEmotions.length < 2) return medLaps ? { medLaps } : {};

  let bestWeekday: { day: number; avg: number } | undefined;
  let worstWeekday: { day: number; avg: number } | undefined;
  if (wdCount.filter((c) => c > 0).length >= 2) {
    let best: { day: number; avg: number } | undefined;
    let worst: { day: number; avg: number } | undefined;
    for (let d = 0; d < 7; d++) {
      if (!wdCount[d]) continue;
      const avg = round1(wdSum[d]! / wdCount[d]!);
      if (!best || avg > best.avg) best = { day: d, avg };
      if (!worst || avg < worst.avg) worst = { day: d, avg };
    }
    if (best && worst && best.day !== worst.day) { bestWeekday = best; worstWeekday = worst; }
  }

  let lifter: MoodLifter | undefined;
  let shifts: TrackerShift[] = [];
  if (source.trackerSettings) {
    const registry = buildRegistry(source.trackerSettings, source.medications ?? [], allEntries, source.factors ?? []);
    const moodDesc = registry.find((d) => d.id === 'mood');
    if (source.isPro !== false && moodDesc) lifter = pickBestLifter(inRange, registry, moodDesc, { from, to: today });
    shifts = computeShifts(allEntries, registry, from, today, range);
  }

  const mood: MoodScene = {
    points,
    avgMood: points.length ? round1(points.reduce((s, p) => s + p.mood, 0) / points.length) : null,
    avgSleepHours: sleepVals.length ? round1(sleepVals.reduce((s, v) => s + v, 0) / sleepVals.length) : null,
    topEmotions,
    loggedDays: inRange.length,
    ...(bestWeekday ? { bestWeekday } : {}),
    ...(worstWeekday ? { worstWeekday } : {}),
    ...(lifter ? { lifter } : {}),
    shifts,
  };
  return medLaps ? { mood, medLaps } : { mood };
}
