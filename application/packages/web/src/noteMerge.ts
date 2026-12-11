/**
 * The per-field merge of two versions of one note against the version this
 * device last synced, its base. Pure: no database and no network, so
 * a test drives every branch directly.
 *
 * sync.ts runs it when a push finds that the server row is no longer the
 * generation this device synced, and useSyncOrchestrator.ts runs it again
 * when the person answers the conflict dialog, over the row as it stands
 * then.
 *
 */
import type { EncryptedPayload, NoteType } from '@notes/shared';
import type { LocalNote } from './db';
import { canonical, isMergedTrackerKey, mergeTrackers, trackersEqual } from './trackerTypes';
import { sameContent } from './editStamp';
import { isRecord } from './isRecord';
import { HEALTH_METRIC_IDS, HEALTH_METRIC_SET, type HealthMetricId } from './healthSyncTypes';

/** A note's encrypted payload with every field present, flags as booleans. */
export interface NoteFields {
  title: string;
  body: string;
  tags: string[];
  trashed: boolean;
  starred: boolean;
  locked: boolean;
  pinProtected: boolean;
  type: NoteType;
  folderId: string | null;
  trackers: Record<string, unknown> | undefined;
  archived: boolean;
}

/** Every field but the body: the part the merge always settles itself. */
type NoteRest = Omit<NoteFields, 'body'>;

/** The fields the merge compares, in payload order. */
export const NOTE_FIELDS = [
  'title',
  'body',
  'tags',
  'trashed',
  'starred',
  'locked',
  'pinProtected',
  'type',
  'folderId',
  'trackers',
  'archived',
] as const;
type FieldName = (typeof NOTE_FIELDS)[number];

/**
 * What this device last synced of a note: one fingerprint per field, one
 * per tag, and the nonce of the server generation they describe. A
 * fingerprint answers one question, whether a field changed since that
 * generation, which is all a three-way merge asks, so no second copy of the
 * content is kept. At rest the base is sealed beside the row (localSeal.ts).
 */
export interface SyncBase {
  v: 1;
  /** Nonce of the server generation the fingerprints describe. */
  n: string;
  f: Record<FieldName, string>;
  /** One fingerprint per tag, for the set merge. */
  t: string[];
  /** The day a journal entry is for, `journalDate` and `backfilled` as one
   *  pair, so a tracker merge can tell which side moved the entry. Absent on
   *  a base written before the field: the merge then takes the later stamp. */
  d?: string;
  /** The tracker values without that pair, so a side that only moved the day
   *  gives the day and nothing else. Absent on an older base: per key. */
  r?: string;
  /** One fingerprint per tracker key, the day pair aside, so a merge where
   *  both sides changed the trackers still takes each key from the side that
   *  changed it. Absent on an older base: a key both sides hold goes to the
   *  local side, as mergeTrackers decides. */
  k?: Record<string, string>;
  /** The `updated_at` of that generation. A conflict read that meets a server
   *  row older than it is meeting a rollback (sync.ts). Absent on a base
   *  written before the field, or when the stamp is not known. */
  a?: string;
  /** The body of that generation, kept only while a text note holds a body
   *  edit not yet synced, so the conflict path can merge the two sides line
   *  by line (bodyMerge.ts). Every sync landing writes a fresh base without
   *  it. Absent on a clean row, over `BASE_BODY_MAX_CHARS`, and on any base
   *  written before the field. Sealed with the rest of the base at rest. */
  b?: string;
}

/** The longest body kept as `SyncBase.b`, in UTF-16 code units. A longer
 *  body never merges line by line; its conflict opens the dialog. */
export const BASE_BODY_MAX_CHARS = 256_000;

/**
 * A 53-bit string hash in base 36 (the cyrb53 construction, public
 * domain), seeded per kind of value. It is only ever compared with the
 * same row's own fingerprints, so a collision can hide one change to one
 * field, at odds near 2^-53 per comparison. Not a security primitive, and
 * it needs none.
 */
