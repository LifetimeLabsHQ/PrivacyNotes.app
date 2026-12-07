/**
 * Security-hardened parsers for GPX, KML/KMZ, GeoJSON, and Google Maps CSV
 * files. Shared by Settings > Transfer > Import (`places.ts`) and the editor's
 * Insert > Location track picker & drag-and-drop.
 *
 * Security rules (skills/importer/SKILL.md section 4):
 * - Refuse `<!DOCTYPE` / `<!ENTITY` before `DOMParser` (XXE / entity-expansion guard).
 * - Bounded zip reads through `openZip` / `zipEntryText` only.
 * - Cap raw points and features so a hostile file cannot freeze the browser. A
 *   track over the point cap is thinned to fit (`TrackThinner`), not cut.
 * - Validate every coordinate through `importedLocation` / `makeLocation`.
 * - Strip/convert HTML in descriptions; never let raw HTML reach the editor.
 */
import { type GeoTrack, type TrackWaypoint } from '../geoTrack';
import { buildGeoTrack, type RawTrackPoint } from '../geoTrackIO';
import { importedLocation, type NoteLocation } from '../noteLocation';
import { escapeTypedTags } from './importHelpers';
import { readCsvTable } from './passwordCsv';
import { openZip } from './zipOpen';
import { ImportBudget, zipEntryText } from './zipEntry';

/** Hard caps to keep untrusted files responsive on every device. */
const MAX_POINTS_PER_TRACK = 100_000;
const MAX_ITEMS_PER_FILE = 5_000;
const MAX_KML_DEPTH = 32;

/**
 * Thins one track to `MAX_POINTS_PER_TRACK` while it is read, so a long
 * recording keeps its whole route instead of losing its end. The caller
 * counts the track's raw points first (they are already in memory, as the
 * XML tree or the parsed JSON), then feeds each valid point with its place
 * among all raw points. It keeps every `stride`-th place, the first valid
 * point, and the last valid point, and never holds more than the cap plus
 * one, so a hostile file cannot grow the arrays `buildGeoTrack` makes. A
 * track within the cap keeps every valid point.
 */
export class TrackThinner {
  private readonly kept: RawTrackPoint[] = [];
  private readonly stride: number;
  private readonly max: number;
  private tail: RawTrackPoint | null = null;

  constructor(total: number, max = MAX_POINTS_PER_TRACK) {
    this.max = max;
    // Places 0, s, 2s, ... below `total` are at most max - 2 points; the first
    // valid point and the tail add one each.
    this.stride = total <= max ? 1 : Math.ceil((total - 1) / (max - 3));
  }

  /** `at` is the point's place among the track's raw points, valid or not. */
  add(p: RawTrackPoint, at: number): void {
    if (this.kept.length < this.max && (this.kept.length === 0 || at % this.stride === 0)) {
      this.kept.push(p);
      this.tail = null;
    } else {
      this.tail = p;
    }
  }

  /** The kept points, ending on the last valid point fed. */
  done(): RawTrackPoint[] {
    if (this.tail) {
      if (this.kept.length >= this.max) this.kept[this.kept.length - 1] = this.tail;
      else this.kept.push(this.tail);
      this.tail = null;
    }
    return this.kept;
  }
}

export interface ParsedGeoTrackItem {
  kind: 'track';
  name: string;
  description?: string;
  activityType?: string;
  folderPath?: string[];
  createdAt?: string;
  track: GeoTrack;
  location: NoteLocation;
}

export interface ParsedGeoPlaceItem {
  kind: 'place';
  name: string;
  description?: string;
  address?: string;
  url?: string;
  folderPath?: string[];
  tags?: string[];
  createdAt?: string;
  location: NoteLocation;
}

export type ParsedGeoItem = ParsedGeoTrackItem | ParsedGeoPlaceItem;

export interface ParsedGeoDocument {
  items: ParsedGeoItem[];
  skippedNoCoords: number;
  skippedInvalid: number;
  /** `MAX_ITEMS_PER_FILE` left places or tracks of this file out; the import says so. */
  truncated?: true;
}

const DOCTYPE_RE = /<!\s*(?:DOCTYPE|ENTITY)\b/i;

interface XmlEl {
  localName: string;
  firstElementChild: XmlEl | null;
  nextElementSibling: XmlEl | null;
  textContent: string;
  getAttribute(name: string): string | null;
}

/**
 * Pure-TS XML tree parser for GPX and KML (avoids `DOMParser` completely):
 * refuses DOCTYPE/ENTITY, handles CDATA, comments, XML declarations,
 * namespaces (`prefix:local` -> `local`), attributes, and mismatched tags.
 */
