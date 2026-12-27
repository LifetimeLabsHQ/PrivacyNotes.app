import { Suspense, type Dispatch, type SetStateAction } from 'react';
import { StructuredPaneActive } from '../../useSaveHotkey';
import { TagInput } from '../../TagInput';
import { DefaultNotesModeContext, NoteLinkOpenContext } from '../../detailPane';
import { LeakCheckAsk, leakCheckAskValue } from '../../PasswordHealth';
import { NotesDockContext } from '../../NotesField';
import { NoteStateRow } from '../../readOnlyNotice';
import { lazyPart } from '../../chunkLoad';
import { loginPersonaId } from '../../loginBody';
import { PERSONAS_OFFERED } from '../../personaLaunch';
import type { NoteEditorPaneProps } from './types';
import type { useBodyFocus } from './useBodyFocus';
import type { usePaneActions } from './usePaneActions';

// Structured item forms load on demand so opening a Markdown note does not
// pull every vault/contact/bookmark form onto the boot path.
const BookmarkItem = lazyPart(() => import('../../BookmarkItem').then((m) => m.BookmarkItem));
const ContactItem = lazyPart(() => import('../../ContactItem').then((m) => m.ContactItem));
const VaultItem = lazyPart(() => import('../../VaultItem').then((m) => m.VaultItem));

function structuredLeading(
  selected: NoteEditorPaneProps['selected'],
  view: NoteEditorPaneProps['view'],
  folderChipFor: NoteEditorPaneProps['folderChipFor'],
  setVaultChipSlot: Dispatch<SetStateAction<HTMLSpanElement | null>>,
  presetInTagRow: boolean,
) {
  const folderChip = folderChipFor(selected);
  const showPersonaSlot = selected.type === 'login'
    && (Boolean(loginPersonaId(selected.body)) || (PERSONAS_OFFERED && selected.locked !== 1 && view !== 'trash'));
  const showSlot = showPersonaSlot || presetInTagRow;
  if (!folderChip && !showSlot) return null;
  return (
    <>
      {folderChip}
      {showSlot && <span ref={setVaultChipSlot} className="contents" />}
    </>
  );
}

/**
 * The body of a contact, a bookmark or a vault item. The pane calls it only behind the lock gate.
 */
