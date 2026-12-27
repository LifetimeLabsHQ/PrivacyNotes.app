/**
 * Places & tracks importers: GPX, Strava, Google Maps, Organic Maps, and KML / GeoJSON.
 * Sources go through the hardened parsers in `geoParse.ts` and `zipEntry.ts`. Tracks
 * become notes with an inline ` ```map ` route block plus `trackers.location`; saved
 * places become folder-organized pinned notes. Every parser wraps `withBareLinks`.
 */
import i18n from '../i18n';
import { trackMapBlocks } from '../geoTrackIO';
import {
  effectiveAvgSpeedMs,
  formatTrackDistance,
  formatTrackDuration,
  formatTrackElevation,
  formatTrackPace,
  formatTrackSpeed,
  formatTrackTemp,
  mapFenceBodyWithTrack,
  type GeoTrack,
} from '../geoTrack';
import { LOCATION_KEY, MAP_FENCE, googleMapsUrl, osmUrl, type NoteLocation } from '../noteLocation';
import { normalizeTag } from '../notesRepo';
import { withBareLinks } from './bareLinks';
import { buildFolderTree, commonRootPrefix } from './folderImport';
import {
  parseGeoJson,
  parseGoogleMapsCsv,
  parseGpxXml,
  parseKmlXml,
  type ParsedGeoItem,
  type ParsedGeoPlaceItem,
  type ParsedGeoTrackItem,
} from './geoParse';
import { escapeMarkdownText } from '../markdownEscape';
import { escapeTypedTags, formatMarkdownLinkTarget, isJunkEntry } from './importHelpers';
import { readCsvTable } from './passwordCsv';
import type { ImportedNote, ImporterId, ParsedImport } from './types';
import { ImportBudget, gunzipText, zipEntryBytes, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, opts?: Record<string, unknown>): string =>
  opts ? i18n.t(`importLog:places.${key}`, opts) : i18n.t(`importLog:places.${key}`);

const sharedMsg = (key: string, opts?: Record<string, unknown>): string =>
  opts ? i18n.t(`importLog:shared.${key}`, opts) : i18n.t(`importLog:shared.${key}`);

function safeIso(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms) || ms < 0 || ms > 4_102_444_800_000) return fallback;
  return new Date(ms).toISOString();
}

function cleanPathSegments(relPath: string): string[] {
  return relPath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
}

function dirFolderPath(relPath: string): string[] {
  const segs = cleanPathSegments(relPath);
  segs.pop();
  return segs;
}

function fileStem(relPath: string): string {
  const base = cleanPathSegments(relPath).pop() ?? relPath;
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).trim();
}

function sanitizeTag(raw: string | undefined): string | null {
  if (!raw) return null;
  const t = normalizeTag(raw.toLowerCase());
  return t || null;
}