function parseXmlSafe(xmlText: string): { documentElement: XmlEl } {
  if (DOCTYPE_RE.test(xmlText)) {
    throw new Error('DOCTYPE_REFUSED');
  }
  const len = xmlText.length;
  let pos = 0;
  if (xmlText.charCodeAt(0) === 0xfeff) pos = 1;

  type InternalEl = XmlEl & {
    tagName: string;
    lastChild: InternalEl | null;
    attrs: Map<string, string>;
    textParts: string[];
  };

  const makeEl = (tagName: string, attrs: Map<string, string>): InternalEl => {
    const colon = tagName.indexOf(':');
    const localName = colon >= 0 ? tagName.slice(colon + 1) : tagName;
    const node: InternalEl = {
      tagName,
      localName,
      firstElementChild: null,
      lastChild: null,
      nextElementSibling: null,
      attrs,
      textParts: [],
      get textContent() {
        return node.textParts.join('');
      },
      getAttribute(name: string) {
        return node.attrs.get(name) ?? null;
      },
    };
    return node;
  };

  const stack: InternalEl[] = [];
  let root: InternalEl | null = null;

  const appendText = (chunk: string) => {
    if (!chunk || stack.length === 0) return;
    for (let s = 0; s < stack.length; s++) {
      stack[s]!.textParts.push(chunk);
    }
  };

  while (pos < len) {
    const lt = xmlText.indexOf('<', pos);
    if (lt === -1) {
      const tail = xmlText.slice(pos).trim();
      if (tail && stack.length > 0) appendText(decodeBasicEntities(xmlText.slice(pos)));
      break;
    }
    if (lt > pos) {
      if (stack.length > 0) appendText(decodeBasicEntities(xmlText.slice(pos, lt)));
    }
    if (xmlText.startsWith('<!--', lt)) {
      const end = xmlText.indexOf('-->', lt + 4);
      if (end === -1) throw new Error('XML_PARSE_ERROR');
      pos = end + 3;
      continue;
    }
    if (xmlText.startsWith('<![CDATA[', lt)) {
      const end = xmlText.indexOf(']]>', lt + 9);
      if (end === -1) throw new Error('XML_PARSE_ERROR');
      appendText(xmlText.slice(lt + 9, end));
      pos = end + 3;
      continue;
    }
    if (xmlText.startsWith('<?', lt)) {
      const end = xmlText.indexOf('?>', lt + 2);
      if (end === -1) throw new Error('XML_PARSE_ERROR');
      pos = end + 2;
      continue;
    }
    if (xmlText.startsWith('</', lt)) {
      const gt = xmlText.indexOf('>', lt + 2);
      if (gt === -1) throw new Error('XML_PARSE_ERROR');
      const closeName = xmlText.slice(lt + 2, gt).trim();
      const top = stack.pop();
      if (!top || top.tagName !== closeName) throw new Error('XML_PARSE_ERROR');
      pos = gt + 1;
      continue;
    }

    // Opening or self-closing tag: scan to matching `>` outside quotes.
    let i = lt + 1;
    let quote = '';
    while (i < len) {
      const c = xmlText[i]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        break;
      }
      i++;
    }
    if (i >= len || quote) throw new Error('XML_PARSE_ERROR');

    let inner = xmlText.slice(lt + 1, i).trim();
    const selfClosing = inner.endsWith('/');
    if (selfClosing) inner = inner.slice(0, -1).trim();
    const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(inner);
    if (!nameMatch) throw new Error('XML_PARSE_ERROR');
    const tagName = nameMatch[1]!;
    const attrStr = inner.slice(tagName.length);
    const attrs = new Map<string, string>();
    const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs.set(am[1]!, decodeBasicEntities(am[2] ?? am[3] ?? ''));
    }

    const el = makeEl(tagName, attrs);
    if (stack.length > 0) {
      const parent = stack[stack.length - 1]!;
      if (!parent.firstElementChild) parent.firstElementChild = el;
      else parent.lastChild!.nextElementSibling = el;
      parent.lastChild = el;
    } else {
      if (root) throw new Error('XML_PARSE_ERROR');
      root = el;
    }
    if (!selfClosing) {
      if (stack.length >= 128) throw new Error('XML_PARSE_ERROR');
      stack.push(el);
    }
    pos = i + 1;
  }

  if (!root || stack.length > 0) throw new Error('XML_PARSE_ERROR');
  return { documentElement: root };
}

function childText(el: XmlEl, localName: string): string | undefined {
  for (let n = el.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName === localName) {
      const t = (n.textContent ?? '').trim();
      return t || undefined;
    }
  }
  return undefined;
}

function parseIsoTime(raw: string | undefined): { iso: string; ms: number } | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const ms = Date.parse(trimmed);
  // Reject impossible timestamps (before 1970 or far future > 2100).
  if (!Number.isFinite(ms) || ms < 0 || ms > 4_102_444_800_000) return undefined;
  return { iso: new Date(ms).toISOString(), ms };
}

function parseOptionalNumber(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Walk a GPX `<extensions>` subtree (bounded depth 4) and extract standard
 * Garmin `gpxtpx` / Strava / Wahoo / Coros telemetry fields by localName.
 */
function readGpxPointExtensions(
  el: XmlEl,
): { speedMs?: number; hr?: number; cad?: number; powerW?: number; tempC?: number } {
  const out: { speedMs?: number; hr?: number; cad?: number; powerW?: number; tempC?: number } = {};
  const walk = (node: XmlEl, depth: number) => {
    if (depth > 4) return;
    for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
      const name = c.localName.toLowerCase();
      if (c.firstElementChild) {
        walk(c, depth + 1);
        continue;
      }
      const val = parseOptionalNumber(c.textContent);
      if (val === undefined) continue;
      if (name === 'hr' || name === 'heartrate') {
        if (out.hr === undefined) out.hr = val;
      } else if (name === 'cad' || name === 'cadence' || name === 'runcadence') {
        if (out.cad === undefined) out.cad = val;
      } else if (name === 'power' || name === 'watts') {
        if (out.powerW === undefined) out.powerW = val;
      } else if (name === 'atemp' || name === 'temp' || name === 'temperature') {
        if (out.tempC === undefined) out.tempC = val;
      } else if (name === 'speed') {
        if (out.speedMs === undefined) out.speedMs = val;
      }
    }
  };
  walk(el, 0);
  return out;
}

