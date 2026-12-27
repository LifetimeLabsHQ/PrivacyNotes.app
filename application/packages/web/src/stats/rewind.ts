import type { LedgerRow } from '../dayLedger';
import type { LocalNote } from '../db';
import { linkDomain, parseLinkBody } from '../linkBody';
import { addDays, daysApart, toLocalIso } from '../localDate';
import { milestoneProgress } from '../milestones';
import { editedAtOf, journalDateOf } from '../notesViewUtils';
import { stripToPlainText } from '../notesViewUtils/previewText';
import { deriveDisplayTitle } from '../notesViewUtils/titlesAndExcerpts';
import { weekdayOf } from '../schedule';
import { wordsOf } from '../stats';
import { stripTaskPriority } from '../taskPrioritySyntax';
import { stripTaskReminders } from '../taskReminderSyntax';
import { extractAllTasks } from '../tasks/extract';
import { previousWindow, resolveRange } from '../trackerSeries';
import { hasLoggedTrackers } from '../trackerTypes';
import { isVaultItemType } from '../vaultExpiry';
import type { RangeId } from '../wellnessTypes';
import { READ_WPM } from '../wordCountUtils';
import { PILLAR_COLORS } from './rewind/stage';
import { buildDeepestChunks, extractPlaces, extractSignatureWords, extractToolkit } from './rewind/textSignals';
import { buildWellnessSignals } from './rewind/wellnessSignals';
import type {
  ArchetypeId, CityDay, CityScene, ComebackScene, DeepestScene, LapsScene, LeaderRace, PillarKey,
  PillarSlice, PulseBar, PunchcardData, QuietWindow, RewindSceneId, RewindSource, RewindStory,
  SankeyLink, SankeyNode, SankeyScene, TaskMomentum, WeekStack,
} from './rewind/types';

export type * from './rewind/types';

const NOVEL_WORDS = 80_000, CITY_MAX_DAYS = 182, DEEPEST_MIN_WORDS = 80;
const DATE_TITLE_RE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|(?:(?:mon|tue|wed|thu|fri|sat|sun)\w*,?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*(?:\s+\d{4})?)$/i;
const PILLAR_MAP: Partial<Record<LocalNote['type'], PillarKey>> = {
  note: 'notes', task: 'tasks', taskItem: 'tasks', link: 'bookmarks', journal: 'journal',
  file: 'files', drawing: 'visuals', canvas: 'visuals', doodle: 'visuals', event: 'calendar', contact: 'contacts',
};
const FLOW_COLORS = ['#7cf3c2', '#ffd02e', '#f08a5d', '#93c5fd', '#c4b5fd'];

const pillarOf = (type: LocalNote['type']): PillarKey | null => PILLAR_MAP[type] ?? (isVaultItemType(type) ? 'vault' : null);
const itemDay = (n: LocalNote) => (n.type === 'journal' ? journalDateOf(n) : null) ?? toLocalIso(new Date(n.createdAt));
const dayScore = (items: number, w: number, active: number) => items * 2 + (w > 0 ? Math.min(10, Math.ceil(w / 160)) : 0) + active;
const hasContent = (n: LocalNote, p: PillarKey, tv: boolean) =>
  p === 'notes' || (p === 'tasks' && n.type === 'task') ? Boolean(n.body.trim() || n.title.trim())
  : p === 'journal' ? Boolean(n.body.trim() || n.title.trim() || (tv && n.trackers && hasLoggedTrackers(n.trackers))) : true;
const isDateTitledJournal = (n: LocalNote) =>
  n.type === 'journal' && (!(n.title ?? '').trim() || (n.title ?? '').trim() === journalDateOf(n) || DATE_TITLE_RE.test((n.title ?? '').trim()));