function formatTrackNoteBody(item: ParsedGeoTrackItem, extraLines?: string[]): string {
  const parts: string[] = [];
  for (const { place, track } of trackMapBlocks(item.location, item.track)) {
    parts.push(`\`\`\`${MAP_FENCE}\n${mapFenceBodyWithTrack(place, track)}\n\`\`\``);
  }

  const stats: string[] = [];
  if (item.track.distanceM !== undefined && item.track.distanceM > 0) {
    stats.push(`**Distance:** ${formatTrackDistance(item.track.distanceM)}`);
  }
  if (item.track.elevationGainM !== undefined && item.track.elevationGainM > 0) {
    const loss = item.track.elevationLossM && item.track.elevationLossM > 0
      ? ` / -${formatTrackElevation(item.track.elevationLossM)}`
      : '';
    stats.push(`**Elevation:** +${formatTrackElevation(item.track.elevationGainM)}${loss}`);
  }
  const dur = item.track.movingSec ?? item.track.durationSec;
  if (dur !== undefined && dur > 0) {
    stats.push(`**${item.track.movingSec !== undefined ? 'Moving time' : 'Duration'}:** ${formatTrackDuration(dur)}`);
  }
  const avgSpd = effectiveAvgSpeedMs(item.track);
  if (avgSpd !== undefined) {
    const pace = formatTrackPace(avgSpd);
    const spd = formatTrackSpeed(avgSpd);
    if (pace && spd) stats.push(`**Pace / Speed:** ${pace} (${spd})`);
    else if (spd) stats.push(`**Speed:** ${spd}`);
  }
  if (item.track.avgHr !== undefined) {
    const maxPart = item.track.maxHr !== undefined ? ` (max ${item.track.maxHr})` : '';
    stats.push(`**Heart rate:** ${item.track.avgHr} bpm${maxPart}`);
  }
  if (item.track.avgPowerW !== undefined) {
    stats.push(`**Power:** ${item.track.avgPowerW} W`);
  }
  if (item.track.avgCadence !== undefined) {
    stats.push(`**Cadence:** ${item.track.avgCadence} spm`);
  }
  if (item.track.avgTempC !== undefined) {
    stats.push(`**Temp:** ${formatTrackTemp(item.track.avgTempC)}`);
  }
  if (item.track.calories !== undefined) {
    stats.push(`**Calories:** ${item.track.calories} kcal`);
  }
  if (item.track.maxEleM !== undefined) {
    stats.push(`**Max altitude:** ${formatTrackElevation(item.track.maxEleM)}`);
  }
  if (stats.length > 0) parts.push(stats.join(' · '));
  if (extraLines && extraLines.length > 0) parts.push(extraLines.join('\n'));
  if (item.description) parts.push(item.description);

  const namedWaypoints = (item.track.waypoints ?? []).filter((w) => w.name);
  if (namedWaypoints.length > 0) {
    const wpLines = namedWaypoints.map((w) => {
      const ele = w.ele !== undefined ? ` (${formatTrackElevation(w.ele)})` : '';
      const name = escapeMarkdownText((w.name ?? '').replace(/[\r\n]+/g, ' '));
      return `- [${name}](${osmUrl(w.lat, w.lng)})${ele}`;
    });
    parts.push(`## Waypoints\n\n${wpLines.join('\n')}`);
  }

  return parts.join('\n\n');
}

function placeLink(raw: string | undefined): string {
  if (!raw || !/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (!url.hostname) return '';
    const maps = ['maps.google.com', 'maps.app.goo.gl'].includes(url.hostname) ||
      (['google.com', 'www.google.com', 'goo.gl'].includes(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname));
    const label = maps ? 'Google Maps' : escapeMarkdownText(url.hostname);
    return `[${label}](${formatMarkdownLinkTarget(raw)})`;
  } catch {
    return '';
  }
}

function formatPlaceNoteBody(item: ParsedGeoPlaceItem): string {
  const parts: string[] = [];
  parts.push(`\`\`\`${MAP_FENCE}\n${mapFenceBodyWithTrack(item.location)}\n\`\`\``);
  if (item.address) parts.push(`**Address:** ${escapeTypedTags(item.address)}`);
  if (item.description) parts.push(item.description);

  const links: string[] = [
    `[OpenStreetMap](${osmUrl(item.location.lat, item.location.lng)})`,
    placeLink(item.url) || `[Google Maps](${googleMapsUrl(item.location.lat, item.location.lng)})`,
  ];
  parts.push(links.join(' · '));
  return parts.join('\n\n');
}

function toImportedNote(
  item: ParsedGeoItem,
  nowIso: string,
  opts?: { extraTags?: string[]; extraLines?: string[] },
): ImportedNote {
  const createdAt = safeIso(item.createdAt, nowIso);
  const tags: string[] = [];
  const pushTag = (raw: string | undefined) => {
    const t = sanitizeTag(raw);
    if (t && !tags.includes(t)) tags.push(t);
  };
  if (item.kind === 'track') pushTag(item.activityType);
  if (item.kind === 'place' && item.tags) {
    for (const t of item.tags) pushTag(t);
  }
  for (const t of opts?.extraTags ?? []) pushTag(t);

  const body =
    item.kind === 'track'
      ? formatTrackNoteBody(item, opts?.extraLines)
      : formatPlaceNoteBody(item);

  return {
    title: item.name,
    body,
    tags,
    createdAt,
    updatedAt: createdAt,
    trackers: { [LOCATION_KEY]: item.location },
    ...(item.folderPath && item.folderPath.length > 0 ? { folderPath: item.folderPath } : {}),
  };
}

