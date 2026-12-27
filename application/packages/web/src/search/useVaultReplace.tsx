import { useEffect, useState } from 'react';
import { useProGate } from '../ui';
import { lazyModal } from '../chunkLoad';
import { dropGatedReplaceUndo, setReplaceOpener, type ReplaceSeed } from './replaceDoor';
import type { ReplaceWiring } from './VaultReplaceModal';

const VaultReplaceModal = lazyModal(() => import('./VaultReplaceModal').then((m) => m.default));

/**
 * Replace across notes: the window, opened from the command palette and the
 * filter row (replaceDoor.ts). The engine and the window load on the first
 * open; the undo outlives the window until a lock, the notes view closing,
 * or a note it holds going behind the PIN, which is watched here.
 */
export function useVaultReplace(wiring: ReplaceWiring, unlocked: boolean, onUpgrade: () => void) {
  const gate = useProGate(unlocked, onUpgrade);
  const [seed, setSeed] = useState<ReplaceSeed | null>(null);
  useEffect(() => {
    setReplaceOpener(gate((next?: ReplaceSeed) => setSeed(next ?? {})));
    return () => setReplaceOpener(null);
  }, [gate]);
  useEffect(() => dropGatedReplaceUndo(wiring.gatedIdsKey), [wiring.gatedIdsKey]);
  return seed === null ? null : <VaultReplaceModal wiring={wiring} find={seed.find ?? ''} scope={seed.scope ?? ''} resultIds={seed.resultIds} onClose={() => setSeed(null)} />;
}
