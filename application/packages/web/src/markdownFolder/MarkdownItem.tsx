import React from 'react';
import type { NoteRowProps } from '../NoteRow';
import { CardGlyph, noteItemState, noteRootProps, useNoteItem } from '../NoteRow';
import { ItemRow, ItemTile } from '../listItem';
import { FileMd, FileTxt } from '../icons';

/**
 * A Markdown or text file as a list item, adapted into a note's shape (`entryToNote`); this
 * component replaces what the note adapter would get wrong. The icon and mini glyph name
 * the extension, because the filename stem does not: `notes.md` and `notes.txt` would be
 * identical rows. The size comes from the filesystem, not from attachment references.
 */
export default React.memo(function MarkdownItem(
  props: NoteRowProps & { grid: boolean; text: boolean; size: string | null },
) {
  const base = useNoteItem(props);
  const Glyph = props.text ? FileTxt : FileMd;
  const item = {
    ...base,
    glyph: props.listPrefs.showIcon ? <CardGlyph type="note" override={Glyph} /> : null,
    size: props.size ?? base.size,
  };
  const Layout = props.grid ? ItemTile : ItemRow;
  return (
    <Layout
      item={item}
      state={noteItemState(props)}
      rootProps={noteRootProps(props)}
      onToggleSelect={props.onToggleSelect}
    />
  );
});
