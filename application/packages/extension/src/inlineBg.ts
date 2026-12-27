/**
 * Background controller for the isolated inline autofill menu: per-tab overlay state,
 * isolated-world sub-frame geometry resolution, the pre-fill `inline:verifyObscured` check on frame 0,
 * and render payloads without vault passwords or TOTP seeds, or match counts while locked.
 */
import { browser, type Browser } from 'wxt/browser';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { isInsecureHttp, originOf, senderFrameUrl } from './fill/choose';
import { accumulateSubframeRect, computeListRect, validGeometry } from './inlinePos';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import { MAX_SUB_FRAME_DEPTH, type InlineFieldMessage, type InlineRect, type InlineViewport } from './inlineTypes';
import { isUnlocked } from './logins';
import { isDomainExcluded } from './notifyDecision';
import { readPrefs } from './prefs';
import { closeInlineList } from './inlineBg/ports';
import {
  buildTotpRows,
  matchingCardsForTab,
  matchingIdentitiesForTab,
  matchingLoginsForTab,
  matchingPasskeysForTab,
  renderState,
} from './inlineBg/render';
import {
  BLUR_GRACE_MS,
  DEFAULT_LIST_HEIGHT,
  armGuardIfShifted,
  clearInlineTab,
  clearTimers,
  clearWarning,
  isInlineSuppressed,
  isSubframeAllowed,
  sendHost,
  sendListKey,
  tabFocusSeq,
  teardownAllInlineOverlays,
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
  teardownInlineTabForUrl,
} from './inlineBg/state';
export { onInlinePortConnect } from './inlineBg/ports';

interface InlineFrameNode {
  path: number[];
  url: string;
  viewport: InlineViewport;
  children: Record<number, {
    rect: InlineRect;
    bl: number; pl: number; bt: number; pt: number;
    br: number; pr: number; bb: number; pb: number;
  }>;
}

/** Runs in each frame's ISOLATED world to measure child iframe geometry and
 *  frame URLs without exposing nonces or coordinates through page `postMessage`. */
