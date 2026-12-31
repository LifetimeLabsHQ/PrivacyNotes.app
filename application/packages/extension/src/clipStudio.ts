/**
 * Background controller for on-page Pick parts and Capture-first Screenshot.
 * Active runs live in `storage.session` so MV3 worker sleeps lose nothing; site
 * messages count only for the active run's tab, top frame, origin, and incognito
 * context. Runs end on completion, navigation/reload, tab close, expiry, or lock.
 */
import { browser, type Browser } from 'wxt/browser';
import { base64ToBytes } from '@notes/shared';
import type { InboxNewFolder } from '@notes/shared/extension';
import { clippable } from './clipping';
import { PICK_HTML_MAX, type CropDoneMessage, type CropLabels, type OverlayScript, type PickDoneMessage, type PickLabels } from './clipStudioWire';
import { originOf } from './fill/choose';
import { startI18n, t, uiDir } from './i18n';
import type { BackgroundMessage } from './messages';
import { flashBadge } from './queue';
import type { PopupRoute } from './route';
import { cropShot, saveShot } from './saveShot';
import { PICK_RUN_KEY, PICKED_CLIP_KEY, SHOT_ALARM, SHOT_RUN_KEY, SHOT_SAVED_KEY } from './sessionKeys';

interface PickRun {
  runId: string;
  tabId: number;
  origin: string;
  incognito: boolean;
  createdAt: number;
}

interface ShotRun extends PickRun {
  windowId: number;
  url: string;
  title: string;
  png?: string;
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
}

export interface ShotSaved {
  tabId: number;
  url: string;
  incognito: boolean;
  state: 'sent' | 'queued';
  at: number;
}

export interface PickedClip {
  tabId: number;
  url: string;
  title: string;
  selectionHtml: string;
  incognito: boolean;
  at: number;
}

const RUN_MAX_MS = 10 * 60_000;
const SHOT_MAX_MS = 2 * 60_000;
const SHOT_DATA_MAX = 10_000_000;
const PNG_PREFIX = 'data:image/png;base64,';
type OverlayName = '__pnPicker' | '__pnCrop';

type StudioMessage = Extract<BackgroundMessage, { type: 'pick:start' | 'shot:start' }>;

export const isClipStudioMessage = (msg: BackgroundMessage): msg is StudioMessage =>
  msg.type === 'pick:start' || msg.type === 'shot:start';

export type OpenStudioPopup = (route: Omit<PopupRoute, 'at'>, incognito?: boolean) => void;
export type QuietTabForShot = (tabId: number) => Promise<void> | void;

let quietTabHook: QuietTabForShot = () => undefined;

export function configureClipStudio(hooks: { quietTab?: QuietTabForShot }): void {
  if (hooks.quietTab) quietTabHook = hooks.quietTab;
}

function parseRun(raw: unknown): PickRun | null {
  const r = raw as Partial<PickRun> | null;
  if (!r || typeof r !== 'object' || typeof r.runId !== 'string' || !r.runId) return null;
  if (typeof r.tabId !== 'number' || typeof r.origin !== 'string' || typeof r.createdAt !== 'number') return null;
  return { runId: r.runId, tabId: r.tabId, origin: r.origin, incognito: r.incognito === true, createdAt: r.createdAt };
}

function parseShot(raw: unknown): ShotRun | null {
  const run = parseRun(raw);
  const r = raw as Partial<ShotRun>;
  if (!run || typeof r.windowId !== 'number' || typeof r.url !== 'string' || typeof r.title !== 'string') return null;
  return {
    ...run,
    windowId: r.windowId,
    url: r.url,
    title: r.title,
    ...(typeof r.png === 'string' && r.png ? { png: r.png } : {}),
    ...(Array.isArray(r.tags) ? { tags: r.tags } : {}),
    ...(typeof r.folder === 'string' ? { folder: r.folder } : {}),
    ...(r.newFolder ? { newFolder: r.newFolder } : {}),
  };
}

