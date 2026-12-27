import i18n from '../i18n';
import { isOversizeImport, splitImportedNote } from '../noteSplit';
import type { ImportedNote } from './types';

// Keep the same translated titles and links in the estimate and the write.
export function splitForImport(notes: ImportedNote[]): ImportedNote[] {
  if (!notes.some(isOversizeImport)) return notes;
  return notes.flatMap((n) =>
    isOversizeImport(n)
      ? splitImportedNote(
          n,
          (index, total) =>
            i18n.t('importExport:preview.partTitle', { title: n.title || i18n.t('common:state.untitled'), index, total }),
          (title) => i18n.t('notes:split.continuedIn', { link: `[[${title}]]` }),
        )
      : [n],
  );
}
