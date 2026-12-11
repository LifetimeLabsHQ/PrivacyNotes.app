/**
 * The messages between the popup, the background and Chrome's offscreen document.
 * Only the extension's own pages send them; the background checks the sender.
 * Messages from a site's scripts have their own types and doors (`src/fill/types.ts`,
 * `src/fillRun.ts`, `src/passkeyWire.ts`, `src/passkeyDoor.ts`).
 */
import type { CapturedPage } from './capture';
import type { ClipMode } from './clipping';
import type { Connection, RedeemResult, SecretKind } from './connection';
import type { CardEditRequest, CardRequest, IdentityEditRequest, IdentityRequest, LoginEditRequest, LoginRequest, NoteRequest, SaveRequest, SshEditRequest, SshRequest, TabsRequest } from './save';
import type { WireCredential } from './passkeyWire';

export type ConnectMessageResult =
  | { ok: true; connection: Connection; proof: string | null }
  | Extract<RedeemResult, { ok: false }>;

export type BackgroundMessage =
  | { type: 'connect'; code: string; secret?: { value: string; kind: SecretKind } }
  | { type: 'save'; request: SaveRequest }
  | { type: 'saveTabs'; request: TabsRequest }
  | { type: 'saveLogin'; request: LoginRequest }
  | { type: 'saveLoginEdit'; request: LoginEditRequest }
  | { type: 'saveCard'; request: CardRequest }
  | { type: 'saveCardEdit'; request: CardEditRequest }
  | { type: 'saveSsh'; request: SshRequest }
  | { type: 'saveSshEdit'; request: SshEditRequest }
  | { type: 'saveIdentity'; request: IdentityRequest }
  | { type: 'saveIdentityEdit'; request: IdentityEditRequest }
  /** A new site passkey: its row, and the credential the tab gets once the row is sent. */
  | { type: 'savePasskey'; id: string; request: LoginEditRequest; credential: WireCredential }
  /** Clear transient passkey holds for a tab's site when the user manually opens the popup. */
  | { type: 'clearPasskeyHolds'; origin: string }
  | { type: 'saveNote'; request: NoteRequest }
  | { type: 'flush' }
  /** From a row of the window: `pageUrl` is the address the window showed the row for. */
  | { type: 'fill'; item: string; tabId: number; pageUrl: string; allowDomainMismatch?: boolean }
  | { type: 'copy'; text: string; clearAfter?: boolean }
  | { type: 'getAddLoginPrefill'; tabId: number | null };

export type OffscreenMessage =
  | { target: 'offscreen'; type: 'clip'; page: CapturedPage; mode: ClipMode; anyway: boolean }
  | { target: 'offscreen'; type: 'copy'; text: string }
  | { target: 'offscreen'; type: 'read' };
