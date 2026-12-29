import { base64ToBytes } from '@notes/shared';
import { isUuid } from '@web/uuid';
import {
  makeSpaceRequest, openSpaceCopy, parseInboxLogin, parseInboxLoginEdit, spaceLoginFingerprint, spaceRequestFieldsAllowed, validWebUrl,
  type BrowserSpaceCopy, type LoginCopyEntry, type SpaceCopyRow,
} from '@notes/shared/extension';
import { withAccountStore } from './accountStore';
import { call } from './api';
import { allEntries, unlockSnapshot } from './logins';
import { canShareLogin, isSharedSpace } from './loginSpaces';
import { loginEditBase } from './pending';
import { postNow } from './queue';
import type { LoginEditRequest, LoginRequest } from './save';
import { ROW_MAX, seal } from './saveCore';

type Write = { kind: 'login'; row: LoginRequest } | { kind: 'loginedit'; row: LoginEditRequest };

// Keep each grant and its write key scoped to one action. A failure here must
// leave the private Vault usable (extensionSpaces.test.ts).
async function liveSpaces() {
  const unlock = await withAccountStore(unlockSnapshot);
  if (!unlock) return null;
  const { connection, state } = unlock;
  const current = () => unlock.current(state.p);
  if (!connection.token || !connection.kext || !isUuid(connection.tokenId) || !state.p) return null;
  const answer = await call<{ spaces: SpaceCopyRow[] }>('extension-logins', {
    action: 'spaces', token: connection.token, ticket: state.ticket,
  }, AbortSignal.timeout(5000));
  if (!answer.ok || !Array.isArray(answer.body.spaces) || !await current()) return null;

  const grants = new Map<string, { row: SpaceCopyRow; copy: BrowserSpaceCopy }>();
  const p = base64ToBytes(state.p);
  const kext = base64ToBytes(connection.kext);
  try {
    for (const row of answer.body.spaces) {
      const copy = openSpaceCopy(row, connection.account, connection.tokenId, state.tag, p, kext);
      if (!copy || grants.has(copy.space.id)) return null;
      grants.set(copy.space.id, { row, copy });
    }
    return { connection, current, grants };
  } finally {
    p.fill(0);
    kext.fill(0);
  }
}

export async function readLiveSpaces() {
  const live = await liveSpaces();
  if (!live) return null;
  const grants = [...live.grants.values()];
  return { spaces: grants.map(g => g.copy.space), items: grants.flatMap(g => g.copy.items) };
}

async function editSource(edit: LoginEditRequest, copy: BrowserSpaceCopy): Promise<LoginCopyEntry | null> {
  if (!edit.item || !edit.base || !edit.sourceFingerprint) return null;
  const shared = edit.item.startsWith(copy.space.id + ':');
  const toPrivate = edit.spaceId !== undefined && edit.spaceId !== copy.space.id;
  const checkSpace = toPrivate && edit.spaceId !== 'personal';
  const vault = !shared || checkSpace ? await allEntries() : null;
  if (checkSpace && !vault?.organizer?.spaces?.some(s => s.id === edit.spaceId)) return null;
  const source = (shared ? copy.items : vault?.entries)?.find(e => e.item === edit.item);
  if (source?.kind !== 'login' || (!shared && !canShareLogin(source)) || (toPrivate && source.moveRestricted) ||
      spaceLoginFingerprint(source) !== edit.sourceFingerprint) return null;
  const base = loginEditBase(source);
  return edit.base.name === base.name && edit.base.username === base.username && edit.base.url === base.url ? source : null;
}

export async function writeLiveLogin(write: Write): Promise<boolean> {
  const live = await liveSpaces();
  if (!live) return false;
  const { connection, current, grants } = live;
  const item = write.kind === 'loginedit' ? write.row.item : undefined;
  const target = isSharedSpace(write.row.spaceId) ? write.row.spaceId : item?.slice(0, item.lastIndexOf(':'));
  const grant = target && grants.get(target);
  if (!grant) return false;
  const { row, copy } = grant;
  const id = crypto.randomUUID();
  let bytes: Uint8Array;
  if (write.kind === 'login') {
    const request = write.row;
    if (!spaceRequestFieldsAllowed('login', request) ||
        !request.password || !parseInboxLogin({ ...request, v: 1, id, spaceId: undefined }, id) ||
        request.extraUrls?.some(url => !validWebUrl(url))) return false;
    bytes = makeSpaceRequest(row, copy, connection.account, id, 'login', request);
  } else {
    const source = await editSource(write.row, copy);
    if (!source) return false;
    const { sourceFingerprint: _sourceFingerprint, mustSend: _mustSend, ...request } = write.row;
    if (!spaceRequestFieldsAllowed('loginedit', request) ||
        !parseInboxLoginEdit({ ...request, v: 1, id, spaceId: undefined, item: source.item.split(':').at(-1) }, id, !!request.spaceId)) return false;
    bytes = makeSpaceRequest(row, copy, connection.account, id, 'loginedit', request, source);
  }
  try {
    const sealed = seal(connection, 'spacefill', id, bytes);
    return sealed.payload.length <= ROW_MAX && await postNow(sealed, undefined, current) === 'sent';
  } finally {
    bytes.fill(0);
  }
}
