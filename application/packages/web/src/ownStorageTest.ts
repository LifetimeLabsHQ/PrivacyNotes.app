/**
 * The test round trip of the setting (docs/contrib/own-storage.md, PR 2a;
 * fig 5 of own-storage-screens.html): six steps, in this order, before the
 * setting can save: upload, read, list, the same upload again (it must be
 * refused, O5), a replace (are old versions kept, O8) and delete (a key that
 * may not delete stops the save, O8). Each step can fail on its own and says
 * why in plain words. After a failure the test still tries to remove its file.
 *
 * Before the steps, a HEAD on the bucket: the bucket's own region
 * (`x-amz-bucket-region`, T7) and whether it answers at this address in the
 * path style. A HEAD has no body, so a 400 that names no region is asked
 * once more as a one-key listing, whose code says whether the key or the
 * clock is the cause (R2 answers a key ID it cannot read with 400
 * `InvalidArgument`); then that is the line. Only when the path style
 * answered that the bucket is not there may the caller switch to the
 * host-name style, once. In the apps that is a new
 * storage to the native side: its window asks again and keeps the secret
 * typed, and it replaces the one storage under test (rule 2). So a host style
 * that does not answer ends the test before any step, and the style that
 * worked is the one the record keeps.
 *
 * It runs on the S3 transport, not the BlobBackend, because the replace step
 * needs the version ID the first upload answered. Every line is a key of
 * locales/en/ownStorage.json (`test`), English only, never translated here
 * (AGENTS.md, sections 3 and 4).
 */
import type { StorageAnswer, StorageOp } from './ownStorageNative';
import { awsEndpointFor } from './ownStorageForm';
import { S3TransportError, type S3Transport } from './s3Transport';

export type StepId = 'folder' | 'upload' | 'read' | 'list' | 'again' | 'replace' | 'delete';
type StepState = 'pending' | 'running' | 'pass' | 'warn' | 'fail' | 'skipped';
/** A line to show: a key (`ownStorage:test.*` and the like) and its values. */
export type Msg = { key: string; values?: Record<string, string> };
/** `title`: the step's own title when the kind words it otherwise (the WebDAV listing). */
export type StepResult = { id: StepId; state: StepState; ms?: number; message?: Msg; code?: string; title?: string };

const T = 'ownStorage:test';
const m = (name: string, values?: Record<string, string>): Msg => ({ key: `${T}.messages.${name}`, ...(values ? { values } : {}) });

/** The title of each step, as keys. */
export const STEP_TITLES: Record<StepId, string> = {
  folder: `${T}.steps.folder`,
  upload: `${T}.steps.upload`,
  read: `${T}.steps.read`,
  list: `${T}.steps.list`,
  again: `${T}.steps.again`,
  replace: `${T}.steps.replace`,
  delete: `${T}.steps.delete`,
};

/** The steps of each kind's test, in order: S3's (fig 5), and WebDAV's (fig 5b, ownStorageDavTest.ts). */
const S3_STEPS: StepId[] = ['upload', 'read', 'list', 'again', 'replace', 'delete'];
export const DAV_STEPS: StepId[] = ['folder', 'upload', 'read', 'list', 'again', 'delete'];

export const MESSAGES = {
  unreachable: m('unreachable'),
  unreachableWeb: m('unreachableWeb'),
  certificate: m('certificate'),
  refusedAddress: m('refusedAddress'),
  wrongSecret: m('wrongSecret'),
  unknownKey: m('unknownKey'),
  noBucket: m('noBucket'),
  region: (region: string) => m('region', { region }),
  endpoint: (region: string, endpoint: string) => m('endpoint', { region, endpoint }),
  noWrite: m('noWrite'),
  noRead: m('noRead'),
  clock: m('clock'),
  noCreateOnly: m('noCreateOnly'),
  changed: m('changed'),
  noList: m('noList'),
  notListed: m('notListed'),
  replaceable: m('replaceable'),
  versionsKept: m('versionsKept'),
  versionsUnknown: m('versionsUnknown'),
  noDelete: m('noDelete'),
  stillThere: m('stillThere'),
  other: (code: string) => m('other', { code }),
  davNoParent: m('davNoParent'),
  davWrongPassword: m('davWrongPassword'),
  davFolderGone: m('davFolderGone'),
  davNotListed: m('davNotListed'),
  refusedOk: { key: `${T}.refusedOk` } as Msg,
  versionsNotKept: { key: `${T}.versionsNotKept` } as Msg,
  works: { key: `${T}.works` } as Msg,
  worksWarn: { key: `${T}.worksWarn` } as Msg,
} as const;