function finalizePlacesImport(
  source: ImporterId,
  notes: ImportedNote[],
  stats: {
    tracks: number;
    places: number;
    leftOut: string[];
    skippedNoCoords: number;
    skippedInvalid: number;
    warnings: string[];
  },
): ParsedImport {
  const transforms: string[] = [];
  if (stats.tracks > 0) transforms.push(msg('importedTracks', { count: stats.tracks }));
  if (stats.places > 0) transforms.push(msg('importedPlaces', { count: stats.places }));

  const folderPaths = notes
    .map((n) => n.folderPath)
    .filter((p): p is string[] => Array.isArray(p) && p.length > 0)
    .map((p) => p.join('/'));
  const built = folderPaths.length > 0 ? buildFolderTree(folderPaths) : null;
  if (built && built.folders.length > 0) {
    let filed = 0;
    for (const n of notes) {
      if (n.folderPath && n.folderPath.length > 0) {
        const fid = built.dirToFolderId.get(n.folderPath.join('/'));
        if (fid) {
          n.folderId = fid;
          filed++;
        }
      }
    }
    transforms.push(
      msg('rebuiltFolders', {
        count: built.folders.length,
        filed: sharedMsg('filedNotes', { count: filed }),
      }),
    );
  }

  const warnings = [...stats.warnings];
  if (stats.skippedNoCoords > 0) warnings.push(msg('skippedNoCoords', { count: stats.skippedNoCoords }));
  if (stats.skippedInvalid > 0) warnings.push(msg('skippedInvalid', { count: stats.skippedInvalid }));
  for (const file of stats.leftOut) warnings.push(sharedMsg('partLeftOut', { file }));

  return {
    notes,
    warnings,
    transforms,
    source,
    ...(built && built.folders.length > 0 ? { folders: built.folders } : {}),
  };
}

function translateGeoError(err: unknown, wrongTypeKey: string): Error {
  const code = err instanceof Error ? err.message : '';
  if (code === 'DOCTYPE_REFUSED') return new Error(msg('doctypeRefused'));
  if (code === 'XML_PARSE_ERROR' || code === 'JSON_PARSE_ERROR' || code === 'NOT_GPX' || code === 'NOT_KML' || code === 'NOT_GEOJSON' || code === 'NOT_GMAPS_CSV') {
    return new Error(msg(wrongTypeKey));
  }
  return err instanceof Error ? err : new Error(msg(wrongTypeKey));
}

function isZipFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.zip') || lower.endsWith('.kmz') || file.type === 'application/zip' || file.type === 'application/vnd.google-earth.kmz';
}

/** `file` names the file in the import log when the items cap left part of it out. */
function appendItems(
  { items, truncated }: { items: readonly ParsedGeoItem[]; truncated?: true },
  file: string,
  notes: ImportedNote[],
  counters: { tracks: number; places: number; leftOut: string[] },
  nowIso: string,
  fallbackFolder?: string[],
): void {
  if (truncated) counters.leftOut.push(file);
  for (const raw of items) {
    const item: ParsedGeoItem =
      fallbackFolder && fallbackFolder.length > 0 && (!raw.folderPath || raw.folderPath.length === 0)
        ? { ...raw, folderPath: fallbackFolder }
        : raw;
    notes.push(toImportedNote(item, nowIso));
    if (item.kind === 'track') counters.tracks++;
    else counters.places++;
  }
}

async function readFileText(file: File): Promise<string> {
  return new TextDecoder().decode(await file.arrayBuffer());
}

// ------------------------------------------------------------------
// 1. GPX tracks (.gpx, .zip)
// ------------------------------------------------------------------

