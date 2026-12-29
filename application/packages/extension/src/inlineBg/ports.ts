import { browser, type Browser } from 'wxt/browser';
import { copySecret } from '../clipboard';
import { clearPopupDraft, entryDraftHash, writePopupDraft } from '../draft';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import type { DestinationPrompt } from '../fill/types';
import { clearDestination, runFill, runFocusedFill, runGeneratedPasswordFill, visibleFrames } from '../fillRun';
import { computeListRect } from '../inlinePos';
import { isClickGuardActive } from '../inlineSecurity';
import {
  ALLOWED_BUTTON_COMMANDS,
  ALLOWED_INNER_TO_BG,
  ALLOWED_LIST_COMMANDS,
  INLINE_PORT_BUTTON,
  INLINE_PORT_LIST,
  type InlineHostCommand,
  type InnerCommand,
} from '../inlineTypes';
import { allEntries, isUnlocked } from '../logins';
import { advanceSiteTrust, getSiteWarning } from '../lookalike';
import { loginsOf } from '../match';
import { isDomainExcluded, normalizeNeverDomain } from '../notifyDecision';
import { assertConditionalPasskey } from '../passkeyConditional';
import { readPrefs, updateDomain } from '../prefs';
import { fieldChoices, generateCandidatePassword, renderState } from './render';
import {
  armGuardIfShifted,
  clearInlineTab,
  clearTimers,
  clearWarning,
  deps,
  isOwnInlineShellSender,
  randomHex,
  sendHost,
  sendListKey,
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

export function closeInlineList(state: TabState): Promise<void> {
  state.listOpen = false;
  clearTimers(state);
  sendHost(state.tabId, { type: 'inline:hideList' }, 0);
  return renderState(state);
}

async function handleInnerCommand(state: TabState, cmd: InnerCommand): Promise<void> {
  if (!ALLOWED_INNER_TO_BG.has(cmd.cmd)) return;
  const review = cmd.cmd === 'trustSite' || cmd.cmd === 'confirmDestination';
  const selectsRow = cmd.cmd.startsWith('fill') || ['usePasskey', 'newAlias', 'openGenerator', 'copyField'].includes(cmd.cmd);
  const guard = state.guardUntilMs;
  const stillOpen = () => tabs.get(state.tabId) === state && guard === state.guardUntilMs && state.listOpen;
  const selectable = selectsRow || cmd.cmd === 'openAddLogin' || cmd.cmd === 'openViewItem' || cmd.cmd === 'regeneratePassword';
  if ((state.trustChallenge || state.destination) && (selectable || cmd.cmd === 'excludeSite' || cmd.cmd === 'openUnlock')) return;
  if (review || selectable || cmd.cmd === 'excludeSite') {
    if (isClickGuardActive(guard, Date.now()) && !(selectable && state.keyboardSelected)) return;
    state.keyboardSelected = false;
  }

  if (cmd.cmd === 'fillGenerated' || cmd.cmd === 'regeneratePassword' || cmd.cmd === 'openAddLogin') {
    if (!(await isUnlocked()) || !stillOpen()) return;
  }
  if (review || selectsRow || cmd.cmd === 'excludeSite') {
    const visible = await verifyNotObscured(state.tabId);
    if (!stillOpen()) return;
    if (!visible) {
      clearWarning(state);
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      return;
    }
  }

  const target = { pageUrl: state.tabUrl, preferredFrameId: state.frameId, frameUrl: state.frameUrl };
  const { offer, targetId, documentId } = state;
  const currentOffer = async () => !!offer && await offer.check() && tabs.get(state.tabId) === state && state.offer === offer;
  switch (cmd.cmd) {
    case 'trustSite': {
      if (!state.trustChallenge || cmd.requestId !== state.trustChallenge) return;
      const reviewing = () => stillOpen() && state.trustChallenge === cmd.requestId;
      const result = await advanceSiteTrust(state.tabId, cmd.requestId, reviewing);
      if (!reviewing()) return;
      state.trustChallenge = result === 'trusted' ? undefined : result?.challenge;
      await renderState(state, { opening: true });
      return;
    }

    case 'confirmDestination': {
      const choice = state.destination;
      if (!choice?.prompt.challenge || choice.prompt.challenge !== cmd.requestId ||
          !(await currentOffer()) || !stillOpen() || state.destination !== choice) return;
      state.destination = undefined;
      await suppressInlineForTab(state.tabId);
      await choice.retry(cmd.requestId);
      clearDestination(state.tabId, cmd.requestId);
      return;
    }

    case 'pointerState':
      if (cmd.down) state.keyboardSelected = false;
      state.pointerOver = cmd.over;
      if (cmd.down !== undefined) state.pointerDown = cmd.down;
      return;

    case 'listNavigation':
      if (cmd.guardUntilMs === state.guardUntilMs) state.keyboardSelected = true;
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
                buttonNonce: state.buttonNonce,
                listNonce: state.listNonce,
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
      if (!opening) clearWarning(state);
      state.listOpen = opening;
      if (opening) state.filterQuery = '';
      await renderState(state, { opening });
      if (!opening) sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      return;
    }

    case 'closeList': {
      await closeInlineList(state);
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
      if (state.fieldKind !== 'login') return;
      const hash = offer?.hashes?.get(cmd.itemId);
      if (!targetId || !hash || !offer || offer.requestId !== cmd.requestId || !(await currentOffer()) || !stillOpen()) return;
      await suppressInlineForTab(state.tabId);
      let prompt: DestinationPrompt | undefined;
      const fill = (destinationChallenge?: string) => runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        ...target,
        onlyPassword: state.onlyPassword,
        inline: { targetId, documentId, hash, index: cmd.index, check: currentOffer },
        destinationChallenge,
        onDestination: (next) => { prompt = next; },
      });
      await fill();
      if (prompt) {
        if (state.listOpen || !(await currentOffer()) || guard !== state.guardUntilMs) {
          if (prompt.challenge) clearDestination(state.tabId, prompt.challenge);
          return;
        }
        state.destination = { prompt, retry: fill };
        state.listOpen = true;
        await renderState(state, { opening: true });
      }
      return;
    }

    case 'fillCustom':
    case 'copyField': {
      const direct = cmd.cmd === 'fillCustom';
      const hash = offer?.hashes?.get(cmd.itemId);
      if (!offer || !targetId || !hash || offer.requestId !== cmd.requestId ||
          state.fieldKind !== (direct ? 'custom' : 'login') || !Number.isSafeInteger(cmd.index)) return;
      const readField = async () => {
        const [found, prefs, tab] = await Promise.all([
          allEntries('autofill'), readPrefs(), browser.tabs.get(state.tabId).catch(() => null),
        ]);
        const login = found?.entries.find((l) => l.item === cmd.itemId);
        if (!tab?.active || !tab.url || originOf(tab.url) !== originOf(state.tabUrl) || prefs.inlineMenu === 'off' ||
            isDomainExcluded(tab.url, prefs.excludedDomains) || isDomainExcluded(state.frameUrl, prefs.excludedDomains) ||
            !found || login?.kind !== 'login' || entryDraftHash(login) !== hash ||
            await getSiteWarning(state.tabId, tab.url, loginsOf(found.entries)) ||
            !fieldChoices(login, state).some((f) => f.index === cmd.index) || !(await currentOffer())) return;
        return login.fields?.[cmd.index];
      };
      const field = await readField();
      if (!field || !stillOpen()) return;
      if (direct) {
        await suppressInlineForTab(state.tabId);
        await runFocusedFill(state.tabId, state.frameId, {
          kind: 'custom', value: field.value, label: state.customLabel, targetId,
        }, state.tabUrl, state.frameUrl, documentId, async () => !!(await readField()));
      } else {
        // Hide the inline dropdown before measuring subframe occlusion so the list never hides its own iframe (inlineBgBoundary.test.ts).
        await suppressInlineForTab(state.tabId);
        if (state.frameId !== 0) {
          const focused = documentId ? { tabId: state.tabId, documentIds: [documentId] } : { tabId: state.tabId, frameIds: [state.frameId] };
          const visible = await visibleFrames(state.tabId, [state.frameId], focused, true);
          if (!visible.has(state.frameId)) return;
        }
        const fresh = tabs.get(state.tabId) === state && guard === state.guardUntilMs ? await readField() : undefined;
        if (!fresh) return;
        await copySecret(fresh.value);
      }
      return;
    }

    case 'fillAlias':
    case 'newAlias':
    case 'openGenerator': {
      if (!targetId || !offer?.alias || offer.requestId !== cmd.requestId || !(await currentOffer()) || !stillOpen()) return;
      if (cmd.cmd === 'newAlias') return renderState(state, { newAlias: true });
      await suppressInlineForTab(state.tabId);
      if (!(await currentOffer())) return;
      if (cmd.cmd === 'openGenerator') {
        deps.openPopupOn({ tabId: state.tabId, view: 'generator', url: state.tabUrl });
      } else {
        await runFocusedFill(state.tabId, state.frameId, { kind: 'alias', value: offer.alias, targetId },
          state.tabUrl, state.frameUrl, documentId, currentOffer);
      }
      if (state.offer === offer) state.offer = undefined;
      return;
    }

    case 'usePasskey': {
      await suppressInlineForTab(state.tabId);
      await assertConditionalPasskey(state.tabId, state.frameId, cmd.requestId, cmd.credentialId);
      return;
    }

    case 'excludeSite': {
      const domain = normalizeNeverDomain(state.tabUrl);
      if (domain) await updateDomain('excludedDomains', domain, true);
      clearInlineTab(state.tabId);
      sendHost(state.tabId, { type: 'inline:teardown' }, 0);
      return;
    }

    case 'fillTotp': {
      if (state.fieldKind !== 'totp') return;
      const hash = offer?.hashes?.get(cmd.itemId);
      if (!targetId || !hash || !offer || offer.requestId !== cmd.requestId || !(await currentOffer()) || !stillOpen()) return;
      await suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        ...target,
        codeOnly: true,
        inline: { targetId, documentId, hash, index: 0, check: currentOffer },
      });
      return;
    }

    case 'fillGenerated': {
      if (state.fieldKind !== 'newPassword' || !state.generatedPassword) return;
      if (!targetId || !offer || offer.requestId !== cmd.requestId || !(await currentOffer()) || !stillOpen()) return;
      const pw = state.generatedPassword;
      await suppressInlineForTab(state.tabId);
      const outcome = await runGeneratedPasswordFill(
        state.tabId,
        state.frameId,
        pw,
        state.tabUrl,
        state.frameUrl,
        documentId,
        targetId,
        currentOffer,
      );
      if (outcome === 'filled' && state.generatedPassword === pw) {
        state.generatedFilled = true;
      }
      return;
    }

    case 'fillCard':
    case 'fillIdentity': {
      const wantKind = cmd.cmd === 'fillCard' ? 'card' : 'identity';
      if (state.fieldKind !== wantKind) return;
      const hash = offer?.hashes?.get(cmd.itemId);
      if (!targetId || !hash || !offer || offer.requestId !== cmd.requestId || !(await currentOffer()) || !stillOpen()) return;
      await suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        ...target,
        inline: { targetId, documentId, hash, index: 0, check: currentOffer },
      });
      return;
    }

    case 'regeneratePassword': {
      if (state.fieldKind !== 'newPassword') return;
      const candidate = await generateCandidatePassword();
      if (!(await isUnlocked()) || !stillOpen()) return;
      state.generatedPassword = candidate;
      state.generatedFilled = false;
      await renderState(state);
      return;
    }

    case 'openViewItem': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ tabId: state.tabId, view: 'viewItem', url: state.tabUrl, itemId: cmd.itemId });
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
      if (!(await isUnlocked())) {
        await clearPopupDraft();
        return;
      }
      deps.openPopupOn({ tabId: state.tabId, view: 'addLogin', url: state.tabUrl });
      return;
    }

    case 'openUnlock': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ tabId: state.tabId, view: 'search', url: state.tabUrl });
      return;
    }
  }
}

