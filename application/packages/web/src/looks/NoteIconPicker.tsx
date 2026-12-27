import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { inheritedNoteIcon, noteLookKey, resolveItemColorSource, setItemLook } from '../itemStyles';
import { typeGlyph } from '../NoteRow';
import { traitsOf } from '../noteTypes';
import type { UserSettings } from '../userSettings';
import { folderChain, isLiveLookIcon, LooksContext } from './LookGlyph';
import { LookPicker } from './LookPicker';

// The active filter can choose a different color source from the icon source.
export function NoteIconPicker({ note, name, settings, mutateSettings, onIconLocked, onSaved, onClose }: {
  note: LocalNote;
  name: string;
  settings: UserSettings;
  mutateSettings: (fn: (prev: UserSettings) => UserSettings) => void;
  onIconLocked?: () => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('shell');
  const { filter, parents } = useContext(LooksContext);
  const { itemStyles, customIcons, tintNotes, noteColorStyle } = settings;
  const lookKey = noteLookKey(note.id);
  const color = tintNotes && resolveItemColorSource(note.tags, note.folderId, itemStyles, filter);
  const icon = inheritedNoteIcon(note.tags, folderChain(note.folderId ?? null, parents), itemStyles, id => isLiveLookIcon(id, customIcons));
  const source = ({ kind, id }: { kind: string; id: string }) => kind === 'folder'
    ? t('noteOptionsMenu.colorFromFolder', { name: settings.folders.find(f => f.id === id)?.name ?? '' })
    : t('noteOptionsMenu.colorFromTag', { name: id });
  const caption = t(traitsOf(note.type).labelKey);
  return (
    <LookPicker
      target={{ kind: 'note', lookKey, name, caption, glyph: typeGlyph(note.type) }}
      styles={itemStyles}
      inherited={{
        ...(color && { color: { value: color.color, source: source(color) } }),
        ...(icon && { icon: { value: icon.value, source: source(icon) } }),
        accent: noteColorStyle === 'accent',
      }}
      onIconLocked={onIconLocked}
      onPick={patch => {
        // Never write a field that was only previewed. Another device may have updated it.
        mutateSettings(prev => {
          const next = setItemLook(prev.itemStyles, lookKey, patch);
          return next === prev.itemStyles ? prev : { ...prev, itemStyles: next };
        });
        onSaved();
      }}
      onClose={onClose}
    />
  );
}
