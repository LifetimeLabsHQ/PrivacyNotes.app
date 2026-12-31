/**
 * Extension Ninja command execution. Every action verifies the host is
 * unobscured; fills unmount, restore focus, and run through `runFill`/`runFocusedFill`.
 */
import { browser } from 'wxt/browser';
import { BIP39_WORDS, generateTotpCode, parseTotpInput } from '@notes/shared';
import type { CopyEntry } from '@notes/shared/extension';
import { generateUsername } from '@web/passwordGen';
import { copySecret, writeClipboard } from '../clipboard';
import { originOf } from '../fill/choose';
import type { FillOutcome } from '../fill/types';
import { runFill, runFocusedFill, runGeneratedPasswordFill } from '../fillRun';
import { t } from '../i18n';
import { aliasOptions, generateCandidatePassword } from '../inlineGen';
import { PALETTE_ACTIONS, PALETTE_QUERY_MAX } from '../inlineTypes';
import { allEntries, isUnlocked } from '../logins';
import { getSiteWarning } from '../lookalike';
import { loginsOf } from '../match';
import { isDomainExcluded } from '../notifyDecision';
import { readPrefs } from '../prefs';
import { flashBadge } from '../queue';
import type { PopupRoute } from '../route';
import { paletteResults } from './search';
import { invocationFor, paletteLockGeneration, type Invocation } from './state';
import type { PaletteRow } from './types';

export interface PaletteActionDeps {
  openPopupOn(route: Omit<PopupRoute, 'at'>, incognito?: boolean): void;
  render(inv: Invocation, extra?: { status?: string; code?: string }): Promise<void>;
  dismiss(inv: Invocation, restore: boolean): Promise<void>;
  verifyVisible(inv: Invocation): Promise<boolean>;
  unmountForFill(inv: Invocation): Promise<boolean>;
  reopen(inv: Invocation, notice: string): Promise<void>;
}

export interface PaletteCommand {
  cmd: string;
  query?: string;
  itemId?: string;
  action?: string;
}

export function parsePaletteCommand(raw: unknown): PaletteCommand | null {
  const p = raw as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || typeof p.cmd !== 'string') return null;
  const out: PaletteCommand = { cmd: p.cmd };
  if (typeof p.query === 'string' && p.query.length <= PALETTE_QUERY_MAX) out.query = p.query;
  if (typeof p.itemId === 'string' && p.itemId.length <= 200) out.itemId = p.itemId;
  if (typeof p.action === 'string' && PALETTE_ACTIONS.has(p.action)) out.action = p.action;
  return out;
}

const FILLED = new Set<FillOutcome>(['filled', 'waiting', 'usernameOnly']);

/** Re-verify that the invocation is still active, unlocked, same-origin, and not excluded. */
async function live(inv: Invocation): Promise<boolean> {
  if (invocationFor(inv.tabId) !== inv || inv.lockGeneration !== paletteLockGeneration() || !(await isUnlocked())) return false;
  const tab = await browser.tabs.get(inv.tabId).catch(() => null);
  if (!tab?.url || originOf(tab.url) !== inv.origin) return false;
  return !isDomainExcluded(tab.url, (await readPrefs()).excludedDomains);
}

/** Pinned order for every Ninja fill: live + lookalike check -> obscuration
 *  check -> unmount + focus restore -> fill engine. */
async function paletteFill(
  inv: Invocation,
  deps: PaletteActionDeps,
  fill: () => Promise<FillOutcome>,
): Promise<FillOutcome> {
  if (!(await live(inv))) {
    await deps.dismiss(inv, true);
    return 'locked';
  }
  const found = await allEntries('privateAutofill');
  if (!found) {
    await deps.dismiss(inv, true);
    return 'locked';
  }
  const warning = await getSiteWarning(inv.tabId, inv.url, loginsOf(found.entries));
  if (warning) {
    await deps.render(inv, { status: warning === 'locked' ? t('vault.unlockToSearch') : t('fill.lookalikeTitle') });
    return warning === 'locked' ? 'locked' : 'lookalike';
  }
  if (!(await deps.verifyVisible(inv))) {
    await deps.dismiss(inv, true);
    return 'nothing';
  }
  if (!(await deps.unmountForFill(inv))) return 'nothing';
  if (inv.lockGeneration !== paletteLockGeneration() || !(await isUnlocked())) return 'locked';
  const outcome = await fill();
  if (!FILLED.has(outcome)) void flashBadge('problem');
  if (outcome === 'destination' || outcome === 'refused') await deps.reopen(inv, t('palette.actionCross'));
  else if (outcome === 'insecureDestination') await deps.reopen(inv, t('fill.insecureDestination'));
  return outcome;
}

async function shownUncovered(inv: Invocation, deps: PaletteActionDeps): Promise<boolean> {
  if (await deps.verifyVisible(inv)) return true;
  await deps.dismiss(inv, true);
  return false;
}

const rowFor = (inv: Invocation, itemId: string | undefined): PaletteRow | undefined =>
  inv.rows.find((r) => r.itemId === itemId);

async function entryFor(itemId: string): Promise<CopyEntry | undefined> {
  return (await allEntries('privateAutofill'))?.entries.find((e) => e.item === itemId);
}

function currentCode(totp: string): string {
  const params = parseTotpInput(totp);
  return params ? generateTotpCode(params, Date.now()) : '';
}

