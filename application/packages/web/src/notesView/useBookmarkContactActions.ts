import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import { createNote } from '../notesRepo';
import { buildLinkBody, duplicateBookmarkId, normalizeUrl } from '../linkBody';
import { buildContactBody, contactFromIdentity, emptyContact } from '../contactBody';
import { parseIdentityBody } from '../identityBody';
import type { View } from '../views';
import type { useShellState } from './useShellState';

/**
 * Bookmark and Contact creation handlers, including saving a Vault identity as a Contact behind the PIN gate.
 */
export function useBookmarkContactActions(args: {
  shell: ReturnType<typeof useShellState>;
  handleSelectView: (next: View) => Promise<void>;
  setBookmarkFocusSignal: Dispatch<SetStateAction<number>>;
  inheritedTags: () => string[];
  inheritedFolderId: () => string | null | false;
  bookmarkKeys: Map<string, string>;
  spaceBookmarkKeys: Map<string, string> | undefined;
  t: TFunction<'notes', undefined>;
  refresh: () => Promise<LocalNote[]>;
  pendingFocus: RefObject<'body' | 'title' | null>;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; selectBookmarkForEdit?: (id: string) => Promise<void> }) => void;
  selectBookmarkForEditNow: (id: string) => Promise<void>;
  selectBookmarkForEdit: (id: string) => Promise<void>;
  runSync: () => Promise<void>;
  behindGate: (n: LocalNote, action: () => Promise<void> | void) => Promise<void>;
}) {
  const {
    shell, handleSelectView, setBookmarkFocusSignal, inheritedTags, inheritedFolderId, bookmarkKeys, t, refresh, pendingFocus,
    spaceBookmarkKeys, revealNote, selectBookmarkForEdit, selectBookmarkForEditNow, runSync, behindGate,
  } = args;
  const { flashToast, view } = shell;
  // Bookmarks pillar wiring. Creation and editing live inside the list
  // (quick-add bar + in-place expansion); these signals let the "New
  // Bookmark" entry points and the context menu reach them.
  function handleNewBookmark() {
    void handleSelectView('bookmarks');
    setBookmarkFocusSignal((x) => x + 1);
  }

  /** The quick add's "New bookmark: <link>": the same item the Bookmarks
   *  bar adds, filed where the list stands, opened at its name. A link that
   *  is a bookmark already opens that one, as the bar's guard warns. */
  async function handleQuickBookmark(raw: string, onCreated?: (id: string) => void) {
    const url = normalizeUrl(raw);
    if (!url) return handleNewBookmark();
    const scoped = spaceBookmarkKeys && duplicateBookmarkId(spaceBookmarkKeys, url);
    const existing = scoped ?? duplicateBookmarkId(bookmarkKeys, url);
    if (existing) {
      flashToast(t('shell:bookmarks.duplicateHint'));
      const match = shell.allNotes.find((n) => n.id === existing);
      if (match) revealNote(match, { openBookmark: false,
        selectBookmarkForEdit: onCreated ? async (id) => onCreated(id) : selectBookmarkForEditNow });
      return;
    }
    const tags = inheritedTags();
    const folderId = inheritedFolderId();
    if (folderId === false) return;
    if (!onCreated) await handleSelectView('bookmarks');
    const created = await createNote('', buildLinkBody(url), tags, false, 'link', folderId);
    await refresh();
    pendingFocus.current = 'title';
    if (onCreated) onCreated(created.id);
    else await selectBookmarkForEdit(created.id);
    void runSync();
  }

  /** "Save as contact" on a Vault identity: a new contact with what the
   *  identity and an address book share, opened in Contacts. Behind the PIN
   *  gate, because it carries a guarded item's content out to a contact. */
  function handleSaveIdentityAsContact(n: LocalNote) {
    behindGate(n, async () => {
      const contact = contactFromIdentity(parseIdentityBody(n.body));
      const name = [contact.first, contact.middle, contact.last].filter(Boolean).join(' ') || n.title;
      const folderId = inheritedFolderId();
      if (folderId === false) return;
      const tags = inheritedTags();
      await handleSelectView('contacts');
      const created = await createNote(name, buildContactBody(contact), tags, false, 'contact', folderId);
      await refresh();
      await selectBookmarkForEdit(created.id);
      void runSync();
    });
  }

  /** New contact: an empty note, selected in edit mode. It inherits the folder,
   *  tag and pin of the list it is created from, read before the view switch:
   *  otherwise auto-select drops it and the click does nothing. */
  function handleNewContact(name = '', onCreated?: (id: string) => void) {
    const starred = view === 'starred';
    const folderId = inheritedFolderId();
    if (folderId === false) return;
    const tags = inheritedTags();
    // A name typed in the quick add: the title, and the form's first and
    // last name fields, split at the last space.
    const clean = name.trim();
    const cut = clean.lastIndexOf(' ');
    const body = clean
      ? buildContactBody({ ...emptyContact(), first: cut > 0 ? clean.slice(0, cut) : clean, last: cut > 0 ? clean.slice(cut + 1) : '' })
      : '{}';
    void (async () => {
      if (!onCreated) await handleSelectView('contacts');
      const created = await createNote(clean, body, tags, starred, 'contact', folderId);
      await refresh();
      if (onCreated) onCreated(created.id);
      else await selectBookmarkForEdit(created.id);
      void runSync();
    })();
  }
  return { handleNewBookmark, handleQuickBookmark, handleSaveIdentityAsContact, handleNewContact };
}
