import { browser, type Browser } from 'wxt/browser';
import { writePopupDraft } from '../draft';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import { runFill, runGeneratedPasswordFill } from '../fillRun';
import { computeListRect } from '../inlinePos';
import {
  ALLOWED_BUTTON_COMMANDS,
  ALLOWED_INNER_TO_BG,
  ALLOWED_LIST_COMMANDS,
  INLINE_PORT_BUTTON,
  INLINE_PORT_LIST,
  type InlineHostCommand,
  type InnerCommand,
} from '../inlineTypes';
import { generateCandidatePassword, renderState } from './render';
import {
  armGuardIfShifted,
  clearTimers,
  deps,
  isOwnInlineShellSender,
  randomHex,
  sendHost,
  suppressInlineForTab,
  tabs,
  type TabState,
} from './state';

async function verifyNotObscured(tabId: number): Promise<boolean> {
  try {
    const reply = (await browser.tabs.sendMessage(tabId, { type: 'inline:verifyObscured' } satisfies InlineHostCommand, { frameId: 0 })) as { ok?: boolean } | undefined;
    return reply?.ok === true;
  } catch {
    return false;
  }
}

async function handleInnerCommand(state: TabState, cmd: InnerCommand): Promise<void> {
  if (!ALLOWED_INNER_TO_BG.has(cmd.cmd)) return;

  switch (cmd.cmd) {
    case 'pointerState':
      state.pointerOver = cmd.over;
      if (cmd.down !== undefined) state.pointerDown = cmd.down;
      return;

    case 'resizeList': {
      const clamped = Math.max(64, Math.min(260, Math.ceil(cmd.height)));
      if (Math.abs(clamped - state.listHeight) >= 2) {
        state.listHeight = clamped;
        if (state.listOpen) {
          const placement = computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl);
          if (placement) {
            armGuardIfShifted(state, placement.rect, false);
            sendHost(
              state.tabId,
              {
                type: 'inline:mount',
                buttonRect: state.buttonRect,
                listRect: placement.rect,
                showButton: state.showButton,
                showList: true,
              },
              0,
            );
          }
        }
      }
      return;
    }

    case 'buttonClick': {
      if (state.blurTimer) {
        clearTimeout(state.blurTimer);
        state.blurTimer = undefined;
      }
      const opening = !state.listOpen;
      state.listOpen = opening;
      if (opening) state.filterQuery = '';
      await renderState(state, { opening });
      if (!opening) sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      return;
    }

    case 'closeList': {
      state.listOpen = false;
      clearTimers(state);
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      await renderState(state);
      if (cmd.refocus) sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      return;
    }

    case 'redirectFocus': {
      state.listOpen = false;
      clearTimers(state);
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      sendHost(state.tabId, { type: 'inline:redirectFocus', direction: cmd.direction }, state.frameId);
      return;
    }

    case 'fillLogin': {
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      await suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        pageUrl: state.tabUrl,
        onlyPassword: state.onlyPassword,
      });
      return;
    }

    case 'fillTotp': {
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      await suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        pageUrl: state.tabUrl,
        codeOnly: true,
      });
      return;
    }

    case 'fillGenerated': {
      if (!state.generatedPassword) return;
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      const pw = state.generatedPassword;
      await suppressInlineForTab(state.tabId);
      const outcome = await runGeneratedPasswordFill(state.tabId, state.frameId, pw, state.tabUrl);
      if (outcome === 'filled') {
        state.generatedFilled = true;
      }
      return;
    }

    case 'regeneratePassword': {
      state.generatedPassword = await generateCandidatePassword();
      state.generatedFilled = false;
      await renderState(state);
      return;
    }

    case 'openViewItem': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ view: 'viewItem', url: state.tabUrl, itemId: cmd.itemId });
      return;
    }

    case 'openAddLogin': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      const pw = cmd.saveGenerated ? state.generatedPassword : '';
      const siteOrigin = originOf(state.tabUrl) ?? '';
      await writePopupDraft({
        kind: 'addLogin',
        data: {
          name: displayHost(state.tabUrl),
          site: siteOrigin,
          extraSites: [],
          username: state.typedUsername,
          password: pw,
          totp: '',
          customFields: [],
          notes: '',
          pinned: false,
          folderId: null,
          tags: [],
          tagDraft: '',
        },
      });
      deps.openPopupOn({ view: 'addLogin', url: state.tabUrl });
      return;
    }

    case 'openUnlock': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ view: 'search', url: state.tabUrl });
      return;
    }
  }
}

/** Accept ports from extension-origin `inline-shell.html` iframes only. */
export function onInlinePortConnect(port: Browser.runtime.Port): boolean {
  if (port.name !== INLINE_PORT_BUTTON && port.name !== INLINE_PORT_LIST) return false;
  const own = isOwnInlineShellSender(port.sender);
  const tabId = port.sender?.tab?.id;
  if (!own || typeof tabId !== 'number') {
    try { port.disconnect(); } catch { /* ignore */ }
    return true;
  }

  const role = port.name === INLINE_PORT_BUTTON ? 'button' : 'list';
  const portKey = randomHex(32);
  const state = tabs.get(tabId);
  if (!state) {
    // Background worker likely restarted while the overlay stayed mounted: ask
    // the tab to re-report its focused input so TabState rebuilds seamlessly.
    void browser.tabs.sendMessage(tabId, { type: 'inline:requestRefresh' } satisfies InlineHostCommand).catch(() => undefined);
    try { port.disconnect(); } catch { /* ignore */ }
    return true;
  }

  if (role === 'button') {
    state.buttonPort = port;
    state.buttonPortKey = portKey;
  } else {
    state.listPort = port;
    state.listPortKey = portKey;
  }

  try {
    port.postMessage({ type: 'init', role, portKey });
  } catch {
    return true;
  }

  void renderState(state).then(() => {
    if (role !== 'list' || state.listPort !== port || !state.pendingKey) return;
    const queued = state.pendingKey;
    state.pendingKey = undefined;
    try {
      port.postMessage({ type: 'key', key: queued.key, focus: queued.focus });
    } catch {
      // ignore if disconnected meanwhile
    }
  });

  port.onMessage.addListener((raw: unknown) => {
    const m = raw as { portKey?: unknown; payload?: unknown } | null;
    if (!m || typeof m !== 'object' || typeof m.portKey !== 'string') return;
    const cur = tabs.get(tabId);
    if (!cur) return;
    const expected = role === 'button' ? cur.buttonPortKey : cur.listPortKey;
    if (m.portKey !== expected) return;
    const payload = m.payload as InnerCommand | null;
    if (!payload || typeof payload !== 'object' || typeof payload.cmd !== 'string') return;
    const roleSet = role === 'button' ? ALLOWED_BUTTON_COMMANDS : ALLOWED_LIST_COMMANDS;
    if (!roleSet.has(payload.cmd)) return;
    void handleInnerCommand(cur, payload);
  });

  port.onDisconnect.addListener(() => {
    const cur = tabs.get(tabId);
    if (!cur) return;
    if (role === 'button' && cur.buttonPort === port) cur.buttonPort = null;
    if (role === 'list' && cur.listPort === port) cur.listPort = null;
  });

  return true;
}