const readKey = async (key: string): Promise<unknown> => (await browser.storage.session.get(key))[key];

/** Validate that a site message came from this extension's own frame-0 script for the live run. */
function fromRun(run: PickRun | null, msg: { runId?: unknown } | null, sender: Browser.runtime.MessageSender): run is PickRun {
  if (!run || sender.id !== browser.runtime.id || msg?.runId !== run.runId) return false;
  if (sender.tab?.id !== run.tabId || sender.frameId !== 0) return false;
  if ((sender.tab?.incognito ?? false) !== run.incognito) return false;
  return originOf(sender.url ?? '') === run.origin;
}

async function frontTab(tabId: unknown): Promise<{ id: number; windowId: number; url: string; title: string; incognito: boolean } | null> {
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) return null;
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab || tab.id !== tabId || tab.active !== true || typeof tab.windowId !== 'number' || !clippable(tab.url)) return null;
  return { id: tabId, windowId: tab.windowId, url: tab.url!, title: tab.title ?? '', incognito: tab.incognito === true };
}

async function stopOverlay(tabId: number): Promise<void> {
  await browser.scripting
    .executeScript({
      target: { tabId, frameIds: [0] },
      func: () => {
        const scope = globalThis as { __pnPicker?: OverlayScript<unknown>; __pnCrop?: OverlayScript<unknown> };
        scope.__pnPicker?.stop();
        scope.__pnCrop?.stop();
      },
    })
    .catch(() => undefined);
}

async function inject<L>(tabId: number, file: '/picker.js' | '/crop.js', name: OverlayName, runId: string, labels: L): Promise<boolean> {
  const target = { tabId, frameIds: [0] };
  try {
    await browser.scripting.executeScript({ target, files: [file as never] });
    await browser.scripting.executeScript({
      target,
      func: (which: OverlayName, id: string, words: L) =>
        (globalThis as Partial<Record<OverlayName, OverlayScript<L>>>)[which]?.start(id, words),
      args: [name, runId, labels],
    });
    return true;
  } catch {
    return false;
  }
}

const clearShotWake = (): Promise<unknown> => browser.alarms.clear(SHOT_ALARM).catch(() => false);

async function endRuns(onlyTab?: number, removeOverlay = true): Promise<void> {
  const got = await browser.storage.session.get([PICK_RUN_KEY, SHOT_RUN_KEY]);
  const drop: string[] = [];
  const tabs = new Set<number>();
  for (const key of [PICK_RUN_KEY, SHOT_RUN_KEY]) {
    const run = parseRun(got[key]);
    if (got[key] === undefined || (onlyTab !== undefined && run?.tabId !== onlyTab)) continue;
    drop.push(key);
    if (run) tabs.add(run.tabId);
  }
  if (drop.length) await browser.storage.session.remove(drop);
  if (drop.includes(SHOT_RUN_KEY)) await clearShotWake();
  if (removeOverlay) for (const tab of tabs) await stopOverlay(tab);
}

async function expireShot(now = Date.now()): Promise<void> {
  const run = parseRun(await readKey(SHOT_RUN_KEY));
  if (!run) return void (await clearShotWake());
  if (now - run.createdAt <= SHOT_MAX_MS) return void browser.alarms.create(SHOT_ALARM, { when: run.createdAt + SHOT_MAX_MS });
  await endRuns(run.tabId);
}

export function onClipStudioAlarm(name: string): boolean {
  if (name !== SHOT_ALARM) return false;
  void expireShot();
  return true;
}

async function startPick(tabId: unknown): Promise<boolean> {
  const tab = await frontTab(tabId);
  if (!tab) return false;
  const origin = originOf(tab.url);
  if (!origin) return false;
  await endRuns();
  await quietTabHook(tab.id);
  const run: PickRun = { runId: crypto.randomUUID(), tabId: tab.id, origin, incognito: tab.incognito, createdAt: Date.now() };
  await browser.storage.session.set({ [PICK_RUN_KEY]: run });
  await startI18n();
  const labels: PickLabels = {
    dir: uiDir(),
    hint: t('clip.pickHint'),
    done: t('tabs.clip'),
    cancel: t('common:actions.cancel'),
    counts: t('clip.pickCounts', { words: '{w}', pictures: '{p}' }),
    tooBig: t('clip.pickTooBig'),
  };
  if (await inject(tab.id, '/picker.js', '__pnPicker', run.runId, labels)) {
    await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    return true;
  }
  await browser.storage.session.remove(PICK_RUN_KEY);
  return false;
}

