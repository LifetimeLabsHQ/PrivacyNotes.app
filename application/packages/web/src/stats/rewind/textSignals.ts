import type { LocalNote } from '../../db';
import { DOODLE_FENCE, withoutDoodleData } from '../../doodle/doodleFence';
import { nextFence, type Fence } from '../../markdownFence';
import { formatCoordinates, MAP_FENCE, readLocation } from '../../noteLocation';
import { fileCount, pictureCount, stripToPlainText } from '../../notesViewUtils/previewText';
import { CLIP_SOURCE_KEY } from '../../schedule';
import { isDelimiterRow, isTableMarker } from '../../tableDelimiterRow';
import { matchTask, outsideFences } from '../../tasks/taskLines';
import { isVaultItemType } from '../../vaultExpiry';
import { countPlainWords, stripMarkdown } from '../../wordCountUtils';
import type { PlacePoint, PlacesScene, SignatureWord, ToolkitKind, ToolkitSlice } from './types';

// Common English and major European function words excluded from signature words.
const STOPWORDS = new Set(
  ('the and for that this with from have has had are was were been being will would shall should could might must can not ' +
  'but all any both each few more most other some such only own same than too very just also into onto over under above ' +
  'below about after before between through during without within around again further then once here there when where why ' +
  'how what which who whom whose while because since until though although however instead rather quite pretty really still ' +
  'even well back down out off now way new old see get got getting going went make made take took come came give gave keep ' +
  'kept know think want need use used using try tried put set let say said says did does doing done you your yours they ' +
  'them their theirs she her hers him his its our ours myself yourself one two three four five six seven eight nine ten ' +
  'first second last next good great little much many like time day days today tomorrow yesterday week month year thing ' +
  'things something anything nothing everything someone everyone people always never often already almost maybe actually ' +
  "don didn doesn isn aren wasn weren won wouldn couldn shouldn haven hasn hadn can't don't won't it's that's there's " +
  "you're we're they're i'm http https www com org net html todo note notes untitled true false null undefined " +
  'der die das und ein eine einen einem einer mit von auf fur für ist sind war nicht auch noch aber oder wie bei aus nach ' +
  'uber über les des une pour dans par sur avec plus pas mais qui que est sont etre être avoir tout cette los las una unos ' +
  'unas por para con sin del pero como mas más muy son fue ser esta está este esto che per non della sono piu più anche ' +
  'van een het voor met niet zijn maar ook aan uit com nao não uma dos das pelo pela').split(' '),
);

