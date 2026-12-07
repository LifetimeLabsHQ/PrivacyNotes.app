import type { AuthState } from '../auth';

/** The signed-in auth state, as the notes view and its hooks take it. */
export type Authed = Extract<AuthState, { status: 'authenticated' }>;

/** The size toast: a note just passed the sync limit, or a split it can undo. */
export type SizeToast =
  | { kind: 'over'; noteId: string; title: string }
  | { kind: 'split'; noteId: string; newId: string; title: string; head: string; tail: string; original: string; newUpdatedAt: string };
