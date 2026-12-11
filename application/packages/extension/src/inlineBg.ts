/**
 * Background controller for the isolated inline autofill menu: per-tab overlay state,
 * random port and offset nonces, the pre-fill `inline:verifyObscured` check on frame 0, and
 * render payloads without vault passwords or TOTP seeds, or match counts while locked.
 */
import { browser, type Browser } from 'wxt/browser';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { isInsecureHttp, originOf } from './fill/choose';
import { computeListRect } from './inlinePos';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import type { InlineFieldMessage } from './inlineTypes';
import { isUnlocked } from './logins';
import { readPrefs } from './prefs';
import { buildTotpRows, matchingLoginsForTab, renderState } from './inlineBg/render';
import {
  BLUR_GRACE_MS,
  DEFAULT_LIST_HEIGHT,
  OFFSET_NONCE_TTL_MS,
  armGuardIfShifted,
  clearInlineTab,
  clearTimers,
  isInlineSuppressed,
  isSubframeAllowed,
  randomHex,
  sendHost,
  tabFocusSeq,
  tabs,
  type TabState,
} from './inlineBg/state';

export {
  clearInlineGeneratedContext,
  clearInlineTab,
  configureInlineBg,
  getInlineCaptureContext,
  isOwnInlineShellSender,
  isSubframeAllowed,
  randomHex,
  suppressInlineForTab,
  teardownAllInlineOverlays,
} from './inlineBg/state';
export { onInlinePortConnect } from './inlineBg/ports';

