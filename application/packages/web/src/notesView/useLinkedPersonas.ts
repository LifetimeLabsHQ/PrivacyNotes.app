import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildPersonaIndex } from '../personaLinks';
import { createPersonaNames, type PersonaLinks } from '../personaLinksContext';
import { derivePersonaTitle, serializePersonaBody } from '../personaBody';
import { createNote } from '../notesRepo';
import { loadLocalSettings } from '../userSettings';
import { clearNoteRelock } from '../pin';
import { proUnlocked } from '../demo';
import type { useSyncOrchestrator } from '../useSyncOrchestrator';
import type { Authed } from './shellTypes';
import type { useHandleNew } from './useHandleNew';
import type { useLockGateCore, usePinGateState } from './useLockGate';
import type { useNoteNavigation } from './useNoteNavigation';
import type { useSelectionActions } from './useSelection';
import type { useSettingsState, useShellState } from './useShellState';

type PersonaInputs = Pick<ReturnType<typeof useLockGateCore>, 'graphIsNoteLocked' | 'gatedIdsKey'>
  & Pick<ReturnType<typeof useSyncOrchestrator>, 'refresh' | 'runSync'>
  & Pick<ReturnType<typeof useSelectionActions>, 'handleSelectView' | 'spaceFolderForNew'> & {
    shell: ReturnType<typeof useShellState>;
    settingsBag: ReturnType<typeof useSettingsState>;
    auth: Authed;
    openNoteById: ReturnType<typeof useNoteNavigation>['openNoteById'];
    handleNew: ReturnType<typeof useHandleNew>['handleNew'];
    requestPinGate: ReturnType<typeof usePinGateState>['requestPinGate'];
  };

export function useLinkedPersonas(args: PersonaInputs) {
  const {
    shell, settingsBag, graphIsNoteLocked, gatedIdsKey, openNoteById, handleSelectView,
    handleNew, auth, spaceFolderForNew, refresh, runSync, requestPinGate,
  } = args;
  const { personaIndexRef, selectedId, view, search, setSearch, setShowUpgrade, setPinUnlockVersion } = shell;
  const { notes, shutViews } = settingsBag;

  // Logins and personas: one index per notes change (and PIN state), and the
  // actions across items. The gated set keys it too: a gate can shut while the
  // predicate keeps its identity (between expiry polls, a PIN changed on
  // another device, the app lock).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- gatedIdsKey carries what graphIsNoteLocked reads.
  const personaIndex = useMemo(() => buildPersonaIndex(notes, graphIsNoteLocked), [notes, graphIsNoteLocked, gatedIdsKey]);
  personaIndexRef.current = personaIndex;
  const [personaNames] = useState(() => createPersonaNames(personaIndex));
  useLayoutEffect(() => { personaNames.set(personaIndex); }, [personaNames, personaIndex]);
  const [pendingPersonaFill, setPendingPersonaFill] = useState<{ loginId: string; personaId: string } | null>(null);
  useEffect(() => {
    if (pendingPersonaFill && selectedId !== pendingPersonaFill.loginId) setPendingPersonaFill(null);
  }, [selectedId, pendingPersonaFill]);
  // The actions run with this render's functions: a memo would hand on the
  // handleNew and filters of the render that last changed the index.
  const personaActions = {
    openNote: (id: string) => openNoteById(id),
    newLoginFor: (personaId: string) => {
      // The new login opens in the Vault, as New does from another view: from
      // Pinned or under a search it would sit outside the list (and close on a phone).
      if (view !== 'vault' && !shutViews.has('vault')) void handleSelectView('vault');
      if (search) setSearch('');
      void (async () => {
        const id = await handleNew('login', 'vault', undefined, undefined, undefined, undefined, undefined, true);
        if (typeof id === 'string') setPendingPersonaFill({ loginId: id, personaId });
      })();
    },
    createPersona: async () => {
      if (!proUnlocked(auth.isPro)) { setShowUpgrade({ trigger: 'persona' }); return null; }
      const [{ rollNewPersona }, { BIP39_WORDS }] = await Promise.all([import('../personaNew'), import('@notes/shared')]);
      const data = await rollNewPersona(loadLocalSettings().pwGen, BIP39_WORDS, new Date());
      const folderId = spaceFolderForNew();
      if (folderId === false) return null;
      const created = await createNote(derivePersonaTitle(data), serializePersonaBody(data), [], false, 'persona', folderId);
      await refresh();
      void runSync();
      return created.id;
    },
    unlockThen: (then: () => void, id?: string) => requestPinGate(async () => {
      if (id) { clearNoteRelock(id); setPinUnlockVersion((v) => v + 1); }
      then();
    }, 'unlock'),
    personaBody: (id: string) => {
      const p = notes.find((n) => n.id === id && n.type === 'persona' && n.deleted !== 1 && n.trashed !== 1);
      return p && !graphIsNoteLocked(p) ? p.body : null;
    },
  };
  const personaActionsRef = useRef(personaActions);
  personaActionsRef.current = personaActions;
  const personaLinks = useMemo<PersonaLinks>(() => ({
    index: personaIndex,
    openNote: (id) => personaActionsRef.current.openNote(id),
    newLoginFor: (id) => personaActionsRef.current.newLoginFor(id),
    createPersona: () => personaActionsRef.current.createPersona(),
    unlockThen: (then, id) => personaActionsRef.current.unlockThen(then, id),
    pendingFill: pendingPersonaFill,
    clearPendingFill: () => setPendingPersonaFill(null),
    personaBody: (id) => personaActionsRef.current.personaBody(id),
    proLocked: !auth.isPro,
  }), [personaIndex, pendingPersonaFill, auth.isPro]);

  return { personaIndex, personaNames, personaLinks };
}
