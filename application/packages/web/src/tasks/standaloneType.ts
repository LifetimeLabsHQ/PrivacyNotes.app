import type { NoteType } from '@notes/shared';

export function isStandaloneType(type: unknown): type is Extract<NoteType, 'taskItem' | 'taskGroup'> {
  return type === 'taskItem' || type === 'taskGroup';
}
