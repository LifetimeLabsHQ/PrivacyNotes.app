import { Suspense, type Dispatch, type SetStateAction } from 'react';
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
  setPersonaChipSlot: Dispatch<SetStateAction<HTMLSpanElement | null>>,
) {
  const folderChip = folderChipFor(selected);
  const showPersonaSlot = selected.type === 'login'
    && (Boolean(loginPersonaId(selected.body)) || (PERSONAS_OFFERED && selected.locked !== 1 && view !== 'trash'));
  if (!folderChip && !showPersonaSlot) return null;
  return (
    <>
      {folderChip}
      {showPersonaSlot && <span ref={setPersonaChipSlot} className="contents" />}
    </>
  );
}

/**
 * The body of a contact, a bookmark or a vault item. The pane calls it only behind the lock gate.
 */
export function renderStructuredBody(args: Pick<NoteEditorPaneProps['layout'], 'keyboardUp'>
  & Pick<NoteEditorPaneProps,
    'selectedEditorMode' | 'onOpenNoteLink' | 'view' | 'selected' | 'tagCounts' | 'handleSelectTag' | 'folderChipFor' |
    'suggestChipsFor' | 'onOpenGraph' | 'auth' | 'bookmarkKeys' | 'bookmarkClip' | 'setShowUpgrade' | 'userSettings' | 'mutateSettings'
  >
  & Pick<ReturnType<typeof useBodyFocus>, 'structuredColRef' | 'focusFirstField'>
  & Pick<NoteEditorPaneProps['zen'], 'zenMode'>
  & Pick<NoteEditorPaneProps['paneRefs'], 'tagInputRef'>
  & Pick<NoteEditorPaneProps['editing'], 'handleTagsChange' | 'handleTitleChange' | 'handleBodyChange' | 'handleVaultSave'>
  & Pick<ReturnType<typeof usePaneActions>, 'states' | 'stateActions' | 'setProtectionFromForm'>
  & {
    notesDock: HTMLDivElement | null;
    setContactDraftName: Dispatch<SetStateAction<string>>;
    setPersonaDraftName: Dispatch<SetStateAction<string>>;
    setVaultViewingId: Dispatch<SetStateAction<string | null>>;
    setNotesDock: Dispatch<SetStateAction<HTMLDivElement | null>>;
    personaChipSlot: HTMLSpanElement | null;
    setPersonaChipSlot: Dispatch<SetStateAction<HTMLSpanElement | null>>;
  }) {
  const {
    keyboardUp, notesDock, selectedEditorMode, onOpenNoteLink, structuredColRef, zenMode, view, selected, tagInputRef, tagCounts,
    handleTagsChange, handleSelectTag, focusFirstField, folderChipFor, suggestChipsFor, states, stateActions, setContactDraftName,
    setPersonaDraftName, setVaultViewingId,
    handleTitleChange, handleBodyChange, setProtectionFromForm, onOpenGraph, auth, bookmarkKeys, bookmarkClip, handleVaultSave,
    setShowUpgrade, userSettings, mutateSettings, setNotesDock, personaChipSlot, setPersonaChipSlot,
  } = args;
  return (
    <NotesDockContext.Provider value={keyboardUp ? notesDock : null}>
    <DefaultNotesModeContext.Provider value={selectedEditorMode}>
    <NoteLinkOpenContext.Provider value={onOpenNoteLink ?? null}>
    <div className="flex-1 overflow-y-auto">
    <div ref={structuredColRef} className="pn-content-col flex min-h-full flex-col">
      {!zenMode && view !== 'trash' && (
        <TagInput
          key={`tags-${selected.id}`}
          ref={tagInputRef}
          tags={selected.tags}
          allTags={tagCounts.tags}
          onChange={(tags) => handleTagsChange(selected.id, tags)}
          onSelectTag={(tag) => void handleSelectTag(tag)}
          onTabOut={focusFirstField}
          leading={structuredLeading(selected, view, folderChipFor, setPersonaChipSlot)}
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
          isTrash={view === 'trash'}
          onDraftName={setContactDraftName}
          onTitleChange={handleTitleChange}
          onBodyChange={(id, body) => void handleBodyChange(id, body)}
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
      <LeakCheckAsk.Provider value={leakCheckAskValue(auth.isPro, userSettings, mutateSettings, setShowUpgrade)}>
      <VaultItem
        key={selected.id}
        note={selected}
        isTrash={view === 'trash'}
        onTitleChange={handleTitleChange}
        onSave={handleVaultSave}
        onPinProtectedChange={setProtectionFromForm}
        isPro={auth.isPro}
        onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
        defaultVaultAlert={userSettings.calendar.alertVaultExpiry}
        onDraftName={setPersonaDraftName}
        onViewingChange={setVaultViewingId}
        personaChipSlot={selected.type === 'login' ? personaChipSlot : null}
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
  );
}
