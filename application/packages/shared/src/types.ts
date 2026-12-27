/**
 * Stored shape - what lives in Supabase.
 * Everything sensitive is inside `ciphertext`, opaque to the server.
 * ciphertext and nonce are base64-encoded strings.
 */
export interface StoredNote {
  id: string;
  user_pubkey: string;
  ciphertext: string; // base64
  nonce: string;      // base64
  created_at: string;
  updated_at: string;
}

/** Which UI a note renders in; stored encrypted, so the server never learns the kind.
 * A 'persona' is a made-up sign-up identity, linked to the logins that use
 * it (PersonaForm).
 * A 'template' keeps its target type in `trackers.template` and stays out of
 * regular lists, Tasks, Search, Graph and Stats. */
export type NoteType = 'note' | 'task' | 'taskItem' | 'taskGroup' | 'journal' | 'file' | 'login' | 'card' | 'ssh-key' | 'identity' | 'wifi' | 'persona' | 'custom' | 'link' | 'contact' | 'event' | 'drawing' | 'canvas' | 'doodle' | 'template';

/**
 * Runtime shape after decryption, never persisted in plaintext. Flags such as
 * `trashed`, `starred` and `locked` live inside the encrypted payload so even
 * note metadata stays private. Optional fields may be missing from older
 * ciphertexts, which must still decrypt: treat a missing flag as `false`.
 */
export interface DecryptedNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  trashed: boolean;
  starred: boolean;
  createdAt: string;
  updatedAt: string;
  /** Pro: prevent accidental edits. Editor is read-only when true. */
  locked?: boolean;
  /** Pro: gate this note behind the user's PIN. */
  pinProtected?: boolean;
  /**
   * Kept but out of sight: listed only in the Archive view. Optional, and
   * written only when true, so older ciphertexts decrypt without it.
   */
  archived?: boolean;
  /** Absent means 'note', so ciphertexts without the field still decrypt. */
  type?: NoteType;
  /** Per-type extras: journal tracker values, an event's schedule, a template's target. */
  trackers?: Record<string, unknown>;
  /**
   * Pro: the folder id, or null when unfiled. Folders themselves live in the
   * encrypted settings blob; the note carries only this pointer.
   */
  folderId?: string | null;
  /**
   * When the title, the body or a tracker value last changed: the "last
   * edited" date people read. `updatedAt` stays the sync clock, which a pin,
   * a move or the trash also moves. Optional, and written only when known,
   * so older ciphertexts decrypt without it.
   */
  editedAt?: string;
}
