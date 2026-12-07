/**
 * The checks of the own storage setting's connect step, the devices its first
 * step names, and the plain line for each answer of the native prompt
 * (docs/contrib/own-storage.md, O4, O9, and rule 3 of PR 4). Pure, so the tab
 * (OwnStorageTab.tsx) and its tests share them. The field checks follow the
 * command's own (src-tauri/src/own_storage/pin.rs), so a field the command
 * would refuse is named at the field before its window opens.
 */
import type { DeviceRow } from './devices';
import type { StorageView } from './ownStorageNative';

/** The kind of storage the setting connects (PR 5: WebDAV, in the apps only). */
export type Kind = 's3' | 'webdav';
export type Fields = { kind: Kind; endpoint: string; bucket: string; region: string; keyId: string; address: string; user: string; secret: string };
/** A line to show: a key and its values. */
type Line = { key: string; values?: Record<string, string> };

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const BUCKET_PREFIXES = ['xn--', 'sthree-', 'amzn-s3-demo-'];
const BUCKET_SUFFIXES = ['-s3alias', '--ol-s3', '.mrap', '--x-s3', '--table-s3'];
const REGION = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_ID = /^[\x21-\x7e]{3,128}$/;
const CONNECT = 'ownStorage:connect';
/** A control character anywhere: the URL parser strips them at the ends of an address, pin.rs refuses them. */
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
/** The longest folder path the command takes, in bytes (pin.rs, MAX_PATH_BYTES). */
const MAX_PATH_BYTES = 1024;
/** A character pin.rs refuses in a folder segment or a user name: a control or format character, or a noncharacter. */
const oddChar = (s: string) => /[\p{Cc}\p{Cf}]/u.test(s) || [...s].some((c) => {
  const cp = c.codePointAt(0)!;
  return (cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe;
});

/** A WebDAV user name as pin.rs takes it (`valid_user`): 1 to 256 characters, no colon, no control or format character, no white space but the plain space. */
function validUser(u: string): boolean {
  const n = [...u].length;
  return n >= 1 && n <= 256 && !u.includes(':') && !/[\p{Cc}\p{Cf}]/u.test(u) && !/[^\S ]/u.test(u);
}

/** The folder of a WebDAV address as pin.rs takes it (`normal_folder`): each segment decoded once, none empty, `.` or `..`, nothing odd in it. */
function validFolder(path: string): boolean {
  if (new TextEncoder().encode(path).length > MAX_PATH_BYTES) return false;
  const raw = path === '' ? '/' : path;
  if (!raw.startsWith('/') || raw.startsWith('//') || (raw.length > 1 && raw.endsWith('//'))) return false;
  const inner = raw.replace(/^\/+/, '').replace(/\/+$/, '');
  if (inner === '') return true;
  for (const segment of inner.split('/')) {
    let text: string;
    try {
      text = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (text === '' || text === '.' || text === '..' || /[/\\\0%]/.test(text) || oddChar(text)) return false;
  }
  return true;
}

const AWS_ENDPOINT_RE = /^https:\/\/s3\.(dualstack\.)?([a-z]{2}(?:-[a-z]+)+-\d+)\.amazonaws\.com\/?$/;
const AWS_REGION_RE = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
/** China and the isolated partitions answer at other host names (`amazonaws.com.cn`, `c2s.ic.gov`): theirs stay as typed. */
const ISO_PARTITION_RE = /-iso[a-z]?-/;
const isOtherPartition = (region: string): boolean => region.startsWith('cn-') || ISO_PARTITION_RE.test(region);

/**
 * The endpoint once the Region field changed: an AWS regional endpoint
 * (`https://s3.<region>.amazonaws.com`, or its dualstack twin) follows a whole
 * Region, so "Your bucket is in <region>. Set that region" is all a person has
 * to act on. AWS answers a bucket of another Region at a regional endpoint
 * with a bare 301, and the Amazon S3 button fills Frankfurt. Any other
 * endpoint, and a Region still being typed, leave it as it is.
 */
export function endpointForRegion(endpoint: string, region: string): string {
  const m = AWS_ENDPOINT_RE.exec(endpoint.trim());
  const r = region.trim();
  if (!m || !AWS_REGION_RE.test(r) || isOtherPartition(r)) return endpoint;
  return `https://s3.${m[1] ?? ''}${r}.amazonaws.com`;
}

/** A plain regional AWS endpoint: `s3.<region>`, its dualstack twin, or the older `s3-<region>`. Not the global host, FIPS or Transfer Acceleration. */
const AWS_S3_HOST = /^https:\/\/s3(?:\.dualstack\.|[.-])[a-z]{2}(?:-[a-z]+)+-\d+\.amazonaws\.com\/?$/;

/**
 * The regional endpoint that serves a bucket of `region`, for a regional AWS
 * endpoint that is not it: AWS answers a bucket of another Region there with a
 * bare 301 that names the bucket's Region. Null for any other endpoint (the
 * global host, whose host-name style reaches every Region, FIPS and Transfer
 * Acceleration among them), for one already right, and for the partitions
 * whose hosts are not amazonaws.com.
 */
export function awsEndpointFor(endpoint: string, region: string): string | null {
  const e = endpoint.trim().replace(/\/$/, '');
  const r = region.trim();
  if (!AWS_S3_HOST.test(e) || !AWS_REGION_RE.test(r) || isOtherPartition(r)) return null;
  const want = `https://s3.${e.startsWith('https://s3.dualstack.') ? 'dualstack.' : ''}${r}.amazonaws.com`;
  return e === want ? null : want;
}

/** The fields the Amazon S3 button fills: Frankfurt, unless an AWS endpoint is already typed, whose Region it keeps. */
export function awsButtonFields(endpoint: string): { endpoint: string; region: string } {
  const m = AWS_ENDPOINT_RE.exec(endpoint.trim());
  if (m?.[2]) return { endpoint, region: m[2] };
  return { endpoint: endpoint || 'https://s3.eu-central-1.amazonaws.com', region: 'eu-central-1' };
}

/** The S3 bucket naming rules, as `valid_bucket` in pin.rs. */
function validBucket(b: string): boolean {
  return BUCKET.test(b) && !b.includes('..') && !IPV4.test(b)
    && !BUCKET_PREFIXES.some((p) => b.startsWith(p)) && !BUCKET_SUFFIXES.some((s) => b.endsWith(s));
}

/** An endpoint whose host is an address, not a name: there is no host name to put the bucket in front of (T7). */
export function isIpHost(endpoint: string): boolean {
  try {
    const host = new URL(endpoint).hostname;
    return host.startsWith('[') || IPV4.test(host);
  } catch {
    return false;
  }
}

/** The field errors of the connect step, as keys (O4: https only; the rest as the command checks them). */
export function fieldErrors(f: Fields, needSecret: boolean): Partial<Record<keyof Fields, string>> {
  if (f.kind === 'webdav') return davFieldErrors(f);
  const e: Partial<Record<keyof Fields, string>> = {};
  const raw = f.endpoint.trim();
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  const name = url?.hostname.replace(/\.$/, '') ?? '';
  // The path as typed, as pin.rs reads it: the URL parser would fold `/.` away.
  const rest = raw.slice('https://'.length);
  const path = rest.includes('/') ? rest.slice(rest.indexOf('/')) : '';
  // The command takes `https://` as typed, then a host and a port: no path,
  // user, query, fragment, space or control character, and no local name.
  if (!raw.startsWith('https://')) e.endpoint = `${CONNECT}.httpsOnly`;
  else if (!url || /[?#\\\s]/.test(raw) || hasControl(raw) || url.username || url.password || (path !== '' && path !== '/')
    || !name || name.endsWith('.') || name === 'localhost' || name.endsWith('.localhost')) e.endpoint = `${CONNECT}.badEndpoint`;
  if (!validBucket(f.bucket.trim())) e.bucket = `${CONNECT}.badBucket`;
  if (!REGION.test(f.region.trim())) e.region = `${CONNECT}.badRegion`;
  const keyId = f.keyId.trim();
  if (!KEY_ID.test(keyId) || keyId.includes(',') || keyId.includes('=')) e.keyId = `${CONNECT}.badKeyId`;
  if (needSecret && !f.secret) e.secret = `${CONNECT}.noSecret`;
  return e;
}

/**
 * The field errors of a WebDAV connect step (PR 5, fig 4b), as keys: the
 * folder's address, https only (O4), with a folder the command takes, and a
 * user name. The password is never a field: the app's own window asks for it.
 */
function davFieldErrors(f: Fields): Partial<Record<keyof Fields, string>> {
  const e: Partial<Record<keyof Fields, string>> = {};
  const raw = f.address.trim();
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  const name = url?.hostname.replace(/\.$/, '') ?? '';
  // The folder as typed, as pin.rs reads it: the URL parser would fold `/.` away.
  const rest = raw.slice('https://'.length);
  const path = rest.includes('/') ? rest.slice(rest.indexOf('/')) : '';
  if (!raw.startsWith('https://')) e.address = `${CONNECT}.httpsOnly`;
  else if (!url || /[?#\\\s]/.test(raw) || hasControl(raw) || url.username || url.password
    || !name || name.endsWith('.') || name === 'localhost' || name.endsWith('.localhost') || !validFolder(path)) e.address = `${CONNECT}.badAddress`;
  if (!validUser(f.user.trim())) e.user = `${CONNECT}.badUser`;
  return e;
}

/** The field a refusal of the command names, as its key; null for a refusal that is not about a field. */
export function nativeFieldError(code: string, kind: Kind = 's3'): { field: keyof Fields; key: string } | null {
  const address = kind === 'webdav' ? 'address' : 'endpoint';
  switch (code) {
    case 'bad-address':
    case 'bad-port':
      return { field: address, key: kind === 'webdav' ? `${CONNECT}.badAddress` : `${CONNECT}.badEndpoint` };
    case 'bad-folder':
      return { field: 'address', key: `${CONNECT}.badAddress` };
    case 'bad-user':
      return { field: 'user', key: `${CONNECT}.badUser` };
    case 'refused-address':
      return { field: address, key: 'ownStorage:test.messages.refusedAddress' };
    case 'bad-bucket':
      return { field: 'bucket', key: `${CONNECT}.badBucket` };
    case 'bad-region':
      return { field: 'region', key: `${CONNECT}.badRegion` };
    case 'bad-key-id':
      return { field: 'keyId', key: `${CONNECT}.badKeyId` };
    default:
      return null;
  }
}

/** The plain line for an answer of the native prompt or its check, by the command's short code. */
export function promptLine(code: string): Line {
  const p = 'ownStorage:test.prompt';
  switch (code) {
    case 'cancelled':
      return { key: `${p}.cancelled` };
    case 'busy':
      return { key: `${p}.busy` };
    case 'paused':
      return { key: `${p}.paused` };
    case 'bad-secret':
      return { key: `${p}.badSecret` };
    // The name in the Windows prompt (the key ID) was changed there.
    // The app's own check of the secret, refused by the storage (rule 15).
    case 'refused':
      return { key: 'ownStorage:test.messages.wrongSecret' };
    default:
      return { key: `${p}.failed`, values: { code } };
  }
}

/** Whether the storage this device holds is the record's own, field for field. */
export function pinIsRecord(
  view: StorageView | null | undefined,
  record: { endpoint: string; bucket: string; region: string; style: 'path' | 'host'; keyId: string } | { address: string; user: string },
  account: string,
): boolean {
  if ('address' in record) return davPinIsRecord(view, record, account);
  if (!view || view.kind !== 's3' || view.account !== account) return false;
  let url: URL;
  try {
    url = new URL(record.endpoint);
  } catch {
    return false;
  }
  // The address as the setting saved it: https, a host and a port, no path, user, query or fragment (fieldErrors).
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return false;
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  const port = url.port ? Number(url.port) : null;
  return view.host === host && (view.port ?? null) === port && view.bucket === record.bucket
    && view.region === record.region && view.style === record.style && view.keyId === record.keyId;
}

/**
 * A WebDAV record's own pin (PR 5): the same https host and port, the same
 * user, and the same folder segment for segment, each decoded once as the
 * command reads them (pin.rs, `normal_folder`), for this account.
 */
function davPinIsRecord(view: StorageView | null | undefined, record: { address: string; user: string }, account: string): boolean {
  if (!view || view.kind !== 'webdav' || view.account !== account || view.user !== record.user) return false;
  let url: URL;
  try {
    url = new URL(record.address);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) return false;
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  const port = url.port ? Number(url.port) : null;
  if (view.host !== host || (view.port ?? null) !== port) return false;
  const segments = (path: string): string[] | null => {
    try {
      return path.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
    } catch {
      return null;
    }
  };
  // The folder as typed: what follows the host, before the URL parser had a say.
  const want = segments(record.address.trim().replace(/^https:\/\/[^/]*/i, ''));
  const have = segments(view.folder ?? '/');
  return want !== null && have !== null && want.length === have.length && want.every((s, i) => s === have[i]);
}

/** The account's devices that cannot reach the storage (O9): the web app. */
export function devicesWithoutStorage(rows: DeviceRow[]): DeviceRow[] {
  return rows.filter((d) => !d.revoked_at && d.platform === 'web');
}
