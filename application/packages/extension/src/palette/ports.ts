/**
 * Background lifecycle and port admission for Extension Ninja (`pn-palette-shell`).
 * Operates independently of the inline autofill menu so Ninja works even when
 * inline menus are turned off. Admits a shell port once via its own extension
 * URL and the invocation's single-use 32-byte nonce.
 */
import { browser, type Browser } from 'wxt/browser';
import { clippable } from '../clipping';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import { startI18n, t, uiDir } from '../i18n';
import { aliasOptions, colorizePassword } from '../inlineGen';
import { INLINE_CLICK_GUARD_MS } from '../inlineSecurity';
import { ALLOWED_PALETTE_COMMANDS, PALETTE_NONCE_BYTES, PALETTE_PORT, isHexOf } from '../inlineTypes';
import { allEntries, isUnlocked } from '../logins';
import type { BackgroundMessage } from '../messages';
import { isDomainExcluded } from '../notifyDecision';
import { isOurOrigin } from '../passkeyWire';
import { readPrefs } from '../prefs';
import { flashBadge } from '../queue';
import { activeTab } from '../tabs';
import { handlePaletteCommand, parsePaletteCommand, searchPalette, type PaletteActionDeps } from './actions';
import {
  bumpPaletteLockGeneration,
  createInvocation,
  endInvocation,
  invocationFor,
  openInvocations,
  paletteLockGeneration,
  randomHex,
  takeNonce,
  type Invocation,
} from './state';
import type { PaletteLabels, PaletteOpened, PaletteRender, PaletteTool } from './types';

export type PaletteOpenPopup = PaletteActionDeps['openPopupOn'];
export type PaletteQuietTab = (tabId: number) => unknown;
export type PaletteOpenMessage = Extract<BackgroundMessage, { type: 'palette:open' }>;

let openPopup: PaletteOpenPopup = () => undefined;

export function configurePalette(hooks: { openPopupOn: PaletteOpenPopup }): void {
  openPopup = hooks.openPopupOn;
}

function isPaletteShellSender(
  sender: Browser.runtime.MessageSender | undefined,
): sender is Browser.runtime.MessageSender & { tab: Browser.tabs.Tab & { id: number } } {
  if (!sender || sender.id !== browser.runtime.id || !sender.url || typeof sender.tab?.id !== 'number') return false;
  try {
    const u = new URL(sender.url);
    return (u.protocol === 'chrome-extension:' || u.protocol === 'moz-extension:') && u.pathname === '/inline-shell.html';
  } catch {
    return false;
  }
}