/** Handle messages from `inline-field.content.ts`. */
export async function onInlineFieldMessage(
  msg: InlineFieldMessage,
  sender: Browser.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== browser.runtime.id) return undefined;
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  const tabUrl = sender.tab?.url ?? '';
  const frameUrl = sender.url ?? tabUrl;
  if (typeof tabId !== 'number' || !tabUrl || !clippable(tabUrl)) return undefined;

  switch (msg.type) {
    case 'inline:focus': {
      if (isInlineSuppressed(tabId)) return { ok: false, suppressed: true };
      if (!msg.isTopFrame && !isSubframeAllowed(frameUrl, tabUrl)) {
        return { ok: false, reason: 'disallowed_subframe' };
      }

      const seq = (tabFocusSeq.get(tabId) ?? 0) + 1;
      tabFocusSeq.set(tabId, seq);

      const [conn, prefs, unlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
      if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
      if (!conn?.logins || prefs.inlineMenu === 'off') return { ok: false, inlineOff: true };

      const prev = tabs.get(tabId);
      if (prev) clearTimers(prev);

      const insecureHttp = isInsecureHttp(tabUrl) || isInsecureHttp(frameUrl);
      let autoOpen = prefs.inlineMenu === 'focus' && !insecureHttp;
      if (autoOpen && msg.fieldKind === 'newPassword' && msg.hasValue) {
        autoOpen = false;
      }
      if (autoOpen && unlocked && msg.fieldKind === 'login') {
        const matches = await matchingLoginsForTab(tabUrl, frameUrl, msg.filterQuery ?? '');
        if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
        // D3: when unlocked with 0 matches, show quiet icon only (never auto-pop empty menu).
        if (matches.length === 0) autoOpen = false;
      }

      const sameFrame = prev?.frameId === frameId && originOf(prev.frameUrl) === originOf(frameUrl);
      const state: TabState = {
        tabId,
        frameId,
        tabUrl,
        frameUrl,
        fieldKind: msg.fieldKind,
        onlyPassword: msg.onlyPassword === true,
        candidateEmailOnly: msg.candidateEmailOnly === true,
        anchorRect: msg.rect,
        buttonRect: msg.buttonRect,
        viewport: msg.viewport,
        rtl: msg.rtl,
        theme: msg.theme,
        listOpen: autoOpen,
        showButton: Boolean(msg.buttonRect),
        listHeight: prev?.listHeight ?? DEFAULT_LIST_HEIGHT,
        lastListRect: null,
        guardUntilMs: Date.now() + INLINE_CLICK_GUARD_MS,
        filterQuery: msg.filterQuery ?? '',
        typedUsername: msg.typedUsername || (sameFrame ? prev.typedUsername : ''),
        generatedPassword: sameFrame ? prev.generatedPassword : '',
        generatedFilled: msg.generatedFilled === true || (sameFrame && prev.generatedFilled === true),
        buttonPort: prev?.buttonPort ?? null,
        buttonPortKey: prev?.buttonPortKey ?? '',
        listPort: prev?.listPort ?? null,
        listPortKey: prev?.listPortKey ?? '',
        pointerOver: false,
        pointerDown: false,
      };
      tabs.set(tabId, state);

      if (!msg.isTopFrame) {
        const nonce = randomHex(16);
        state.pendingNonce = { nonce, frameId, expiresAt: Date.now() + OFFSET_NONCE_TTL_MS };
        return { ok: true, nonce };
      }

      await renderState(state, { opening: autoOpen });
      return { ok: true };
    }

    case 'inline:subframeRect': {
      // Only top frame (frameId 0) may report the accumulated sub-frame coordinates.
      if (frameId !== 0) return { ok: false };
      const state = tabs.get(tabId);
      if (!state?.pendingNonce) return { ok: false };
      if (state.pendingNonce.nonce !== msg.nonce || Date.now() > state.pendingNonce.expiresAt) {
        state.pendingNonce = undefined;
        return { ok: false };
      }
      state.pendingNonce = undefined;
      state.anchorRect = msg.rect;
      state.buttonRect = msg.buttonRect;
      state.viewport = msg.viewport;
      state.rtl = msg.rtl;
      await renderState(state, { opening: state.listOpen });
      return { ok: true };
    }

    case 'inline:reposition': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      if (!msg.isTopFrame) {
        const nonce = randomHex(16);
        state.pendingNonce = { nonce, frameId, expiresAt: Date.now() + OFFSET_NONCE_TTL_MS };
        return { ok: true, nonce };
      }
      state.anchorRect = msg.rect;
      state.buttonRect = msg.buttonRect;
      state.viewport = msg.viewport;
      state.rtl = msg.rtl;
      const placement = state.listOpen
        ? computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl)
        : null;
      armGuardIfShifted(state, placement?.rect ?? null, false);
      sendHost(
        tabId,
        {
          type: 'inline:mount',
          buttonRect: state.buttonRect,
          listRect: placement?.rect ?? null,
          showButton: state.showButton && Boolean(state.buttonRect),
          showList: Boolean(state.listOpen && placement),
        },
        0,
      );
      return { ok: true };
    }

    case 'inline:filter': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      state.filterQuery = msg.query;
      if (state.fieldKind === 'login') state.typedUsername = msg.query;
      if (state.listOpen) await renderState(state);
      return undefined;
    }

    case 'inline:typedUsername': {
      const state = tabs.get(tabId);
      if (state && state.frameId === frameId) state.typedUsername = msg.username;
      return undefined;
    }

    case 'inline:reopenOnClick': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId || !state.showButton) {
        return { ok: false };
      }
      if (isInlineSuppressed(tabId)) return { ok: true };
      const [prefs, unlocked] = await Promise.all([readPrefs(), isUnlocked()]);
      if (tabs.get(tabId) !== state) return { ok: false };
      if (prefs.inlineMenu === 'off') return { ok: false, inlineOff: true };
      if (prefs.inlineMenu !== 'focus' || state.listOpen || isInsecureHttp(state.tabUrl) || isInsecureHttp(state.frameUrl)) {
        return { ok: true };
      }
      if (!unlocked) {
        if (state.candidateEmailOnly) return { ok: true };
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'newPassword') {
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'totp') {
        const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl);
        if (tabs.get(tabId) !== state) return { ok: false };
        if (buildTotpRows(matches, prefs.favicons).length > 0) {
          state.listOpen = true;
          await renderState(state, { opening: true });
        }
        return { ok: true };
      }
      state.filterQuery = '';
      const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery);
      if (tabs.get(tabId) !== state) return { ok: false };
      if (matches.length > 0) {
        state.listOpen = true;
        await renderState(state, { opening: true });
      }
      return { ok: true };
    }

    case 'inline:openFromInput': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      const opening = !state.listOpen;
      state.listOpen = true;
      const key = msg.highlightLast ? 'ArrowUp' : 'ArrowDown';
      if (!state.listPort) state.pendingKey = { key, focus: true };
      await renderState(state, { opening });
      if (state.listPort) {
        state.pendingKey = undefined;
        try {
          state.listPort.postMessage({ type: 'key', key, focus: true });
        } catch {
          state.pendingKey = { key, focus: true };
        }
      }
      return undefined;
    }

    case 'inline:listKey': {
      const state = tabs.get(tabId);
      if (!state || !state.listOpen) return undefined;
      if (msg.key === 'Escape') {
        state.listOpen = false;
        clearTimers(state);
        sendHost(tabId, { type: 'inline:hideList' }, 0);
        await renderState(state);
        return undefined;
      }
      try {
        state.listPort?.postMessage({ type: 'key', key: msg.key, focus: true });
      } catch {
        // ignore
      }
      return undefined;
    }

    case 'inline:closeList': {
      const state = tabs.get(tabId);
      if (!state) return undefined;
      state.listOpen = false;
      clearTimers(state);
      sendHost(tabId, { type: 'inline:hideList' }, 0);
      await renderState(state);
      if (msg.refocus) sendHost(tabId, { type: 'inline:refocusInput' }, state.frameId);
      return undefined;
    }

    case 'inline:blur': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      if (state.blurTimer) clearTimeout(state.blurTimer);
      state.blurTimer = setTimeout(() => {
        const cur = tabs.get(tabId);
        if (!cur || cur !== state) return;
        cur.blurTimer = undefined;
        if (cur.pointerOver || cur.pointerDown) return;
        cur.listOpen = false;
        cur.showButton = false;
        cur.buttonPort = null;
        cur.listPort = null;
        clearTimers(cur);
        sendHost(tabId, { type: 'inline:teardown' }, 0);
      }, BLUR_GRACE_MS);
      return undefined;
    }

    case 'inline:teardownSelf': {
      const state = tabs.get(tabId);
      if (state) {
        clearInlineTab(tabId);
        sendHost(tabId, { type: 'inline:teardown' }, 0);
      }
      return undefined;
    }
  }
}

/** Refresh any active inline overlays when the vault locks or unlocks. */
export async function onInlineSessionChanged(): Promise<void> {
  const [unlocked, prefs] = await Promise.all([isUnlocked(), readPrefs()]);
  for (const state of Array.from(tabs.values())) {
    if (tabs.get(state.tabId) !== state) continue;
    if (unlocked) {
      // Refocus the active input and re-evaluate matches so locked card swaps immediately.
      sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      if (prefs.inlineMenu === 'focus' && !isInsecureHttp(state.tabUrl) && !isInsecureHttp(state.frameUrl)) {
        state.listOpen = true;
        if (state.fieldKind === 'login') {
          state.filterQuery = '';
          const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery);
          if (tabs.get(state.tabId) !== state) continue;
          if (matches.length === 0) state.listOpen = false;
        }
      }
    }
    await renderState(state, { opening: unlocked && state.listOpen });
  }
}