async function parseGpxRaw(file: File, onProgress?: (s: string) => void): Promise<ParsedImport> {
  const nowIso = new Date().toISOString();
  const notes: ImportedNote[] = [];
  const counters = { tracks: 0, places: 0, leftOut: [] as string[] };
  let skippedNoCoords = 0;
  let skippedInvalid = 0;
  const warnings: string[] = [];

  if (file.name.toLowerCase().endsWith('.zip')) {
    onProgress?.(sharedMsg('readingZip'));
    const budget = new ImportBudget();
    const zip = await openZip(file, budget);
    const entries = Object.keys(zip.files).filter((k) => !zip.files[k]!.dir && !isJunkEntry(k));
    const gpxEntries = entries.filter((k) => k.toLowerCase().endsWith('.gpx'));
    if (gpxEntries.length === 0) throw new Error(msg('noGpxInZip'));
    const prefix = commonRootPrefix(gpxEntries);

    for (let i = 0; i < gpxEntries.length; i++) {
      const path = gpxEntries[i]!;
      onProgress?.(sharedMsg('parsed', { done: i + 1, total: gpxEntries.length }));
      const text = await zipEntryText(zip.files[path]!);
      const rel = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path;
      try {
        const parsed = parseGpxXml(text, fileStem(rel) + '.gpx');
        skippedNoCoords += parsed.skippedNoCoords;
        skippedInvalid += parsed.skippedInvalid;
        appendItems(parsed, rel, notes, counters, nowIso, dirFolderPath(rel));
      } catch {
        skippedInvalid++;
      }
    }
  } else {
    onProgress?.(msg('readingGeo'));
    const text = await readFileText(file);
    try {
      const parsed = parseGpxXml(text, file.name);
      skippedNoCoords += parsed.skippedNoCoords;
      skippedInvalid += parsed.skippedInvalid;
      appendItems(parsed, file.name, notes, counters, nowIso);
    } catch (err) {
      throw translateGeoError(err, 'notGpx');
    }
  }

  if (notes.length === 0) throw new Error(msg('noGeoItems'));
  return finalizePlacesImport('gpx', notes, { ...counters, skippedNoCoords, skippedInvalid, warnings });
}

export const parseGpx = withBareLinks(parseGpxRaw);

// ------------------------------------------------------------------
// 2. Strava (.zip archive or standalone .gpx)
// ------------------------------------------------------------------

function formatStravaActivityLines(row: {
  activityType?: string;
  distanceRaw?: string;
  elevationRaw?: string;
  timeRaw?: string;
  elapsed: boolean;
  gear?: string;
}): string[] {
  const lines: string[] = [];
  const summary: string[] = [];
  if (row.activityType) summary.push(`**Activity:** ${escapeTypedTags(row.activityType)}`);
  if (row.distanceRaw) {
    const km = Number(row.distanceRaw);
    if (Number.isFinite(km) && km > 0) summary.push(`**Distance:** ${formatTrackDistance(km * 1000)}`);
  }
  if (row.elevationRaw) {
    const m = Number(row.elevationRaw);
    if (Number.isFinite(m) && m > 0) summary.push(`**Elevation gain:** +${formatTrackElevation(m)}`);
  }
  if (row.timeRaw) {
    const sec = Number(row.timeRaw);
    if (Number.isFinite(sec) && sec > 0) {
      const label = row.elapsed ? escapeMarkdownText(i18n.t('notes:location.statDuration')) : 'Moving time';
      summary.push(`**${label}:** ${formatTrackDuration(sec)}`);
    }
  }
  if (summary.length > 0) lines.push(summary.join(' · '));
  if (row.gear) lines.push(`**Gear:** ${escapeTypedTags(row.gear)}`);
  return lines;
}

