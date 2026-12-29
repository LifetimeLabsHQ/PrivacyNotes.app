import type { NoteType } from '@notes/shared';
import type { CanvasKind } from './canvas/doc';

/**
 * The app shell's pillar/view union - the single source of truth.
 *
 * Copies of this union stay structurally compatible until a value is added to
 * one and not the others; each stale copy then breaks the build separately,
 * surfacing only after the previous is fixed. So it lives here once, and
 * everything else imports it.
 *
 * It is a leaf module on purpose: a type shared by thirteen files should not
 * hang off one of them, and `ListNav` importing from `TagsRail` would create a
 * component-to-component dependency for a string union.
 *
 * Adding a view means adding it HERE and nowhere else. Anything that switches
 * exhaustively on it will then fail to compile until it is handled, which is
 * the whole point.
 */
export type View =
  | 'all'
  | 'home'
  /** Home: a page of widgets, no list of items. GUI name "Home"; the key
   *  'home' is the All list and stays it. */
  | 'dashboard'
  | 'journal'
  | 'starred'
  | 'trash'
  | 'tasks'
  | 'vault'
  | 'files'
  /** Plain-text files on the user's own disk. Never touches the encrypted
   *  store. */
  | 'markdown'
  /** Bookmarks pillar - notes of type 'link'. GUI name "Bookmarks", never
   *  "Links". */
  | 'bookmarks'
  /** Contacts pillar - notes of type 'contact'. Free and ungated, like
   *  bookmarks. */
  | 'contacts'
  /** Calendar pillar - every dated item on one calendar; it owns notes of
   *  type 'event'. The list pane is the agenda, the editor pane the month,
   *  week or day. Free. */
  | 'calendar'
  /** Drawings - notes of type 'drawing', Excalidraw scenes. Free. Its row
   *  shows from the start, as every other type's. */
  | 'drawings'
  /** Archive - items kept but out of sight. A state, like 'starred', not a
   *  type. */
  | 'archive';

/**
 * The Vault's kind filter, the chips above its list. `passkey` is not a note
 * type: it keeps the logins that hold a site passkey (`matchesVaultFilter` in
 * loginBody.ts), `totp` those with a usable authenticator key, `oauth` those with a saved provider,
 * `weak` the logins whose password rates Weak and `reused`
 * those sharing a password with another login (`passwordStrength.ts`),
 * `leaked` those a leak check found (`passwordLeaks.ts`), and `files` items that
 * hold attached files (`vaultFiles` in vaultBody.ts). Expiration checks
 * include all supported kinds. HTTP and saved codes apply only to logins.
 */
export type VaultFilter = 'all' | 'login' | 'passkey' | 'totp' | 'oauth' | 'files' | 'card' | 'identity' | 'ssh-key' | 'wifi' | 'persona' | 'custom' | 'software-license' | 'weak' | 'leaked' | 'reused' | 'expired' | 'expiring' | 'http' | 'noCode';

/**
 * Canvas kind filter, the header-right dropdown in the Canvas view.
 */
export type CanvasFilter = 'all' | CanvasKind | 'drawing' | 'doodle';

/** Keep the active row visible when navigation opens a hidden view.
 * Hiding the current row explicitly moves to All first so it disappears
 * immediately. Platform availability takes precedence over what this
 * says. Governs Show in sidebar only, separate from Show in All.
 */
export function isViewShown(view: View, hidden: View[] | undefined, current: View): boolean {
  return view === current || !hidden?.includes(view);
}

/**
 * The note types each view owns, for the All list's type filter.
 *
 * Views absent from this map contribute no types: 'home' is the All list
 * itself, 'starred' and 'trash' are states rather than types, and 'markdown'
 * reads the user's disk and never enters the encrypted store at all.
 * Feeds the Show in All filter, the funnel icon setting.
 * The sections a person can protect, and which items each holds.
 */
export const VIEW_NOTE_TYPES: Partial<Record<View, NoteType[]>> = {
  // 'all' is the Notes pillar, NOT the All list - see the union above, where
  // 'home' is All Items. The two names read backwards from their labels.
  all: ['note'],
  tasks: ['task', 'taskItem', 'taskGroup'],
  journal: ['journal'],
  files: ['file'],
  // A persona is behind the Vault's lock only through this list.
  vault: ['login', 'card', 'identity', 'ssh-key', 'wifi', 'persona', 'custom'],
  bookmarks: ['link'],
  contacts: ['contact'],
  calendar: ['event'],
  drawings: ['drawing', 'canvas', 'doodle'],
};

/**
 * Whether entering `view` clears active folder and tag filters.
 * Trash lists deleted items (contradicting active folder/tag counts), Pinned
 * shows every pinned item across the vault (pinned items in a folder already
 * float to the top of that folder's list, #1164), and Home and Calendar draw
 * their own surfaces that ignore folder and tag filters, so a filter kept on
 * any of them would sit visibly active while filtering nothing or hiding what
 * the person came to see.
 */
export function isFilterExclusiveView(view: View): boolean {
  return view === 'trash' || view === 'dashboard' || view === 'calendar' || view === 'starred';
}

/**
 * The view a folder or tag filter pick lands on from `current`.
 * Views that cannot take a vault folder or tag filter (exclusive views and the
 * disk-backed Markdown pillar) bounce to All ('home') so the list pane shows
 * the filtered items; clearing a filter (`hasFilter === false`) stays put.
 */
export function viewForFilterPick(current: View, hasFilter = true): View {
  if (!hasFilter) return current;
  return isFilterExclusiveView(current) || current === 'markdown' ? 'home' : current;
}
