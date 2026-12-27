/**
 * Dev-only 2-editor live E2EE collaboration prototype (`#collab-proto`).
 * Isolated from private vaults and production servers.
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  collabVerificationWords,
  generateCollabDevice,
  type CollabDeviceIdentity,
} from '@notes/shared/collab';
import { ArrowClockwise, Key, Lock, Shield, UserPlus, UsersThree } from '../icons';
import { Badge, Button, Callout, DeleteButton, SectionEyebrow, TextField } from '../ui';
import { InMemoryBlindRelay } from './blindRelay';
import { EncryptedYjsSession } from './encryptedYjsSession';
import { CollabProtoPane } from './CollabProtoPane';

interface ProtoRig {
  relay: InMemoryBlindRelay;
  alice: EncryptedYjsSession;
  bob: EncryptedYjsSession;
  charlieDevice: CollabDeviceIdentity;
  sasWords: [string, string, string, string];
}

const SPACE_ID = 'space-proto-groceries';
const DOC_ID = 'doc-proto-groceries';

async function createProtoRig(): Promise<ProtoRig> {
  const relay = new InMemoryBlindRelay();
  const [aliceDev, bobDev, charlieDev] = await Promise.all([
    generateCollabDevice(),
    generateCollabDevice(),
    generateCollabDevice(),
  ]);

  const alice = new EncryptedYjsSession({
    spaceId: SPACE_ID,
    docId: DOC_ID,
    device: aliceDev,
    relay,
    trustedRootDeviceId: aliceDev.deviceId,
    user: { name: 'Alice', color: '#2563eb' },
  });
  await alice.initAsOwner('Alice');
  alice.doc.getMap<string>('vault-wifi').set('ssid', 'HomeFiber-5G');
  alice.doc.getMap<string>('vault-wifi').set('password', 'demo-wifi-pass');

  const bob = new EncryptedYjsSession({
    spaceId: SPACE_ID,
    docId: DOC_ID,
    device: bobDev,
    relay,
    trustedRootDeviceId: aliceDev.deviceId,
    user: { name: 'Bob', color: '#059669' },
  });

  const sasWords = collabVerificationWords({
    spaceId: SPACE_ID,
    inviterDeviceId: aliceDev.deviceId,
    inviterBoxHex: aliceDev.boxPublicHex,
    inviteeDeviceId: bobDev.deviceId,
    inviteeBoxHex: bobDev.boxPublicHex,
    inviterNonce: 'aa'.repeat(32),
    inviteeNonce: 'bb'.repeat(32),
  });

  return { relay, alice, bob, charlieDevice: charlieDev, sasWords };
}

function WireInspector({ relay }: { relay: InMemoryBlindRelay }) {
  const tick = useSyncExternalStore(
    (cb) => relay.subscribeLog(cb),
    () => relay.getWireLog().length + relay.getSnapshotState().rosterRevision * 1000,
  );
  void tick;
  const entries = [...relay.getWireLog()].reverse().slice(0, 14);
  const snap = relay.getSnapshotState();

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-divider bg-surface-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionEyebrow icon={Shield}>Blind relay wire inspector</SectionEyebrow>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">Key v{snap.keyVersion}</Badge>
          <Badge tone="neutral">{snap.bufferedUpdates} buffered deltas</Badge>
          <Badge tone="info">{snap.connectedCount} sockets</Badge>
        </div>
      </div>
      <p className="text-help text-pn-muted">
        Server sees only signed opaque ciphertexts (XChaCha20-Poly1305 + Ed25519). Zero plaintext ever crosses this pipe.
      </p>
      <div className="max-h-56 overflow-y-auto rounded-lg border border-divider bg-surface-0 p-2 font-mono text-meta">
        {entries.map((entry) => (
          <div key={entry.seq} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-divider py-1 last:border-b-0">
            <span className="text-pn">
              #{entry.seq} [{entry.kind}] {entry.note}
            </span>
            <span className="truncate text-pn-muted">
              {entry.ciphertextPreview}
              {entry.bytes > 0 ? ` (${entry.bytes} B)` : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CollabProtoPage() {
  const [generation, setGeneration] = useState(0);
  const [rig, setRig] = useState<ProtoRig | null>(null);
  const [bobAdmitted, setBobAdmitted] = useState(false);
  const [bobRemoved, setBobRemoved] = useState(false);
  const [charlieJoined, setCharlieJoined] = useState(false);
  const [privateNote, setPrivateNote] = useState('Alice private journal - never touches the blind relay.');

  const reset = () => {
    setRig(null);
    setGeneration((n) => n + 1);
    setBobAdmitted(false);
    setBobRemoved(false);
    setCharlieJoined(false);
  };

  useEffect(() => {
    let active = true;
    let built: ProtoRig | null = null;
    void createProtoRig().then((r) => {
      if (!active) {
        r.alice.destroy();
        r.bob.destroy();
        return;
      }
      built = r;
      setRig(r);
    });
    return () => {
      active = false;
      built?.alice.destroy();
      built?.bob.destroy();
    };
  }, [generation]);

  if (!rig) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-0 p-6 text-body text-pn-muted">
        Initializing E2EE collab keypairs...
      </div>
    );
  }

  const admitBob = async () => {
    await rig.alice.admitMember({
      deviceId: rig.bob.device.deviceId,
      boxPublicHex: rig.bob.device.boxPublicHex,
      label: 'Bob',
    });
    rig.bob.connectToRelay();
    setBobAdmitted(true);
  };

  const admitCharlie = async () => {
    await rig.alice.admitMember({
      deviceId: rig.charlieDevice.deviceId,
      boxPublicHex: rig.charlieDevice.boxPublicHex,
      label: 'Charlie',
    });
    setCharlieJoined(true);
  };

  const removeBob = async () => {
    await rig.alice.removeMember(rig.bob.device.deviceId);
    setBobRemoved(true);
  };

  return (
    <div className="min-h-screen bg-surface-0 p-4 text-pn sm:p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-divider bg-surface-2 p-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <UsersThree className="text-accent" aria-hidden="true" />
              <h1 className="text-heading font-semibold text-pn">Shared Spaces - Live E2EE Collab Prototype</h1>
              <Badge tone="info">Dev only</Badge>
            </div>
            <p className="text-help text-pn-muted">
              Two real TipTap 3 editors syncing encrypted Yjs updates, live carets, and a shared vault item through a blind relay.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              icon={<Key aria-hidden="true" />}
              onClick={() => void rig.alice.publishSquashSnapshot()}
            >
              Squash snapshot
            </Button>
            <Button
              variant="secondary"
              icon={<ArrowClockwise aria-hidden="true" />}
              onClick={reset}
            >
              Reset lab
            </Button>
          </div>
        </header>

        {!bobAdmitted ? (
          <Callout
            tone="info"
            title="Step 1: Compare 4 verification words before sending Space key to Bob"
            action={
              <Button variant="primary" icon={<UserPlus aria-hidden="true" />} onClick={() => void admitBob()}>
                Words match - Admit Bob
              </Button>
            }
          >
            Both devices derived the exact same SAS words from their Ed25519 + X25519 keys:{' '}
            <strong className="font-mono text-pn">{rig.sasWords.join(' - ')}</strong>
          </Callout>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-divider bg-surface-2 px-4 py-3">
            <span className="text-compact text-pn-muted">
              Try typing in both panes simultaneously, toggle Bob offline to test auto-merge, or kick Bob to watch key rotation.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {!charlieJoined && (
                <Button variant="secondary" icon={<UserPlus aria-hidden="true" />} onClick={() => void admitCharlie()}>
                  Admit Charlie (test offline guard)
                </Button>
              )}
              {!bobRemoved && (
                <DeleteButton
                  label="Remove Bob"
                  confirmLabel="Rotate key?"
                  onConfirm={() => void removeBob()}
                />
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <CollabProtoPane
            session={rig.alice}
            user={{ name: 'Alice', color: '#2563eb' }}
            roleLabel="Owner"
          />
          <CollabProtoPane
            session={rig.bob}
            user={{ name: 'Bob', color: '#059669' }}
            roleLabel="Member"
            lockedNotice={
              !bobAdmitted
                ? 'Bob has not received the wrapped Space key yet. Click "Words match - Admit Bob" above to deliver it.'
                : undefined
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <WireInspector relay={rig.relay} />
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-divider bg-surface-2 p-4">
            <SectionEyebrow icon={Lock}>Alice private vault (isolated)</SectionEyebrow>
            <p className="text-help text-pn-muted">
              Stored with Alice personal key only. Typing here never emits a single packet on the blind relay.
            </p>
            <TextField
              aria-label="Alice private note"
              value={privateNote}
              onChange={(e) => setPrivateNote(e.target.value)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
