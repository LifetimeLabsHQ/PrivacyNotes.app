import React from 'react';
import type { NoteRowProps } from '../NoteRow';
import { CardGlyph, noteItemState, noteRootProps, useNoteItem } from '../NoteRow';
import { ItemRow, ItemTile } from '../listItem';
import { FileMd, FileTxt } from '../icons';

/**
 * A Markdown or text file as a list item. The file is adapted into a note's
 * shape (`entryToNote`), so the note adapter derives its title, preview and
 * date; this one replaces what a note would get wrong. The type says 'note',
 * so the icon and the mini glyph name the extension instead, because that is
 * the one thing about a row the filename stem does not say: `notes.md` and
 * `notes.txt` would be two identical rows without it. The size comes from the
 * filesystem, not from attachment references in a body.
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