export function hash53(seed: number, s: string): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Strings hash as they are, with no copy of a long body; anything else
 *  hashes as stable JSON under another seed, so the two never meet. */
export function fingerprint(value: unknown): string {
  return typeof value === 'string' ? hash53(1, value) : hash53(2, canonical(value));
}

/** True when a local row's title differs from the last synced generation's base. */
export function titleChangedSinceBase(title: string, base: SyncBase | undefined): boolean {
  return base !== undefined && fingerprint(title) !== base.f.title;
}

/** A missing tracker payload and an empty one are the same payload. */
function comparable(fields: NoteFields, name: FieldName): unknown {
  return name === 'trackers' ? (fields.trackers ?? {}) : fields[name];
}

/** The pair that says which day a journal entry is for. */
function dayPair(trackers: Record<string, unknown> | undefined): string {
  return fingerprint([trackers?.journalDate ?? null, trackers?.backfilled ?? null]);
}

/** Every tracker value but that pair. */
function dayless(trackers: Record<string, unknown> | undefined): string {
  const { journalDate: _day, backfilled: _back, ...rest } = trackers ?? {};
  return fingerprint(rest);
}

export function buildSyncBase(fields: NoteFields, nonce: string, at?: string): SyncBase {
  const f = {} as Record<FieldName, string>;
  for (const name of NOTE_FIELDS) f[name] = fingerprint(comparable(fields, name));
  return {
    v: 1,
    n: nonce,
    f,
    t: fields.tags.map(fingerprint),
    d: dayPair(fields.trackers),
    r: dayless(fields.trackers),
    k: perKey(fields.trackers),
    ...(at !== undefined ? { a: at } : {}),
  };
}

/** A fingerprint of each tracker value, the day pair aside. Also records
 *  sub-key fingerprints for `sleep.hours`, `sleep.quality`, and
 *  `healthSync.<metric>` alongside their top-level hashes so 3-way merge can
 *  reconcile sub-fields without breaking pre-upgrade SyncBase rows. */
function perKey(trackers: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(trackers ?? {})) {
    if (key === 'journalDate' || key === 'backfilled' || value === undefined) continue;
    out[key] = fingerprint(value);
  }
  const sleep = trackers?.sleep;
  if (isRecord(sleep)) {
    if (sleep.hours !== undefined) out['sleep.hours'] = fingerprint(sleep.hours);
    if (sleep.quality !== undefined) out['sleep.quality'] = fingerprint(sleep.quality);
  }
  const hs = trackers?.healthSync;
  if (isRecord(hs)) {
    for (const [m, entry] of Object.entries(hs)) {
      if (entry !== undefined) out[`healthSync.${m}`] = fingerprint(entry);
    }
  }
  return out;
}

/** True when `trackers[metric]` currently equals its Health Sync provenance value. */
function isHealthAutoOwned(trackers: Record<string, unknown> | undefined, metric: HealthMetricId): boolean {
  const hs = isRecord(trackers?.healthSync) ? trackers.healthSync[metric] : undefined;
  if (!isRecord(hs)) return false;
  const val = metric === 'sleep'
    ? (isRecord(trackers?.sleep) ? trackers.sleep.hours : undefined)
    : trackers?.[metric];
  return val !== undefined && canonical(val) === canonical(hs.v);
}

/** True when a side holds a manual edit or a deliberate user clear (absent
 *  value while Health Sync provenance remembers a prior synced write). For
 *  `sleep` the provenance must carry the clear mark `c`: a reader below
 *  0.885.0 drops an hours-only `sleep`, and that gap is not the person's. */
function isManualOrCleared(trackers: Record<string, unknown> | undefined, metric: HealthMetricId): boolean {
  const hs = isRecord(trackers?.healthSync) ? trackers.healthSync[metric] : undefined;
  const val = metric === 'sleep'
    ? (isRecord(trackers?.sleep) ? trackers.sleep.hours : undefined)
    : trackers?.[metric];
  if (val !== undefined) return !isRecord(hs) || canonical(val) !== canonical(hs.v);
  return isRecord(hs) && (hs.c === true || metric !== 'sleep');
}