/** Look for a numeric `<calories>` / `<kcal>` tag inside a `<metadata>` or `<trk>` element (direct or under `<extensions>`). */
function readGpxCalories(el: XmlEl): number | undefined {
  const walk = (node: XmlEl, depth: number): number | undefined => {
    if (depth > 4) return undefined;
    for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
      const name = c.localName.toLowerCase();
      if (name === 'trkseg' || name === 'trkpt' || name === 'rtept') continue;
      if ((name === 'calories' || name === 'kcal') && !c.firstElementChild) {
        const val = parseOptionalNumber(c.textContent);
        if (val !== undefined && val > 0) return val;
      } else if (c.firstElementChild) {
        const nested = walk(c, depth + 1);
        if (nested !== undefined) return nested;
      }
    }
    return undefined;
  };
  return walk(el, 0);
}

const HTML_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

function decodeBasicEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (hit, body: string) => {
    const lower = body.toLowerCase();
    const named = HTML_ENTITIES.get(lower);
    if (named !== undefined) return named;
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : hit;
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : hit;
    }
    return hit;
  });
}

const BLOCK_BREAK_TAGS = new Set(['br', '/p', '/div', '/li', '/tr', '/h1', '/h2', '/h3', '/h4', '/h5', '/h6']);

/** Linear-time HTML tag stripper for KML/GPX descriptions (never invokes an HTML parser or nested tag regex). */
function stripLightHtmlToText(input: string): string {
  let out = '';
  let skipUntil: 'script' | 'style' | null = null;
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '<') {
      const close = input.indexOf('>', i + 1);
      if (close === -1) break;
      const rawTag = input.slice(i + 1, close).trim();
      const tagName = rawTag.split(/[\s/]/, 1)[0]?.toLowerCase() ?? '';
      const closingTag = rawTag.startsWith('/') ? `/${rawTag.slice(1).trim().split(/[\s/]/, 1)[0]?.toLowerCase() ?? ''}` : '';
      if (skipUntil) {
        if (closingTag === `/${skipUntil}`) skipUntil = null;
      } else if (tagName === 'script' || tagName === 'style') {
        if (!rawTag.endsWith('/')) skipUntil = tagName;
      } else if (BLOCK_BREAK_TAGS.has(closingTag || tagName)) {
        out += '\n';
      }
      i = close + 1;
      continue;
    }
    if (!skipUntil && ch !== '>') out += ch;
    i++;
  }
  return out;
}

/** Convert a KML/GPX description (possibly light HTML from Google Maps / Organic Maps) to safe plain Markdown text. */
function cleanDescription(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let text = trimmed;
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    text = decodeBasicEntities(stripLightHtmlToText(trimmed))
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (!text) return undefined;
  return escapeTypedTags(text);
}

// ------------------------------------------------------------------
// GPX 1.0 & 1.1
// ------------------------------------------------------------------

/**
 * Parse a GPX 1.0/1.1 XML string.
 * - Each `<trk>` or `<rte>` becomes a `track` item (attaching top-level `<wpt>`
 *   waypoints to the first track when tracks exist).
 * - If the file holds only `<wpt>` waypoints (e.g. OsmAnd Favorites), each
 *   waypoint becomes a `place` item so it pins cleanly on the Places map.
 */
