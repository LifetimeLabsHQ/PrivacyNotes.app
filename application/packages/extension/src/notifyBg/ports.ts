import { browser, type Browser } from 'wxt/browser';
import { clearPopupDraft, entryDraftHash, writePopupDraft } from '../draft';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import { clearInlineGeneratedContext, isOwnInlineShellSender, randomHex } from '../inlineBg';
import {
  ALLOWED_NOTIFY_COMMANDS,
  INLINE_PORT_NOTIFY,
  type InnerCommand,
  type NotifyHostCommand,
} from '../inlineTypes';
import { allEntries, isUnlocked } from '../logins';
import { loginsOf } from '../match';
import { normalizeNeverDomain } from '../notifyDecision';
import { loginEditBase } from '../pending';
import { readPrefs, writePrefs } from '../prefs';
import { flashBadge } from '../queue';
import { saveLogin, saveLoginEdit } from '../save';
import { editLoginDraftFromEntry, labelsForNotify, pushCurrentRenderToVerifiedPort, renderConfirmed } from './render';
import {
  clearNotifyTab,
  deps,
  dropNotifyTab,
  livePorts,
  lockGeneration,
  readPendingForTab,
  sendNotifyHost,
  type NotifyPortSlot,
} from './state';

async function verifyNotifyVisible(tabId: number): Promise<boolean> {
  try {
    const reply = (await browser.tabs.sendMessage(
      tabId,
      { type: 'notify:verifyVisible' } satisfies NotifyHostCommand,
      { frameId: 0 },
    )) as { ok?: boolean } | undefined;
    return reply?.ok === true;
  } catch {
    return false;
  }
}

async function handleNotifyCommand(tabId: number, cmd: InnerCommand): Promise<void> {
  if (!ALLOWED_NOTIFY_COMMANDS.has(cmd.cmd)) return;
  if (cmd.cmd === 'notifyResize') {
    const height = Math.max(52, Math.min(340, Math.ceil(cmd.height)));
    void sendNotifyHost(tabId, { type: 'notify:resize', height }, 0);
    return;
  }

  const gen = lockGeneration;
  const pending = await readPendingForTab(tabId);
  if (!pending || gen !== lockGeneration) {
    clearNotifyTab(tabId);
    return;
  }

  if (cmd.cmd === 'notifyClose') {
    clearInlineGeneratedContext(tabId);
    await dropNotifyTab(tabId);
    return;
  }

  if (cmd.cmd === 'notifyUnlock') {
    deps.openPopupOn({ view: 'search', url: pending.tabUrl });
    return;
  }

  const mutating =
    cmd.cmd === 'notifySave' ||
    cmd.cmd === 'notifySaveAsNew' ||
    cmd.cmd === 'notifyUpdate' ||
    cmd.cmd === 'notifyNever';
  if (mutating && !(await verifyNotifyVisible(tabId))) {
    clearNotifyTab(tabId);
    return;
  }
  if (gen !== lockGeneration) return;

  switch (cmd.cmd) {
    case 'notifyNever': {
      const dom = normalizeNeverDomain(pending.url);
      if (dom) {
        const prefs = await readPrefs();
        if (gen !== lockGeneration) return;
        if (!prefs.neverSaveDomains.includes(dom)) {
          await writePrefs({ neverSaveDomains: [...prefs.neverSaveDomains, dom] });
        }
      }
      if (gen !== lockGeneration) return;
      clearInlineGeneratedContext(tabId);
      await dropNotifyTab(tabId);
      return;
    }

    case 'notifySave':
    case 'notifySaveAsNew': {
      if (!(await isUnlocked()) || gen !== lockGeneration) return;
      const res = await saveLogin({
        name: displayHost(pending.url),
        url: originOf(pending.url) ?? '',
        username: pending.username,
        password: pending.password,
      });
      clearInlineGeneratedContext(tabId);
      if (gen !== lockGeneration) return;
      const labels = await labelsForNotify();
      if (gen !== lockGeneration) return;
      if (res.state === 'sent' || res.state === 'queued') {
        await renderConfirmed(tabId, pending, labels.savedNotice, gen);
      } else {
        void flashBadge('problem');
        await renderConfirmed(tabId, pending, labels.updateFailed, gen, true);
      }
      return;
    }

    case 'notifyUpdate': {
      if (!(await isUnlocked()) || gen !== lockGeneration) return;
      const targetId = cmd.itemId || pending.candidateIds[0];
      if (!targetId || !pending.candidateIds.includes(targetId)) return;
      const found = await allEntries();
      if (gen !== lockGeneration || !(await isUnlocked())) return;
      const target = found ? loginsOf(found.entries).find((l) => l.item === targetId) : undefined;
      if (!target) {
        await dropNotifyTab(tabId);
        return;
      }
      const res = await saveLoginEdit({
        item: target.item,
        set: {
          password: pending.password,
          ...(!target.username && pending.username ? { username: pending.username } : {}),
        },
        addPasskeys: [],
        base: loginEditBase(target),
      });
      clearInlineGeneratedContext(tabId);
      if (gen !== lockGeneration) return;
      const labels = await labelsForNotify();
      if (gen !== lockGeneration) return;
      if (res.state === 'sent' || res.state === 'queued') {
        await renderConfirmed(tabId, pending, labels.updatedNotice, gen);
      } else {
        await renderConfirmed(tabId, pending, labels.updateFailed, gen, true);
      }
      return;
    }

    case 'notifyEdit': {
      if (!(await isUnlocked()) || gen !== lockGeneration) return;
      const requestedId = cmd.itemId && pending.candidateIds.includes(cmd.itemId) ? cmd.itemId : pending.candidateIds[0];
      if (requestedId) {
        const found = await allEntries();
        if (gen !== lockGeneration || !(await isUnlocked())) return;
        const target = found ? loginsOf(found.entries).find((l) => l.item === requestedId) : undefined;
        if (target) {
          await writePopupDraft({
            kind: 'editLogin',
            itemId: target.item,
            baseHash: entryDraftHash(target),
            data: editLoginDraftFromEntry(target, pending.password, pending.username),
          });
          if (gen !== lockGeneration) {
            await clearPopupDraft();
            return;
          }
          deps.openPopupOn({ view: 'editLogin', url: pending.tabUrl, itemId: target.item });
          await dropNotifyTab(tabId);
          return;
        }
      }
      if (gen !== lockGeneration || !(await isUnlocked())) return;
      await writePopupDraft({
        kind: 'addLogin',
        data: {
          name: displayHost(pending.url),
          site: originOf(pending.url) ?? '',
          extraSites: [],
          username: pending.username,
          password: pending.password,
          totp: '',
          expires: '',
          customFields: [],
          notes: '',
          pinned: false,
          folderId: null,
          tags: [],
          tagDraft: '',
        },
      });
      if (gen !== lockGeneration) {
        await clearPopupDraft();
        return;
      }
      deps.openPopupOn({ view: 'addLogin', url: pending.tabUrl });
      await dropNotifyTab(tabId);
      return;
    }
  }
}