async function takeShot(msg: Extract<StudioMessage, { type: 'shot:start' }>): Promise<boolean | 'noGrant'> {
  const refuse = (why: false | 'noGrant' = false): false | 'noGrant' => {
    void flashBadge('problem');
    return why;
  };
  const tab = await frontTab(msg.tabId);
  if (!tab) return refuse();
  const origin = originOf(tab.url);
  if (!origin) return refuse();
  await endRuns(tab.id);
  await quietTabHook(tab.id);
  let data = '';
  try {
    data = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    return refuse('noGrant');
  }
  if (!data.startsWith(PNG_PREFIX) || data.length > SHOT_DATA_MAX) return refuse();
  await endRuns();
  const run: ShotRun = {
    runId: crypto.randomUUID(),
    tabId: tab.id,
    windowId: tab.windowId,
    origin,
    url: tab.url,
    title: tab.title,
    incognito: tab.incognito,
    createdAt: Date.now(),
    png: data.slice(PNG_PREFIX.length),
    ...(msg.tags?.length ? { tags: msg.tags } : {}),
    ...(msg.folder ? { folder: msg.folder } : {}),
    ...(msg.newFolder ? { newFolder: msg.newFolder } : {}),
  };
  try {
    await browser.storage.session.set({ [SHOT_RUN_KEY]: run });
  } catch {
    return refuse();
  }
  void browser.alarms.create(SHOT_ALARM, { when: run.createdAt + SHOT_MAX_MS });
  await startI18n();
  const labels: CropLabels = { dir: uiDir(), hint: t('clip.shotDrag'), whole: t('clip.shotWhole'), cancel: t('common:actions.cancel') };
  if (await inject(tab.id, '/crop.js', '__pnCrop', run.runId, labels)) {
    await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    return true;
  }
  await browser.storage.session.remove(SHOT_RUN_KEY);
  await clearShotWake();
  return refuse();
}

export async function onClipStudioMessage(msg: StudioMessage): Promise<boolean | 'noGrant'> {
  if (msg.type === 'pick:start') return startPick(msg.tabId);
  return takeShot(msg);
}

/** Focus an already-open standalone pop-out window in the same incognito mode
 *  instead of opening a second toolbar popup on top of it. */
async function focusExistingPopout(incognito: boolean): Promise<boolean> {
  const own = browser.runtime.getURL('/popup.html');
  const wins = await browser.windows.getAll({ populate: true, windowTypes: ['popup'] }).catch(() => []);
  for (const w of wins) {
    if (w.id == null || (w.incognito ?? false) !== incognito) continue;
    const hit = w.tabs?.some((tab) => {
      if (!tab.url?.startsWith(own)) return false;
      try {
        const u = new URL(tab.url);
        return u.searchParams.get('window') === '1' && !u.searchParams.has('passkey');
      } catch {
        return false;
      }
    });
    if (hit) {
      await browser.windows.update(w.id, { focused: true }).catch(() => undefined);
      return true;
    }
  }
  return false;
}

