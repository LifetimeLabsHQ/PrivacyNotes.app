/**
 * The test round trip of the setting for a WebDAV folder
 * (docs/contrib/own-storage.md, PR 5; fig 5b of own-storage-screens.html):
 * six steps, in this order, before the setting can save: the account's own
 * folder made (MKCOL: 201 made it, 405 it was there), upload, read it back,
 * the folder's listing (one PROPFIND, `Depth: 1`) holds the test file, the
 * same upload again (it must be refused, O5), and delete. No version check:
 * the module never reads an older version. Each step can fail on its own and
 * says why in plain words (fig 5b's table). After a failure the test still
 * tries to remove its file.
 *
 * It runs on the transport, through the native command (WebDAV has no web
 * dev build path). Every line is a key of locales/en/ownStorage.json
 * (`test`), English only (AGENTS.md, sections 3 and 4).
 */
import type { StorageAnswer, StorageOp } from './ownStorageNative';
import { DAV_STEPS, MESSAGES, noAnswerMessage, testName, type Msg, type StepId, type StepResult, type TestOutcome } from './ownStorageTest';
import type { S3Transport } from './s3Transport';
import { filesOf, parseMultistatus } from './webdavListing';

const ok = (a: StorageAnswer) => a.status >= 200 && a.status < 300;
const code = (a: StorageAnswer) => `HTTP ${a.status}`;

/** The plain words for a refusal, by step (fig 5b). */
function davMessageOf(a: StorageAnswer, step: StepId): Msg {
  // The password, or a user that may not use WebDAV.
  if (a.status === 401 || a.status === 403) return MESSAGES.davWrongPassword;
  // MKCOL's 409: the folder in the address is missing, so the account's folder cannot be made in it.
  if (step === 'folder' && a.status === 409) return MESSAGES.davNoParent;
  // A PUT into a missing folder: 409, or 404 on Nextcloud.
  if ((step === 'upload' || step === 'again') && (a.status === 409 || a.status === 404)) return MESSAGES.davFolderGone;
  return MESSAGES.other(code(a));
}

type Sent = StorageAnswer | { none: { message: Msg; code: string } };

export type DavTestOptions = {
  /** The account the folder is named after: its listing's own entry. */
  account: string;
  onStep?: (steps: StepResult[]) => void;
  now?: () => number;
  name?: string;
  body?: (n: number) => Uint8Array;
};

/** Run the test against `transport` (the pending storage). Never throws. */
export async function runDavTest(transport: S3Transport, opts: DavTestOptions): Promise<TestOutcome> {
  const now = opts.now ?? (() => performance.now());
  const steps: StepResult[] = DAV_STEPS.map((id) => ({ id, state: 'pending', ...(id === 'list' ? { title: 'ownStorage:test.steps.davList' } : {}) }));
  const show = () => opts.onStep?.(steps.map((s) => ({ ...s })));

  const send = async (op: StorageOp, body?: Uint8Array): Promise<Sent> => {
    try {
      return await transport.send(op, body);
    } catch (err) {
      return { none: noAnswerMessage(err, false) };
    }
  };

  const name = opts.name ?? testName();
  const make = opts.body ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const first = make(64);
  const second = make(64);

  /** Run one step: `run` answers its result. */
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
    'none' in a ? { state: 'fail' as const, message: a.none.message, code: a.none.code } : { state: 'fail' as const, message: davMessageOf(a, id), code: code(a) };

  // A refused upload wrote nothing, so there is nothing to clean up after it.
  let written = false;
  const passed = await (async () => {
    if (!(await step('folder', async () => {
      const a = await send({ kind: 'mkcol' });
      if (!('none' in a) && (a.status === 201 || a.status === 405)) return { state: 'pass' };
      return failWith(a, 'folder');
    }))) return false;
    if (!(await step('upload', async () => {
      const a = await send({ kind: 'put', uuid: name, cond: 'create' }, first);
      // A 5xx (a proxy's 504, say) may have written it all the same.
      written = 'none' in a || ok(a) || a.status >= 500;
      if ('none' in a || !ok(a)) return failWith(a, 'upload');
      return { state: 'pass' };
    }))) return false;
    if (!(await step('read', async () => {
      const a = await send({ kind: 'get', uuid: name });
      if ('none' in a || !ok(a)) return failWith(a, 'read');
      const same = a.body.length === first.length && a.body.every((b, i) => b === first[i]);
      return same ? { state: 'pass' } : { state: 'fail', message: MESSAGES.changed };
    }))) return false;
    if (!(await step('list', async () => {
      const a = await send({ kind: 'propfind', depth: 1 });
      if ('none' in a) return failWith(a, 'list');
      if (a.status !== 207) return failWith(a, 'list');
      const entries = parseMultistatus(new TextDecoder().decode(a.body));
      const files = entries ? filesOf(entries, opts.account) : null;
      // The orphan sweep reads this very listing: a file it lacks is a file clean-up cannot see.
      return files?.some((f) => f.uuid === name) ? { state: 'pass' } : { state: 'fail', message: MESSAGES.davNotListed };
    }))) return false;
    if (!(await step('again', async () => {
      const a = await send({ kind: 'put', uuid: name, cond: 'create' }, second);
      if ('none' in a) return failWith(a, 'again');
      if (a.status === 412) return { state: 'pass', message: MESSAGES.refusedOk };
      // nginx, rclone, hacdias/webdav and SFTPGo let the second create replace the file (O5).
      if (ok(a)) return { state: 'fail', message: MESSAGES.replaceable, code: String(a.status) };
      return failWith(a, 'again');
    }))) return false;
    return step('delete', async () => {
      const a = await send({ kind: 'delete', uuid: name });
      if ('none' in a || !ok(a)) return failWith(a, 'delete');
      const gone = await send({ kind: 'get', uuid: name });
      if ('none' in gone) return failWith(gone, 'delete');
      if (ok(gone)) return { state: 'fail', message: MESSAGES.stillThere };
      return gone.status === 404 ? { state: 'pass' } : { state: 'fail', message: davMessageOf(gone, 'read'), code: code(gone) };
    });
  })();

  if (!passed) {
    for (const s of steps) if (s.state === 'pending') s.state = 'skipped';
    show();
    if (written) await send({ kind: 'delete', uuid: name });
    const failed = steps.find((s) => s.state === 'fail');
    return { steps, passed: false, summary: failed?.message ?? MESSAGES.other('failed') };
  }
  return { steps, passed: true, summary: MESSAGES.works };
}
