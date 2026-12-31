import { useCallback, useMemo, useRef, useState } from 'react';
import { hashHex, type SpaceGrant } from '@notes/shared/extension';
import { useAuth } from '../auth';
import { loadExtensionState } from '../extensionApi';
import { useSyncPaused } from '../syncPause';
import { sharedLoginRows } from './autofill';
import { attachBrowserSpace, disableBrowserCopy, listBrowserGrants, publishBrowserCopy, pairedBrowsers } from './browserAutofill';
import { storedCollabDeviceId } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import type { SharedSpaceSummary } from './sharedSpacesIndex';

interface BrowserChoice {
  id: string;
  label: string;
  added: string;
  tag: string | null;
  grant?: SpaceGrant;
  elsewhere: boolean;
}

export function useBrowserAutofill(
  session: EncryptedYjsSession, space: SharedSpaceSummary, enabled: boolean, ready: boolean, visible: boolean,
  update: (patch: Pick<SharedSpaceSummary, 'browserGrants'>) => void,
) {
  const { auth, supabase } = useAuth();
  const paused = useSyncPaused();
  const ctx = useMemo(() => enabled && auth.status === 'authenticated' && !auth.localOnly
    ? { session, supabase, pubkey: auth.pubkey, contentKey: auth.encryptionKey } : undefined, [enabled, session, supabase, auth]);
  const [choices, setChoices] = useState<BrowserChoice[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, reload] = useState(0);
  const approved = space.browserGrants;
  const any = !!approved && Object.keys(approved).length > 0;
  const status = session.getStatus();
  const available = ready && !paused;
  const last = useRef('');
  const toggling = useRef(false);
  const requested = useRef(false);
  const updateRef = useRef(update);
  updateRef.current = update;

  const connect = useCallback(() => {
    if (!ctx) return;
    last.current = '';
    requested.current = false;
    setChoices(undefined);
    return attachBrowserSpace(ctx);
  }, [ctx]);
  const refresh = useCallback(() => {
    if (!ctx || busy) return;
    if (any && available && !requested.current) {
      requested.current = true;
      window.dispatchEvent(new Event('pn-autofill-browser-sync'));
    }
    if (!visible && !any) {
      last.current = '';
      return;
    }
    if (!available && !visible) return;
    let cancelled = false;
    const sync = async () => {
      const items = any && available ? sharedLoginRows(session.doc, 'shared:' + session.spaceId) : [];
      const signature = hashHex(new TextEncoder().encode(JSON.stringify([
        space.name, approved, items, status.rosterRevision, status.keyVersion, available, attempt, visible,
      ])));
      if (last.current === signature) return;
      last.current = '';
      const [state, grants, legacyDeviceId] = await Promise.all([
        loadExtensionState(ctx.supabase, ctx.pubkey),
        listBrowserGrants(ctx),
        storedCollabDeviceId().catch(() => undefined),
      ]);
      if (cancelled) return;
      const paired = pairedBrowsers(ctx.contentKey);
      const rows: BrowserChoice[] = [];
      for (const ext of state.extensions) {
        if (ext.client !== 'browser' || !ext.logins) continue;
        const grant = grants.find(g => g.tokenId === ext.id);
        const canMigrateLegacy = Boolean(
          grant &&
          legacyDeviceId &&
          grant.deviceId === legacyDeviceId &&
          grant.deviceId !== session.device.deviceId &&
          approved?.[ext.id] === grant.grantId,
        );
        const elsewhere = !!grant && !canMigrateLegacy && (grant.deviceId !== session.device.deviceId || approved?.[ext.id] !== grant.grantId);
        const tag = ext.key_tag === state.keyTag && paired.has(ext.id) ? ext.key_tag : null;
        if (!tag && !grant) continue;
        rows.push({ id: ext.id, label: ext.label, added: ext.created_at, tag, grant, elsewhere });
      }
      setChoices(rows);
      if (available && any) {
        let migrated = false;
        const nextApproved = { ...approved };
        for (const row of rows) {
          if (cancelled) return;
          if (!row.grant || row.elsewhere || !row.tag) continue;
          if (row.grant.deviceId !== session.device.deviceId && legacyDeviceId && row.grant.deviceId === legacyDeviceId) {
            await disableBrowserCopy(ctx, row.grant);
            const nextGrant = await publishBrowserCopy(ctx, space.name, row.id, row.tag);
            nextApproved[row.id] = nextGrant.grantId;
            migrated = true;
          } else {
            await publishBrowserCopy(ctx, space.name, row.id, row.tag, row.grant);
          }
        }
        if (migrated && !cancelled) updateRef.current({ browserGrants: nextApproved });
      }
      if (!cancelled) {
        last.current = signature;
        setFailed(false);
      }
    };
    void sync().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [ctx, any, visible, available, attempt, busy, session, space.name, approved, status.rosterRevision, status.keyVersion]);

  async function toggle(row: BrowserChoice, checked: boolean) {
    if (!ctx || toggling.current || checked === !!row.grant || (checked && !available)) return;
    toggling.current = true;
    setBusy(true);
    try {
      const next = { ...approved };
      if (row.grant) {
        await disableBrowserCopy(ctx, row.grant);
        delete next[row.id];
      } else if (row.tag) {
        const grant = await publishBrowserCopy(ctx, space.name, row.id, row.tag);
        next[row.id] = grant.grantId;
      }
      update({ browserGrants: next });
      setFailed(false);
      reload(n => n + 1);
    } catch {
      setFailed(true);
    } finally {
      toggling.current = false;
      setBusy(false);
    }
  }

  return { connect, refresh, settings: ctx ? { choices, busy, failed, available, toggle } : undefined };
}