function findQuietWindow(hours: number[], totalEdits: number): QuietWindow | undefined {
  if (totalEdits < 6) return undefined;
  const quiet = hours.map((h) => h <= Math.floor((totalEdits / 24) * 0.25));
  const startBusy = quiet.findIndex((q) => !q);
  if (startBusy < 0) return undefined;
  let bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
  for (let step = 0; step < 24; step++) {
    const h = (startBusy + step) % 24;
    if (quiet[h]) { if (!curLen) curStart = h; if (++curLen > bestLen) { bestLen = curLen; bestStart = curStart; } }
    else curLen = 0;
  }
  if (bestLen < 3 || bestStart < 0) return undefined;
  let fromHour = bestStart, spanHours = Math.min(8, bestLen);
  if (bestLen > 8) {
    let minSum = Infinity, bestBias = Infinity;
    for (let o = 0; o <= bestLen - 8; o++) {
      const s = (bestStart + o) % 24;
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += hours[(s + k) % 24]!;
      const mid = (s + 4) % 24, bias = Math.min(Math.abs(mid - 4), 24 - Math.abs(mid - 4));
      if (sum < minSum || (sum === minSum && bias < bestBias)) { minSum = sum; bestBias = bias; fromHour = s; }
    }
  }
  return { fromHour, toHour: (fromHour + spanHours) % 24, spanHours };
}

function bucketPillars(dayPillars: Map<string, Map<PillarKey, number>>, from: string, span: number, bucket: number) {
  const slots = Array.from({ length: Math.ceil(span / bucket) }, () => new Map<PillarKey, number>());
  for (const [day, map] of dayPillars) {
    const target = slots[Math.floor(daysApart(day, from) / bucket)];
    if (target) for (const [k, v] of map) target.set(k, (target.get(k) ?? 0) + v);
  }
  return slots;
}

function buildWeeks(from: string, span: number, dayPillars: Map<string, Map<PillarKey, number>>): WeekStack[] {
  const bucket = Math.max(7, Math.ceil(span / 12));
  return bucketPillars(dayPillars, from, span, bucket).map((b, i) => {
    const slices = [...b.entries()].filter(([, c]) => c > 0).sort((a, b2) => b2[1] - a[1]).map(([key, count]) => ({ key, count }));
    return { from: addDays(from, i * bucket), to: addDays(from, Math.min(span - 1, (i + 1) * bucket - 1)), total: slices.reduce((s, x) => s + x.count, 0), slices };
  }).filter((w) => w.total > 0);
}

function buildRace(from: string, span: number, mix: PillarSlice[], active: number, dayPillars: Map<string, Map<PillarKey, number>>): LeaderRace | undefined {
  if (mix.length < 2 || active < 3) return undefined;
  const pillars = mix.slice(0, 4).map((m) => m.key);
  const dailyWinner: (PillarKey | null)[] = [], winMap = new Map<PillarKey, number>();
  let switches = 0, last: PillarKey | null = null;
  for (const counts of bucketPillars(dayPillars, from, span, Math.max(1, Math.ceil(span / 45)))) {
    let best: PillarKey | null = null, bestC = 0;
    for (const k of pillars) { const c = counts.get(k) ?? 0; if (c > bestC) { bestC = c; best = k; } }
    dailyWinner.push(best);
    if (best) { winMap.set(best, (winMap.get(best) ?? 0) + 1); if (last && last !== best) switches++; last = best; }
  }
  const wins = [...winMap.entries()].sort((a, b) => b[1] - a[1] || pillars.indexOf(a[0]) - pillars.indexOf(b[0])).map(([key, count]) => ({ key, count }));
  return wins.length ? { pillars, dailyWinner, wins, topPillar: wins[0]!.key, topWins: wins[0]!.count, switches } : undefined;
}

