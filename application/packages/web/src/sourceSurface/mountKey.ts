import { useRef } from 'react';

/**
 * Markdown view key: remounts on note change or on revision change without vim.
 * With vim allowed, revision updates sync in place; vim toggles swap surfaces.
 */
export function useSourceMountKey(noteId: string, revision: number, vimAllowed: boolean): string {
  const seen = useRef({ noteId, revision, mount: 0 }).current;
  if (seen.noteId !== noteId || (seen.revision !== revision && !vimAllowed)) seen.mount++;
  seen.noteId = noteId;
  seen.revision = revision;
  return `${noteId}-${seen.mount}`;
}