const URL_RE = /(?:https?:\/\/|www\.|mailto:|pn:)\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const DATE_ONLY_RE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/;
const WORD_RE = /[\p{L}]+(?:['’][\p{L}]+)*/gu;
const MEDIA_FALLBACK_RE = /!\[[^\]]*\]\(pn:|\[[^\]]*\]\(pn:file\//;
const EARTH_KM = 6371;
const MIN_CHUNKS = 24;
const MAX_CHUNKS = 120;

function extractProseText(note: LocalNote): string {
  const parts: string[] = [];
  const title = (note.title ?? '').trim();
  if (title && !DATE_ONLY_RE.test(title)) parts.push(title);
  const lines = withoutDoodleData(note.body ?? '').split(/\r?\n/);
  const prose = outsideFences(lines);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (!prose[i] || !raw.trim() || isDelimiterRow(raw) || isTableMarker(raw)) continue;
    const clean = stripToPlainText(raw.replace(INLINE_CODE_RE, ' '));
    if (clean) parts.push(clean);
  }
  return parts.join(' ').replace(URL_RE, ' ');
}

export function extractSignatureWords(notes: LocalNote[]): SignatureWord[] {
  const eligible = notes.filter((n) => (n.type === 'note' || n.type === 'journal') && !isVaultItemType(n.type));
  if (!eligible.length) return [];
  const counts = new Map<string, { count: number; notes: number }>();

  for (const note of eligible) {
    const seen = new Set<string>();
    for (const m of extractProseText(note).toLowerCase().matchAll(WORD_RE)) {
      let tok = m[0].replace(/['’]s$/, '').replace(/^['’]+|['’]+$/g, '');
      if (tok.length < 3 || tok.length > 32 || STOPWORDS.has(tok)) continue;
      if (tok.includes('\'') || tok.includes('\u2019')) {
        tok = tok.replace(/['’].*$/, '');
        if (tok.length < 3 || STOPWORDS.has(tok)) continue;
      }
      let rec = counts.get(tok);
      if (!rec) { rec = { count: 0, notes: 0 }; counts.set(tok, rec); }
      rec.count++;
      if (!seen.has(tok)) { seen.add(tok); rec.notes++; }
    }
  }
  return [...counts.entries()]
    .filter(([, r]) => (r.notes >= 2 && r.count >= 3) || (eligible.length >= 2 && r.count >= 4))
    .sort((a, b) => b[1].count - a[1].count || b[1].notes - a[1].notes || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([word, r]) => ({ word, count: r.count, notes: r.notes }));
}

function scanBodyToolkit(body: string) {
  let code = false, doodle = withoutDoodleData(body) !== body, table = /<table\b/i.test(body), checklist = false;
  const media = fileCount(body) > 0 || pictureCount(body) > 0 || MEDIA_FALLBACK_RE.test(body);
  let fence: Fence | null = null;
  for (const line of body.split(/\r?\n/)) {
    const step = nextFence(fence, line, Infinity);
    if (step.isFence && fence === null && step.fence !== null) {
      const lang = line.trim().slice(step.fence.len).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      if (lang === DOODLE_FENCE) doodle = true;
      else if (lang !== MAP_FENCE) code = true;
    }
    fence = step.fence;
    if (step.isFence || fence !== null) continue;
    if (!table && isDelimiterRow(line)) table = true;
    if (!checklist && matchTask(line)) checklist = true;
  }
  return { code, table, checklist, doodle, media };
}

export function extractToolkit(notes: LocalNote[]): { slices: ToolkitSlice[]; total: number } {
  const counts = new Map<ToolkitKind, number>();
  const bump = (k: ToolkitKind) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const n of notes) {
    if (isVaultItemType(n.type) || n.type === 'template' || n.type === 'taskGroup') continue;
    if (n.type === 'drawing' || n.type === 'canvas' || n.type === 'doodle') { bump('drawings'); continue; }
    if (n.type === 'file') { bump('files'); continue; }
    if (n.type === 'taskItem') { bump('checklists'); continue; }
    if (n.type !== 'note' && n.type !== 'journal' && n.type !== 'task') continue;
    const clip = n.trackers?.[CLIP_SOURCE_KEY];
    if (typeof clip === 'string' && clip.trim()) { bump('clips'); continue; }
    const sig = scanBodyToolkit(n.body ?? '');
    let tagged = false;
    if (sig.doodle) { bump('drawings'); tagged = true; }
    if (sig.media) { bump('files'); tagged = true; }
    if (sig.code) { bump('code'); tagged = true; }
    if (sig.table) { bump('tables'); tagged = true; }
    if (sig.checklist || n.type === 'task') { bump('checklists'); tagged = true; }
    if (!tagged) bump('notes');
  }
  const raw = [...counts.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = raw.reduce((s, [, c]) => s + c, 0);
  if (!total) return { slices: [], total: 0 };

  // Largest-remainder rounding keeps every non-zero slice >= 1% and the sum exactly 100.
  const rows = raw.map(([kind, count]) => {
    const exact = (count / total) * 100;
    return { kind, count, pct: Math.max(1, Math.floor(exact)), rem: exact - Math.floor(exact) };
  });
  let diff = 100 - rows.reduce((s, r) => s + r.pct, 0);
  const order = diff > 0 ? [...rows].sort((a, b) => b.rem - a.rem || b.count - a.count) : [...rows].sort((a, b) => b.pct - a.pct);
  for (const r of order) {
    if (!diff) break;
    if (diff > 0) { r.pct++; diff--; }
    else if (r.pct > 1) { const take = Math.min(-diff, r.pct - 1); r.pct -= take; diff += take; }
  }
  return { slices: rows.map(({ kind, count, pct }) => ({ kind, count, pct })), total };
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function extractPlaces(entries: { note: LocalNote; day: string }[]): PlacesScene | undefined {
  const located = entries
    .filter(({ note }) => !isVaultItemType(note.type))
    .map(({ note, day }) => ({ day, createdAt: note.createdAt, loc: readLocation(note.trackers) }))
    .filter((x): x is { day: string; createdAt: string; loc: NonNullable<ReturnType<typeof readLocation>> } => Boolean(x.loc))
    .sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt));
  if (located.length < 2) return undefined;

  const groups: (PlacePoint & { key: string; labeled: boolean })[] = [];
  let distanceKm = 0, prev: PlacePoint | undefined;
  for (const item of located) {
    const labelKey = item.loc.label ? item.loc.label.trim().toLowerCase() : '';
    let group = groups.find((g) => (labelKey && g.labeled && g.key === labelKey) || haversineKm(g, item.loc) < 10);
    if (group) {
      group.count++;
      if (labelKey && !group.labeled) { group.name = item.loc.label!.trim(); group.key = labelKey; group.labeled = true; }
    } else {
      group = {
        key: labelKey || `${item.loc.lat.toFixed(2)},${item.loc.lng.toFixed(2)}`, labeled: Boolean(labelKey),
        name: item.loc.label?.trim() || formatCoordinates(item.loc, 2), lat: item.loc.lat, lng: item.loc.lng, count: 1, firstDay: item.day,
      };
      groups.push(group);
    }
    if (prev && prev !== group) distanceKm += haversineKm(prev, group);
    prev = group;
  }
  return groups.length < 2 ? undefined : {
    places: groups.map(({ name, lat, lng, count, firstDay }) => ({ name, lat, lng, count, firstDay })),
    distanceKm: Math.round(distanceKm), totalLocated: located.length,
  };
}

export function buildDeepestChunks(note: LocalNote, words: number): { tone: 0 | 1; words: number; label: string }[] {
  const totalWords = Math.max(1, words);
  const target = Math.max(MIN_CHUNKS, Math.min(MAX_CHUNKS, Math.round(totalWords / 60)));
  const lines = withoutDoodleData(note.body ?? '').split(/\r?\n/);
  const prose = outsideFences(lines);
  const segments: { words: number; label: string; section: number }[] = [];
  let heading = '', section = 0, buf: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    segments.push({ words: Math.max(1, countPlainWords(stripMarkdown(buf.join('\n')))), label: heading, section });
    if (!heading) section++;
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = prose[i] ? /^#{1,6}\s+(.+)/.exec(line.trim()) : null;
    if (h) { flush(); heading = stripToPlainText(h[1]!).slice(0, 36); section++; continue; }
    if (!line.trim()) { flush(); continue; }
    buf.push(line);
  }
  flush();
  if (!segments.length) segments.push({ words: totalWords, label: '', section: 0 });
  const segTotal = segments.reduce((s, x) => s + x.words, 0);
  const hasSections = new Set(segments.map((s) => s.section)).size > 1;
  const beatSize = Math.max(2, Math.round(target / 6));
  const chunks: { tone: 0 | 1; words: number; label: string }[] = [];
  for (let i = 0, assigned = 0, segIdx = 0, segCum = segments[0]!.words; i < target; i++) {
    const w = i === target - 1 ? Math.max(1, totalWords - assigned) : Math.max(1, Math.round(((i + 1) * totalWords) / target) - assigned);
    assigned += w;
    const pos = ((i + 0.5) / target) * segTotal;
    while (segIdx + 1 < segments.length && pos > segCum) { segIdx++; segCum += segments[segIdx]!.words; }
    const seg = segments[segIdx]!;
    chunks.push({ tone: (hasSections ? seg.section % 2 : Math.floor(i / beatSize) % 2) as 0 | 1, words: w, label: seg.label || String(assigned) });
  }
  return chunks;
}