function buildFlow(
  tagMap: Map<string, { count: number; pillars: Map<PillarKey, number>; sampleId: string }>,
  priorTagMap: Map<string, number>,
  domainMap: Map<string, { count: number; sampleId: string }>,
  hasPrior: boolean,
): SankeyScene | undefined {
  let breakoutTag: { tag: string; now: number; before: number } | undefined;
  if (hasPrior) {
    let bestGain = 0;
    for (const [tag, rec] of tagMap) {
      const before = priorTagMap.get(tag) ?? 0;
      if (rec.count >= 2 && rec.count - before > bestGain) { bestGain = rec.count - before; breakoutTag = { tag, now: rec.count, before }; }
    }
  }
  const cross = [...tagMap.entries()].filter(([, r]) => r.pillars.size >= 2)
    .sort((a, b) => b[1].pillars.size - a[1].pillars.size || b[1].count - a[1].count || a[0].localeCompare(b[0]));
  if (cross.length >= 2 || cross.some(([, r]) => r.count >= 3)) {
    const extras = [...tagMap.entries()].filter(([, r]) => r.pillars.size < 2 && r.count >= 2).sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
    const top = [...cross, ...extras].slice(0, 4), rTotals = new Map<PillarKey, number>();
    for (const [, r] of top) for (const [p, c] of r.pillars) rTotals.set(p, (rTotals.get(p) ?? 0) + c);
    const rOrder = [...rTotals.entries()].sort((a, b) => b[1] - a[1]), rIdx = new Map(rOrder.map(([p], i) => [p, i])), links: SankeyLink[] = [];
    top.forEach(([, r], from) => { for (const [p, value] of r.pillars) { const to = rIdx.get(p); if (to !== undefined && value > 0) links.push({ from, to, value }); } });
    return {
      kind: 'tags', links, headlineLabel: `#${top[0]![0]}`, headlineCount: top[0]![1].count, sampleId: top[0]![1].sampleId,
      left: top.map(([t, r], i): SankeyNode => ({ id: t, label: `#${t}`, total: r.count, color: FLOW_COLORS[i % FLOW_COLORS.length]! })),
      right: rOrder.map(([p, total]): SankeyNode => ({ id: p, label: p, total, color: PILLAR_COLORS[p], pillar: p })),
      ...(breakoutTag ? { breakoutTag } : {}),
    };
  }
  const domains = [...domainMap.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).slice(0, 4);
  if (!domains.length || domains[0]![1].count < 2) return undefined;
  return {
    kind: 'domains', headlineLabel: domains[0]![0], headlineCount: domains[0]![1].count, sampleId: domains[0]![1].sampleId,
    left: domains.map(([d, info], i): SankeyNode => ({ id: d, label: d, total: info.count, color: FLOW_COLORS[i % FLOW_COLORS.length]! })),
    right: [{ id: 'bookmarks', label: 'bookmarks', total: domains.reduce((s, [, x]) => s + x.count, 0), color: PILLAR_COLORS.bookmarks, pillar: 'bookmarks' }],
    links: domains.map(([, info], i) => ({ from: i, to: 0, value: info.count })),
    ...(breakoutTag ? { breakoutTag } : {}),
  };
}

