import { bytesToBase64, type SupabaseClient } from '@notes/shared';
import {
  openSpaceRequest, sealSpaceCopy, spaceWriteKey, validSpaceGrant, type SpaceGrant,
} from '@notes/shared/extension';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { isExtensionWriteHardBlocked } from '../extensionApi';
import { browserHalves, inboxClosed, inboxSenders, loginsKeyFor } from '../extensionKeyring';
import type { OpenedRow } from '../extensionSync/inboxOpen';
import { decodeJson, type AdoptDeps } from '../extensionSync/store';
import { recordApplied } from '../extensionSync/vaultEdits';
import { onSessionWipe } from '../localKey';
import { isServerWriteBlocked } from '../syncPause';
import { loadLocalSettings } from '../userSettings';
import { sharedLoginRows, writeSharedLogin } from './autofill';
import { collabEnabled } from './collabConfig';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { canPersistCollab, readSharedSpaceList } from './sharedSpacesIndex';

export interface BrowserSpace {
  session: EncryptedYjsSession;
  supabase: SupabaseClient;
  pubkey: string;
  contentKey: Uint8Array;
}

let active: BrowserSpace | undefined;

export function attachBrowserSpace(ctx: BrowserSpace) {
  active = ctx;
  const clear = () => { if (active === ctx) active = undefined; };
  const unsubscribe = onSessionWipe(clear);
  return () => { clear(); unsubscribe(); };
}

function current(ctx: BrowserSpace) {
  return active === ctx && !isDemoMode() && collabEnabled() && canPersistCollab() && !isServerWriteBlocked() &&
    ctx.contentKey.some(Boolean) && ctx.session.canEdit();
}

function consent(ctx: BrowserSpace, g: SpaceGrant) {
  const { session } = ctx;
  if (g.spaceId !== session.spaceId || g.deviceId !== session.device.deviceId) return false;
  const space = readSharedSpaceList().find(s => s.spaceId === session.spaceId);
  return space ? space.browserGrants?.[g.tokenId] === g.grantId : undefined;
}

export async function listBrowserGrants(ctx: BrowserSpace): Promise<(SpaceGrant & { active: boolean })[]> {
  if (active !== ctx || isDemoMode() || isExtensionWriteHardBlocked()) throw new Error('Inactive Space');
  const { data, error } = await ctx.supabase.rpc('extension_space_grants', { p_space_id: ctx.session.spaceId });
  if (error || !Array.isArray(data) || !data.every(g => validSpaceGrant(g) && g.spaceId === ctx.session.spaceId)) {
    throw new Error('Space sync unavailable');
  }
  return data;
}

export function pairedBrowsers(contentKey: Uint8Array, keys = loadLocalSettings().extensionKeys) {
  const halves = browserHalves(keys, contentKey);
  const tokens = new Set(halves.keys());
  for (const half of halves.values()) half.kext.fill(0);
  if (inboxClosed(keys)) {
    const signed = new Set([...inboxSenders(keys, contentKey).values()].filter(s => s.client === 'browser').map(s => s.tokenId));
    for (const id of tokens) if (!signed.has(id)) tokens.delete(id);
  }
  return tokens;
}

// Refreshes require both local approval and the previous server copy ID.
// Only a deliberate switch-on may insert, so a late refresh cannot undo Off.
export async function publishBrowserCopy(
  ctx: BrowserSpace, name: string, tokenId: string, tag: string, previous?: SpaceGrant,
): Promise<SpaceGrant> {
  const { session, pubkey, contentKey } = ctx;
  const status = session.getStatus();
  if (!current(ctx) || !status.connected || status.pendingOfflineUpdates || status.lastError || status.audiencePause ||
      !pairedBrowsers(contentKey).has(tokenId) || (previous && (previous.tokenId !== tokenId || !consent(ctx, previous)))) {
    throw new Error('Space not ready');
  }
  const grant = {
    tokenId, tag, spaceId: session.spaceId, deviceId: session.device.deviceId,
    rosterRevision: status.rosterRevision, keyVersion: status.keyVersion,
    grantId: previous?.grantId ?? crypto.randomUUID(), copyId: crypto.randomUUID(),
  };
  const keys = loadLocalSettings().extensionKeys;
  const halves = browserHalves(keys, contentKey);
  const p = loginsKeyFor(keys, contentKey, tag);
  const secret = spaceWriteKey(session.device.boxSecret, pubkey, grant);
  let payload: string;
  try {
    const half = halves.get(tokenId);
    if (!p || !half) throw new Error('Browser not ready');
    const space = { id: 'shared:' + session.spaceId, name, shared: true };
    const items = sharedLoginRows(session.doc, space.id);
    payload = sealSpaceCopy(grant, { space, items, writeKey: bytesToBase64(secret) }, pubkey, p, half.kext).payload;
  } finally {
    secret.fill(0);
    p?.fill(0);
    for (const half of halves.values()) half.kext.fill(0);
  }
  const { error, data } = await ctx.supabase.rpc('extension_space_publish', {
    p_space_id: grant.spaceId, p_device_id: grant.deviceId, p_token_id: tokenId, p_tag: tag,
    p_roster_revision: grant.rosterRevision, p_key_version: grant.keyVersion, p_grant_id: grant.grantId,
    p_copy_id: grant.copyId, p_previous: previous?.copyId ?? null, p_payload: payload,
  });
  if (error || data !== true || active !== ctx) throw new Error('Space sync failed');
  return grant;
}