/** True when a side automatically retracted a synced metric along with its
 *  `healthSync` provenance (distinct from a manual clear, which keeps the
 *  provenance entry to block re-sync). */
function isHealthAutoRetracted(
  trackers: Record<string, unknown> | undefined,
  metric: HealthMetricId,
  hadBaseHealthSync: boolean,
): boolean {
  if (!hadBaseHealthSync) return false;
  const hs = isRecord(trackers?.healthSync) ? trackers.healthSync[metric] : undefined;
  const val = metric === 'sleep'
    ? (isRecord(trackers?.sleep) ? trackers.sleep.hours : undefined)
    : trackers?.[metric];
  return val === undefined && !isRecord(hs);
}

/**
 * A field's fingerprint in the base. `archived` came after the first bases
 * were written, and no row was archived then, so a base without it means
 * "not archived" rather than "no base": every stored base stays usable.
 */
function baseFingerprint(base: SyncBase, name: FieldName): string {
  return base.f[name] ?? (name === 'archived' ? fingerprint(false) : '');
}

/**
 * The stored base, when the row may merge against it: well formed, and
 * describing the generation the row records as synced. A base left behind
 * by a writer that moved `syncedNonce` without it (an older bundle's push,
 * a restore) reads as no base, never as a wrong one.
 */
export function trustedBase(raw: unknown, syncedNonce: string | undefined): SyncBase | undefined {
  if (syncedNonce == null || raw === null || typeof raw !== 'object') return undefined;
  const b = raw as Partial<SyncBase>;
  if (b.v !== 1 || b.n !== syncedNonce || !b.f || typeof b.f !== 'object') return undefined;
  if (!Array.isArray(b.t) || !b.t.every((x) => typeof x === 'string')) return undefined;
  if (b.d !== undefined && typeof b.d !== 'string') return undefined;
  if (b.r !== undefined && typeof b.r !== 'string') return undefined;
  if (b.a !== undefined && typeof b.a !== 'string') return undefined;
  if (b.b !== undefined && typeof b.b !== 'string') return undefined;
  if (b.k !== undefined && (b.k === null || typeof b.k !== 'object' || Array.isArray(b.k) || !Object.values(b.k).every((x) => typeof x === 'string'))) {
    return undefined;
  }
  const f = b.f as Record<string, unknown>;
  if (!NOTE_FIELDS.every((name) => typeof f[name] === 'string' || (name === 'archived' && f[name] === undefined))) {
    return undefined;
  }
  return b as SyncBase;
}

/** A local row's payload, exactly as the push encrypts it. */
export function fieldsOfLocal(
  n: Pick<LocalNote, 'title' | 'body' | 'tags' | 'trashed' | 'starred' | 'locked' | 'pinProtected' | 'type' | 'folderId' | 'trackers' | 'archived'>,
): NoteFields {
  return {
    title: n.title,
    body: n.body,
    tags: n.tags,
    trashed: n.trashed === 1,
    starred: n.starred === 1,
    locked: n.locked === 1,
    pinProtected: n.pinProtected === 1,
    type: n.type ?? 'note',
    folderId: n.folderId ?? null,
    trackers: n.trackers,
    archived: n.archived === 1,
  };
}

/**
 * A decrypted server payload, with the defaults older ciphertexts need.
 *
 * A payload without `archived` came from a client that predates Archive and
 * rebuilt the note without the field, or from a current device that took the
 * row from one and never learned the flag (sync.ts archiveUnknownOf); every
 * writer that knows the flag states it. That
 * writer said nothing about Archive, so the reader keeps what it already
 * knows (`archivedIfAbsent`: the local row's flag) instead of reading an
 * unarchive into the omission.
 */
export function fieldsOfPayload(p: EncryptedPayload, archivedIfAbsent = false): NoteFields {
  return {
    title: p.title,
    body: p.body,
    tags: p.tags,
    trashed: p.trashed,
    starred: p.starred,
    locked: p.locked ?? false,
    pinProtected: p.pinProtected ?? false,
    type: p.type ?? 'note',
    folderId: p.folderId ?? null,
    trackers: p.trackers,
    archived: p.archived ?? archivedIfAbsent,
  };
}