async function parseStravaRaw(file: File, onProgress?: (s: string) => void): Promise<ParsedImport> {
  const nowIso = new Date().toISOString();
  const notes: ImportedNote[] = [];
  const counters = { tracks: 0, places: 0, leftOut: [] as string[] };
  let skippedNoCoords = 0;
  let skippedInvalid = 0;
  const warnings: string[] = [];

  if (!file.name.toLowerCase().endsWith('.zip')) {
    // Standalone .gpx exported from Strava.
    onProgress?.(msg('readingGeo'));
    const text = await readFileText(file);
    try {
      const parsed = parseGpxXml(text, file.name);
      skippedNoCoords += parsed.skippedNoCoords;
      skippedInvalid += parsed.skippedInvalid;
      appendItems(parsed, file.name, notes, counters, nowIso);
    } catch (err) {
      throw translateGeoError(err, 'notStrava');
    }
    if (notes.length === 0) throw new Error(msg('noGeoItems'));
    return finalizePlacesImport('strava', notes, { ...counters, skippedNoCoords, skippedInvalid, warnings });
  }

  onProgress?.(sharedMsg('readingZip'));
  const budget = new ImportBudget();
  const zip = await openZip(file, budget);
  const allEntries = Object.keys(zip.files).filter((k) => !zip.files[k]!.dir && !isJunkEntry(k));
  const prefix = commonRootPrefix(allEntries);

  // Map normalized relative paths -> original zip keys for O(1) activity lookup.
  const entryByRel = new Map<string, string>();
  for (const key of allEntries) {
    const rel = (prefix && key.startsWith(prefix) ? key.slice(prefix.length) : key).replace(/\\/g, '/').toLowerCase();
    entryByRel.set(rel, key);
  }

  const csvKey = entryByRel.get('activities.csv');
  const usedKeys = new Set<string>();
  let unsupportedTrackCount = 0;

  if (csvKey) {
    const csvText = await zipEntryText(zip.files[csvKey]!);
    const { header, rows } = await readCsvTable(new File([csvText], 'activities.csv', { type: 'text/csv' }));
    const col = (names: string[]) => header.findIndex((h) => names.includes(h.trim().toLowerCase()));
    const nameIdx = col(['activity name', 'name']);
    const typeIdx = col(['activity type', 'type']);
    const dateIdx = col(['activity date', 'date']);
    const descIdx = col(['activity description', 'description']);
    const fileIdx = col(['filename', 'file']);
    const distIdx = col(['distance']);
    const eleIdx = col(['elevation gain']);
    const movingIdx = col(['moving time']);
    const elapsedIdx = col(['elapsed time']);
    const gearIdx = col(['activity gear', 'gear']);
    const calIdx = col(['calories']);

    for (let i = 0; i < rows.length; i++) {
      onProgress?.(sharedMsg('parsed', { done: i + 1, total: rows.length }));
      const row = rows[i]!;
      const title = (nameIdx >= 0 ? row[nameIdx] : '')?.trim() || 'Strava Activity';
      const activityType = (typeIdx >= 0 ? row[typeIdx] : '')?.trim() || undefined;
      const description = (descIdx >= 0 ? row[descIdx] : '')?.trim() || undefined;
      const createdAt = safeIso(dateIdx >= 0 ? row[dateIdx]?.trim() : undefined, nowIso);
      const gear = (gearIdx >= 0 ? row[gearIdx] : '')?.trim() || undefined;
      const calRaw = calIdx >= 0 ? Number((row[calIdx] ?? '').trim()) : NaN;
      const csvCalories = Number.isFinite(calRaw) && calRaw >= 1 && calRaw <= 50000 ? Math.round(calRaw) : undefined;
      const relFile = (fileIdx >= 0 ? row[fileIdx] : '')?.trim().replace(/\\/g, '/') ?? '';

      const extraTags: string[] = [];
      const sportTag = sanitizeTag(activityType);
      if (sportTag) extraTags.push(sportTag);

      let matchedTrack: { track: GeoTrack; location: NoteLocation } | null = null;
      if (relFile) {
        const lowerRel = relFile.toLowerCase();
        const zipKey = entryByRel.get(lowerRel);
        if (zipKey && (lowerRel.endsWith('.gpx') || lowerRel.endsWith('.gpx.gz'))) {
          usedKeys.add(zipKey);
          try {
            const gpxText = lowerRel.endsWith('.gpx.gz')
              ? await gunzipText(await zipEntryBytes(zip.files[zipKey]!), zipKey)
              : await zipEntryText(zip.files[zipKey]!);
            const gpx = parseGpxXml(gpxText, fileStem(relFile) + '.gpx');
            if (gpx.truncated) counters.leftOut.push(relFile);
            const first = gpx.items.find((it): it is ParsedGeoTrackItem => it.kind === 'track');
            if (first) {
              const track = csvCalories !== undefined && first.track.calories === undefined
                ? { ...first.track, calories: csvCalories }
                : first.track;
              matchedTrack = { track, location: { ...first.location, label: title } };
            }
          } catch {
            skippedInvalid++;
          }
        } else if (/\.(fit|tcx)(\.gz)?$/i.test(lowerRel)) {
          unsupportedTrackCount++;
        }
      }

      if (matchedTrack) {
        const item: ParsedGeoTrackItem = {
          kind: 'track',
          name: title,
          ...(description ? { description: escapeTypedTags(description) } : {}),
          ...(activityType ? { activityType } : {}),
          folderPath: ['Strava'],
          createdAt: matchedTrack.track.startedAt ?? createdAt,
          track: matchedTrack.track,
          location: matchedTrack.location,
        };
        const gearLine = gear ? [`**Gear:** ${escapeTypedTags(gear)}`] : undefined;
        notes.push(toImportedNote(item, nowIso, { extraTags, extraLines: gearLine }));
        counters.tracks++;
      } else {
        // Still import the Strava activity note even when its binary .fit track is skipped or absent.
        const moving = movingIdx >= 0 ? Number(row[movingIdx]) : NaN;
        const timeIdx = Number.isFinite(moving) && moving > 0 ? movingIdx : elapsedIdx;
        const lines = formatStravaActivityLines({
          activityType,
          distanceRaw: distIdx >= 0 ? row[distIdx] : undefined,
          elevationRaw: eleIdx >= 0 ? row[eleIdx] : undefined,
          timeRaw: timeIdx >= 0 ? row[timeIdx] : undefined,
          elapsed: timeIdx === elapsedIdx,
          gear,
        });
        if (description) lines.push(escapeTypedTags(description));
        notes.push({
          title,
          body: lines.join('\n\n'),
          tags: extraTags,
          createdAt,
          updatedAt: createdAt,
          folderPath: ['Strava'],
        });
      }
    }
  }

  // Also read any loose .gpx / .gpx.gz files not referenced by activities.csv.
  const leftoverGpx = allEntries.filter(
    (k) => !usedKeys.has(k) && (k.toLowerCase().endsWith('.gpx') || k.toLowerCase().endsWith('.gpx.gz')),
  );
  for (const key of leftoverGpx) {
    try {
      const gpxText = key.toLowerCase().endsWith('.gpx.gz')
        ? await gunzipText(await zipEntryBytes(zip.files[key]!), key)
        : await zipEntryText(zip.files[key]!);
      const parsed = parseGpxXml(gpxText, fileStem(key) + '.gpx');
      appendItems(parsed, key, notes, counters, nowIso, ['Strava']);
    } catch {
      skippedInvalid++;
    }
  }

  if (unsupportedTrackCount > 0) {
    warnings.push(msg('stravaUnsupportedTracks', { count: unsupportedTrackCount }));
  }

  if (notes.length === 0) throw new Error(msg('notStrava'));
  return finalizePlacesImport('strava', notes, { ...counters, skippedNoCoords, skippedInvalid, warnings });
}