export async function disableBrowserCopy(ctx: BrowserSpace, grant: SpaceGrant) {
  if (active !== ctx || isDemoMode() || isExtensionWriteHardBlocked() || grant.spaceId !== ctx.session.spaceId) {
    throw new Error('Inactive Space');
  }
  const { error, data } = await ctx.supabase.rpc('extension_space_disable', {
    p_space_id: grant.spaceId, p_token_id: grant.tokenId, p_grant_id: grant.grantId,
  });
  if (error || data !== true || active !== ctx) throw new Error('Space removal failed');
}

// Even a valid account inbox envelope cannot authorize a write. The inner
// seal requires the grant key from the unlocked browser's copy.
export async function adoptSpaceRequest(
  deps: AdoptDeps, { row, plain, itemId }: OpenedRow, now: number | null,
): Promise<'applied' | 'refuse' | 'wait'> {
  const body = decodeJson(plain) as { grant: SpaceGrant; payload: string } | null;
  if (!body || !validSpaceGrant(body.grant) || typeof body.payload !== 'string' || row.client !== 'browser' ||
      row.token_id !== body.grant.tokenId) return 'refuse';
  const { grant: g } = body;
  const ctx = active;
  if (!ctx || ctx.pubkey !== deps.pubkey || !current(ctx) || !deps.isCurrent() || now === null) return 'wait';
  const { session } = ctx;
  if (g.spaceId !== session.spaceId || g.deviceId !== session.device.deviceId) return 'wait';
  const status = session.getStatus();
  if (!status.connected || status.pendingOfflineUpdates || status.lastError || status.audiencePause) return 'wait';
  // A missing local record can be a failed read. Only a known mismatch or removal retires the request.
  const access = () => {
    const { rosterRevision, keyVersion } = session.getStatus();
    if (rosterRevision !== g.rosterRevision || keyVersion !== g.keyVersion) return 'refuse';
    const approved = consent(ctx, g);
    if (approved === undefined) return 'wait';
    if (!approved) return 'refuse';
    const keys = deps.readKeys();
    if (keys[`k:${g.tokenId}`]?.v === null) return 'refuse';
    return pairedBrowsers(ctx.contentKey, keys).has(g.tokenId) ? 'ready' : 'wait';
  };
  const initial = access();
  if (initial !== 'ready') return initial;
  const request = openSpaceRequest({ ...g, payload: body.payload }, session.device.boxSecret, deps.pubkey, row.id);
  const created = Date.parse(row.created_at);
  if (!request || !Number.isFinite(created) || Math.abs(created - request.issued) > 10 * 60_000) return 'refuse';
  if (await db.appliedInbox.get(row.id)) return 'refuse';
  // A later successful read must not turn an interrupted write into a permanent refusal.
  let authorized = true;
  const ready = () => (authorized &&= deps.isCurrent() && current(ctx) && access() === 'ready');
  if (!ready() || !(await deps.store.claimInbox([row.id], deps.deviceId)).includes(row.id)) return 'wait';
  const grants = await listBrowserGrants(ctx);
  if (!ready()) return 'wait';
  if (!grants.some(r => r.active === true && r.tokenId === g.tokenId && r.grantId === g.grantId && r.deviceId === g.deviceId &&
      r.tag === g.tag && r.rosterRevision === g.rosterRevision && r.keyVersion === g.keyVersion)) return 'refuse';
  const data = { ...request.request, id: row.id, v: 1 };
  const ok = await writeSharedLogin(request.kind, data, row.id, itemId, ready, { session, source: request.source });
  if (!ok) return ready() && session.getStatus().connected && !session.getStatus().pendingOfflineUpdates &&
    !session.getStatus().lastError && !session.getStatus().audiencePause ? 'refuse' : 'wait';
  if (!deps.isCurrent()) return 'wait';
  await recordApplied(row.id, deps.pubkey, itemId, now, row.created_at);
  return 'applied';
}