/** The server side of a queued conflict (sync.ts NoteConflict). */
export function serverFieldsOf(c: {
  serverTitle: string;
  serverBody: string;
  serverTags: string[];
  serverTrackers?: Record<string, unknown>;
  serverStarred: boolean;
  serverTrashed: boolean;
  serverLocked: boolean;
  serverPinProtected: boolean;
  serverType: NoteType;
  serverFolderId: string | null;
  serverArchived: boolean;
}): NoteFields {
  return {
    title: c.serverTitle,
    body: c.serverBody,
    tags: c.serverTags,
    trashed: c.serverTrashed,
    starred: c.serverStarred,
    locked: c.serverLocked,
    pinProtected: c.serverPinProtected,
    type: c.serverType,
    folderId: c.serverFolderId,
    trackers: c.serverTrackers,
    archived: c.serverArchived,
  };
}

/** The fields as a local row stores them. */
export function localPatchOf(f: NoteFields): Pick<
  LocalNote,
  'title' | 'body' | 'tags' | 'trashed' | 'starred' | 'locked' | 'pinProtected' | 'type' | 'folderId' | 'trackers' | 'archived'
> {
  return {
    title: f.title,
    body: f.body,
    tags: f.tags,
    trashed: f.trashed ? 1 : 0,
    starred: f.starred ? 1 : 0,
    locked: f.locked ? 1 : 0,
    pinProtected: f.pinProtected ? 1 : 0,
    type: f.type,
    folderId: f.folderId,
    trackers: f.trackers,
    archived: f.archived ? 1 : 0,
  };
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function fieldsEqual(a: NoteFields, b: NoteFields): boolean {
  return (
    a.title === b.title &&
    a.body === b.body &&
    sameList(a.tags, b.tags) &&
    a.trashed === b.trashed &&
    a.starred === b.starred &&
    a.locked === b.locked &&
    a.pinProtected === b.pinProtected &&
    a.type === b.type &&
    a.folderId === b.folderId &&
    a.archived === b.archived &&
    trackersEqual(a.trackers, b.trackers)
  );
}

/** The later of two stamps, read as instants: a server stamp and a local
 *  one can be written in different formats for the same moment. */
export function laterStamp(a: string, b: string): string {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(tb)) return a;
  if (!Number.isFinite(ta)) return b;
  return ta >= tb ? a : b;
}

/** Two stamps compared as instants: negative when `a` is earlier, 0 for the
 *  same moment, positive when later. A server stamp (`...581+00:00`) and a
 *  local one (`...581Z`) spell one moment differently, and an imported date
 *  (`3 Jan 2024`) sorts after every `2026-...` stamp as text, so a string
 *  compare skipped real edits (external report, 2026-10-24). A stamp that does
 *  not parse is earlier than one that does: `infinity`, written to every row
 *  by a session with no key, sorted after every real stamp as text, so each
 *  device kept its own copy and skipped the others' edits for good (beta #203
 *  item 3). Two stamps that do not parse keep the text order. */
export function compareStamps(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) return ta - tb;
  if (Number.isFinite(ta)) return 1;
  if (Number.isFinite(tb)) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A local stamp in the form the server's timestamptz column accepts. A note
 *  imported before import/apply.ts read stamps as instants keeps the text its
 *  file had, and Postgres refuses a bare year (`2020`), so that note failed
 *  its insert on every push and never backed up (22007 in the logs,
 *  2026-11-17). An ISO date-time is sent as written; any other text that
 *  parses goes as the same instant in ISO; text that does not parse is sent
 *  as written, as before. */
export function serverStamp(stamp: string): string {
  if (/^\d{4}-\d{2}-\d{2}T/.test(stamp)) return stamp;
  const at = Date.parse(stamp);
  return Number.isFinite(at) ? new Date(at).toISOString() : stamp;
}