export const parseStrava = withBareLinks(parseStravaRaw);

// ------------------------------------------------------------------
// 3. Google Maps (Takeout .zip, Saved Places .json, Saved/*.csv, My Maps .kml/.kmz)
// ------------------------------------------------------------------

async function parseGoogleMapsRaw(file: File, onProgress?: (s: string) => void): Promise<ParsedImport> {
  const nowIso = new Date().toISOString();
  const notes: ImportedNote[] = [];
  const counters = { tracks: 0, places: 0, leftOut: [] as string[] };
  let skippedNoCoords = 0;
  let skippedInvalid = 0;
  let unlocatedCsvCount = 0;
  const warnings: string[] = [];

  const lower = file.name.toLowerCase();

  const handleCsv = async (csvText: string, listName: string, fileName: string) => {
    const parsed = await parseGoogleMapsCsv(csvText, listName);
    appendItems(parsed, fileName, notes, counters, nowIso);
    for (const u of parsed.unlocated) {
      unlocatedCsvCount++;
      const lines: string[] = [];
      if (u.note) lines.push(u.note);
      const link = placeLink(u.url);
      if (link) lines.push(link);
      notes.push({
        title: u.name,
        body: lines.join('\n\n'),
        tags: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        ...(u.folderPath ? { folderPath: u.folderPath } : {}),
      });
    }
  };

  if (isZipFile(file)) {
    onProgress?.(sharedMsg('readingZip'));
    const budget = new ImportBudget();
    const zip = await openZip(file, budget);
    const entries = Object.keys(zip.files).filter((k) => !zip.files[k]!.dir && !isJunkEntry(k));
    // A generic Title column is enough to parse a saved list. In Takeout the
    // product folder distinguishes it from another product's export.
    const entriesWithProduct = entries.map((path) => {
      const folders = dirFolderPath(path).map((part) => part.toLowerCase());
      const takeout = folders.indexOf('takeout');
      return { path, product: takeout < 0 ? undefined : folders[takeout + 1] ?? '' };
    });
    const geoEntries = entriesWithProduct.filter(({ path, product }) =>
      /\.(json|geojson|kml)$/i.test(path) || (/\.csv$/i.test(path) && (product === undefined ||
        /^(?:saved|maps(?: \(.*\))?|google maps(?: \(.*\))?|my maps)$/.test(product))),
    ).map(({ path }) => path);
    if (geoEntries.length === 0) throw new Error(msg('notGoogleMaps'));

    for (let i = 0; i < geoEntries.length; i++) {
      const path = geoEntries[i]!;
      onProgress?.(sharedMsg('parsed', { done: i + 1, total: geoEntries.length }));
      const lp = path.toLowerCase();
      const text = await zipEntryText(zip.files[path]!);
      const stem = fileStem(path) || 'Saved Places';
      try {
        if (lp.endsWith('.kml')) {
          const parsed = parseKmlXml(text, stem + '.kml');
          skippedNoCoords += parsed.skippedNoCoords;
          appendItems(parsed, path, notes, counters, nowIso, [stem]);
        } else if (lp.endsWith('.csv')) {
          await handleCsv(text, stem, path);
        } else if (lp.endsWith('.json') || lp.endsWith('.geojson')) {
          // Skip non-geo Takeout metadata files silently when inside a Takeout zip.
          if (!text.includes('"FeatureCollection"') && !text.includes('"Feature"')) continue;
          const parsed = parseGeoJson(text, stem + '.json', [stem]);
          skippedNoCoords += parsed.skippedNoCoords;
          skippedInvalid += parsed.skippedInvalid;
          appendItems(parsed, path, notes, counters, nowIso);
        }
      } catch {
        skippedInvalid++;
      }
    }
  } else {
    onProgress?.(msg('readingGeo'));
    const text = await readFileText(file);
    const stem = fileStem(file.name) || 'Saved Places';
    try {
      if (lower.endsWith('.kml')) {
        const parsed = parseKmlXml(text, file.name);
        skippedNoCoords += parsed.skippedNoCoords;
        appendItems(parsed, file.name, notes, counters, nowIso, [stem]);
      } else if (lower.endsWith('.csv')) {
        await handleCsv(text, stem, file.name);
      } else {
        const parsed = parseGeoJson(text, file.name, [stem]);
        skippedNoCoords += parsed.skippedNoCoords;
        skippedInvalid += parsed.skippedInvalid;
        appendItems(parsed, file.name, notes, counters, nowIso);
      }
    } catch (err) {
      throw translateGeoError(err, 'notGoogleMaps');
    }
  }

  if (unlocatedCsvCount > 0) {
    warnings.push(msg('googleCsvNoCoords', { count: unlocatedCsvCount }));
  }

  if (notes.length === 0) throw new Error(msg('notGoogleMaps'));
  return finalizePlacesImport('google-maps', notes, { ...counters, skippedNoCoords, skippedInvalid, warnings });
}

