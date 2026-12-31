/**
 * Isolated React context boundary for a Shared Space workspace.
 * Scopes Personas, password reuse, sign-in chips, folder names, looks,
 * saved searches, command palette, and check-in units strictly to this Space.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { BIP39_WORDS, type NoteType } from '@notes/shared';
import type { LocalNote } from '../db';
import type { View } from '../views';
import { CheckInUnitsContext } from '../checkIn';
import { CommandPaletteContext, type CommandPaletteContextValue } from '../commandPalette';
import { runAfterDraftLeave } from '../editorMergeGuard';
import { FolderNamesContext } from '../folderNames';
import {
  ClipboardText,
  CreditCard,
  DotsThree,
  IdentificationCard,
  NEW_GLYPHS,
} from '../icons';
import type { CustomPresetId } from '../customPresets';
import { buildVaultMoreOptions } from '../customNewMenuOptions';
import { LooksContext, type LooksValue } from '../looks/LookGlyph';
import type { NewMenuOption } from '../NewButton';
import { LeakCheckAsk } from '../PasswordHealth';
import { derivePersonaTitle, serializePersonaBody } from '../personaBody';
import { buildPersonaIndex } from '../personaLinks';
import { createPersonaNames, PersonaLinksContext, PersonaNamesContext, type PersonaLinks } from '../personaLinksContext';
import { rollNewPersona } from '../personaNew';
import { createVaultLogins, ReusedLoginsContext } from '../reusedLogins';
import { SmartViewsContext } from '../search/smartViewsContext';
import { rankVaultSignIns, SignInUseContext } from '../signInUse';
import { loadLocalSettings } from '../userSettings';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { neutralSharedPwGen } from './sharedBoundary';
import { createCanonicalSharedItem } from './sharedSpaceAdapter';
import { updateSharedItemMeta, writeSharedBody } from './sharedSpaceModel';

const SHARED_LOOKS: LooksValue = { styles: {}, tintNotes: false, noteColorStyle: 'accent' };
const SHARED_LEAK_CHECK = { pro: false, ask: false, enabled: false };
const SHARED_CHECK_IN_UNITS = {};

export function buildSharedNewOptions(
  t: TFunction,
  addItem: (
    type: NoteType,
    customPreset?: CustomPresetId,
    initialDay?: string,
    backfill?: boolean,
    boardTemplate?: 'kanban' | 'matrix' | 'spreadsheet',
  ) => void,
  allowedViews?: ReadonlySet<View>,
  onOpenTemplates?: () => void,
): NewMenuOption[] {
  const hasTemplateTarget = !allowedViews
    || (['all', 'tasks', 'journal', 'calendar'] as const).some((v) => allowedViews.has(v));
  const all: Array<{ section: View; option: NewMenuOption }> = [
    { section: 'all', option: { key: 'note', label: t('notes:newMenu.note'), icon: <NEW_GLYPHS.note size={16} aria-hidden="true" />, group: 'notes', onSelect: () => addItem('note') } },
    { section: 'journal', option: { key: 'journal', label: t('notes:newMenu.journal'), icon: <NEW_GLYPHS.journal size={16} aria-hidden="true" />, group: 'notes', onSelect: () => addItem('journal') } },
    ...(onOpenTemplates && hasTemplateTarget
      ? [{ section: 'all' as View, option: { key: 'templates', label: t('notes:templates.label'), icon: <ClipboardText size={16} aria-hidden="true" />, group: 'notes' as const, onSelect: onOpenTemplates } }]
      : []),
    { section: 'tasks', option: { key: 'task', label: t('notes:newMenu.task'), icon: <NEW_GLYPHS.task size={16} aria-hidden="true" />, group: 'tasks', onSelect: () => addItem('task') } },
    { section: 'tasks', option: { key: 'kanban', label: t('notes:newMenu.kanban'), icon: <NEW_GLYPHS.kanban size={16} aria-hidden="true" />, group: 'tasks', onSelect: () => addItem('task', undefined, undefined, false, 'kanban') } },
    { section: 'tasks', option: { key: 'matrix', label: t('notes:newMenu.matrix'), icon: <NEW_GLYPHS.matrix size={16} aria-hidden="true" />, group: 'tasks', onSelect: () => addItem('task', undefined, undefined, false, 'matrix') } },
    { section: 'files', option: { key: 'file', label: t('shell:fileTypes.file'), icon: <NEW_GLYPHS.file size={16} aria-hidden="true" />, group: 'web', onSelect: () => addItem('file') } },
    { section: 'bookmarks', option: { key: 'link', label: t('notes:newMenu.bookmark'), icon: <NEW_GLYPHS.bookmark size={16} aria-hidden="true" />, group: 'web', onSelect: () => addItem('link') } },
    { section: 'vault', option: { key: 'login', label: t('notes:newMenu.login'), icon: <NEW_GLYPHS.login size={16} aria-hidden="true" />, group: 'vault', onSelect: () => addItem('login') } },
    { section: 'vault', option: { key: 'card', label: t('shell:vaultItem.badgeCard'), icon: <CreditCard size={16} aria-hidden="true" />, group: 'vault', onSelect: () => addItem('card') } },
    { section: 'vault', option: { key: 'identity', label: t('shell:vaultItem.badgeIdentity'), icon: <IdentificationCard size={16} aria-hidden="true" />, group: 'vault', onSelect: () => addItem('identity') } },
    {
      section: 'vault',
      option: {
        key: 'vault-more',
        label: t('auth:loginForm.signInMore'),
        ariaLabel: t('notes:newMenu.moreVaultItems'),
        icon: <DotsThree size={16} aria-hidden="true" />,
        group: 'vault',
        onSelect: () => {},
        subpage: {
          title: t('notes:newMenu.vaultItemsTitle'),
          options: buildVaultMoreOptions({
            t,
            isPro: true,
            includeNativeVault: true,
            onSelectVault: (vaultType, customPreset) => addItem(vaultType, customPreset),
          }),
        },
      },
    },
    { section: 'drawings', option: { key: 'drawing', label: t('notes:newMenu.drawing'), icon: <NEW_GLYPHS.drawing size={16} aria-hidden="true" />, group: 'canvas', onSelect: () => addItem('drawing') } },
    { section: 'drawings', option: { key: 'canvas', label: t('notes:newMenu.canvas'), icon: <NEW_GLYPHS.mindmap size={16} aria-hidden="true" />, group: 'canvas', onSelect: () => addItem('canvas') } },
    { section: 'drawings', option: { key: 'doodle', label: t('editor:doodle.title'), icon: <NEW_GLYPHS.doodle size={16} aria-hidden="true" />, group: 'canvas', onSelect: () => addItem('doodle') } },
    { section: 'calendar', option: { key: 'event', label: t('notes:newMenu.event'), icon: <NEW_GLYPHS.event size={16} aria-hidden="true" />, group: 'plan', onSelect: () => addItem('event') } },
    { section: 'contacts', option: { key: 'contact', label: t('notes:newMenu.contact'), icon: <NEW_GLYPHS.contact size={16} aria-hidden="true" />, group: 'plan', onSelect: () => addItem('contact') } },
  ];
  return all.filter((entry) => !allowedViews || allowedViews.has(entry.section)).map((entry) => entry.option);
}

export function buildSharedCanvasNewOptions(
  t: TFunction,
  addItem: (type: NoteType) => void,
  allowedViews?: ReadonlySet<View>,
): NewMenuOption[] {
  if (allowedViews && !allowedViews.has('drawings')) return [];
  return [
    { key: 'drawing', label: t('notes:newMenu.drawing'), icon: <NEW_GLYPHS.drawing size={16} aria-hidden="true" />, onSelect: () => addItem('drawing') },
    { key: 'canvas', label: t('notes:newMenu.canvas'), icon: <NEW_GLYPHS.mindmap size={16} aria-hidden="true" />, onSelect: () => addItem('canvas') },
    { key: 'doodle', label: t('editor:doodle.title'), icon: <NEW_GLYPHS.doodle size={16} aria-hidden="true" />, onSelect: () => addItem('doodle') },
  ];
}

export function SharedSpaceProviders({
  session,
  allNotes,
  notesById,
  folderNameMap,
  folderFilter,
  revoked,
  commandPalette = null,
  onSelectNote,
  onOpenNewLogin,
  children,
}: {
  session: EncryptedYjsSession;
  allNotes: readonly LocalNote[];
  notesById: ReadonlyMap<string, LocalNote>;
  folderNameMap: ReadonlyMap<string, string>;
  folderFilter: string | null;
  revoked: boolean;
  commandPalette?: CommandPaletteContextValue | null;
  onSelectNote: (id: string) => void;
  onOpenNewLogin: (id: string) => void;
  children: ReactNode;
}) {
  const [pendingPersonaFill, setPendingPersonaFill] = useState<{ loginId: string; personaId: string } | null>(null);
  const notesByIdRef = useRef(notesById);
  notesByIdRef.current = notesById;
  const revokedRef = useRef(revoked);
  revokedRef.current = revoked;

  const sharedPersonaIndex = useMemo(() => buildPersonaIndex(allNotes, () => false), [allNotes]);
  const [sharedPersonaNames] = useState(() => createPersonaNames(sharedPersonaIndex));
  useEffect(() => {
    sharedPersonaNames.set(sharedPersonaIndex);
  }, [sharedPersonaNames, sharedPersonaIndex]);

  const sharedReusedLogins = useMemo(() => {
    const abort = new AbortController();
    return { abort, logins: createVaultLogins(allNotes, '', abort.signal) };
  }, [allNotes]);
  useEffect(() => () => {
    sharedReusedLogins.abort.abort();
    sharedReusedLogins.logins.release();
  }, [sharedReusedLogins]);

  const sharedSignIns = useMemo(() => rankVaultSignIns(allNotes, ''), [allNotes]);

  const sharedPersonaLinks = useMemo<PersonaLinks>(() => ({
    index: sharedPersonaIndex,
    openNote: (id) => {
      if (!notesByIdRef.current.has(id)) return;
      onSelectNote(id);
    },
    newLoginFor: (personaId) => {
      if (revokedRef.current || !notesByIdRef.current.has(personaId)) return;
      runAfterDraftLeave(() => {
        if (revokedRef.current) return;
        const created = createCanonicalSharedItem(session.doc, 'login', folderFilter);
        setPendingPersonaFill({ loginId: created.id, personaId });
        onOpenNewLogin(created.id);
      });
    },
    createPersona: async () => {
      if (revokedRef.current) return null;
      const neutralPw = neutralSharedPwGen(loadLocalSettings().pwGen);
      const data = await rollNewPersona(neutralPw, BIP39_WORDS, new Date(), { country: 'US' });
      if (revokedRef.current) return null;
      const body = serializePersonaBody(data);
      const title = derivePersonaTitle(data);
      let createdId = '';
      session.doc.transact(() => {
        const created = createCanonicalSharedItem(session.doc, 'persona', folderFilter);
        createdId = created.id;
        writeSharedBody(session.doc, created.id, body);
        if (title) updateSharedItemMeta(session.doc, created.id, { title });
      });
      return createdId || null;
    },
    proLocked: false,
    unlockThen: (then) => then(),
    pendingFill: pendingPersonaFill,
    clearPendingFill: () => setPendingPersonaFill(null),
    personaBody: (id) => {
      const target = notesByIdRef.current.get(id);
      return target && target.type === 'persona' ? target.body : null;
    },
  }), [sharedPersonaIndex, onSelectNote, onOpenNewLogin, session, folderFilter, pendingPersonaFill]);

  return (
    <CheckInUnitsContext.Provider value={SHARED_CHECK_IN_UNITS}>
      <CommandPaletteContext.Provider value={commandPalette}>
        <SmartViewsContext.Provider value={null}>
          <LooksContext.Provider value={SHARED_LOOKS}>
            <LeakCheckAsk.Provider value={SHARED_LEAK_CHECK}>
              <SignInUseContext.Provider value={sharedSignIns}>
                <ReusedLoginsContext.Provider value={sharedReusedLogins.logins.matches}>
                  <PersonaNamesContext.Provider value={sharedPersonaNames}>
                    <PersonaLinksContext.Provider value={sharedPersonaLinks}>
                      <FolderNamesContext.Provider value={folderNameMap}>
                        {children}
                      </FolderNamesContext.Provider>
                    </PersonaLinksContext.Provider>
                  </PersonaNamesContext.Provider>
                </ReusedLoginsContext.Provider>
              </SignInUseContext.Provider>
            </LeakCheckAsk.Provider>
          </LooksContext.Provider>
        </SmartViewsContext.Provider>
      </CommandPaletteContext.Provider>
    </CheckInUnitsContext.Provider>
  );
}