async function copyValue(itemId: string, action: string): Promise<{ value: string; secret: boolean } | null> {
  const e = await entryFor(itemId);
  if (e?.kind === 'login' && action === 'copyUsername') return { value: e.username, secret: false };
  if (e?.kind === 'login' && action === 'copyPassword') return { value: e.password, secret: true };
  if (e?.kind === 'login' && action === 'copyCode') return { value: currentCode(e.totp), secret: true };
  if (e?.kind === 'card' && action === 'copyNumber') return { value: e.number.replace(/\s+/g, ''), secret: true };
  if (e?.kind === 'ssh' && action === 'copyPublicKey') return { value: e.publicKey, secret: false };
  return null;
}

async function runRowAction(inv: Invocation, row: PaletteRow, action: string, deps: PaletteActionDeps): Promise<void> {
  if (action === 'open') {
    await deps.dismiss(inv, true);
    return deps.openPopupOn({ view: 'viewItem', url: inv.url, tabId: inv.tabId, itemId: row.itemId }, inv.incognito);
  }
  if (!(await live(inv))) return deps.dismiss(inv, true);
  if (action === 'fill') {
    return void (await paletteFill(inv, deps, () => runFill(row.itemId, inv.tabId, { pageUrl: inv.url })));
  }
  if (action === 'openSite') {
    if (!(await shownUncovered(inv, deps))) return;
    if (!(await live(inv))) return deps.dismiss(inv, true);
    const e = await entryFor(row.itemId);
    await deps.dismiss(inv, false);
    if (e?.kind === 'bookmark' && /^https?:\/\//i.test(e.url)) await browser.tabs.create({ url: e.url });
    return;
  }
  if (!(await shownUncovered(inv, deps))) return;
  if (!(await live(inv))) return deps.dismiss(inv, true);
  const got = await copyValue(row.itemId, action);
  if (!(await live(inv))) return deps.dismiss(inv, true);
  const ok = !!got?.value && (got.secret ? await copySecret(got.value) : await writeClipboard(got.value));
  await flashBadge(ok ? 'saved' : 'problem');
  await deps.dismiss(inv, true);
}

async function runTool(inv: Invocation, action: string, deps: PaletteActionDeps): Promise<void> {
  if (action === 'unlock' || action === 'quickNote' || action === 'clip') {
    await deps.dismiss(inv, true);
    const view = action === 'unlock' ? 'search' : action === 'quickNote' ? 'note' : 'clip';
    return deps.openPopupOn({ view, url: inv.url, tabId: inv.tabId }, inv.incognito);
  }
  if (!(await live(inv))) return deps.dismiss(inv, true);
  if (action === 'generatePassword' || action === 'regeneratePassword') {
    inv.generated = { kind: 'password', value: await generateCandidatePassword() };
    return deps.render(inv);
  }
  if (action === 'generateAlias') {
    const [prefs, found] = await Promise.all([readPrefs(), allEntries('privateAutofill')]);
    const opts = aliasOptions(prefs.pwGen, found?.organizer ?? null);
    const alias = opts ? generateUsername(opts, BIP39_WORDS) : null;
    inv.generated = alias ? { kind: 'alias', value: alias } : null;
    return deps.render(inv, alias ? {} : { status: t('palette.noAlias') });
  }
  const made = inv.generated;
  if (!made) return;
  if (action === 'copyGenerated') {
    if (!(await shownUncovered(inv, deps))) return;
    if (!(await live(inv))) return deps.dismiss(inv, true);
    const ok = made.kind === 'password' ? await copySecret(made.value) : await writeClipboard(made.value);
    await flashBadge(ok ? 'saved' : 'problem');
    return deps.dismiss(inv, true);
  }
  if (action === 'fillGenerated' && made.kind === 'password' && inv.field === 'newPassword' && inv.targetId) {
    return void (await paletteFill(inv, deps, () =>
      runGeneratedPasswordFill(inv.tabId, 0, made.value, inv.url, inv.url, undefined, inv.targetId, isUnlocked, true),
    ));
  }
  if (action === 'fillGenerated' && made.kind === 'alias' && inv.field === 'alias' && inv.targetId) {
    return void (await paletteFill(inv, deps, () =>
      runFocusedFill(inv.tabId, 0, { kind: 'alias', value: made.value, targetId: inv.targetId }, inv.url, inv.url, undefined, isUnlocked, true),
    ));
  }
}

export async function searchPalette(inv: Invocation, query: string): Promise<void> {
  inv.query = query;
  inv.detail = null;
  inv.generated = null;
  if (!(await live(inv))) {
    inv.rows = [];
    return;
  }
  const [found, prefs] = await Promise.all([allEntries('privateAutofill'), readPrefs()]);
  inv.rows = paletteResults(found?.entries ?? [], query, { pageUrl: inv.url, favicons: prefs.favicons });
}

export async function handlePaletteCommand(inv: Invocation, cmd: PaletteCommand, deps: PaletteActionDeps): Promise<void> {
  switch (cmd.cmd) {
    case 'query':
      await searchPalette(inv, cmd.query ?? '');
      return deps.render(inv);
    case 'choose': {
      const row = rowFor(inv, cmd.itemId);
      if (!row || !(await live(inv)) || !(await shownUncovered(inv, deps))) return;
      inv.detail = row;
      const e = row.kind === 'login' && row.actions.includes('copyCode') ? await entryFor(row.itemId) : undefined;
      return deps.render(inv, e?.kind === 'login' && e.totp ? { code: currentCode(e.totp) } : {});
    }
    case 'back':
      inv.detail = null;
      inv.generated = null;
      return deps.render(inv);
    case 'act': {
      const row = rowFor(inv, cmd.itemId);
      if (!row || !cmd.action || !(row.actions as string[]).includes(cmd.action)) return;
      return runRowAction(inv, row, cmd.action, deps);
    }
    case 'tool':
      if (cmd.action) await runTool(inv, cmd.action, deps);
      return;
    case 'close':
      return deps.dismiss(inv, true);
  }
}