function buildLaps(medLaps: LapsScene | undefined, longest: number, streakStart: string, minutes: number, words: number, ledgerWordsByDay: Map<string, number>, today: string): LapsScene | undefined {
  if (medLaps) return medLaps;
  if (longest >= 4) {
    const totalLaps = Math.max(0.1, Math.round((longest / 7) * 10) / 10);
    return { kind: 'streak', totalLaps, headlineCount: longest, centerPrimary: String(longest), centerSub: `${totalLaps}×`, segments: Array.from({ length: longest }, (_, i) => { const day = addDays(streakStart, i); return { id: day, label: String(i + 1), laps: 1 / 7, day }; }) };
  }
  if (minutes < 20) return undefined;
  const totalLaps = Math.max(0.1, Math.round((minutes / 60) * 10) / 10), days = [...ledgerWordsByDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const step = Math.max(1, Math.ceil(days.length / 48)), segments: LapsScene['segments'] = [];
  for (let i = 0; i < days.length; i += step) { const c = days.slice(i, i + step), w = c.reduce((s, [, x]) => s + x, 0); segments.push({ id: c[0]![0], label: String(w), laps: Math.max(0.02, w / READ_WPM / 60), day: c[0]![0] }); }
  if (!segments.length) segments.push({ id: today, label: String(words), laps: minutes / 60, day: today });
  return { kind: 'reading', totalLaps, headlineCount: minutes, centerPrimary: minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` : String(minutes), centerSub: `${totalLaps}×`, segments };
}

function buildCity(from: string, today: string, span: number, activeSet: Set<string>, itemsByDay: Map<string, number>, ledgerWordsByDay: Map<string, number>): CityScene | undefined {
  if (!activeSet.size) return undefined;
  const cityFrom = span > CITY_MAX_DAYS ? addDays(today, -(CITY_MAX_DAYS - 1)) : from;
  const days: CityDay[] = [];
  let record: CityDay | undefined;
  for (let i = 0, n = daysApart(today, cityFrom) + 1; i < n; i++) {
    const day = addDays(cityFrom, i), items = itemsByDay.get(day) ?? 0, w = ledgerWordsByDay.get(day) ?? 0;
    const cell: CityDay = { day, items, words: w, score: dayScore(items, w, activeSet.has(day) ? 1 : 0) };
    days.push(cell);
    if (cell.score > 0 && (!record || cell.score > record.score || (cell.score === record.score && (w > record.words || (w === record.words && items >= record.items))))) record = cell;
  }
  return record ? { days, recordDay: record.day, recordItems: record.items, recordWords: record.words } : undefined;
}

function pickArchetype(s: { mix: PillarSlice[]; totalItems: number; tasksDone: number; tasksTotal: number; connections: number; journalDays: number; peak: number; peakEdits: number; words: number; textNotes: number; active: number }): ArchetypeId {
  const top = s.mix[0]?.key;
  if (s.mix.length >= 4 && s.totalItems >= 12) return 'polymath';
  if (s.tasksDone >= 5 && s.tasksDone / Math.max(1, s.tasksTotal) >= 0.6) return 'finisher';
  if (s.connections >= 4) return 'connector';
  if (top === 'bookmarks' || top === 'files' || top === 'vault') return 'collector';
  if (top === 'journal' || s.journalDays >= 5) return 'chronicler';
  if (s.peakEdits >= 5 && (s.peak >= 21 || s.peak < 4)) return 'nightOwl';
  if (s.peakEdits >= 5 && s.peak >= 5 && s.peak <= 8) return 'earlyBird';
  if (s.textNotes > 0 && s.words / s.textNotes >= 350) return 'deepDiver';
  if (s.active >= 1 && ((s.totalItems >= 6 && s.totalItems / s.active >= 3.5) || (s.words >= 800 && s.words / s.active >= 400))) return 'sprinter';
  return 'builder';
}

export function buildRewind(source: RewindSource, ledger: LedgerRow[], range: RangeId, today: string): RewindStory {
  const { notes, isNoteLocked, linkIndex, writingDays = [] } = source;
  const trackersVisible = source.trackersVisible !== false;
  const isGated = (n: LocalNote) => n.deleted === 1 || n.trashed === 1 || n.archived === 1 || n.pinProtected === 1 || isNoteLocked(n);
  const visible = new Map<string, { note: LocalNote; pillar: PillarKey; day: string; isVault: boolean }>(), nonVaultNotes: LocalNote[] = [];
  let first = today;
  for (const note of notes) {
    if (isGated(note)) continue;
    const pillar = pillarOf(note.type);
    if (!pillar || !hasContent(note, pillar, trackersVisible)) continue;
    const day = itemDay(note);
    if (!(day <= today)) continue;
    const isVault = pillar === 'vault';
    visible.set(note.id, { note, pillar, day, isVault });
    if (!isVault) nonVaultNotes.push(note);
    if (day < first) first = day;
  }
  for (const d of writingDays) if (d <= today && d < first) first = d;
  for (const r of ledger) if (!r.estimated && r.date <= today && r.date < first) first = r.date;
  const window = resolveRange(range, first, today), { from } = window, prior = range === 'all' ? null : previousWindow(window), span = daysApart(today, from) + 1;
  // Device ledger: positive daily net words, hourly edits, and 7x24 punchcard (never estimates).
  const hours = Array<number>(24).fill(0), weekdayTotals = Array<number>(7).fill(0), punchGrid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const ledgerWordsByDay = new Map<string, number>();
  let words = 0, totalEdits = 0, bestDay: LedgerRow | undefined;
  for (const r of ledger) {
    if (r.estimated || r.date < from || r.date > today) continue;
    const added = Math.max(0, r.words); words += added;
    if (added > 0) ledgerWordsByDay.set(r.date, (ledgerWordsByDay.get(r.date) ?? 0) + added);
    if (r.words > (bestDay?.words ?? 0)) bestDay = r;
    const wd = (weekdayOf(r.date) + 6) % 7;
    for (let h = 0; h < 24; h++) { const n = r.hours[h] ?? 0; hours[h] = hours[h]! + n; punchGrid[wd]![h] = punchGrid[wd]![h]! + n; weekdayTotals[wd] = weekdayTotals[wd]! + n; totalEdits += n; }
  }
  const peak = hours.indexOf(Math.max(...hours)), recordedWords = words > 0;

  const pillarCounts = new Map<PillarKey, number>(), itemsByDay = new Map<string, number>(), createdDays = new Set<string>();
  const dayPillars = new Map<string, Map<PillarKey, number>>(), inRangeNonVault: LocalNote[] = [], inRangeLocated: { note: LocalNote; day: string }[] = [];
  const domainMap = new Map<string, { count: number; sampleId: string }>(), priorTagMap = new Map<string, number>();
  const tagMap = new Map<string, { count: number; pillars: Map<PillarKey, number>; sampleId: string }>();
  const nodeMap = new Map<string, number>(), edges: [number, number][] = [];
  const nodeId = (id: string) => (nodeMap.has(id) ? nodeMap.get(id)! : (nodeMap.set(id, nodeMap.size), nodeMap.size - 1));
  const mkCb = (note: LocalNote, day: string, daysGap: number, extra?: Partial<ComebackScene>): ComebackScene =>
    ({ id: note.id, title: deriveDisplayTitle(note), day, daysGap, links: 0, sources: [], revivedEdit: false, starredGem: false, ...extra });
  let totalItems = 0, previousItems = 0, noteCount = 0, textNotes = 0, snapshotWords = 0, connections = 0;
  let deepestNote: { note: LocalNote; words: number } | undefined;
  let linkedCb: ComebackScene | undefined, editedCb: ComebackScene | undefined, starredCb: ComebackScene | undefined, earliestCb: ComebackScene | undefined;

  for (const [id, { note, pillar, day, isVault }] of visible) {
    if (day >= from) {
      totalItems++; createdDays.add(day); itemsByDay.set(day, (itemsByDay.get(day) ?? 0) + 1);
      weekdayTotals[(weekdayOf(day) + 6) % 7] = weekdayTotals[(weekdayOf(day) + 6) % 7]! + 1;
      pillarCounts.set(pillar, (pillarCounts.get(pillar) ?? 0) + 1);
      let dm = dayPillars.get(day); if (!dm) { dm = new Map(); dayPillars.set(day, dm); }
      dm.set(pillar, (dm.get(pillar) ?? 0) + 1);
      if (pillar === 'notes') noteCount++;
      if (!isVault) {
        inRangeNonVault.push(note); inRangeLocated.push({ note, day });
        if (pillar === 'notes' || pillar === 'journal') {
          const size = wordsOf(note); snapshotWords += size; if (size > 0) textNotes++;
          if (size >= DEEPEST_MIN_WORDS && size > (deepestNote?.words ?? 0)) deepestNote = { note, words: size };
        }
        if (pillar === 'bookmarks') {
          const dom = linkDomain(parseLinkBody(note.body).url);
          if (dom) { const cur = domainMap.get(dom); domainMap.set(dom, { count: (cur?.count ?? 0) + 1, sampleId: cur?.sampleId ?? id }); }
        }
        for (const raw of note.tags ?? []) {
          const tag = raw.trim().toLowerCase(); if (!tag) continue;
          let rec = tagMap.get(tag); if (!rec) { rec = { count: 0, pillars: new Map(), sampleId: id }; tagMap.set(tag, rec); }
          rec.count++; rec.pillars.set(pillar, (rec.pillars.get(pillar) ?? 0) + 1);
        }
        if (pillar === 'notes' && daysApart(today, day) >= 3 && (!earliestCb || day < earliestCb.day)) earliestCb = mkCb(note, day, daysApart(today, day));
      }
    } else if (prior && day >= prior.from) {
      previousItems++;
      if (!isVault) for (const raw of note.tags ?? []) { const tag = raw.trim().toLowerCase(); if (tag) priorTagMap.set(tag, (priorTagMap.get(tag) ?? 0) + 1); }
    }
    if (!isVault) {
      const cbOk = !isDateTitledJournal(note) && daysApart(today, day) >= 3, editDay = toLocalIso(new Date(editedAtOf(note)));
      if (cbOk && day < from && (pillar === 'notes' || pillar === 'journal') && editDay >= from && editDay <= today) {
        const gap = daysApart(editDay, day);
        if (gap >= 14 && (!editedCb || gap > editedCb.daysGap)) editedCb = mkCb(note, day, gap, { revivedEdit: true });
      }
      if (cbOk && note.starred === 1 && (pillar === 'notes' || pillar === 'journal') && editDay <= today) {
        const gap = daysApart(today, editDay);
        if (gap > 30 && daysApart(today, day) > 30 && (!starredCb || gap > starredCb.daysGap)) starredCb = mkCb(note, day, gap, { starredGem: true });
      }
      const incoming = linkIndex.incoming.get(id);
      if (incoming) {
        const srcs: { id: string; title: string }[] = [];
        for (const srcId of new Set(incoming)) {
          const src = srcId === id ? undefined : visible.get(srcId);
          if (!src || src.isVault || src.day < from) continue;
          connections++; if (edges.length < 24) edges.push([nodeId(id), nodeId(srcId)]);
          if (cbOk && src.day > day && (range === 'all' || day < from)) srcs.push({ id: srcId, title: deriveDisplayTitle(src.note) });
        }
        if (srcs.length > (linkedCb?.links ?? 0)) linkedCb = mkCb(note, day, daysApart(today, day), { links: srcs.length, sources: srcs.slice(0, 4) });
      }
    }
  }
  if (!recordedWords) words = snapshotWords;
  const minutes = Math.max(1, Math.round(words / READ_WPM));

  let tasksDone = 0, tasksTotal = 0, oldestOpen: TaskMomentum['oldestOpen'];
  const openTasks: { id: string; title: string }[] = [];
  for (const task of extractAllTasks(nonVaultNotes)) {
    const ownerDay = visible.get(task.noteId)?.day, doneDay = task.done?.day;
    if (task.checked && (doneDay ? doneDay >= from && doneDay <= today : Boolean(ownerDay && ownerDay >= from))) {
      tasksDone++; tasksTotal++;
      if (doneDay && doneDay >= from && doneDay <= today) {
        createdDays.add(doneDay); itemsByDay.set(doneDay, (itemsByDay.get(doneDay) ?? 0) + 1);
        weekdayTotals[(weekdayOf(doneDay) + 6) % 7] = weekdayTotals[(weekdayOf(doneDay) + 6) % 7]! + 1;
      }
    } else if (!task.checked) {
      const clean = stripToPlainText(stripTaskPriority(stripTaskReminders(task.text))).trim();
      if (ownerDay && ownerDay >= from) { tasksTotal++; if (openTasks.length < 3 && clean) openTasks.push({ id: task.noteId, title: clean }); }
      if (clean && ownerDay && ownerDay <= today) {
        const w = daysApart(today, ownerDay);
        if (w >= 3 && (!oldestOpen || w > oldestOpen.daysWaiting)) oldestOpen = { id: task.noteId, title: clean, daysWaiting: w };
      }
    }
  }
  const tasks: TaskMomentum | undefined = tasksTotal >= 2
    ? { done: tasksDone, total: tasksTotal, pct: Math.round((tasksDone / tasksTotal) * 100), open: openTasks, ...(oldestOpen ? { oldestOpen } : {}) } : undefined;
  const { mood, medLaps } = buildWellnessSignals(source, from, today, range), signatureWords = extractSignatureWords(inRangeNonVault);
  const { slices: toolkit, total: toolkitTotal } = extractToolkit(inRangeNonVault), places = extractPlaces(inRangeLocated);
  const mix: PillarSlice[] = [...pillarCounts.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count }));
  const written = new Set(writingDays.filter((d) => d >= from && d <= today));
  const activeSet = new Set<string>([...written, ...createdDays, ...ledgerWordsByDay.keys()]);
  let run = 0, longest = 0, prevDay: string | undefined, streakEnd = '';
  for (const day of [...activeSet].sort()) { run = prevDay && addDays(prevDay, 1) === day ? run + 1 : 1; prevDay = day; if (run > longest) { longest = run; streakEnd = day; } }
  const streakStart = longest ? addDays(streakEnd, 1 - longest) : '', pulseBucket = Math.max(1, Math.ceil(span / 32));
  const pulse: PulseBar[] = Array.from({ length: Math.ceil(span / pulseBucket) }, (_, i) => ({
    from: addDays(from, i * pulseBucket), to: addDays(from, Math.min(span - 1, (i + 1) * pulseBucket - 1)), items: 0, words: 0, activeDays: 0, score: 0,
  }));
  for (const day of activeSet) { const t = pulse[Math.floor(daysApart(day, from) / pulseBucket)]; if (t) { t.activeDays++; t.items += itemsByDay.get(day) ?? 0; t.words += ledgerWordsByDay.get(day) ?? 0; } }
  let peakPulse = -1, bestScore = 0;
  pulse.forEach((t, i) => { t.score = dayScore(t.items, t.words, t.activeDays); if (t.score > bestScore || (t.score === bestScore && bestScore > 0 && t.words >= (pulse[peakPulse]?.words ?? 0))) { bestScore = t.score; peakPulse = i; } });

  const weeks = buildWeeks(from, span, dayPillars), race = buildRace(from, span, mix, activeSet.size, dayPillars);
  const flow = buildFlow(tagMap, priorTagMap, domainMap, prior !== null), laps = buildLaps(medLaps, longest, streakStart, minutes, words, ledgerWordsByDay, today);
  const comeback = linkedCb ?? editedCb ?? starredCb ?? earliestCb, city = buildCity(from, today, span, activeSet, itemsByDay, ledgerWordsByDay);
  const deepest: DeepestScene | undefined = deepestNote
    ? { id: deepestNote.note.id, title: deriveDisplayTitle(deepestNote.note), words: deepestNote.words, minutes: Math.max(1, Math.round(deepestNote.words / READ_WPM)), chunks: buildDeepestChunks(deepestNote.note, deepestNote.words) }
    : undefined;
  const quietWindow = findQuietWindow(hours, totalEdits), novels = words / NOVEL_WORDS;
  const punch: PunchcardData = {
    grid: punchGrid, maxCell: Math.max(0, ...punchGrid.flat()), weekdayTotals,
    bestWeekday: weekdayTotals.indexOf(Math.max(...weekdayTotals)), quietWeekday: weekdayTotals.indexOf(Math.min(...weekdayTotals)), bestHour: peak,
  };
  const milestonesReached = source.notesCreated !== undefined
    ? milestoneProgress({ currentStreak: longest, totalWords: words }, source.notesCreated, source.firstSeenAt, Date.parse(`${today}T12:00:00`)).reduce((s, r) => s + r.reached.length, 0) : 0;
  const archetype = pickArchetype({ mix, totalItems, tasksDone, tasksTotal, connections, journalDays: mood?.loggedDays ?? 0, peak, peakEdits: hours[peak] ?? 0, words, textNotes, active: activeSet.size });
  const content = ([
    ['pulse', totalItems > 0 || activeSet.size > 0], ['shift', weeks.length >= 2 && mix.length >= 2 && weeks.filter((w) => w.total > 0).length >= 2],
    ['race', Boolean(race)], ['book', words > 0], ['words', signatureWords.length > 0], ['snake', Boolean(deepest)],
    ['toolkit', toolkit.length >= 2 && toolkitTotal >= 4], ['rhythm', (hours[peak] ?? 0) > 0], ['tasks', Boolean(tasks)],
    ['laps', Boolean(laps)], ['places', Boolean(places)], ['mood', Boolean(mood)], ['flow', Boolean(flow)],
    ['comeback', Boolean(comeback)], ['city', Boolean(city)],
  ] as [RewindSceneId, boolean][]).filter(([, ok]) => ok).map(([id]) => id);
  const scenes: RewindSceneId[] = content.length > 0 ? ['cover', ...content, 'poster'] : ['cover', 'empty'];

  return {
    from, today, span, scenes, totalItems, previousItems, mix, words, recordedWords, minutes, novels, milestonesReached,
    bestDay, noteCount, textNotes, active: activeSet.size, written: written.size > 0, longest, streakStart, streakEnd,
    pulse, pulseBucket, peakPulse, weeks, race, signatureWords, toolkit, toolkitTotal, hours, peak, totalEdits,
    quietWindow, punch, tasks, laps, places, mood, flow, connections, edges, comeback, deepest, city, archetype,
  };
}