export function parseGpxXml(xmlText: string, fileName?: string): ParsedGeoDocument {
  const doc = parseXmlSafe(xmlText);
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'gpx') {
    throw new Error('NOT_GPX');
  }

  let metaName: string | undefined;
  let metaDesc: string | undefined;
  let metaTime: string | undefined;
  let metaCalories: number | undefined;
  for (let n = root.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName === 'metadata') {
      metaName = childText(n, 'name');
      metaDesc = cleanDescription(childText(n, 'desc'));
      metaTime = parseIsoTime(childText(n, 'time'))?.iso;
      metaCalories = readGpxCalories(n);
    } else if (n.localName === 'name' && !metaName) {
      metaName = (n.textContent ?? '').trim() || undefined;
    } else if (n.localName === 'desc' && !metaDesc) {
      metaDesc = cleanDescription(n.textContent ?? undefined);
    } else if (n.localName === 'time' && !metaTime) {
      metaTime = parseIsoTime(n.textContent ?? undefined)?.iso;
    } else if (n.localName === 'extensions' && metaCalories === undefined) {
      metaCalories = readGpxCalories(n);
    }
  }

  const waypoints: Array<TrackWaypoint & { desc?: string; time?: string }> = [];
  const items: ParsedGeoItem[] = [];
  let skippedInvalid = 0;
  let truncated = false;

  for (let n = root.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName !== 'wpt') continue;
    if (waypoints.length >= MAX_ITEMS_PER_FILE) {
      truncated = true;
      break;
    }
    const loc = importedLocation(n.getAttribute('lat'), n.getAttribute('lon'));
    if (!loc) {
      skippedInvalid++;
      continue;
    }
    const name = childText(n, 'name');
    const desc = cleanDescription(childText(n, 'desc') ?? childText(n, 'cmt'));
    const ele = parseOptionalNumber(childText(n, 'ele'));
    const time = parseIsoTime(childText(n, 'time'))?.iso;
    waypoints.push({
      lat: loc.lat,
      lng: loc.lng,
      ...(name ? { name } : {}),
      ...(ele !== undefined ? { ele } : {}),
      ...(desc ? { desc } : {}),
      ...(time ? { time } : {}),
    });
  }

  const readPoint = (pt: XmlEl): RawTrackPoint | null => {
    const loc = importedLocation(pt.getAttribute('lat'), pt.getAttribute('lon'));
    if (!loc) return null;
    const ele = parseOptionalNumber(childText(pt, 'ele'));
    const time = parseIsoTime(childText(pt, 'time'));
    // GPX 1.0 allows direct `<speed>` (m/s); GPX 1.1 puts sensors under `<extensions>`.
    let speedMs = parseOptionalNumber(childText(pt, 'speed'));
    let hr: number | undefined;
    let cad: number | undefined;
    let powerW: number | undefined;
    let tempC: number | undefined;
    for (let c = pt.firstElementChild; c; c = c.nextElementSibling) {
      if (c.localName === 'extensions') {
        const ext = readGpxPointExtensions(c);
        if (speedMs === undefined && ext.speedMs !== undefined) speedMs = ext.speedMs;
        if (hr === undefined && ext.hr !== undefined) hr = ext.hr;
        if (cad === undefined && ext.cad !== undefined) cad = ext.cad;
        if (powerW === undefined && ext.powerW !== undefined) powerW = ext.powerW;
        if (tempC === undefined && ext.tempC !== undefined) tempC = ext.tempC;
      }
    }
    return {
      lat: loc.lat,
      lng: loc.lng,
      ...(ele !== undefined ? { ele } : {}),
      ...(time ? { timeMs: time.ms } : {}),
      ...(speedMs !== undefined ? { speedMs } : {}),
      ...(hr !== undefined ? { hr } : {}),
      ...(cad !== undefined ? { cad } : {}),
      ...(powerW !== undefined ? { powerW } : {}),
      ...(tempC !== undefined ? { tempC } : {}),
    };
  };

  let attachedWaypoints = false;
  for (let n = root.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName !== 'trk' && n.localName !== 'rte') continue;
    if (items.length >= MAX_ITEMS_PER_FILE) {
      truncated = true;
      break;
    }

    // A track's points: every `trkpt` of its segments, or a route's `rtept`.
    const segments: XmlEl[] = [];
    if (n.localName === 'trk') {
      for (let seg = n.firstElementChild; seg; seg = seg.nextElementSibling) {
        if (seg.localName === 'trkseg') segments.push(seg);
      }
    } else {
      segments.push(n);
    }
    const ptName = n.localName === 'trk' ? 'trkpt' : 'rtept';
    let total = 0;
    for (const seg of segments) {
      for (let pt = seg.firstElementChild; pt; pt = pt.nextElementSibling) {
        if (pt.localName === ptName) total++;
      }
    }
    const thin = new TrackThinner(total);
    let at = 0;
    for (const seg of segments) {
      for (let pt = seg.firstElementChild; pt; pt = pt.nextElementSibling) {
        if (pt.localName !== ptName) continue;
        const p = readPoint(pt);
        if (p) thin.add(p, at);
        else skippedInvalid++;
        at++;
      }
    }
    const rawPoints = thin.done();

    const trackWaypoints = !attachedWaypoints && waypoints.length > 0 ? waypoints : undefined;
    const calories = readGpxCalories(n) ?? metaCalories;
    const track = buildGeoTrack(rawPoints, {
      ...(trackWaypoints ? { waypoints: trackWaypoints } : {}),
      ...(fileName ? { fileName } : {}),
      ...(calories !== undefined ? { calories } : {}),
    });
    if (!track) {
      skippedInvalid++;
      continue;
    }
    if (trackWaypoints) attachedWaypoints = true;

    const name = childText(n, 'name') ?? metaName ?? stemOf(fileName) ?? 'GPX Track';
    const desc = cleanDescription(childText(n, 'desc') ?? childText(n, 'cmt')) ?? metaDesc;
    const activityType = childText(n, 'type');
    const firstPt = track.points[0] ?? (waypoints[0] ? [waypoints[0].lat, waypoints[0].lng] : undefined);
    const location = firstPt ? importedLocation(firstPt[0], firstPt[1], name) : undefined;
    if (!location) {
      skippedInvalid++;
      continue;
    }

    items.push({
      kind: 'track',
      name,
      ...(desc ? { description: desc } : {}),
      ...(activityType ? { activityType } : {}),
      createdAt: track.startedAt ?? metaTime,
      track,
      location,
    });
  }

  // Waypoints-only GPX (e.g. OsmAnd Favorites, geocaches): each waypoint becomes its own pinned note.
  if (items.length === 0 && waypoints.length > 0) {
    const folder = metaName ? [metaName] : undefined;
    for (const w of waypoints) {
      const name = w.name ?? `${w.lat.toFixed(4)}, ${w.lng.toFixed(4)}`;
      const loc = importedLocation(w.lat, w.lng, name);
      if (!loc) continue;
      items.push({
        kind: 'place',
        name,
        ...(w.desc ? { description: w.desc } : {}),
        ...(folder ? { folderPath: folder } : {}),
        createdAt: w.time ?? metaTime,
        location: loc,
      });
    }
  }

  return { items, skippedNoCoords: 0, skippedInvalid, ...(truncated ? { truncated: true as const } : {}) };
}

// ------------------------------------------------------------------
// KML & KMZ (Google My Maps, Organic Maps, Google Earth)
// ------------------------------------------------------------------