/** Accept ports from extension-origin `inline-shell.html#notify&nonce=...` iframes only. */
export function onNotifyPortConnect(port: Browser.runtime.Port): boolean {
  if (port.name !== INLINE_PORT_NOTIFY) return false;
  if (!isOwnInlineShellSender(port.sender)) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }
  const tabId = port.sender?.tab?.id;
  if (typeof tabId !== 'number') {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }

  // Reject a duplicate notify port if an active verified notify shell is already attached.
  const existing = livePorts.get(tabId);
  if (existing?.verified && existing.port !== port) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }

  const portKey = randomHex(32);
  const slot: NotifyPortSlot = { port, portKey, verified: false };
  livePorts.set(tabId, slot);

  try {
    port.postMessage({ type: 'init', portKey });
  } catch {
    livePorts.delete(tabId);
    return true;
  }

  port.onMessage.addListener((msg: unknown) => {
    const m = msg as { portKey?: string; payload?: Record<string, unknown> } | null;
    if (!m || typeof m !== 'object' || m.portKey !== portKey) return;
    const payload = m.payload;
    if (!payload || typeof payload !== 'object' || typeof payload.cmd !== 'string') return;

    if (!slot.verified) {
      if (payload.cmd !== 'notifyHello' || typeof payload.nonce !== 'string') {
        try {
          port.disconnect();
        } catch {
          // ignore
        }
        return;
      }
      const nonce = payload.nonce;
      const helloGen = lockGeneration;
      void readPendingForTab(tabId).then((pending) => {
        if (
          helloGen !== lockGeneration ||
          !pending ||
          pending.notifyNonce !== nonce ||
          livePorts.get(tabId)?.port !== port
        ) {
          if (livePorts.get(tabId)?.port === port) livePorts.delete(tabId);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
          return;
        }
        slot.verified = true;
        void pushCurrentRenderToVerifiedPort(tabId, helloGen);
      });
      return;
    }

    if (!ALLOWED_NOTIFY_COMMANDS.has(payload.cmd)) return;
    void handleNotifyCommand(tabId, payload as InnerCommand);
  });

  port.onDisconnect.addListener(() => {
    if (livePorts.get(tabId)?.port === port) {
      livePorts.delete(tabId);
    }
  });

  return true;
}