/** Accept ports from extension-origin `inline-shell.html` iframes only. */
export function onInlinePortConnect(port: Browser.runtime.Port): boolean {
  if (port.name !== INLINE_PORT_BUTTON && port.name !== INLINE_PORT_LIST) return false;
  const sender = port.sender;
  const tabId = sender?.tab?.id;
  const frameId = sender?.frameId;
  const parentFrameId = sender && 'parentFrameId' in sender ? sender.parentFrameId : undefined;
  let rejected = false;
  const reject = () => {
    rejected = true;
    try { port.disconnect(); } catch { /* already disconnected */ }
    return true;
  };
  if (
    !isOwnInlineShellSender(sender) || typeof tabId !== 'number' ||
    typeof frameId !== 'number' || !Number.isInteger(frameId) || frameId <= 0 ||
    (parentFrameId !== undefined && parentFrameId !== 0)
  ) return reject();

  const state = tabs.get(tabId);
  if (!state) {
    // A sleeping worker loses its mount state. Rebuild from the focused field.
    void browser.tabs.sendMessage(tabId, { type: 'inline:requestRefresh' } satisfies InlineHostCommand).catch(() => undefined);
    return reject();
  }

  const role = port.name === INLINE_PORT_BUTTON ? 'button' : 'list';
  const slot = role === 'button' ? 'buttonPort' : 'listPort';
  const binding = role === 'button' ? 'buttonNonce' : 'listNonce';
  const nonce = state[binding];
  if (!nonce || state[slot]) return reject();
  const expected = randomHex(32);
  let verified = false;
  try {
    port.postMessage({ type: 'init', role, portKey: expected });
  } catch {
    return reject();
  }

  port.onMessage.addListener((raw: unknown) => {
    if (rejected) return;
    const m = raw as { portKey?: unknown; payload?: { cmd?: unknown; nonce?: unknown } } | null;
    const cur = tabs.get(tabId);
    if (!cur || cur[binding] !== nonce || !m || typeof m !== 'object') return reject();
    if (m.portKey !== expected) return reject();
    const payload = m.payload;
    if (!payload || typeof payload.cmd !== 'string') return reject();
    if (!verified) {
      if (cur[slot] || payload.cmd !== 'inlineHello' || payload.nonce !== nonce) return reject();
      verified = true;
      cur[slot] = port;
      void renderState(cur).then(() => {
        if (role === 'list' && cur.listPort === port && cur.pendingKey) sendListKey(cur, cur.pendingKey);
      });
      return;
    }

    if (cur[slot] !== port) return reject();
    if (role === 'list' ? !cur.listOpen : !cur.showButton) return;
    const roleSet = role === 'button' ? ALLOWED_BUTTON_COMMANDS : ALLOWED_LIST_COMMANDS;
    if (!roleSet.has(payload.cmd)) return;
    void handleInnerCommand(cur, payload as InnerCommand);
  });

  port.onDisconnect.addListener(() => {
    rejected = true;
    const cur = tabs.get(tabId);
    if (cur?.[slot] === port) {
      cur[slot] = null;
      cur[binding] = '';
      if (role === 'list') {
        clearWarning(cur);
        cur.keyboardSelected = false;
      }
    }
  });

  return true;
}