/** Parse a KML coordinate tuple list (`lng,lat[,ele]` whitespace-separated). */
function parseKmlCoordinates(raw: string | undefined): RawTrackPoint[] {
  if (!raw) return [];
  const tokens = raw.trim().split(/\s+/);
  const thin = new TrackThinner(tokens.length);
  for (let at = 0; at < tokens.length; at++) {
    const parts = tokens[at]!.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    const loc = importedLocation(lat, lng);
    if (!loc) continue;
    const ele = parts.length >= 3 ? parseOptionalNumber(parts[2]) : undefined;
    thin.add({ lat: loc.lat, lng: loc.lng, ...(ele !== undefined ? { ele } : {}) }, at);
  }
  return thin.done();
}

/** The number of `<gx:coord>` in a `<gx:Track>`, kept or not. */
function gxCoordCount(trackEl: XmlEl): number {
  let count = 0;
  for (let n = trackEl.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName === 'coord') count++;
  }
  return count;
}

/**
 * Feed a `<gx:Track>` (`<when>` + `<gx:coord>lng lat ele</gx:coord>`) to
 * `thin`, its first coord at place `first`; returns the place after its last.
 */
function readGxTrack(trackEl: XmlEl, thin: TrackThinner, first: number): number {
  const whens: Array<number | undefined> = [];
  for (let n = trackEl.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName === 'when') whens.push(parseIsoTime(n.textContent ?? undefined)?.ms);
  }
  // `at` is the coord's place among all `<gx:coord>`, kept or not: the n-th
  // `<when>` times the n-th coord, so a skipped empty one shifts nothing.
  let at = 0;
  for (let n = trackEl.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName !== 'coord') continue;
    const timeMs = whens[at];
    const place = first + at++;
    const parts = (n.textContent ?? '').trim().split(/\s+/);
    if (parts.length < 2) continue;
    const loc = importedLocation(parts[1], parts[0]);
    if (!loc) continue;
    const ele = parts.length >= 3 ? parseOptionalNumber(parts[2]) : undefined;
    thin.add(
      { lat: loc.lat, lng: loc.lng, ...(ele !== undefined ? { ele } : {}), ...(timeMs !== undefined ? { timeMs } : {}) },
      place,
    );
  }
  return first + at;
}

function readKmlTime(el: XmlEl): string | undefined {
  for (let n = el.firstElementChild; n; n = n.nextElementSibling) {
    if (n.localName === 'TimeStamp') {
      return parseIsoTime(childText(n, 'when'))?.iso;
    }
    if (n.localName === 'TimeSpan') {
      return parseIsoTime(childText(n, 'begin') ?? childText(n, 'end'))?.iso;
    }
  }
  return undefined;
}

function collectKmlGeometry(
  el: XmlEl,
  points: Array<{ lat: number; lng: number; ele?: number }>,
  lines: RawTrackPoint[][],
  depth = 0,
): void {
  if (depth > 8) return;
  for (let n = el.firstElementChild; n; n = n.nextElementSibling) {
    const tag = n.localName;
    if (tag === 'Point') {
      const coords = parseKmlCoordinates(childText(n, 'coordinates'));
      if (coords[0]) points.push(coords[0]);
    } else if (tag === 'LineString') {
      const coords = parseKmlCoordinates(childText(n, 'coordinates'));
      if (coords.length >= 2) lines.push(coords);
    } else if (tag === 'Polygon') {
      for (let sub = n.firstElementChild; sub; sub = sub.nextElementSibling) {
        if (sub.localName !== 'outerBoundaryIs') continue;
        for (let ring = sub.firstElementChild; ring; ring = ring.nextElementSibling) {
          if (ring.localName !== 'LinearRing') continue;
          const coords = parseKmlCoordinates(childText(ring, 'coordinates'));
          if (coords.length >= 2) lines.push(coords);
        }
      }
    } else if (tag === 'Track') {
      const thin = new TrackThinner(gxCoordCount(n));
      readGxTrack(n, thin, 0);
      const coords = thin.done();
      if (coords.length >= 2) lines.push(coords);
    } else if (tag === 'MultiTrack') {
      const subs: XmlEl[] = [];
      for (let sub = n.firstElementChild; sub; sub = sub.nextElementSibling) {
        if (sub.localName === 'Track') subs.push(sub);
      }
      const thin = new TrackThinner(subs.reduce((sum, sub) => sum + gxCoordCount(sub), 0));
      let at = 0;
      for (const sub of subs) at = readGxTrack(sub, thin, at);
      const merged = thin.done();
      if (merged.length >= 2) lines.push(merged);
    } else if (tag === 'MultiGeometry') {
      collectKmlGeometry(n, points, lines, depth + 1);
    }
  }
}