export type TestOutcome = {
  steps: StepResult[];
  passed: boolean;
  /** The style the test found working (T7); S3 only. */
  style?: 'path' | 'host';
  /** The line above the steps when the test failed before them (the bucket's HEAD), or the result line. */
  summary: Msg;
};

const ok = (a: StorageAnswer) => a.status >= 200 && a.status < 300;
const code = (a: StorageAnswer) => a.s3Code ?? `HTTP ${a.status}`;

/** The refusals about the key or the clock, never about the address. */
const KEY_CODES = new Set(['SignatureDoesNotMatch', 'InvalidAccessKeyId', 'InvalidArgument', 'RequestTimeTooSkewed']);

/** The plain words for a refusal; `onWrite` for the steps that write. */
function messageOf(a: StorageAnswer, step: StepId | 'bucket'): Msg {
  switch (a.s3Code) {
    case 'SignatureDoesNotMatch':
      return MESSAGES.wrongSecret;
    case 'InvalidAccessKeyId':
    case 'InvalidArgument':
      return MESSAGES.unknownKey;
    case 'NoSuchBucket':
      return MESSAGES.noBucket;
    case 'RequestTimeTooSkewed':
      return MESSAGES.clock;
    case 'NotImplemented':
      return step === 'upload' ? MESSAGES.noCreateOnly : MESSAGES.other(code(a));
    case 'AccessDenied':
      return step === 'list' ? MESSAGES.noList : step === 'delete' ? MESSAGES.noDelete : step === 'read' ? MESSAGES.noRead : MESSAGES.noWrite;
  }
  if (a.status === 401) return MESSAGES.unknownKey;
  // A HEAD carries no code: on the bucket, a 404 is no bucket of this name here.
  if (step === 'bucket' && a.status === 404) return MESSAGES.noBucket;
  const region = a.headers['x-amz-bucket-region'];
  if (region && (a.status === 301 || a.s3Code === 'PermanentRedirect' || a.s3Code === 'AuthorizationHeaderMalformed')) return MESSAGES.region(region);
  if (step === 'upload' && a.status === 501) return MESSAGES.noCreateOnly;
  return MESSAGES.other(code(a));
}

/** The plain words for no answer at all, by the command's short code. */
export function noAnswerMessage(err: unknown, web: boolean): { message: Msg; code: string } {
  const c = err instanceof S3TransportError ? err.code : 'failed';
  if (c === 'certificate') return { message: MESSAGES.certificate, code: c };
  if (c === 'refused-address') return { message: MESSAGES.refusedAddress, code: c };
  return { message: web ? MESSAGES.unreachableWeb : MESSAGES.unreachable, code: c };
}

type Sent = StorageAnswer | { none: { message: Msg; code: string } };

/**
 * The storage answered that the bucket is not at this address: a redirect, a
 * 400, or no bucket of this name. A region it names that is not the one typed
 * is no miss: that is the line to show. No answer at all is no reason for
 * another name either (a typo, the storage off, no network): the line says it
 * could not be reached, and no second window comes.
 */
function missedBucket(h: Sent, typedRegion: string): boolean {
  if ('none' in h) return false;
  const named = h.headers['x-amz-bucket-region'];
  // A region named that is not the one typed (`auto` too: the storage wants one) is the line to show.
  if (named && named !== typedRegion) return false;
  return [301, 307, 400, 404].includes(h.status);
}

/** The name just before `name` (its last twelve hex digits less one), so a listing from it starts at the test file. */
function justBefore(name: string): string | undefined {
  const n = Number.parseInt(name.slice(-12), 16);
  return n > 0 ? `${name.slice(0, -12)}${(n - 1).toString(16).padStart(12, '0')}` : undefined;
}

/** A name that sorts before every real file, so a short listing finds it. */
export function testName(random: () => string = () => crypto.randomUUID()): string {
  return `00000000-0000-4000-8000-${random().replace(/-/g, '').slice(-12)}`;
}

export type TestOptions = {
  /** The endpoint typed: on AWS, a redirect that names the Region typed says which endpoint serves the bucket. */
  endpoint?: string;
  region: string;
  bucket: string;
  /** The web dev build: no native command, and a missing CORS rule looks like no answer (T9). */
  web?: boolean;
  /** The style `transport` speaks: a new key keeps the record's (T7). The host-name style is tried from the path style only. */
  style?: 'path' | 'host';
  /** Called once when the path style misses the bucket: a transport for the host-name style, or null to stay. */
  hostStyle?: () => Promise<S3Transport | null>;
  onStep?: (steps: StepResult[]) => void;
  now?: () => number;
  name?: string;
  body?: (n: number) => Uint8Array;
};