export async function onPickDone(msg: unknown, sender: Browser.runtime.MessageSender, openPopupOn: OpenStudioPopup): Promise<void> {
  const m = msg as Partial<PickDoneMessage> | null;
  const run = parseRun(await readKey(PICK_RUN_KEY));
  if (!fromRun(run, m, sender)) return;
  await browser.storage.session.remove(PICK_RUN_KEY);
  const html = m?.html;
  if (Date.now() - run.createdAt > RUN_MAX_MS || typeof html !== 'string' || !html || new TextEncoder().encode(html).length > PICK_HTML_MAX) {
    return void flashBadge('problem');
  }
  const tab = await browser.tabs.get(run.tabId).catch(() => null);
  if (!tab?.url || originOf(tab.url) !== run.origin || (tab.incognito ?? false) !== run.incognito) {
    return void flashBadge('problem');
  }
  const url = tab.url;
  const picked: PickedClip = {
    tabId: run.tabId,
    url,
    title: typeof m?.title === 'string' ? m.title.slice(0, 1000) : tab.title ?? '',
    selectionHtml: html,
    incognito: run.incognito,
    at: Date.now(),
  };
  await browser.storage.session.set({ [PICKED_CLIP_KEY]: picked });
  if (!(await focusExistingPopout(run.incognito))) {
    openPopupOn({ view: 'clipPicked', url, tabId: run.tabId }, run.incognito);
  }
}

export async function onPickCancel(msg: unknown, sender: Browser.runtime.MessageSender): Promise<void> {
  if (fromRun(parseRun(await readKey(PICK_RUN_KEY)), msg as { runId?: unknown } | null, sender)) {
    await browser.storage.session.remove(PICK_RUN_KEY);
  }
}

export async function onCropDone(msg: unknown, sender: Browser.runtime.MessageSender): Promise<void> {
  const m = msg as Partial<CropDoneMessage> | null;
  const raw = await readKey(SHOT_RUN_KEY);
  if (!fromRun(parseRun(raw), m, sender)) return;
  await browser.storage.session.remove(SHOT_RUN_KEY);
  await clearShotWake();
  const run = parseShot(raw);
  if (!run?.png || Date.now() - run.createdAt > SHOT_MAX_MS) return void flashBadge('problem');
  const tab = await browser.tabs.get(run.tabId).catch(() => null);
  if (!tab?.url || originOf(tab.url) !== run.origin || (tab.incognito ?? false) !== run.incognito) {
    return void flashBadge('problem');
  }
  if (!m?.rect || !m?.viewport || typeof m.dpr !== 'number') return void flashBadge('problem');
  const picture = await cropShot(base64ToBytes(run.png), m.rect, m.viewport, m.dpr);
  if (!picture) return void flashBadge('problem');
  const result = await saveShot(
    { url: run.url, title: run.title, incognito: run.incognito, tags: run.tags, folder: run.folder, newFolder: run.newFolder },
    picture,
  );
  if (result.state !== 'sent' && result.state !== 'queued') return void flashBadge('problem');
  const done: ShotSaved = { tabId: run.tabId, url: run.url, incognito: run.incognito, state: result.state, at: Date.now() };
  await browser.storage.session.set({ [SHOT_SAVED_KEY]: done });
  await flashBadge('saved');
}

export async function onCropCancel(msg: unknown, sender: Browser.runtime.MessageSender): Promise<void> {
  if (!fromRun(parseRun(await readKey(SHOT_RUN_KEY)), msg as { runId?: unknown } | null, sender)) return;
  await browser.storage.session.remove(SHOT_RUN_KEY);
  await clearShotWake();
}

export function onClipStudioTabUpdated(tabId: number, change: Browser.tabs.OnUpdatedInfo): void {
  if (change.url || change.status === 'loading') void endRuns(tabId);
}

export function onClipStudioTabRemoved(tabId: number): void {
  void endRuns(tabId, false);
}

export function onClipStudioLock(changes: Record<string, { oldValue?: unknown }> = {}): void {
  const tabs = new Set(
    [PICK_RUN_KEY, SHOT_RUN_KEY]
      .map((key) => parseRun(changes[key]?.oldValue)?.tabId)
      .filter((id): id is number => typeof id === 'number'),
  );
  void endRuns()
    .then(() => clearShotWake())
    .then(() => browser.storage.session.remove([PICKED_CLIP_KEY, SHOT_SAVED_KEY]))
    .then(async () => {
      for (const tab of tabs) await stopOverlay(tab);
    });
}
