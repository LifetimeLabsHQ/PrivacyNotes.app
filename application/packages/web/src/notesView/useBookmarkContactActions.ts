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
  inheritedFolderId: () => string | null;
  bookmarkKeys: Map<string, string>;
  t: TFunction<'notes', undefined>;
  refresh: () => Promise<LocalNote[]>;
  pendingFocus: RefObject<'body' | 'title' | null>;
  selectBookmarkForEdit: (id: string) => Promise<void>;
  runSync: () => Promise<void>;
  behindGate: (n: LocalNote, action: () => Promise<void> | void) => Promise<void>;
}) {
  const {
    shell, handleSelectView, setBookmarkFocusSignal, inheritedTags, inheritedFolderId, bookmarkKeys, t, refresh, pendingFocus,
    selectBookmarkForEdit, runSync, behindGate,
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
  async function handleQuickBookmark(raw: string) {
    const url = normalizeUrl(raw);
    if (!url) return handleNewBookmark();
    const tags = inheritedTags();
    const folderId = inheritedFolderId();
    await handleSelectView('bookmarks');
    const existing = duplicateBookmarkId(bookmarkKeys, url);
    const created = await createNote('', buildLinkBody(url), tags, false, 'link', folderId);
    if (existing) flashToast(t('shell:bookmarks.duplicateHint'));
    await refresh();
    pendingFocus.current = 'title';
    await selectBookmarkForEdit(created.id);
    void runSync();
  }
  /** New contact: an empty contact note, selected into the editor, which
   *  opens in edit mode because the body is empty. The empty draft is
   *  discarded on the way out by the same rule every empty note follows.
   *
   *  It inherits the folder, the tag and the pin of the list it is created
   *  from, the same three `handleNew` inherits, because a contact that misses
   *  them lands outside the list the user is looking at - and the auto-select
   *  effect then drops the selection, so the editor never opens and the click
   *  reads as doing nothing at all (GitHub #305). All three are read before
   *  the view switch, which is what the Pinned view's New menu needs: it
   *  leaves a starred-only list to get here. */
  /** "Save as contact" on a Vault identity: a new contact with what the
   *  identity and an address book share, opened in Contacts. Behind the PIN
   *  gate, because it carries a guarded item's content out to a contact. */
  function handleSaveIdentityAsContact(n: LocalNote) {
    behindGate(n, async () => {
      const contact = contactFromIdentity(parseIdentityBody(n.body));
      const name = [contact.first, contact.middle, contact.last].filter(Boolean).join(' ') || n.title;
      await handleSelectView('contacts');
      const created = await createNote(name, buildContactBody(contact), [], false, 'contact', null);
      await refresh();
      await selectBookmarkForEdit(created.id);
      void runSync();
    });
  }

  function handleNewContact(name = '') {
    const starred = view === 'starred';
    const folderId = inheritedFolderId();
    const tags = inheritedTags();
    // A name typed in the quick add: the title, and the form's first and
    // last name fields, split at the last space.
    const clean = name.trim();
    const cut = clean.lastIndexOf(' ');
    const body = clean
      ? buildContactBody({ ...emptyContact(), first: cut > 0 ? clean.slice(0, cut) : clean, last: cut > 0 ? clean.slice(cut + 1) : '' })
      : '{}';
    void (async () => {
      await handleSelectView('contacts');
      const created = await createNote(clean, body, tags, starred, 'contact', folderId);
      await refresh();
      await selectBookmarkForEdit(created.id);
      void runSync();
    })();
  }
  return { handleNewBookmark, handleQuickBookmark, handleSaveIdentityAsContact, handleNewContact };
}
