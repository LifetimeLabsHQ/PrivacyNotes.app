import React, { lazy, Suspense } from 'react';
import type { NoteRowProps } from './NoteRow';
import { noteItemState, noteRootProps, useNoteItem } from './NoteRow';
import { ItemTile, ValueBadge } from './listItem';

const VaultTotpRow = lazy(() => import('./vaultItem/VaultTotpRow').then((m) => ({ default: m.VaultTotpRow })));

/**
 * The grid tile of a note: the item `NoteRow` shows, laid out by `ItemTile`.
 * Both build the item through `useNoteItem`, so the row and the tile cannot
 * disagree about a part.
 * Shares NoteRowProps; React.memo mirrors NoteRow so unchanged notes skip renders.
 */
export default React.memo(function NoteCard(props: NoteRowProps) {
  const item = useNoteItem(props);
  return (
    <ItemTile
      item={item}
      state={noteItemState(props)}
      rootProps={noteRootProps(props)}
      onToggleSelect={props.onToggleSelect}
      trailing={props.trailing}
      badge={props.valueBadge ? <ValueBadge text={props.valueBadge} tone={props.valueTone ?? 'neutral'} icon={props.valueIcon} name={props.valueName} /> : undefined}
      extra={props.showTotp ? (
        <Suspense fallback={null}>
          <VaultTotpRow note={props.note} locked={props.isNoteLocked} selectionMode={Boolean(props.selectionMode)} />
        </Suspense>
      ) : undefined}
    />
  );
});