function measureInlineFrame(): InlineFrameNode | null {
  if (self.origin === 'null') return null;
  const href = location.href;
  const proto = location.protocol;
  let url = href;
  if (href === 'about:blank' && (self.origin.startsWith('https://') || self.origin.startsWith('http://'))) {
    url = `${self.origin}/`;
  } else if (proto !== 'https:' && proto !== 'http:') {
    return null;
  }
  const path: number[] = [];
  for (let child: Window = window; child !== child.top; child = child.parent) {
    const parent = child.parent;
    if (child === parent || path.length >= 8) return null;
    let index = 0;
    while (index < parent.length && parent[index] !== child) index++;
    if (index === parent.length) return null;
    path.unshift(index);
  }
  const vw = Math.round(window.visualViewport?.width ?? window.innerWidth);
  const vh = Math.round(window.visualViewport?.height ?? window.innerHeight);
  const children: InlineFrameNode['children'] = {};
  if (!window.length) return { path, url, viewport: { width: vw, height: vh }, children };

  const shadowOf = (el: Element): ShadowRoot | null => {
    if (el.shadowRoot) return el.shadowRoot;
    try {
      const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null } } }).chrome?.dom;
      return dom?.openOrClosedShadowRoot?.(el) ?? (el as { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ?? null;
    } catch {
      return null;
    }
  };
  const frames: HTMLIFrameElement[] = [];
  const walk = (root: Document | ShadowRoot, depth: number) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.localName === 'iframe') frames.push(el as HTMLIFrameElement);
      else if (depth < 6) {
        const sr = shadowOf(el);
        if (sr) walk(sr, depth + 1);
      }
    }
  };
  walk(document, 0);
  const hosts = new Map<Window, HTMLIFrameElement>();
  for (const f of frames) {
    if (f.contentWindow) hosts.set(f.contentWindow, f);
  }
  const zeroClip = /^(?:inset\(\s*(?:50|100)%|(?:circle|ellipse)\(\s*0(?:px|%)?\b|polygon\(\s*0(?:px|%)?\s+0(?:px|%)?(?:\s*,\s*0(?:px|%)?\s+0(?:px|%)?)*\s*\))/i;
  const visibleHost = (host: HTMLIFrameElement, fr: DOMRect): boolean => {
    if (!host.isConnected || fr.width < 20 || fr.height < 12) return false;
    if (fr.right <= 0 || fr.bottom <= 0 || fr.left >= vw || fr.top >= vh) return false;
    const sandbox = host.sandbox;
    if (host.hasAttribute('sandbox') && !(sandbox?.contains('allow-scripts') && sandbox.contains('allow-same-origin'))) return false;
    const check = (host as { checkVisibility?: (o: object) => boolean }).checkVisibility;
    if (typeof check === 'function' && !check.call(host, { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    let opacity = 1;
    let cur: Element | null = host;
    while (cur) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cur.hasAttribute('hidden')) return false;
      if (cs.clipPath && zeroClip.test(cs.clipPath)) return false;
      const op = parseFloat(cs.opacity);
      if (Number.isFinite(op)) opacity *= Math.min(1, Math.max(0, op));
      if (opacity < 0.1) return false;
      if (cur !== host && cur !== document.documentElement && cur !== document.body) {
        const ox = cs.overflowX;
        const oy = cs.overflowY;
        if (ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip' || oy === 'hidden' || oy === 'auto' || oy === 'scroll' || oy === 'clip') {
          const cr = cur.getBoundingClientRect();
          if (Math.min(fr.right, cr.right) - Math.max(fr.left, cr.left) < 16 || Math.min(fr.bottom, cr.bottom) - Math.max(fr.top, cr.top) < 10) return false;
        }
      }
      const parent: Element | null = cur.parentElement;
      if (parent) cur = parent;
      else {
        const root = cur.getRootNode();
        cur = root instanceof ShadowRoot ? root.host : null;
      }
    }
    return true;
  };
  for (let i = 0; i < window.length; i++) {
    const host = hosts.get(window[i]!);
    if (!host) continue;
    const fr = host.getBoundingClientRect();
    if (!visibleHost(host, fr)) continue;
    const cs = getComputedStyle(host);
    children[i] = {
      rect: {
        left: Math.round(fr.left * 10) / 10,
        top: Math.round(fr.top * 10) / 10,
        right: Math.round(fr.right * 10) / 10,
        bottom: Math.round(fr.bottom * 10) / 10,
        width: Math.round(fr.width * 10) / 10,
        height: Math.round(fr.height * 10) / 10,
      },
      bl: parseFloat(cs.borderLeftWidth) || 0,
      pl: parseFloat(cs.paddingLeft) || 0,
      bt: parseFloat(cs.borderTopWidth) || 0,
      pt: parseFloat(cs.paddingTop) || 0,
      br: parseFloat(cs.borderRightWidth) || 0,
      pr: parseFloat(cs.paddingRight) || 0,
      bb: parseFloat(cs.borderBottomWidth) || 0,
      pb: parseFloat(cs.paddingBottom) || 0,
    };
  }
  return { path, url, viewport: { width: vw, height: vh }, children };
}

/** Resolve top-viewport coordinates, ancestor visibility, and full same-site
 *  ancestry for a subframe in the isolated world (inlineBgBoundary.test.ts). */
async function resolveSubframeGeometry(
  tabId: number,
  frameId: number,
  tabUrl: string,
  frameUrl: string,
  localRect: InlineRect,
  localButtonRect: InlineRect | null,
): Promise<{ rect: InlineRect; buttonRect: InlineRect | null; viewport: InlineViewport } | null> {
  const measure = (target: Parameters<typeof browser.scripting.executeScript>[0]['target']) =>
    browser.scripting.executeScript({ target, func: measureInlineFrame });
  const raw = await measure({ tabId, allFrames: true }).catch(async () => {
    const ends = await Promise.all([
      measure({ tabId, frameIds: [0] }).catch(() => []),
      measure({ tabId, frameIds: [frameId] }).catch(() => []),
    ]);
    return ends.flat();
  }).catch(() => []);
  const byPath = new Map<string, { frameId: number; node: InlineFrameNode } | null>();
  let targetEntry: { frameId: number; node: InlineFrameNode } | null = null;
  for (const entry of raw) {
    const node = entry.result as InlineFrameNode | null | undefined;
    if (!node || !Array.isArray(node.path) || (entry.frameId === 0) !== (node.path.length === 0)) continue;
    if (node.path.length > MAX_SUB_FRAME_DEPTH) continue;
    const key = node.path.join('/');
    const item = { frameId: entry.frameId, node };
    byPath.set(key, byPath.has(key) ? null : item);
    if (entry.frameId === frameId) targetEntry = item;
  }
  if (!targetEntry || !targetEntry.node.path.length) return null;
  const targetPath = targetEntry.node.path;
  if (byPath.get(targetPath.join('/')) !== targetEntry) return null;
  if (originOf(targetEntry.node.url) !== originOf(frameUrl)) return null;

  const top = byPath.get('');
  if (!top || top.frameId !== 0 || originOf(top.node.url) !== originOf(tabUrl)) return null;

  const ancestorUrls: string[] = [];
  for (let depth = 1; depth < targetPath.length; depth++) {
    const anc = byPath.get(targetPath.slice(0, depth).join('/'));
    if (!anc) return null;
    ancestorUrls.push(anc.node.url);
  }
  if (!isSubframeAllowed(frameUrl, tabUrl, ancestorUrls)) return null;

  let rect: InlineRect | null = localRect;
  let buttonRect: InlineRect | null = localButtonRect;
  for (let depth = targetPath.length - 1; depth >= 0; depth--) {
    const parent = byPath.get(targetPath.slice(0, depth).join('/'));
    const box = parent?.node.children[targetPath[depth]!];
    if (!box || !rect) return null;
    rect = accumulateSubframeRect(rect, box.rect, box.bl, box.pl, box.bt, box.pt, box.br, box.pr, box.bb, box.pb);
    if (!rect) return null;
    if (buttonRect) {
      buttonRect = accumulateSubframeRect(buttonRect, box.rect, box.bl, box.pl, box.bt, box.pt, box.br, box.pr, box.bb, box.pb);
    }
  }
  if (!rect || !validGeometry({ rect, buttonRect, viewport: top.node.viewport })) return null;
  return { rect, buttonRect, viewport: top.node.viewport };
}

/** Handle messages from `inline-field.content.ts`. */
export async function onInlineFieldMessage(
  msg: InlineFieldMessage,
  sender: Browser.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== browser.runtime.id) return undefined;
  const tabId = sender.tab?.id;
  const frameId = sender.frameId;
  if (typeof frameId !== 'number' || !Number.isInteger(frameId) || frameId < 0) return undefined;
  if ('isTopFrame' in msg && msg.isTopFrame !== (frameId === 0)) return { ok: false };
  const tabUrl = sender.tab?.url ?? '';
  const frameUrl = senderFrameUrl(sender);
  if (typeof tabId !== 'number' || !tabUrl || !clippable(tabUrl)) return undefined;

  switch (msg.type) {
    case 'inline:focus': {
      if (!validGeometry(msg)) return { ok: false };
      if (isInlineSuppressed(tabId)) return { ok: false, suppressed: true };
      if (!msg.isTopFrame && !isSubframeAllowed(frameUrl, tabUrl)) {
        return { ok: false, reason: 'disallowed_subframe' };
      }

      const seq = (tabFocusSeq.get(tabId) ?? 0) + 1;
      tabFocusSeq.set(tabId, seq);

      const [conn, prefs, unlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
      if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
      if (
        !conn?.logins ||
        prefs.inlineMenu === 'off' ||
        isDomainExcluded(tabUrl, prefs.excludedDomains) ||
        isDomainExcluded(frameUrl, prefs.excludedDomains)
      ) {
        return { ok: false, inlineOff: true };
      }

      const prev = tabs.get(tabId);
      if (prev) clearTimers(prev);

      const insecureHttp = isInsecureHttp(tabUrl) || isInsecureHttp(frameUrl);
      const allowAutoOpen = msg.userActivated === true;
      let autoOpen = allowAutoOpen && prefs.inlineMenu === 'focus' && !insecureHttp;
      if (autoOpen && msg.fieldKind === 'newPassword' && msg.hasValue) {
        autoOpen = false;
      }
      if ((msg.fieldKind === 'card' || msg.fieldKind === 'identity') && (!unlocked || insecureHttp)) {
        autoOpen = false;
      } else if (autoOpen && unlocked && msg.fieldKind === 'card') {
        const cards = await matchingCardsForTab();
        if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
        if (cards.length === 0) autoOpen = false;
      } else if (autoOpen && unlocked && msg.fieldKind === 'identity') {
        const identities = await matchingIdentitiesForTab();
        if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
        if (identities.length === 0) autoOpen = false;
      }

      let anchorRect = msg.rect;
      let buttonRect = msg.buttonRect;
      let viewport = msg.viewport;
      if (!msg.isTopFrame) {
        const resolved = await resolveSubframeGeometry(tabId, frameId, tabUrl, frameUrl, msg.rect, msg.buttonRect);
        if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
        if (!resolved) return { ok: false, reason: 'disallowed_subframe' };
        anchorRect = resolved.rect;
        buttonRect = resolved.buttonRect;
        viewport = resolved.viewport;
      }

      const documentId = (sender as { documentId?: string }).documentId;
      const sameFrame = prev?.frameId === frameId && prev.documentId === documentId && originOf(prev.frameUrl) === originOf(frameUrl);
      const state: TabState = {
        targetId: msg.targetId,
        customLabel: msg.fieldKind === 'custom' ? msg.customLabel : undefined,
        tabId,
        frameId,
        documentId,
        tabUrl,
        frameUrl,
        fieldKind: msg.fieldKind,
        allowAutoOpen,
        onlyPassword: msg.onlyPassword === true,
        candidateEmailOnly: msg.candidateEmailOnly === true,
        anchorRect,
        buttonRect,
        viewport,
        rtl: msg.rtl,
        theme: msg.theme,
        listOpen: autoOpen,
        showButton: Boolean(buttonRect),
        listHeight: prev?.listHeight ?? DEFAULT_LIST_HEIGHT,
        lastListRect: null,
        guardUntilMs: Date.now() + INLINE_CLICK_GUARD_MS,
        filterQuery: msg.filterQuery ?? '',
        typedUsername: msg.typedUsername ?? (sameFrame ? prev.typedUsername : ''),
        generatedPassword: sameFrame ? prev.generatedPassword : '',
        generatedFilled: msg.generatedFilled === true || (sameFrame && prev.generatedFilled === true),
        keyboardSelected: false,
        buttonNonce: prev?.buttonNonce ?? '',
        listNonce: prev?.listNonce ?? '',
        buttonMountAt: prev?.buttonMountAt ?? 0,
        listMountAt: prev?.listMountAt ?? 0,
        buttonPort: prev?.buttonPort ?? null,
        listPort: prev?.listPort ?? null,
        pointerOver: false,
        pointerDown: false,
      };
      tabs.set(tabId, state);

      await renderState(state, { opening: autoOpen, auto: true });
      return { ok: true, ...(!state.showButton ? { silent: true } : {}) };
    }

    case 'inline:reposition': {
      if (!validGeometry(msg)) return { ok: false };
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      if (!msg.isTopFrame) {
        const resolved = await resolveSubframeGeometry(tabId, frameId, state.tabUrl, state.frameUrl, msg.rect, msg.buttonRect);
        if (tabs.get(tabId) !== state || state.frameId !== frameId) return { ok: false };
        if (!resolved) {
          state.listOpen = false;
          state.showButton = false;
          clearTimers(state);
          sendHost(tabId, { type: 'inline:teardown' }, 0);
          return { ok: false };
        }
        state.anchorRect = resolved.rect;
        state.buttonRect = resolved.buttonRect;
        state.viewport = resolved.viewport;
        state.rtl = msg.rtl;
      } else {
        state.anchorRect = msg.rect;
        state.buttonRect = msg.buttonRect;
        state.viewport = msg.viewport;
        state.rtl = msg.rtl;
      }
      const placement = state.listOpen
        ? computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl)
        : null;
      armGuardIfShifted(state, placement?.rect ?? null, false);
      sendHost(
        tabId,
        {
          type: 'inline:mount',
          buttonNonce: state.buttonNonce,
          listNonce: state.listNonce,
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
      clearWarning(state);
      state.targetId = msg.targetId;
      state.offer = undefined;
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
      if (
        prefs.inlineMenu === 'off' ||
        isDomainExcluded(state.tabUrl, prefs.excludedDomains) ||
        isDomainExcluded(state.frameUrl, prefs.excludedDomains)
      ) {
        return { ok: false, inlineOff: true };
      }
      if (prefs.inlineMenu !== 'focus' || state.listOpen || isInsecureHttp(state.tabUrl) || isInsecureHttp(state.frameUrl)) {
        return { ok: true };
      }
      state.allowAutoOpen = true;
      if (!unlocked) {
        if (state.candidateEmailOnly) return { ok: true };
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'newPassword' || state.fieldKind === 'alias' || state.fieldKind === 'custom') {
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'card') {
        const cards = await matchingCardsForTab();
        if (tabs.get(tabId) !== state) return { ok: false };
        if (cards.length > 0) {
          state.listOpen = true;
          await renderState(state, { opening: true });
        }
        return { ok: true };
      }
      if (state.fieldKind === 'identity') {
        const identities = await matchingIdentitiesForTab();
        if (tabs.get(tabId) !== state) return { ok: false };
        if (identities.length > 0) {
          state.listOpen = true;
          await renderState(state, { opening: true });
        }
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
      state.listOpen = true;
      await renderState(state, { opening: true, auto: true });
      return { ok: true };
    }

    case 'inline:openFromInput': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      const opening = !state.listOpen;
      state.listOpen = true;
      const key = msg.highlightLast ? 'ArrowUp' : 'ArrowDown';
      await renderState(state, { opening });
      sendListKey(state, key);
      return undefined;
    }

    case 'inline:listKey': {
      const state = tabs.get(tabId);
      if (!state?.listOpen || (frameId !== 0 && frameId !== state.frameId)) return undefined;
      if (msg.key === 'Escape') {
        await closeInlineList(state);
        return undefined;
      }
      sendListKey(state, msg.key);
      return undefined;
    }

    case 'inline:closeList': {
      const state = tabs.get(tabId);
      if (!state || (frameId !== 0 && frameId !== state.frameId)) return undefined;
      await closeInlineList(state);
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
        cur.buttonNonce = '';
        cur.listNonce = '';
        cur.buttonPort = null;
        cur.listPort = null;
        clearTimers(cur);
        sendHost(tabId, { type: 'inline:teardown' }, 0);
      }, BLUR_GRACE_MS);
      return undefined;
    }

    case 'inline:teardownSelf': {
      const state = tabs.get(tabId);
      if (!state || state.frameId === frameId || frameId === 0) {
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
  // Replace the state objects before awaiting any render. Earlier async
  // renders and fills then fail the existing object identity checks.
  if (!unlocked) {
    for (const [id, seq] of tabFocusSeq) tabFocusSeq.set(id, seq + 1);
    for (const state of tabs.values()) {
      if (state.blurTimer) {
        clearInlineTab(state.tabId);
        sendHost(state.tabId, { type: 'inline:teardown' }, 0);
        continue;
      }
      clearTimers(state);
      state.generatedPassword = state.typedUsername = state.filterQuery = '';
      state.offer = undefined;
      state.generatedFilled = state.keyboardSelected = false;
      state.pendingKey = undefined;
      tabs.set(state.tabId, { ...state });
    }
    await teardownAllInlineOverlays(true);
  }
  for (const state of Array.from(tabs.values())) {
    if (tabs.get(state.tabId) !== state) continue;
    if (unlocked) {
      // Refocus the active input and re-evaluate matches so locked card swaps immediately.
      sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      if (state.allowAutoOpen && prefs.inlineMenu === 'focus' && !isInsecureHttp(state.tabUrl) && !isInsecureHttp(state.frameUrl)) {
        state.listOpen = true;
        if (state.fieldKind === 'login') {
          state.filterQuery = '';
        } else if (state.fieldKind === 'card') {
          const cards = await matchingCardsForTab();
          if (tabs.get(state.tabId) !== state) continue;
          if (cards.length === 0) state.listOpen = false;
        } else if (state.fieldKind === 'identity') {
          const identities = await matchingIdentitiesForTab();
          if (tabs.get(state.tabId) !== state) continue;
          if (identities.length === 0) state.listOpen = false;
        }
      }
    }
    await renderState(state, { opening: unlocked && state.listOpen, auto: true });
  }
}

/** Re-render one tab's inline overlay when its conditional passkey slot changes. */
export async function refreshInlineTab(tabId: number): Promise<void> {
  const state = tabs.get(tabId);
  if (!state) return;
  const [prefs, unlocked] = await Promise.all([readPrefs(), isUnlocked()]);
  if (tabs.get(tabId) !== state) return;
  let opening = false;
  if (
    unlocked &&
    state.allowAutoOpen &&
    !state.listOpen &&
    state.fieldKind === 'login' &&
    prefs.inlineMenu === 'focus' &&
    !isInsecureHttp(state.tabUrl) &&
    !isInsecureHttp(state.frameUrl)
  ) {
    const passkeys = await matchingPasskeysForTab(state.tabId, state.frameId, state.tabUrl, state.frameUrl, state.onlyPassword, state.filterQuery);
    if (tabs.get(tabId) !== state) return;
    if (passkeys.length > 0) {
      state.listOpen = true;
      opening = true;
    }
  }
  await renderState(state, { opening });
}