export const parseGoogleMaps = withBareLinks(parseGoogleMapsRaw);

// ------------------------------------------------------------------
// 4. Organic Maps (.kmz, .kml, .gpx, .zip)
// ------------------------------------------------------------------

async function parseKmlOrGpxArchive(
  source: ImporterId,
  wrongTypeKey: string,
  file: File,
  onProgress?: (s: string) => void,
): Promise<ParsedImport> {
  const nowIso = new Date().toISOString();
  const notes: ImportedNote[] = [];
  const counters = { tracks: 0, places: 0, leftOut: [] as string[] };
  let skippedNoCoords = 0;
  let skippedInvalid = 0;
  const warnings: string[] = [];

  const lower = file.name.toLowerCase();

  if (isZipFile(file)) {
    onProgress?.(sharedMsg('readingZip'));
    const budget = new ImportBudget();
    const zip = await openZip(file, budget);
    const entries = Object.keys(zip.files).filter((k) => !zip.files[k]!.dir && !isJunkEntry(k));
    const geoEntries = entries.filter((k) => /\.(kml|gpx|geojson|json)$/i.test(k));
    if (geoEntries.length === 0) throw new Error(msg(wrongTypeKey));
    const prefix = commonRootPrefix(geoEntries);

    for (let i = 0; i < geoEntries.length; i++) {
      const path = geoEntries[i]!;
      onProgress?.(sharedMsg('parsed', { done: i + 1, total: geoEntries.length }));
      const lp = path.toLowerCase();
      const text = await zipEntryText(zip.files[path]!);
      const rel = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path;
      const fallback = lower.endsWith('.kmz') ? [fileStem(file.name)] : dirFolderPath(rel);
      try {
        if (lp.endsWith('.kml')) {
          const parsed = parseKmlXml(text, fileStem(rel) + '.kml');
          skippedNoCoords += parsed.skippedNoCoords;
          appendItems(parsed, rel, notes, counters, nowIso, fallback);
        } else if (lp.endsWith('.gpx')) {
          const parsed = parseGpxXml(text, fileStem(rel) + '.gpx');
          skippedNoCoords += parsed.skippedNoCoords;
          skippedInvalid += parsed.skippedInvalid;
          appendItems(parsed, rel, notes, counters, nowIso, fallback);
        } else if (lp.endsWith('.geojson') || lp.endsWith('.json')) {
          const parsed = parseGeoJson(text, fileStem(rel) + '.geojson', fallback);
          skippedNoCoords += parsed.skippedNoCoords;
          skippedInvalid += parsed.skippedInvalid;
          appendItems(parsed, rel, notes, counters, nowIso);
        }
      } catch {
        skippedInvalid++;
      }
    }
  } else {
    onProgress?.(msg('readingGeo'));
    const text = await readFileText(file);
    try {
      if (lower.endsWith('.gpx')) {
        const parsed = parseGpxXml(text, file.name);
        skippedNoCoords += parsed.skippedNoCoords;
        skippedInvalid += parsed.skippedInvalid;
        appendItems(parsed, file.name, notes, counters, nowIso);
      } else if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        const parsed = parseGeoJson(text, file.name);
        skippedNoCoords += parsed.skippedNoCoords;
        skippedInvalid += parsed.skippedInvalid;
        appendItems(parsed, file.name, notes, counters, nowIso);
      } else {
        const parsed = parseKmlXml(text, file.name);
        skippedNoCoords += parsed.skippedNoCoords;
        appendItems(parsed, file.name, notes, counters, nowIso);
      }
    } catch (err) {
      throw translateGeoError(err, wrongTypeKey);
    }
  }

  if (notes.length === 0) throw new Error(msg('noGeoItems'));
  return finalizePlacesImport(source, notes, { ...counters, skippedNoCoords, skippedInvalid, warnings });
}

export const parseOrganicMaps = withBareLinks((file: File, onProgress?: (s: string) => void) =>
  parseKmlOrGpxArchive('organic-maps', 'notOrganicMaps', file, onProgress),
);

export const parseKmlGeoJson = withBareLinks((file: File, onProgress?: (s: string) => void) =>
  parseKmlOrGpxArchive('kml-geojson', 'notKmlGeoJson', file, onProgress),
);