/** Parse a KML XML document (Google My Maps, Organic Maps, Google Earth). */
export function parseKmlXml(xmlText: string, fileName?: string): ParsedGeoDocument {
  const doc = parseXmlSafe(xmlText);
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'kml') {
    throw new Error('NOT_KML');
  }

  const items: ParsedGeoItem[] = [];
  let skippedNoCoords = 0;
  let truncated = false;

  const walk = (el: XmlEl, folderPath: string[], depth: number) => {
    if (depth > MAX_KML_DEPTH || truncated) return;
    for (let n = el.firstElementChild; n; n = n.nextElementSibling) {
      const tag = n.localName;
      // Only a placemark past the cap is left out, so a style or a folder after
      // the last item does not set the warning.
      if (tag === 'Placemark' && items.length >= MAX_ITEMS_PER_FILE) {
        truncated = true;
        break;
      }
      if (tag === 'Document' || tag === 'Folder') {
        const name = childText(n, 'name');
        const nextPath = name && (tag === 'Folder' || folderPath.length === 0)
          ? [...folderPath, name]
          : folderPath;
        walk(n, nextPath, depth + 1);
      } else if (tag === 'Placemark') {
        const name = childText(n, 'name') ?? stemOf(fileName) ?? 'Untitled place';
        const desc = cleanDescription(childText(n, 'description'));
        const address = childText(n, 'address');
        const createdAt = readKmlTime(n);
        const pts: Array<{ lat: number; lng: number; ele?: number }> = [];
        const lines: RawTrackPoint[][] = [];
        collectKmlGeometry(n, pts, lines);

        if (lines.length > 0) {
          // Several lines in one placemark are one track, so they are thinned together to fit the cap.
          const thin = new TrackThinner(lines.reduce((sum, line) => sum + line.length, 0));
          let at = 0;
          for (const line of lines) for (const p of line) thin.add(p, at++);
          const allPts = thin.done();
          const waypoints: TrackWaypoint[] = pts.map((p) => ({
            lat: p.lat,
            lng: p.lng,
            name,
            ...(p.ele !== undefined ? { ele: p.ele } : {}),
          }));
          const track = buildGeoTrack(allPts, {
            ...(waypoints.length > 0 ? { waypoints } : {}),
            ...(fileName ? { fileName } : {}),
          });
          const first = track?.points[0];
          const loc = first ? importedLocation(first[0], first[1], name) : undefined;
          if (track && loc) {
            items.push({
              kind: 'track',
              name,
              ...(desc ? { description: desc } : {}),
              ...(folderPath.length > 0 ? { folderPath } : {}),
              createdAt: track.startedAt ?? createdAt,
              track,
              location: loc,
            });
          } else {
            skippedNoCoords++;
          }
        } else if (pts.length > 0) {
          const p = pts[0]!;
          const loc = importedLocation(p.lat, p.lng, name);
          if (loc) {
            items.push({
              kind: 'place',
              name,
              ...(desc ? { description: desc } : {}),
              ...(address ? { address } : {}),
              ...(folderPath.length > 0 ? { folderPath } : {}),
              ...(createdAt ? { createdAt } : {}),
              location: loc,
            });
          } else {
            skippedNoCoords++;
          }
        } else {
          skippedNoCoords++;
        }
      }
    }
  };

  walk(root, [], 0);
  return { items, skippedNoCoords, skippedInvalid: 0, ...(truncated ? { truncated: true as const } : {}) };
}

// ------------------------------------------------------------------
// GeoJSON (RFC 7946 + Google Maps Takeout Saved Places.json)
// ------------------------------------------------------------------

