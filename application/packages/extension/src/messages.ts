/**
 * The messages between the popup, the background and Chrome's offscreen document.
 * Only the extension's own pages send them; the background checks the sender.
 * Messages from a site's scripts have their own types and doors (`src/fill/types.ts`,
 * `src/fillRun.ts`, `src/passkeyWire.ts`, `src/passkeyDoor.ts`).
 */
import { browser } from 'wxt/browser';
import { clippable } from './clipping';
import { clearDestination } from './fillRun';
import { allEntries, watchUnlock } from './logins';
import { advanceSiteTrust, clearSiteTrust, getSiteWarning } from './lookalike';
import { loginsOf } from './match';
import type { CapturedPage } from './capture';
import type { ClipMode } from './clipping';
import type { Connection, RedeemResult, SecretKind } from './connection';
import type { CardEditRequest, CardRequest, IdentityEditRequest, IdentityRequest, LoginEditRequest, LoginRequest, NoteRequest, SaveRequest, SshEditRequest, SshRequest, TabsRequest } from './save';
import type { InboxNewFolder } from '@notes/shared/extension';
import type { CustomEditRequest, CustomRequest } from './saveCustom';
import type { PasskeyResult, PasskeyTraceKind, PasskeyTraceOutcome, PasskeyTraceReason, WireCredential } from './passkeyWire';

export type ConnectMessageResult =
  | { ok: true; connection: Connection; proof: string | null }
  | Extract<RedeemResult, { ok: false }>;

export type BackgroundMessage =
  | { type: 'connect'; code: string; secret?: { value: string; kind: SecretKind } }
  | { type: 'save'; request: SaveRequest; incognito?: boolean }
  | { type: 'saveTabs'; request: TabsRequest; incognito?: boolean }
  | { type: 'saveLogin'; request: LoginRequest }
  | { type: 'saveLoginEdit'; request: LoginEditRequest }
  | { type: 'startPasswordChange'; item: string; site: string }
  | { type: 'saveCard'; request: CardRequest }
  | { type: 'saveCardEdit'; request: CardEditRequest }
  | { type: 'saveSsh'; request: SshRequest }
  | { type: 'saveSshEdit'; request: SshEditRequest }
  | { type: 'saveIdentity'; request: IdentityRequest }
  | { type: 'saveIdentityEdit'; request: IdentityEditRequest }
  | { type: 'saveCustom'; request: CustomRequest }
  | { type: 'saveCustomEdit'; request: CustomEditRequest }
  /** A new site passkey: its row, and the credential the tab gets once the row is sent. */
  | { type: 'savePasskey'; id: string; request: LoginEditRequest; credential: WireCredential }
  /** Finish a passkey prompt inside the background's single serializer (with optional refocus and answer delivery). */
  | { type: 'finishPasskey'; id: string; dismissed: boolean | 'close' | 'unmounted'; approved?: boolean; refocus?: boolean; result?: PasskeyResult }
  /** Record a secret-free passkey diagnostic entry through the background serializer. */
  | { type: 'passkeyTrace'; kind: PasskeyTraceKind; origin: string; outcome: PasskeyTraceOutcome; reason: PasskeyTraceReason }
  /** Clear transient passkey holds for a tab's site when the user manually opens the popup. */
  | { type: 'clearPasskeyHolds'; origin: string }
  | { type: 'saveNote'; request: NoteRequest }
  | { type: 'flush' }
  | { type: 'promotePendingFollowUps' }
  /** From a row of the window: `pageUrl` is the address the window showed the row for. */
  | { type: 'fill'; item: string; tabId: number; pageUrl: string; allowDomainMismatch?: boolean; destinationChallenge?: string }
  | { type: 'siteWarning'; tabId: number; pageUrl: string }
  | { type: 'trustSite'; tabId: number; pageUrl: string; challenge: string }
  | { type: 'cancelFill'; tabId: number; challenge: string }
  | { type: 'copy'; text: string; clearAfter?: boolean }
  | { type: 'getAddLoginPrefill'; tabId: number | null }
  | { type: 'pick:start'; tabId: number }
  | { type: 'shot:start'; tabId: number; tags?: string[]; folder?: string; newFolder?: InboxNewFolder }
  | { type: 'palette:open'; tabId?: number };

export type OffscreenMessage =
  | { target: 'offscreen'; type: 'clip'; page: CapturedPage; mode: ClipMode; anyway: boolean }
  | { target: 'offscreen'; type: 'copy'; text: string }
  | { target: 'offscreen'; type: 'read' };

export function clearFillApprovals(tabId?: number, challenge?: string): void {
  clearSiteTrust(tabId, challenge);
  clearDestination(tabId, challenge);
}

/** Only the background answers. A popup can outlive the tab or the unlock it opened on. */
export async function popupSiteWarning(msg: Extract<BackgroundMessage, { type: 'siteWarning' | 'trustSite' }>) {
  const { tabId, pageUrl } = msg;
  if (!Number.isInteger(tabId) || tabId < 0 || !clippable(pageUrl)) return null;
  const current = () => browser.tabs.get(tabId).then(tab => tab.active && tab.url === pageUrl, () => false);
  if (!await current()) return null;
  if (msg.type === 'trustSite') return advanceSiteTrust(tabId, msg.challenge);
  const active = await watchUnlock();
  if (!active) return 'locked';
  const copy = await allEntries('autofill');
  if (!copy || !await active()) return 'locked';
  const warning = await getSiteWarning(tabId, pageUrl, loginsOf(copy.entries));
  if (warning && warning !== 'locked' && (!await current() || !await active())) {
    clearSiteTrust(tabId, warning.challenge);
    return null;
  }
  return warning;
}