/** Run the test against `transport` (the pending storage). Never throws. */
export async function runStorageTest(transport: S3Transport, opts: TestOptions): Promise<TestOutcome> {
  const now = opts.now ?? (() => performance.now());
  const steps: StepResult[] = S3_STEPS.map((id) => ({ id, state: 'pending' }));
  const show = () => opts.onStep?.(steps.map((s) => ({ ...s })));
  let style: 'path' | 'host' = opts.style ?? 'path';
  let t = transport;

  const send = async (op: StorageOp, body?: Uint8Array): Promise<Sent> => {
    try {
      return await t.send(op, body);
    } catch (err) {
      return { none: noAnswerMessage(err, opts.web === true) };
    }
  };
  const fail = (summary: Msg): TestOutcome => ({ steps, passed: false, style, summary });

  // The bucket first: its region, and the style it answers in (T7).
  let head = await send({ kind: 'bucketHead' });
  // A 400 with no region says nothing of why. R2 answers a key ID it cannot
  // read (a token pasted in its place, say) with one, and that is no reason to
  // try the host-name style and ask for the secret again: a one-key listing in
  // this style carries the code, and a code about the key or the clock ends the
  // test on its line.
  if (!('none' in head) && head.status === 400 && !head.headers['x-amz-bucket-region']) {
    const why = await send({ kind: 'list', maxKeys: 1 });
    if (!('none' in why) && why.s3Code && KEY_CODES.has(why.s3Code)) return fail(messageOf(why, 'bucket'));
  }
  // A 403 is the bucket answering (a HEAD has no body: the steps say which
  // refusal it is), so only a miss tries the host-name style. In the apps that
  // try replaced the storage under test; when it does not answer, `head` stays
  // the path style's miss, which is never a passing answer, so the bucket
  // check below ends the test before any step.
  // At a regional AWS endpoint, a redirect that names the Region typed is the wrong endpoint, not
  // the wrong style: the line names the endpoint that serves the bucket, and
  // no second window comes.
  if (!('none' in head) && (head.status === 301 || head.status === 307) && head.headers['x-amz-bucket-region'] === opts.region) {
    const serves = opts.endpoint ? awsEndpointFor(opts.endpoint, opts.region) : null;
    if (serves) return fail(MESSAGES.endpoint(opts.region, serves));
  }
  if (style === 'path' && opts.hostStyle && !opts.bucket.includes('.') && missedBucket(head, opts.region)) {
    const other = await opts.hostStyle();
    if (other) {
      const tried = await (async () => { try { return await other.send({ kind: 'bucketHead' }); } catch { return null; } })();
      // An answer that reached the bucket carries the test on in that style: a
      // pass, a 403 (the steps say which refusal it is), or a refusal that
      // names another region (its line). Anything else, a server error say,
      // keeps the path style's miss.
      const named = tried?.headers['x-amz-bucket-region'];
      if (tried && (ok(tried) || tried.status === 403 || (named && named !== opts.region))) {
        t = other;
        style = 'host';
        head = tried;
      }
    }
  }
  if ('none' in head) return fail(head.none.message);
  // The bucket's own region, whatever status it came with (a HEAD in the wrong region is a 301 or a 400).
  // With `auto` typed, a pass or a 403 in any region goes on (the steps say which refusal a 403 is), a
  // redirect or a 400 that names one says which, and a 404 or a 401 keeps its own line.
  const region = head.headers['x-amz-bucket-region'];
  const wrongRegion = opts.region !== 'auto' || [301, 307, 400].includes(head.status);
  if (region && region !== opts.region && wrongRegion) return fail(MESSAGES.region(region));
  if (!ok(head) && head.status !== 403) {
    // A redirect that names the region typed: the bucket is not at this address in either style.
    // Any other refusal keeps its own line (no bucket, an unknown key).
    const same = (head.status === 301 || head.status === 307) && region === opts.region;
    return fail(same ? MESSAGES.other(code(head)) : messageOf(head, 'bucket'));
  }

  const name = opts.name ?? testName();
  const make = opts.body ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const first = make(64);
  const second = make(64);

  /** Run one step: `run` answers its result; a thrown error is a failure with no answer. */
  async function step(id: StepId, run: () => Promise<Omit<StepResult, 'id' | 'ms'>>): Promise<boolean> {
    const s = steps.find((x) => x.id === id)!;
    s.state = 'running';
    show();
    const t0 = now();
    const r = await run();
    Object.assign(s, r, { ms: Math.round(now() - t0) });
    show();
    return r.state === 'pass' || r.state === 'warn';
  }
  const failWith = (a: Sent, id: StepId) =>
    'none' in a ? { state: 'fail' as const, message: a.none.message, code: a.none.code } : { state: 'fail' as const, message: messageOf(a, id), code: code(a) };

  let versionId: string | undefined;
  // A refused upload wrote nothing, so there is nothing to clean up after it.
  let written = false;
  const passed = await (async () => {
    if (!(await step('upload', async () => {
      const a = await send({ kind: 'put', uuid: name, cond: 'create' }, first);
      // A 5xx (a proxy's 504, say) may have written it all the same.
      written = 'none' in a || ok(a) || a.status >= 500;
      if ('none' in a || !ok(a)) return failWith(a, 'upload');
      versionId = a.headers['x-amz-version-id'];
      return { state: 'pass' };
    }))) return false;
    if (!(await step('read', async () => {
      const a = await send({ kind: 'get', uuid: name });
      if ('none' in a || !ok(a)) return failWith(a, 'read');
      const same = a.body.length === first.length && a.body.every((b, i) => b === first[i]);
      return same ? { state: 'pass' } : { state: 'fail', message: MESSAGES.changed };
    }))) return false;
    if (!(await step('list', async () => {
      // From just before the test file, so files earlier tests could not delete never hide it.
      const from = justBefore(name);
      const a = await send({ kind: 'list', ...(from ? { startAfter: from } : {}), maxKeys: 10 });
      if ('none' in a || !ok(a)) return failWith(a, 'list');
      return new TextDecoder().decode(a.body).includes(name) ? { state: 'pass' } : { state: 'fail', message: MESSAGES.notListed };
    }))) return false;
    if (!(await step('again', async () => {
      const a = await send({ kind: 'put', uuid: name, cond: 'create' }, second);
      if ('none' in a) return failWith(a, 'again');
      if (a.status === 412) return { state: 'pass', message: MESSAGES.refusedOk };
      if (ok(a)) return { state: 'fail', message: MESSAGES.replaceable, code: String(a.status) };
      return failWith(a, 'again');
    }))) return false;
    if (!(await step('replace', async () => {
      const a = await send({ kind: 'put', uuid: name, cond: 'none' }, second);
      if ('none' in a || !ok(a)) return failWith(a, 'replace');
      // Only the old body coming back by the first version ID means old copies
      // are kept: R2 sends a version ID on every PUT, keeps nothing, and
      // answers a read by one with 501 (O8).
      if (!versionId || versionId === 'null') return { state: 'pass', message: MESSAGES.versionsNotKept };
      const old = await send({ kind: 'get', uuid: name, versionId });
      if ('none' in old) return { state: 'warn', message: MESSAGES.versionsUnknown };
      if (old.status === 403) return { state: 'warn', message: MESSAGES.versionsUnknown, code: code(old) };
      // No reads by version ID at all: nothing a version ID could reach is kept.
      if (old.status === 501) return { state: 'pass', message: MESSAGES.versionsNotKept };
      // A server error says nothing about old versions either.
      if (old.status >= 500) return { state: 'warn', message: MESSAGES.versionsUnknown, code: code(old) };
      const kept = ok(old) && old.body.length === first.length && old.body.every((b, i) => b === first[i]);
      return kept ? { state: 'warn', message: MESSAGES.versionsKept } : { state: 'pass', message: MESSAGES.versionsNotKept };
    }))) return false;
    return step('delete', async () => {
      const a = await send({ kind: 'delete', uuid: name });
      if ('none' in a || !ok(a)) return failWith(a, 'delete');
      const gone = await send({ kind: 'get', uuid: name });
      if ('none' in gone) return failWith(gone, 'delete');
      if (ok(gone)) return { state: 'fail', message: MESSAGES.stillThere };
      // Only NoSuchKey says the file is gone, as the S3 module reads a missing
      // file (s3Backend.ts); any other answer, a bare 404 included, says nothing about it.
      return gone.status === 404 && gone.s3Code === 'NoSuchKey' ? { state: 'pass' } : { state: 'fail', message: messageOf(gone, 'read'), code: code(gone) };
    });
  })();

  if (!passed) {
    // The failed step carries the reason; the rest did not run. The test file goes, if it can.
    for (const s of steps) if (s.state === 'pending') s.state = 'skipped';
    show();
    if (written) await send({ kind: 'delete', uuid: name });
    const failed = steps.find((s) => s.state === 'fail');
    return { steps, passed: false, style, summary: failed?.message ?? MESSAGES.other('failed') };
  }
  const warning = steps.find((s) => s.state === 'warn');
  return { steps, passed: true, style, summary: warning ? MESSAGES.worksWarn : MESSAGES.works };
}
