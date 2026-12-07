/**
 * What the Vault knows about logins and personas, handed down by NotesView:
 * the index (built once per notes change), and the actions a login or a
 * persona offers across items (open one, start a login from a persona, make
 * a persona from a login, unlock a gated persona). Read by NoteRow, VaultItem,
 * LoginForm and the persona view; absent outside the notes view.
 * Spec: docs/contrib/personas.md (section 6)
 */
import { createContext, useContext, useSyncExternalStore, useRef } from 'react';
import type { AvatarStyle } from './personaBody';
import type { PersonaIndex } from './personaLinks';

export interface PersonaLinks {
  index: PersonaIndex;
  /** Opens an item by id. */
  openNote: (id: string) => void;
  /** Makes a new login and opens it, filled from and linked to the persona. */
  newLoginFor: (personaId: string) => void;
  /** Makes and saves a rolled persona; resolves its id, or null. */
  /** Making one is Pro: null when the upgrade window opened instead. */
  createPersona: () => Promise<string | null>;
  /** The Pro rocket on New persona (keys off isPro, as every Pro mark). */
  proLocked?: boolean;
  /** Opens the PIN gate for the persona `id`, then runs `then` once it can be read
   *  (a persona shut on its own by Lock opens too). */
  unlockThen: (then: () => void, id?: string) => void;
  /** A login just made by newLoginFor that should fill from a persona when it opens. */
  pendingFill: { loginId: string; personaId: string } | null;
  clearPendingFill: () => void;
  /** Reads a persona's body by id (null when gated, in Trash or gone). */
  personaBody: (id: string) => string | null;
}

export const PersonaLinksContext = createContext<PersonaLinks | null>(null);

export function usePersonaLinks(): PersonaLinks | null {
  return useContext(PersonaLinksContext);
}

/**
 * The persona names list rows show, as a store a row subscribes to: a row
 * draws again only when its own persona name changes, not on every change of
 * the notes (React.memo on NoteRow would not hold through a context value).
 */
export interface PersonaNames {
  subscribe: (onChange: () => void) => () => void;
  index: () => PersonaIndex | null;
}

export function createPersonaNames(initial: PersonaIndex | null = null): PersonaNames & { set: (index: PersonaIndex) => void } {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe: (onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange); }; },
    index: () => current,
    set: (index) => { current = index; for (const l of listeners) l(); },
  };
}

export const PersonaNamesContext = createContext<PersonaNames | null>(null);

const NO_SUBSCRIBE = () => () => {};

/** What a login's row shows of its persona: the title, and the picture or, behind the PIN, a lock. */
export interface PersonaChip {
  title: string;
  gated: boolean;
  name: string;
  style: AvatarStyle;
  n: number;
}

/** The persona a login links to, as its row shows it, or null (gated login, none, gone). The same object comes back
 *  while what the row shows is the same, so a new index with the same persona draws the row again only when it changed. */
export function usePersonaOf(login: { id: string; type?: string | null; body: string }, skip: boolean): PersonaChip | null {
  const names = useContext(PersonaNamesContext);
  const last = useRef<PersonaChip | null>(null);
  const read = () => {
    const s = skip || !names ? null : names.index()?.personaOf(login as never) ?? null;
    const next: PersonaChip | null = s && s.title ? { title: s.title, gated: s.gated, name: s.name, style: s.avatar.style, n: s.avatar.n } : null;
    const prev = last.current;
    if (prev && next && prev.title === next.title && prev.gated === next.gated && prev.name === next.name && prev.style === next.style && prev.n === next.n) return prev;
    last.current = next;
    return next;
  };
  return useSyncExternalStore(names?.subscribe ?? NO_SUBSCRIBE, read, read);
}