function strProp(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    if (!Object.hasOwn(obj, k)) continue;
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function geoJsonPoint(coords: unknown): RawTrackPoint | null {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  // RFC 7946 order is [longitude, latitude, elevation?].
  const loc = importedLocation(coords[1], coords[0]);
  if (!loc) return null;
  const ele = typeof coords[2] === 'number' && Number.isFinite(coords[2]) ? coords[2] : undefined;
  return { lat: loc.lat, lng: loc.lng, ...(ele !== undefined ? { ele } : {}) };
}

/** Feed one GeoJSON position list to `thin`, its first at place `first`; returns the place after its last. */
function feedGeoJsonLine(coords: unknown, thin: TrackThinner, first: number): number {
  if (!Array.isArray(coords)) return first;
  for (let i = 0; i < coords.length; i++) {
    const pt = geoJsonPoint(coords[i]);
    if (pt) thin.add(pt, first + i);
  }
  return first + coords.length;
}

function geoJsonLine(coords: unknown): RawTrackPoint[] {
  const thin = new TrackThinner(Array.isArray(coords) ? coords.length : 0);
  feedGeoJsonLine(coords, thin, 0);
  return thin.done();
}

/** Parse RFC 7946 GeoJSON (including Google Takeout `Saved Places.json`, uMap, QGIS). */
export function parseGeoJson(jsonText: string, fileName?: string, folderPath?: string[]): ParsedGeoDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON_PARSE_ERROR');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('NOT_GEOJSON');
  }
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type : '';
  let features: Array<Record<string, unknown>> = [];

  if (type === 'FeatureCollection' && Array.isArray(obj.features)) {
    features = obj.features.filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object' && !Array.isArray(f)));
  } else if (type === 'Feature') {
    features = [obj];
  } else if (type === 'Point' || type === 'LineString' || type === 'MultiLineString' || type === 'Polygon' || type === 'MultiPoint') {
    features = [{ type: 'Feature', geometry: obj, properties: {} }];
  } else {
    throw new Error('NOT_GEOJSON');
  }

  const items: ParsedGeoItem[] = [];
  let skippedNoCoords = 0;
  let skippedInvalid = 0;
  let truncated = false;

  for (const feat of features) {
    if (items.length >= MAX_ITEMS_PER_FILE) {
      truncated = true;
      break;
    }
    const geom = feat.geometry;
    if (!geom || typeof geom !== 'object' || Array.isArray(geom)) {
      skippedNoCoords++;
      continue;
    }
    const g = geom as Record<string, unknown>;
    const gType = typeof g.type === 'string' ? g.type : '';
    const props = (feat.properties && typeof feat.properties === 'object' && !Array.isArray(feat.properties)
      ? feat.properties
      : {}) as Record<string, unknown>;

    // Google Maps Takeout puts place details inside `properties.location`.
    const nestedLoc = (props.location && typeof props.location === 'object' && !Array.isArray(props.location)
      ? props.location
      : null) as Record<string, unknown> | null;

    const name =
      (nestedLoc ? strProp(nestedLoc, 'name') : undefined) ??
      strProp(props, 'name', 'title', 'Title', 'label') ??
      stemOf(fileName) ??
      'Untitled place';
    const address = (nestedLoc ? strProp(nestedLoc, 'address') : undefined) ?? strProp(props, 'address');
    const url = strProp(props, 'google_maps_url', 'url', 'URL', 'link');
    const desc = cleanDescription(strProp(props, 'Comment', 'comment', 'description', 'desc', 'note', 'Note'));
    const createdAt = parseIsoTime(strProp(props, 'date', 'time', 'createdAt', 'timestamp'))?.iso;

    if (gType === 'Point') {
      const pt = geoJsonPoint(g.coordinates);
      if (!pt) {
        skippedNoCoords++;
        continue;
      }
      const loc = importedLocation(pt.lat, pt.lng, name);
      if (!loc) {
        skippedInvalid++;
        continue;
      }
      items.push({
        kind: 'place',
        name,
        ...(desc ? { description: desc } : {}),
        ...(address ? { address } : {}),
        ...(url ? { url } : {}),
        ...(folderPath && folderPath.length > 0 ? { folderPath } : {}),
        ...(createdAt ? { createdAt } : {}),
        location: loc,
      });
    } else if (gType === 'LineString' || gType === 'MultiLineString' || gType === 'Polygon') {
      let pts: RawTrackPoint[] = [];
      if (gType === 'LineString') {
        pts = geoJsonLine(g.coordinates);
      } else if (gType === 'MultiLineString' && Array.isArray(g.coordinates)) {
        const segs: unknown[] = g.coordinates;
        const thin = new TrackThinner(segs.reduce<number>((sum, seg) => sum + (Array.isArray(seg) ? seg.length : 0), 0));
        let at = 0;
        for (const seg of segs) at = feedGeoJsonLine(seg, thin, at);
        pts = thin.done();
      } else if (gType === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])) {
        pts = geoJsonLine(g.coordinates[0]);
      }
      const track = buildGeoTrack(pts, { ...(fileName ? { fileName } : {}) });
      const first = track?.points[0];
      const loc = first ? importedLocation(first[0], first[1], name) : undefined;
      if (track && loc) {
        items.push({
          kind: 'track',
          name,
          ...(desc ? { description: desc } : {}),
          ...(folderPath && folderPath.length > 0 ? { folderPath } : {}),
          createdAt: track.startedAt ?? createdAt,
          track,
          location: loc,
        });
      } else {
        skippedNoCoords++;
      }
    } else if (gType === 'MultiPoint' && Array.isArray(g.coordinates)) {
      for (const c of g.coordinates) {
        if (items.length >= MAX_ITEMS_PER_FILE) {
          truncated = true;
          break;
        }
        const pt = geoJsonPoint(c);
        if (!pt) continue;
        const loc = importedLocation(pt.lat, pt.lng, name);
        if (!loc) continue;
        items.push({
          kind: 'place',
          name,
          ...(desc ? { description: desc } : {}),
          ...(folderPath && folderPath.length > 0 ? { folderPath } : {}),
          ...(createdAt ? { createdAt } : {}),
          location: loc,
        });
      }
    } else {
      skippedNoCoords++;
    }
  }

  return { items, skippedNoCoords, skippedInvalid, ...(truncated ? { truncated: true as const } : {}) };
}

// ------------------------------------------------------------------
// Google Maps Takeout Saved/*.csv (`Title,Note,URL,Comment`)
// ------------------------------------------------------------------

/**
 * Parse a Google Takeout Saved List CSV (`Title,Note,URL,Comment`).
 * Google omits raw lat/lng columns in list CSVs, so we extract coordinates
 * when present in the URL (`!3dLAT!4dLNG`, `/@lat,lng`, `?q=lat,lng`), and
 * count places without coordinates so the importer warns cleanly.
 */
