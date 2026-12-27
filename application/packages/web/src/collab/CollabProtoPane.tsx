/**
 * One TipTap 3 + encrypted Yjs editor pane for the `#collab-proto` dev lab.
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { Key, Lock, UsersThree, WifiHigh, WifiSlash } from '../icons';
import { Badge, Button, Callout, FeedbackButton, TextField } from '../ui';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import './collabCarets.css';

interface CollabProtoPaneProps {
  session: EncryptedYjsSession;
  user: { name: string; color: string };
  roleLabel: string;
  lockedNotice?: string;
}

export function CollabProtoPane({ session, user, roleLabel, lockedNotice }: CollabProtoPaneProps) {
  const status = useSyncExternalStore(
    (cb) => session.subscribe(cb),
    () => session.getStatus(),
  );

  // Shared Y.Map item (proves non-note vault items sync on the exact same encrypted Y.Doc)
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');

  useEffect(() => {
    const map = session.doc.getMap<string>('vault-wifi');
    const syncFields = () => {
      setWifiSsid(map.get('ssid') ?? '');
      setWifiPass(map.get('password') ?? '');
    };
    syncFields();
    map.observe(syncFields);
    return () => {
      map.unobserve(syncFields);
    };
  }, [session]);

  const editor = useEditor(
    {
      editable: !status.revoked && !lockedNotice,
      extensions: [
        StarterKit.configure({
          // TipTap 3: Yjs Collaboration owns undo/redo history.
          undoRedo: false,
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder: 'Type here - encrypted Yjs updates sync live...' }),
        Collaboration.configure({
          document: session.doc,
          field: 'body',
        }),
        CollaborationCaret.configure({
          provider: session,
          user,
        }),
      ],
    },
    [session],
  );

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!status.revoked && !lockedNotice);
  }, [editor, status.revoked, lockedNotice]);

  const updateWifi = (field: 'ssid' | 'password', next: string) => {
    if (status.revoked || lockedNotice) return;
    session.doc.getMap<string>('vault-wifi').set(field, next);
  };

  const stateTone = status.revoked ? 'danger' : status.offline ? 'warning' : status.connected ? 'success' : 'neutral';
  const stateLabel = status.revoked
    ? 'Access ended'
    : status.offline
      ? `Offline (${status.pendingOfflineUpdates} queued)`
      : status.connected
        ? 'Live synced'
        : 'Waiting for key';

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-divider bg-surface-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-divider pb-3">
        <div className="flex items-center gap-2">
          <UsersThree className="text-accent" aria-hidden="true" />
          <span className="text-title font-semibold text-pn">{user.name}</span>
          <Badge tone="info">{roleLabel}</Badge>
          {status.keyVersion > 0 && (
            <Badge tone="neutral" icon={<Key aria-hidden="true" />}>
              Key v{status.keyVersion}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={stateTone}>{stateLabel}</Badge>
          {!lockedNotice && !status.revoked && (
            <Button
              variant="secondary"
              icon={status.offline ? <WifiHigh aria-hidden="true" /> : <WifiSlash aria-hidden="true" />}
              onClick={() => void session.setOffline(!status.offline)}
            >
              {status.offline ? 'Reconnect' : 'Go offline'}
            </Button>
          )}
        </div>
      </div>

      {lockedNotice ? (
        <Callout tone="info" title="Device not admitted yet">
          {lockedNotice}
        </Callout>
      ) : null}

      {status.revoked && (
        <Callout tone="danger" title="Removed from Shared Space">
          Socket closed by relay and Space rotated to a new key. Earlier local copy stays frozen; zero future updates arrive.
        </Callout>
      )}

      {status.audiencePause && (
        <Callout
          tone="warning"
          title="New member joined while you were offline"
          action={
            <div className="flex items-center gap-2">
              <FeedbackButton action="cancel" onClick={() => session.discardPausedOfflineUpdates()}>
                Discard draft
              </FeedbackButton>
              <FeedbackButton action="confirm" onClick={() => void session.confirmAudienceAndFlush()}>
                Share with {status.audiencePause.newMembers.map((m) => m.label).join(', ')}
              </FeedbackButton>
            </div>
          }
        >
          {status.audiencePause.newMembers.map((m) => m.label).join(', ')} joined Groceries while you were offline. Confirm before uploading your queued edits.
        </Callout>
      )}

      <div className="rounded-lg border border-divider bg-surface-0">
        <div className="flex items-center justify-between border-b border-divider bg-accent/10 px-3 py-1.5 text-small text-pn">
          <span className="font-medium">
            Shared: Groceries ({status.members.length} {status.members.length === 1 ? 'device' : 'devices'})
          </span>
          <span className="font-mono text-meta text-pn-muted">
            dev:{session.device.deviceId.slice(0, 8)}
          </span>
        </div>
        <div className="pn-collab-editor text-body text-pn">
          <EditorContent editor={editor} />
        </div>
      </div>

      <div className="rounded-lg border border-divider bg-surface-0 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-compact font-medium text-pn">
            <Lock className="text-accent" aria-hidden="true" />
            Shared Vault item (Y.Map - Home Wi-Fi)
          </span>
          <Badge tone="neutral">Same encrypted pipe</Badge>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <TextField
            aria-label={`${user.name} Wi-Fi network`}
            placeholder="Network name"
            value={wifiSsid}
            disabled={status.revoked || Boolean(lockedNotice)}
            onChange={(e) => updateWifi('ssid', e.target.value)}
          />
          <TextField
            aria-label={`${user.name} Wi-Fi password`}
            placeholder="Wi-Fi password"
            value={wifiPass}
            disabled={status.revoked || Boolean(lockedNotice)}
            onChange={(e) => updateWifi('password', e.target.value)}
          />
        </div>
      </div>
    </section>
  );
}