/** The creation stamp a push sends. A year past 9999 (or before 1) has no
 *  form the server's column accepts, and the note would fail every push; it goes
 *  as the note's update stamp instead. */
export function serverCreatedAt(note: { createdAt: string; updatedAt: string }): string {
  const year = new Date(Date.parse(note.createdAt)).getUTCFullYear();
  return serverStamp(year > 9999 || year < 1 ? note.updatedAt : note.createdAt);
}

/** One side of a merge: its payload and the stamps its row carries. */
export interface MergeSide {
  fields: NoteFields;
  updatedAt: string;
  /** The side's "last edited" stamp, when its row or payload carries one. */
  editedAt?: string;
}

/**
 * The "last edited" stamp of a merged note, by the content rule of
 * editStamp.ts. A side's stamp is explicit when its row or payload carries
 * `editedAt`, and inferred (its `updatedAt`) when not. An inferred stamp can
 * be a metadata write, so an explicit one wins.
 * Content equal to both sides keeps the later explicit stamp, or this
 * device's own when neither side has one; content equal to one side takes
 * that side's stamp; content that mixes both takes the later of the two.
 */
export function mergedEditedAt(local: MergeSide, server: MergeSide, merged: NoteFields): string {
  const own = (side: MergeSide) => side.editedAt ?? side.updatedAt;
  const fromLocal = sameContent(merged, local.fields);
  const fromServer = sameContent(merged, server.fields);
  if (fromLocal && fromServer) {
    if (local.editedAt && server.editedAt) return laterStamp(local.editedAt, server.editedAt);
    return server.editedAt ?? own(local);
  }
  if (fromLocal) return own(local);
  if (fromServer) return own(server);
  return laterStamp(own(local), own(server));
}

/**
 * Whether a merged "last edited" stamp differs from the one the server's
 * payload carries, so equal fields still need a write for every device to
 * show one date. A payload without the stamp is left as it is: its readers
 * infer one from the row.
 */
export function editStampMoves(editedAt: string, serverEditedAt: string | undefined): boolean {
  if (serverEditedAt === undefined) return false;
  const a = Date.parse(editedAt);
  const b = Date.parse(serverEditedAt);
  // The same instant written two ways is the same date.
  return Number.isNaN(a) || Number.isNaN(b) ? editedAt !== serverEditedAt : a !== b;
}

/**
 * Merge the local and the server version of a note, field by field.
 *
 * With a base: a field unchanged on both sides keeps its value; changed on
 * one side only, it takes that side; changed on both to the same value, it
 * takes that value. Changed on both to different values: the body is the
 * dialog's question (`body` null), tags merge as a set against the base,
 * trackers go through mergeTrackers, and every other field takes the side
 * whose row carries the later stamp. Without a base, a field equal on both
 * sides is kept and one that differs is decided as if both had changed it,
 * except tags, which cannot set-merge without a base and take the later
 * stamp. Trackers still go through mergeTrackers, the rule written for
 * exactly the case where no base says which side moved. An equal stamp
 * favours the server, which every other device already holds.
 *
 * The day a journal entry is for (`journalDate` with `backfilled`) is no
 * tracker value to keep per key: when both sides changed the trackers, the
 * side that moved the day against the base gives it, and when both moved it,
 * or the base predates its fingerprint, the later stamp does. Otherwise a mood
 * logged on the old day would undo the move made on another device. The other
 * values come whole from the one side that changed them, so a side that only
 * moved the day cannot put its older values back; when both changed them, or
 * the base predates that fingerprint, they merge per key (mergeTrackers).
 */
