import { browser, type Browser } from 'wxt/browser';
import { spaceLoginFingerprint } from '@notes/shared/extension';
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
import { canShareLogin, isSharedLogin, isSharedSpace } from '../loginSpaces';
import { allEntries, isUnlocked, unlockId } from '../logins';
import { advanceSiteTrust, clearSiteTrust, getSiteWarning } from '../lookalike';
import { loginsOf, matchedUsername } from '../match';
import { decideSavePrompt, normalizeNeverDomain } from '../notifyDecision';
import { hasActivePasskeyRequest } from '../passkeyDoor';
import { loginEditBase } from '../pending';
import { readPrefs, updateDomain } from '../prefs';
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
  type PendingSavePrompt,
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

const acting = new Set<number>();

function validDestination(cmd: { spaceId?: string; shareConfirmed?: boolean }, spaces: { id: string }[] = [], original = 'personal') {
  const id = cmd.spaceId ?? original;
  return id === 'personal' || (spaces.some(s => s.id === id) && (!isSharedSpace(id) || cmd.shareConfirmed === true));
}

/** Recheck the rendered choices against the current unlocked copy, including pending replacements. */
async function selectedLogin(
  slot: NotifyPortSlot,
  pending: PendingSavePrompt,
  cmd: Extract<InnerCommand, { cmd: 'notifyUpdate' | 'notifyConfirmChange' | 'notifyEdit' }>,
  gen: number,
) {
  const { tabId } = pending;
  const choices = slot.choices;
  if (pending.mode !== 'update' || !choices || cmd.requestId !== choices.requestId ||
      pending.id !== choices.promptId || pending.notifyNonce !== choices.nonce ||
      !cmd.itemId || !choices.hashes.has(cmd.itemId) ||
      !(cmd.itemId.startsWith('shared:') ? pending.sharedCandidates : pending.candidateIds.includes(cmd.itemId))) return;
  const guided = pending.guided;
  const [found, prefs, passkeyActive, tab, unlock] = await Promise.all([
    allEntries('autofill'), readPrefs(), hasActivePasskeyRequest(tabId), browser.tabs.get(tabId).catch(() => null),
    guided ? unlockId() : null,
  ]);
  if (guided && (guided.unlock !== unlock || guided.item !== cmd.itemId || guided.hash !== choices.hashes.get(guided.item))) return;
  if (gen !== lockGeneration || !found || !tab?.url || originOf(tab.url) !== originOf(pending.tabUrl)) return;
  if (await getSiteWarning(tabId, tab.url, loginsOf(found.entries))) return;
  const current = await readPendingForTab(tabId);
  if (gen !== lockGeneration || current?.id !== pending.id || current.notifyNonce !== choices.nonce ||
      current.state !== 'ready' || !(await isUnlocked())) return;
  if (gen !== lockGeneration || livePorts.get(tabId) !== slot || slot.choices !== choices) return;
  const decision = decideSavePrompt({
    unlocked: true, logins: loginsOf(found.entries).filter((l) => !guided || l.item === guided.item), prefs, passkeyActive, lastFill: null,
    tabUrl: tab.url, senderUrl: pending.url, generatedFilled: pending.generatedFilled,
    captured: { ...pending, passwordTrusted: true, trigger: 'submit' },
  });
  if (decision.kind !== 'update' || decision.candidates.length !== choices.hashes.size ||
      decision.candidates.some((l) => choices.hashes.get(l.item) !== entryDraftHash(l))) return;
  const target = decision.candidates.find(l => l.item === cmd.itemId);
  if (!target || !validDestination(cmd, found.organizer?.spaces, target.spaceId)) return;
  if (cmd.cmd === 'notifyEdit' && (isSharedLogin(target) || isSharedSpace(cmd.spaceId))) return;
  if (cmd.spaceId && cmd.spaceId !== target.spaceId &&
      (isSharedLogin(target) ? target.moveRestricted || isSharedSpace(cmd.spaceId) : isSharedSpace(cmd.spaceId) && !canShareLogin(target))) return;
  return target;
}