export async function parseGoogleMapsCsv(
  csvText: string,
  listName?: string,
): Promise<{
  items: ParsedGeoPlaceItem[];
  unlocated: Array<{ name: string; url?: string; note?: string; folderPath?: string[] }>;
  truncated?: true;
}> {
  const { header, rows } = await readCsvTable(new File([csvText], 'places.csv', { type: 'text/csv' }));
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h.trim().toLowerCase()));
  const titleIdx = idx(['title', 'name']);
  const noteIdx = idx(['note', 'notes', 'description']);
  const urlIdx = idx(['url', 'link']);
  const commentIdx = idx(['comment', 'comments']);
  const latIdx = idx(['lat', 'latitude']);
  const lngIdx = idx(['lng', 'lon', 'longitude']);

  if (titleIdx < 0 && urlIdx < 0) {
    throw new Error('NOT_GMAPS_CSV');
  }

  const items: ParsedGeoPlaceItem[] = [];
  const unlocated: Array<{ name: string; url?: string; note?: string; folderPath?: string[] }> = [];
  const folderPath = listName ? [listName] : undefined;

  let truncated = false;
  for (const row of rows) {
    if (items.length + unlocated.length >= MAX_ITEMS_PER_FILE) {
      truncated = true;
      break;
    }
    const name = (titleIdx >= 0 ? row[titleIdx] : '')?.trim() ?? '';
    const url = (urlIdx >= 0 ? row[urlIdx] : '')?.trim() ?? '';
    const note = [
      noteIdx >= 0 ? row[noteIdx]?.trim() : '',
      commentIdx >= 0 ? row[commentIdx]?.trim() : '',
    ].filter(Boolean).join('\n\n');
    if (!name && !url) continue;

    let loc: NoteLocation | undefined;
    if (latIdx >= 0 && lngIdx >= 0) {
      loc = importedLocation(row[latIdx], row[lngIdx], name || undefined);
    }
    if (!loc && url) {
      loc = coordsFromMapUrl(url, name || undefined);
    }
    if (!loc && urlIdx >= 0 && row.length > header.length) {
      // Recover coordinates if an unquoted Google Maps URL containing `@lat,lng,z` split across CSV columns.
      const joined = row.slice(urlIdx).join(',');
      loc = coordsFromMapUrl(joined, name || undefined);
    }

    if (loc) {
      items.push({
        kind: 'place',
        name: name || `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`,
        ...(note ? { description: escapeTypedTags(note) } : {}),
        ...(url ? { url } : {}),
        ...(folderPath ? { folderPath } : {}),
        location: loc,
      });
    } else {
      unlocated.push({
        name: name || url,
        ...(url ? { url } : {}),
        ...(note ? { note: escapeTypedTags(note) } : {}),
        ...(folderPath ? { folderPath } : {}),
      });
    }
  }

  return { items, unlocated, ...(truncated ? { truncated: true as const } : {}) };
}

function coordsFromMapUrl(rawUrl: string, label?: string): NoteLocation | undefined {
  const pin = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(rawUrl);
  if (pin) return importedLocation(pin[1], pin[2], label);
  const at = /\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(rawUrl);
  if (at) return importedLocation(at[1], at[2], label);
  const q = /[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(rawUrl);
  if (q) return importedLocation(q[1], q[2], label);
  return undefined;
}

// ------------------------------------------------------------------
// Single-file helper (used by Insert > Location and editor drop)
// ------------------------------------------------------------------

function stemOf(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = name.split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  return stem || undefined;
}

/**
 * Parse one geo file (`.gpx`, `.kml`, `.kmz`, `.geojson`, or `.json` GeoJSON)
 * for inline insertion inside the note editor.
 * Returns the first track (or a synthetic waypoint-collection track if the file
 * has multiple places) plus its display name and anchor location.
 */
export async function parseSingleGeoFileForEditor(
  file: File,
): Promise<{ name: string; location: NoteLocation; track: GeoTrack } | null> {
  const lower = file.name.toLowerCase();
  let doc: ParsedGeoDocument | null = null;

  if (lower.endsWith('.kmz')) {
    const budget = new ImportBudget();
    const zip = await openZip(file, budget);
    const kmlNames = Object.keys(zip.files)
      .filter((k) => !zip.files[k]!.dir && k.toLowerCase().endsWith('.kml'))
      .sort((a, b) => (a.toLowerCase() === 'doc.kml' ? -1 : b.toLowerCase() === 'doc.kml' ? 1 : a.localeCompare(b)));
    if (kmlNames.length === 0) return null;
    const text = await zipEntryText(zip.files[kmlNames[0]!]!);
    doc = parseKmlXml(text, file.name);
  } else {
    if (file.size > 25 * 1024 * 1024) return null;
    const text = new TextDecoder().decode(await file.arrayBuffer());
    if (lower.endsWith('.gpx')) doc = parseGpxXml(text, file.name);
    else if (lower.endsWith('.kml')) doc = parseKmlXml(text, file.name);
    else if (lower.endsWith('.geojson') || lower.endsWith('.json')) doc = parseGeoJson(text, file.name);
    else {
      // Sniff XML/JSON for extensionless files.
      const trimmed = text.trimStart();
      if (trimmed.startsWith('{')) doc = parseGeoJson(text, file.name);
      else if (/<gpx\b/i.test(trimmed)) doc = parseGpxXml(text, file.name);
      else if (/<kml\b/i.test(trimmed)) doc = parseKmlXml(text, file.name);
    }
  }

  if (!doc || doc.items.length === 0) return null;

  // Prefer the first track item if present.
  const firstTrack = doc.items.find((i): i is ParsedGeoTrackItem => i.kind === 'track');
  if (firstTrack) {
    return {
      name: firstTrack.name,
      location: firstTrack.location,
      track: firstTrack.track,
    };
  }

  // Otherwise combine point places into a waypoint map block so dropping a
  // waypoints-only GPX / KML / GeoJSON still shows every pin cleanly on one map.
  const places = doc.items.filter((i): i is ParsedGeoPlaceItem => i.kind === 'place');
  if (places.length === 0) return null;
  const waypoints: TrackWaypoint[] = places.map((p) => ({
    lat: p.location.lat,
    lng: p.location.lng,
    name: p.name,
  }));
  const track = buildGeoTrack([], { waypoints, fileName: file.name });
  if (!track) return null;
  const name = places.length === 1 ? places[0]!.name : (stemOf(file.name) ?? places[0]!.name);
  const location = importedLocation(places[0]!.location.lat, places[0]!.location.lng, name);
  if (!location) return null;
  return { name, location, track };
}