export function mergeNoteFields(
  base: SyncBase | undefined,
  local: MergeSide,
  server: MergeSide,
): { rest: NoteRest; body: string | null } {
  const localLater = Date.parse(local.updatedAt) > Date.parse(server.updatedAt);
  const changed = (name: FieldName, fields: NoteFields) =>
    fingerprint(comparable(fields, name)) !== baseFingerprint(base!, name);

  function pick<K extends FieldName>(
    name: K,
    same: (a: NoteFields[K], b: NoteFields[K]) => boolean,
  ): { value: NoteFields[K]; bothChanged: boolean } {
    const lv = local.fields[name];
    const sv = server.fields[name];
    if (same(lv, sv)) return { value: sv, bothChanged: false };
    if (base) {
      const lc = changed(name, local.fields);
      const sc = changed(name, server.fields);
      if (lc && !sc) return { value: lv, bothChanged: false };
      if (sc && !lc) return { value: sv, bothChanged: false };
    }
    return { value: localLater ? lv : sv, bothChanged: true };
  }

  /** The tracker values from the side that changed them, per key when both did. */
  function mergeValues(): Record<string, unknown> | undefined {
    const lt = local.fields.trackers;
    const st = server.fields.trackers;
    if (base?.r !== undefined) {
      const lc = dayless(lt) !== base.r;
      const sc = dayless(st) !== base.r;
      if (lc && !sc) return lt && { ...lt };
      if (sc && !lc) return st && { ...st };
    }
    const merged = mergeTrackers(lt, st);
    if (!base?.k || !merged) return merged;
    // Both sides changed something. A key only one of them changed is that
    // side's, a removal included; a key both changed keeps mergeTrackers'
    // answer. A side with no trackers at all is taken whole by mergeTrackers
    // and gives no key here.
    const metricWinner = new Map<HealthMetricId, 'local' | 'server'>();
    const pickTie = (metric: HealthMetricId): 'local' | 'server' => {
      const hadBaseHs = Object.hasOwn(base.k!, `healthSync.${metric}`);
      const lManual = isManualOrCleared(lt, metric);
      const sManual = isManualOrCleared(st, metric);
      const lAuto = isHealthAutoOwned(lt, metric) || isHealthAutoRetracted(lt, metric, hadBaseHs);
      const sAuto = isHealthAutoOwned(st, metric) || isHealthAutoRetracted(st, metric, hadBaseHs);
      if (lManual && sAuto) return 'local';
      if (sManual && lAuto) return 'server';
      return localLater ? 'local' : 'server';
    };

    const keys = new Set([...Object.keys(lt ?? {}), ...Object.keys(st ?? {})]);
    for (const key of keys) {
      if (key === 'journalDate' || key === 'backfilled' || key === 'healthSync') continue;
      if (key === 'sleep') {
        const lSleep = isRecord(lt?.sleep) ? lt.sleep : undefined;
        const sSleep = isRecord(st?.sleep) ? st.sleep : undefined;
        const lf = lSleep === undefined ? undefined : fingerprint(lSleep);
        const sf = sSleep === undefined ? undefined : fingerprint(sSleep);
        if (lf === sf) continue;
        const preUpgradeSleep = Object.hasOwn(base.k, 'sleep')
          && !Object.hasOwn(base.k, 'sleep.hours')
          && !Object.hasOwn(base.k, 'sleep.quality');
        if (preUpgradeSleep) {
          const was = base.k.sleep;
          const side: 'local' | 'server' = lf !== was && sf === was ? 'local'
            : sf !== was && lf === was ? 'server'
              : pickTie('sleep');
          metricWinner.set('sleep', side);
          const chosen = side === 'local' ? lSleep : sSleep;
          if (chosen === undefined) delete merged.sleep;
          else merged.sleep = chosen;
          continue;
        }
        const lhf = lSleep?.hours === undefined ? undefined : fingerprint(lSleep.hours);
        const shf = sSleep?.hours === undefined ? undefined : fingerprint(sSleep.hours);
        const wasH = Object.hasOwn(base.k, 'sleep.hours') ? base.k['sleep.hours'] : undefined;
        let nextHours = isRecord(merged.sleep) ? merged.sleep.hours : undefined;
        if (lhf !== shf) {
          const side: 'local' | 'server' = lhf !== wasH && shf === wasH ? 'local'
            : shf !== wasH && lhf === wasH ? 'server'
              : pickTie('sleep');
          metricWinner.set('sleep', side);
          nextHours = side === 'local' ? lSleep?.hours : sSleep?.hours;
        }
        const lqf = lSleep?.quality === undefined ? undefined : fingerprint(lSleep.quality);
        const sqf = sSleep?.quality === undefined ? undefined : fingerprint(sSleep.quality);
        const wasQ = Object.hasOwn(base.k, 'sleep.quality') ? base.k['sleep.quality'] : undefined;
        let nextQuality = isRecord(merged.sleep) ? merged.sleep.quality : undefined;
        if (lqf !== sqf) {
          const side: 'local' | 'server' = lqf !== wasQ && sqf === wasQ ? 'local'
            : sqf !== wasQ && lqf === wasQ ? 'server'
              : localLater ? 'local' : 'server';
          nextQuality = side === 'local' ? lSleep?.quality : sSleep?.quality;
        }
        const rebuilt: Record<string, unknown> = {};
        if (nextQuality !== undefined) rebuilt.quality = nextQuality;
        if (nextHours !== undefined) rebuilt.hours = nextHours;
        if (Object.keys(rebuilt).length > 0) merged.sleep = rebuilt;
        else delete merged.sleep;
        continue;
      }

      const lf = lt?.[key] === undefined ? undefined : fingerprint(lt[key]);
      const sf = st?.[key] === undefined ? undefined : fingerprint(st[key]);
      if (lf === sf) continue;
      const was = Object.hasOwn(base.k, key) ? base.k[key] : undefined;
      if (HEALTH_METRIC_SET.has(key)) {
        const m = key as HealthMetricId;
        const side: 'local' | 'server' = lf !== was && sf === was ? 'local'
          : sf !== was && lf === was ? 'server'
            : pickTie(m);
        metricWinner.set(m, side);
        const from = side === 'local' ? lt : st;
        if (!from || from[key] === undefined) delete merged[key];
        else merged[key] = from[key];
        continue;
      }
      // Both changed the key. A value mergeTrackers merges keeps its answer;
      // a plain value (an event's time or repeat rule, a mood, an alert)
      // comes from the device that edited the note last, the rule every
      // other field follows. mergeTrackers alone kept this device's value
      // whatever its age, so an old offline edit undid a later one
      // (external report, 2026-10-24, bug report 16).
      const from = lf !== was && sf === was ? lt : sf !== was && lf === was ? st : isMergedTrackerKey(key) ? null : localLater ? lt : st;
      if (!from) continue;
      if (from[key] === undefined) delete merged[key];
      else merged[key] = from[key];
    }

    // Reconcile `healthSync` paired with each metric's winner so value and
    // provenance never split across sides, and retracted keys stay deleted.
    const lHs = isRecord(lt?.healthSync) ? (lt.healthSync as Record<string, unknown>) : undefined;
    const sHs = isRecord(st?.healthSync) ? (st.healthSync as Record<string, unknown>) : undefined;
    if (lHs || sHs || Object.hasOwn(base.k, 'healthSync')) {
      const hasSubHs = Object.keys(base.k).some((k) => k.startsWith('healthSync.'));
      const preUpgradeHs = Object.hasOwn(base.k, 'healthSync') && !hasSubHs;
      const hsKeys = new Set<string>([
        ...HEALTH_METRIC_IDS,
        ...Object.keys(lHs ?? {}),
        ...Object.keys(sHs ?? {}),
      ]);
      const hsOut: Record<string, unknown> = {};
      for (const mk of hsKeys) {
        if (HEALTH_METRIC_SET.has(mk) && metricWinner.has(mk as HealthMetricId)) {
          const winner = metricWinner.get(mk as HealthMetricId)!;
          const entry = winner === 'local' ? lHs?.[mk] : sHs?.[mk];
          if (entry !== undefined) hsOut[mk] = entry;
          continue;
        }
        const lv = lHs?.[mk];
        const sv = sHs?.[mk];
        const lhf = lv === undefined ? undefined : fingerprint(lv);
        const shf = sv === undefined ? undefined : fingerprint(sv);
        if (lhf === shf) {
          if (lv !== undefined) hsOut[mk] = lv;
          continue;
        }
        let chosen: unknown;
        if (preUpgradeHs) {
          chosen = localLater ? lv : sv;
        } else {
          const subKey = `healthSync.${mk}`;
          const was = Object.hasOwn(base.k, subKey) ? base.k[subKey] : undefined;
          chosen = lhf !== was && shf === was ? lv
            : shf !== was && lhf === was ? sv
              : localLater ? lv : sv;
        }
        if (chosen !== undefined) hsOut[mk] = chosen;
      }
      if (Object.keys(hsOut).length > 0) merged.healthSync = hsOut;
      else delete merged.healthSync;
    }

    return merged;
  }

  /** The day of the side that moved it, over the merged values. A side with
   *  no day says nothing about it, so the day the app stamps at birth
   *  survives a write that dropped it, every value included. */
  function mergeDay(merged: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
    const lt = local.fields.trackers;
    const st = server.fields.trackers;
    if (dayPair(lt) === dayPair(st)) return merged;
    const lHas = lt?.journalDate !== undefined;
    const sHas = st?.journalDate !== undefined;
    const lc = base?.d === undefined || dayPair(lt) !== base.d;
    const sc = base?.d === undefined || dayPair(st) !== base.d;
    const from = lHas !== sHas ? (lHas ? lt : st) : lc && !sc ? lt : sc && !lc ? st : localLater ? lt : st;
    const out: Record<string, unknown> = { ...merged };
    for (const key of ['journalDate', 'backfilled'] as const) {
      if (from?.[key] === undefined) delete out[key];
      else out[key] = from[key];
    }
    return merged === undefined && Object.keys(out).length === 0 ? undefined : out;
  }

  const eq = <T>(a: T, b: T) => a === b;
  const body = pick('body', eq);
  const tags = pick('tags', sameList);
  const trackers = pick('trackers', trackersEqual);
  return {
    rest: {
      title: pick('title', eq).value,
      tags: tags.bothChanged && base ? mergeTagSets(base, local.fields.tags, server.fields.tags) : tags.value,
      trashed: pick('trashed', eq).value,
      starred: pick('starred', eq).value,
      locked: pick('locked', eq).value,
      pinProtected: pick('pinProtected', eq).value,
      type: pick('type', eq).value,
      folderId: pick('folderId', eq).value,
      archived: pick('archived', eq).value,
      trackers: trackers.bothChanged ? mergeDay(mergeValues()) : trackers.value,
    },
    body: body.bothChanged ? null : body.value,
  };
}