async function handleNotifyCommand(tabId: number, cmd: InnerCommand, slot: NotifyPortSlot): Promise<void> {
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
    deps.openPopupOn({ tabId, view: 'search', url: pending.tabUrl });
    return;
  }

  if (pending.state !== 'ready' || (cmd.cmd !== 'notifyNever' && !pending.password)) return;
  if (slot.trustChallenge !== undefined && Date.now() < pending.guardUntilMs) return;
  if (slot.trustChallenge && cmd.cmd !== 'notifyTrust') return;
  if (cmd.cmd !== 'notifyTrust' && !!pending.guided !== (cmd.cmd === 'notifyConfirmChange')) return;
  const mutating =
    cmd.cmd === 'notifyTrust' ||
    cmd.cmd === 'notifySave' ||
    cmd.cmd === 'notifySaveAsNew' ||
    cmd.cmd === 'notifyUpdate' ||
    cmd.cmd === 'notifyConfirmChange' ||
    cmd.cmd === 'notifyNever';
  if (mutating && !(await verifyNotifyVisible(tabId))) {
    clearNotifyTab(tabId);
    return;
  }
  if (gen !== lockGeneration || livePorts.get(tabId) !== slot) return;

  if (cmd.cmd === 'notifySave' || cmd.cmd === 'notifySaveAsNew' || (cmd.cmd === 'notifyEdit' && pending.mode === 'add')) {
    const [found, tab] = await Promise.all([allEntries('autofill'), browser.tabs.get(tabId).catch(() => null)]);
    if (!found || !validDestination(cmd, found.organizer?.spaces) || (pending.sharedCandidates && cmd.cmd === 'notifySaveAsNew') ||
        !tab?.url || originOf(tab.url) !== originOf(pending.tabUrl) ||
        await getSiteWarning(tabId, tab.url, loginsOf(found.entries)) ||
        gen !== lockGeneration || livePorts.get(tabId) !== slot || slot.trustChallenge) return;
  }

  switch (cmd.cmd) {
    case 'notifyTrust': {
      if (!slot.trustChallenge || slot.trustChallenge !== cmd.requestId) return;
      const reviewing = () => gen === lockGeneration && livePorts.get(tabId) === slot && slot.trustChallenge === cmd.requestId;
      await advanceSiteTrust(tabId, cmd.requestId, reviewing);
      if (reviewing()) await pushCurrentRenderToVerifiedPort(tabId, gen);
      return;
    }

    case 'notifyNever': {
      const dom = normalizeNeverDomain(pending.url);
      if (dom) await updateDomain('neverSaveDomains', dom, true, () => gen === lockGeneration);
      if (gen !== lockGeneration) return;
      clearInlineGeneratedContext(tabId);
      await dropNotifyTab(tabId);
      return;
    }

    case 'notifySave':
    case 'notifySaveAsNew': {
      if (pending.mode !== (cmd.cmd === 'notifySave' ? 'add' : 'update')) return;
      if (!(await isUnlocked()) || gen !== lockGeneration) return;
      const res = await saveLogin({
        ...(cmd.spaceId ? { spaceId: cmd.spaceId } : {}),
        name: displayHost(pending.url),
        url: originOf(pending.url) ?? '',
        username: pending.username,
        password: pending.password,
      });
      clearInlineGeneratedContext(tabId);
      if (gen !== lockGeneration) return;
      const labels = await labelsForNotify(isSharedSpace(cmd.spaceId));
      if (gen !== lockGeneration) return;
      if (res.state === 'sent' || res.state === 'queued') {
        await renderConfirmed(tabId, pending, labels.savedNotice, gen);
      } else {
        void flashBadge('problem');
        await renderConfirmed(tabId, pending, labels.updateFailed, gen, true);
      }
      return;
    }

    case 'notifyConfirmChange':
    case 'notifyUpdate': {
      if (!(await isUnlocked()) || gen !== lockGeneration) return;
      const target = await selectedLogin(slot, pending, cmd, gen);
      if (gen !== lockGeneration || !target) return;
      const shared = isSharedLogin(target) || isSharedSpace(cmd.spaceId);
      const res = await saveLoginEdit({
        item: target.item,
        ...(shared ? { sourceFingerprint: spaceLoginFingerprint(target) } : {}),
        ...(cmd.spaceId && cmd.spaceId !== (target.spaceId ?? 'personal') ? { spaceId: cmd.spaceId } : {}),
        set: {
          password: pending.password,
          ...(!target.username && pending.username && !matchedUsername(target, pending.username) ? { username: pending.username } : {}),
        },
        addPasskeys: [],
        base: loginEditBase(target),
      });
      clearInlineGeneratedContext(tabId);
      if (gen !== lockGeneration) return;
      const labels = await labelsForNotify(shared);
      if (gen !== lockGeneration) return;
      if (res.state === 'sent' || res.state === 'queued') {
        await renderConfirmed(tabId, pending, labels.updatedNotice, gen);
      } else {
        await renderConfirmed(tabId, pending, labels.updateFailed, gen, true);
      }
      return;
    }

    case 'notifyEdit': {
      if (isSharedSpace(cmd.spaceId) || !(await isUnlocked()) || gen !== lockGeneration) return;
      if (pending.mode === 'update') {
        const target = await selectedLogin(slot, pending, cmd, gen);
        if (gen !== lockGeneration || !target) return;
        await writePopupDraft({
          kind: 'editLogin',
          itemId: target.item,
          baseHash: entryDraftHash(target),
          data: { ...editLoginDraftFromEntry(target, pending.password, pending.username), spaceId: cmd.spaceId ?? target.spaceId },
        });
        if (gen !== lockGeneration) {
          await clearPopupDraft();
          return;
        }
        deps.openPopupOn({ tabId, view: 'editLogin', url: pending.tabUrl, itemId: target.item });
        await dropNotifyTab(tabId);
        return;
      }
      if (pending.mode !== 'add' || cmd.itemId || cmd.requestId) return;
      if (gen !== lockGeneration || !(await isUnlocked())) return;
      await writePopupDraft({
        kind: 'addLogin',
        data: {
          spaceId: cmd.spaceId,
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
      deps.openPopupOn({ tabId, view: 'addLogin', url: pending.tabUrl });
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
    if (livePorts.get(tabId) !== slot) return;
    const action = payload.cmd !== 'notifyClose' && payload.cmd !== 'notifyResize' && payload.cmd !== 'notifyUnlock';
    if (action && acting.has(tabId)) return;
    if (action) acting.add(tabId);
    void handleNotifyCommand(tabId, payload as InnerCommand, slot).finally(() => {
      if (action) acting.delete(tabId);
    });
  });

  port.onDisconnect.addListener(() => {
    if (livePorts.get(tabId)?.port === port) {
      if (slot.trustChallenge) clearSiteTrust(tabId, slot.trustChallenge);
      livePorts.delete(tabId);
    }
  });

  return true;
}