async function toMount<T>(tabId: number, msg: Record<string, unknown>): Promise<T | null> {
  try {
    return ((await browser.tabs.sendMessage(tabId, msg, { frameId: 0 })) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

function dropPort(inv: Invocation): void {
  const port = inv.port;
  inv.port = null;
  try {
    port?.disconnect();
  } catch {
    // Already disconnected.
  }
}

export async function closePalette(tabId: number, restore: boolean): Promise<void> {
  const inv = endInvocation(tabId);
  if (!inv) return;
  dropPort(inv);
  await toMount(tabId, { type: 'palette:close', invocationId: inv.invocationId, restore });
}

export async function closePaletteForFill(tabId: number): Promise<void> {
  if (invocationFor(tabId)) await closePalette(tabId, false);
}

export function onPaletteLock(): void {
  bumpPaletteLockGeneration();
  for (const inv of openInvocations()) {
    endInvocation(inv.tabId);
    dropPort(inv);
    void toMount(inv.tabId, { type: 'palette:lock' });
  }
}

export function onPaletteTabUpdated(tabId: number, change: Browser.tabs.OnUpdatedInfo): void {
  if (change.url || change.status === 'loading') void closePalette(tabId, false);
}

export function onPaletteTabGone(tabId: number): void {
  const inv = endInvocation(tabId);
  if (inv) dropPort(inv);
}

function labels(): PaletteLabels {
  return {
    title: t('common:quickSwitcher.jumpTo'),
    placeholder: t('palette.placeholder'),
    forSite: t('autofill:forThisSite'),
    unlock: t('security:lockScreen.unlock'),
    empty: t('common:state.noResults'),
    back: t('common:actions.back'),
    moveHint: t('common:quickSwitcher.move'),
    openHint: t('common:quickSwitcher.open'),
    closeHint: t('common:quickSwitcher.close'),
    oauthHint: t('security:connectedAccounts.continueProvider', { provider: '{{provider}}' }),
    kinds: {
      login: t('notes:newMenu.login'),
      passkey: t('autofill:badgePasskey'),
      card: t('shell:vaultItem.badgeCard'),
      identity: t('shell:vaultItem.badgeIdentity'),
      ssh: t('shell:vaultItem.badgeSshKey'),
      custom: t('shell:vaultItem.badgeCustom'),
      bookmark: t('notes:newMenu.bookmark'),
    },
    actions: {
      fill: t('logins.fill'),
      copyUsername: t('auth:loginForm.copyUsername'),
      copyPassword: t('auth:loginForm.copyPassword'),
      copyCode: t('logins.copyCode'),
      copyNumber: t('common:cardForm.copyCardNumber'),
      copyPublicKey: t('common:sshKeyForm.copyPublicKey'),
      open: t('vault.openInApp'),
      openSite: t('logins.openSite'),
      fillGenerated: t('logins.fill'),
      copyGenerated: t('common:actions.copy'),
      regeneratePassword: t('auth:loginForm.regenerate'),
    },
    tools: {
      generatePassword: t('auth:loginForm.generatePassword'),
      generateAlias: t('inline.newAlias'),
      quickNote: t('notes:header.newNote'),
      clip: t('tabs.clip'),
    },
  };
}

async function toolsFor(): Promise<PaletteTool[]> {
  const [prefs, found] = await Promise.all([readPrefs(), allEntries('privateAutofill')]);
  const alias = aliasOptions(prefs.pwGen, found?.organizer ?? null) ? ['generateAlias' as const] : [];
  return ['generatePassword', ...alias, 'quickNote', 'clip'];
}

async function render(inv: Invocation, extra: { status?: string; code?: string } = {}): Promise<void> {
  const port = inv.port;
  if (!port || !inv.portKey || invocationFor(inv.tabId) !== inv) return;
  await startI18n();
  const unlocked = (await isUnlocked()) && inv.lockGeneration === paletteLockGeneration();
  const data: PaletteRender = {
    theme: inv.theme,
    dir: uiDir(),
    locked: !unlocked,
    query: inv.query,
    siteHost: displayHost(inv.url),
    rows: unlocked ? inv.rows : [],
    tools: unlocked ? await toolsFor() : [],
    ...(unlocked && inv.detail ? { detail: { row: inv.detail, ...(extra.code ? { code: extra.code } : {}) } } : {}),
    ...(unlocked && inv.generated
      ? {
          generated: {
            ...inv.generated,
            ...(inv.generated.kind === 'password' ? { segments: colorizePassword(inv.generated.value) } : {}),
            canFill: (inv.generated.kind === 'password' ? inv.field === 'newPassword' : inv.field === 'alias') && Boolean(inv.targetId),
          },
        }
      : {}),
    ...(extra.status ? { status: extra.status } : {}),
    labels: labels(),
    guardUntilMs: inv.guardUntilMs,
  };
  try {
    port.postMessage({ type: 'render', data });
  } catch {
    void closePalette(inv.tabId, false);
  }
}

const deps: PaletteActionDeps = {
  openPopupOn: (route, incognito) => openPopup(route, incognito),
  render,
  dismiss: (inv, restore) => closePalette(inv.tabId, restore),
  reopen: async (inv, notice) => {
    const tab = await browser.tabs.get(inv.tabId).catch(() => undefined);
    if (tab && !invocationFor(inv.tabId)) await openPalette(tab, notice);
  },
  verifyVisible: async (inv) =>
    (await toMount<{ ok?: boolean }>(inv.tabId, { type: 'palette:verify', invocationId: inv.invocationId }))?.ok === true,
  unmountForFill: async (inv) => {
    endInvocation(inv.tabId);
    dropPort(inv);
    const res = await toMount<{ gone?: boolean; targetId?: string }>(inv.tabId, {
      type: 'palette:unmount',
      invocationId: inv.invocationId,
      restore: true,
    });
    if (typeof res?.targetId === 'string') inv.targetId = res.targetId;
    return res?.gone === true;
  },
};

function parseOpened(value: unknown): PaletteOpened | null {
  const r = value as Partial<PaletteOpened> | null;
  if (!r || typeof r !== 'object' || r.opened !== true) return null;
  const field = r.field === 'newPassword' || r.field === 'alias' || r.field === 'other' ? r.field : null;
  const targetId = typeof r.targetId === 'string' && r.targetId.length <= 64 ? r.targetId : '';
  return { opened: true, field, targetId, theme: r.theme === 'dark' ? 'dark' : 'light' };
}

/** Toggle Extension Ninja on `tab` (or the active tab). Refuses non-web pages,
 *  PrivacyNotes' own origins, and excluded domains. */
export async function openPalette(given?: Browser.tabs.Tab, notice = ''): Promise<void> {
  const tab = given ?? (await activeTab());
  if (tab?.id == null || !tab.url || !clippable(tab.url) || isOurOrigin(tab.url)) return void flashBadge('problem');
  const tabId = tab.id;
  if (isDomainExcluded(tab.url, (await readPrefs()).excludedDomains)) return void flashBadge('problem');
  if (invocationFor(tabId)) return closePalette(tabId, true);
  const inv = createInvocation(tabId, tab.windowId ?? -1, tab.url, Boolean(tab.incognito));
  inv.notice = notice;
  try {
    const target = { tabId, frameIds: [0] };
    await browser.scripting.executeScript({ target, files: ['/palette-mount.js' as never] });
    const [res] = await browser.scripting.executeScript({
      target,
      func: (nonce: string, id: string) =>
        (globalThis as { __pnPalette?: { toggle(n: string, i: string): unknown } }).__pnPalette?.toggle(nonce, id) ?? null,
      args: [inv.nonce ?? '', inv.invocationId],
    });
    const opened = parseOpened(res?.result);
    if (!opened || invocationFor(tabId) !== inv) {
      endInvocation(tabId);
      dropPort(inv);
      return;
    }
    inv.field = opened.field;
    inv.targetId = opened.targetId;
    inv.theme = opened.theme;
    if (inv.port) await render(inv);
  } catch {
    endInvocation(tabId);
    void flashBadge('problem');
  }
}

export const isPaletteMessage = (msg: BackgroundMessage): msg is PaletteOpenMessage => msg.type === 'palette:open';

export async function onPaletteMessage(msg: PaletteOpenMessage): Promise<boolean> {
  const tab = typeof msg.tabId === 'number' ? await browser.tabs.get(msg.tabId).catch(() => undefined) : undefined;
  await openPalette(tab);
  return true;
}

async function admit(port: Browser.runtime.Port, tabId: number, hello: unknown): Promise<Invocation | null> {
  const inv = isHexOf(hello, PALETTE_NONCE_BYTES) ? takeNonce(tabId, hello) : null;
  if (!inv || inv.lockGeneration !== paletteLockGeneration()) return null;
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.url || originOf(tab.url) !== inv.origin || tab.windowId !== inv.windowId || invocationFor(tabId) !== inv) return null;
  inv.port = port;
  inv.portKey = randomHex(32);
  inv.guardUntilMs = Date.now() + INLINE_CLICK_GUARD_MS;
  port.postMessage({ type: 'init', portKey: inv.portKey });
  await searchPalette(inv, '');
  await render(inv, inv.notice ? { status: inv.notice } : {});
  return inv;
}

export function onPalettePortConnect(
  port: Browser.runtime.Port,
  openPopupOn: PaletteOpenPopup,
  quietTab: PaletteQuietTab = () => undefined,
): boolean {
  if (port.name !== PALETTE_PORT) return false;
  openPopup = openPopupOn;
  const sender = port.sender;
  if (!isPaletteShellSender(sender)) {
    port.disconnect();
    return true;
  }
  const tabId = sender.tab.id;
  let inv: Invocation | null = null;
  let queue: Promise<void> = Promise.resolve();
  const drop = () => {
    try {
      port.disconnect();
    } catch {
      // Already disconnected.
    }
  };
  const refuse = () => {
    drop();
    void closePalette(tabId, true);
  };
  const onMessage = async (raw: unknown): Promise<void> => {
    if (!inv) {
      inv = await admit(port, tabId, (raw as { hello?: unknown } | null)?.hello);
      if (!inv) return drop();
      await quietTab(tabId);
      return;
    }
    const m = raw as { portKey?: unknown; payload?: unknown } | null;
    if (!m || m.portKey !== inv.portKey || !inv.portKey || invocationFor(tabId) !== inv) return refuse();
    const cmd = parsePaletteCommand(m.payload);
    if (!cmd || !ALLOWED_PALETTE_COMMANDS.has(cmd.cmd)) return;
    await handlePaletteCommand(inv, cmd, deps);
  };
  port.onMessage.addListener((raw: unknown) => {
    queue = queue.then(() => onMessage(raw)).catch(() => undefined);
  });
  port.onDisconnect.addListener(() => {
    const open = invocationFor(tabId);
    if (open && (open === inv || open.port === port)) void closePalette(tabId, true);
  });
  return true;
}