/** The base plus what either side added, minus what either side removed,
 *  in the server's order with this device's additions after it. */
function mergeTagSets(base: SyncBase, local: string[], server: string[]): string[] {
  const inBase = new Set(base.t);
  const localSet = new Set(local);
  const serverSet = new Set(server);
  const out = new Set<string>();
  for (const t of server) if (localSet.has(t) || !inBase.has(fingerprint(t))) out.add(t);
  for (const t of local) if (!serverSet.has(t) && !inBase.has(fingerprint(t))) out.add(t);
  return [...out];
}

/**
 * What one answer to the conflict dialog writes: the chosen body over every
 * other field merged exactly as the push merges them. "local" takes this
 * device's body; "server" and "both" put the other device's body on the
 * original note (for "both", forking this device's body into a copy is the
 * caller's job). `sameAsServer` means the result is the server's version as
 * it stands, so the row can be recorded clean at that generation rather than
 * pushed as a new one.
 */
export function resolveConflictFields(
  base: SyncBase | undefined,
  local: MergeSide,
  server: MergeSide,
  choice: 'local' | 'server' | 'both',
): { fields: NoteFields; sameAsServer: boolean } {
  const { rest } = mergeNoteFields(base, local, server);
  const fields: NoteFields = { ...rest, body: choice === 'local' ? local.fields.body : server.fields.body };
  return { fields, sameAsServer: fieldsEqual(fields, server.fields) };
}