export function renderStructuredBody(args: Pick<NoteEditorPaneProps['layout'], 'keyboardUp'>
  & Pick<NoteEditorPaneProps,
    'notes' | 'onRevealNote' |
    'selectedEditorMode' | 'onOpenNoteLink' | 'view' | 'selected' | 'tagCounts' | 'handleSelectTag' | 'folderChipFor' |
    'suggestChipsFor' | 'onOpenGraph' | 'auth' | 'bookmarkKeys' | 'bookmarkClip' | 'onSetPinForProtect' | 'setShowUpgrade' | 'userSettings' | 'mutateSettings'
  >
  & Pick<ReturnType<typeof useBodyFocus>, 'idle' | 'structuredColRef' | 'focusFirstField'>
  & Pick<NoteEditorPaneProps['zen'], 'zenMode'>
  & Pick<NoteEditorPaneProps['paneRefs'], 'tagInputRef'>
  & Pick<NoteEditorPaneProps['editing'], 'handleTagsChange' | 'handleTitleChange' | 'handleBodyChange' | 'handleVaultSave'>
  & Pick<ReturnType<typeof usePaneActions>, 'states' | 'stateActions' | 'setProtectionFromForm'>
  & {
    column: string;
    notesDock: HTMLDivElement | null;
    setContactDraftName: Dispatch<SetStateAction<string>>;
    setPersonaDraftName: Dispatch<SetStateAction<string>>;
    setCustomDraftPreset: Dispatch<SetStateAction<string | undefined>>;
    setNotesDock: Dispatch<SetStateAction<HTMLDivElement | null>>;
    presetInTagRow: boolean;
    vaultChipSlot: HTMLSpanElement | null;
    setVaultChipSlot: Dispatch<SetStateAction<HTMLSpanElement | null>>;
  }) {
  const {
    notes, onRevealNote,
    idle, column, keyboardUp, notesDock, selectedEditorMode, onOpenNoteLink, structuredColRef, zenMode, view, selected, tagInputRef, tagCounts,
    handleTagsChange, handleSelectTag, focusFirstField, folderChipFor, suggestChipsFor, states, stateActions, setContactDraftName,
    setPersonaDraftName, setCustomDraftPreset,
    handleTitleChange, handleBodyChange, setProtectionFromForm, onOpenGraph, auth, bookmarkKeys, bookmarkClip, handleVaultSave, onSetPinForProtect,
    setShowUpgrade, userSettings, mutateSettings, setNotesDock, presetInTagRow, vaultChipSlot, setVaultChipSlot,
  } = args;
  return (
    <StructuredPaneActive.Provider value={!idle}>
    <NotesDockContext.Provider value={keyboardUp ? notesDock : null}>
    <DefaultNotesModeContext.Provider value={selectedEditorMode}>
    <NoteLinkOpenContext.Provider value={onOpenNoteLink ?? null}>
    <div className="flex-1 overflow-y-auto">
    <div ref={structuredColRef} className={`${column} flex min-h-full flex-col`}>
      {!zenMode && view !== 'trash' && (
        <TagInput
          key={`tags-${selected.id}`}
          ref={tagInputRef}
          tags={selected.tags}
          allTags={tagCounts.tags}
          onChange={(tags) => handleTagsChange(selected.id, tags)}
          onSelectTag={(tag) => void handleSelectTag(tag)}
          onTabOut={focusFirstField}
          leading={structuredLeading(selected, view, folderChipFor, setVaultChipSlot, presetInTagRow)}
          offers={suggestChipsFor(selected)}
          readOnly={selected.locked === 1}
        />
      )}
      {/* The same hints the markdown editor shows - vault items and
          bookmarks were silently uneditable without the read-only one. */}
      <NoteStateRow states={states} place="block" {...stateActions} />
      <Suspense fallback={null}>
      {selected.type === 'contact' ? (
        <ContactItem
          key={selected.id}
          note={selected}
          notes={notes}
          onRevealNote={onRevealNote}
          isTrash={view === 'trash'}
          onDraftName={setContactDraftName}
          onBodyChange={(id, build, image) => handleBodyChange(id, build, undefined, image)}
          onPinProtectedChange={setProtectionFromForm}
          onShowOnMap={onOpenGraph && view !== 'trash' && selected.pinProtected !== 1 ? () => onOpenGraph({ lens: 'places', focusId: selected.id }) : undefined}
          placesPro={!auth.isPro}
        />
      ) : selected.type === 'link' ? (
        <BookmarkItem
          key={selected.id}
          note={selected}
          bookmarkKeys={bookmarkKeys}
          isTrash={view === 'trash'}
          clip={view === 'trash' ? undefined : bookmarkClip(selected)}
          onBodyChange={(id, body) => void handleBodyChange(id, body)}
          onPinProtectedChange={setProtectionFromForm}
        />
      ) : (
      // Keyed by id alone, like ContactItem: a pull that bumped the
      // revision remounted the form and dropped an open draft unsaved.
      // An idle form takes the new row through its own effect.
      // A login's leak check is Pro and asks first while the setting is on;
      // the window's "Don't ask again" turns it off on every device.
      <LeakCheckAsk.Provider value={leakCheckAskValue(auth, userSettings, mutateSettings, setShowUpgrade)}>
      <VaultItem
        key={selected.id}
        note={selected}
        isTrash={view === 'trash'}
        onTitleChange={handleTitleChange}
        onSave={handleVaultSave}
        onSetPin={onSetPinForProtect}
        onPinProtectedChange={setProtectionFromForm}
        isPro={auth.isPro}
        onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
        defaultVaultAlert={userSettings.calendar.alertVaultExpiry}
        onDraftName={setPersonaDraftName}
        onDraftPreset={setCustomDraftPreset}
        tagRowSlot={vaultChipSlot}
      />
      </LeakCheckAsk.Provider>
      )}
      </Suspense>
    </div>
    </div>
    {/* The Notes box's bar while someone types in it on a touch screen,
        on top of the keyboard and out of the scrolling column, like the
        note editor's bar at the bottom (NotesField.tsx, #765). Empty,
        and hidden, the rest of the time. */}
    <div ref={setNotesDock} className="shrink-0 border-t border-divider bg-surface-2 empty:hidden" />
    </NoteLinkOpenContext.Provider>
    </DefaultNotesModeContext.Provider>
    </NotesDockContext.Provider>
    </StructuredPaneActive.Provider>
  );
}
