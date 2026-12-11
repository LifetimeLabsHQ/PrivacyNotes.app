/**
 * The cover's menu, the same wherever it opens: from the note menu's "Cover"
 * row and from the banner's own Change button. Whoever opens it only sends a
 * request, and the one host (`notesView/MediaOverlays.tsx`) draws it, because
 * the note menu that asks has closed by then and a node view can be gone.
 *
 * Removing the cover is not a row here: the banner carries that button, where
 * the armed confirm shows in place.
 */
import { useEffect, useRef } from 'react';
import type { EditorView } from '@tiptap/pm/view';
import { ContextMenu, useContextMenu, type ContextMenuItem } from '../ContextMenu';
import i18n from '../i18n';
import { Image as ImageGlyph, Images, Rows, UploadSimple, type Icon } from '../icons';
import { openPicturePicker } from '../mediaRefs';
import { ActionItem, Group } from '../OptionsMenu';
import { BackRow } from '../ui/BackRow';
import { coverInDoc, firstPicturePos, makePictureCover, pickCoverFile, setCover, uncover } from './cover';

/** What the cover's menu offers for this note, in two groups: where the
 *  picture comes from, and what to do with the cover the note has. */
function coverChoices(view: EditorView): { key: string; label: string; Glyph: Icon; run: () => void; second?: true }[] {
  const t = (key: string) => i18n.t(`media:cover.${key}`);
  const { doc } = view.state;
  const first = firstPicturePos(doc);
  return [
    // The QR scanner's own words for the same act: one key for one text.
    { key: 'upload', label: i18n.t('auth:qrScanner.uploadImage'), Glyph: UploadSimple, run: () => pickCoverFile(view) },
    { key: 'gallery', label: i18n.t('editor:toolbar.pictureFromFiles'), Glyph: Images, run: () => openPicturePicker({ onPick: (ref) => { setCover(view, ref.src, ref.name); } }) },
    ...(first >= 0 ? [{ key: 'first', label: t('first'), Glyph: ImageGlyph, run: () => { makePictureCover(view, first); } }] : []),
    ...(coverInDoc(doc) ? [{ key: 'plain', label: t('plain'), Glyph: Rows, run: () => { uncover(view); }, second: true as const }] : []),
  ];
}

function coverMenuRows(view: EditorView): ContextMenuItem[] {
  const rows: ContextMenuItem[] = [];
  for (const c of coverChoices(view)) {
    if (c.second && rows.length > 0) rows.push({ type: 'separator' });
    rows.push({ label: c.label, icon: <c.Glyph size={14} />, onSelect: c.run });
  }
  return rows;
}

/** The note menu's Cover view: the same choices, as a step inside the note
 *  menu (as Convert to is), so it opens where the menu stands. */
export function CoverOptionsView({ view, title, onBack, onClose }: { view: EditorView; title: string; onBack: () => void; onClose: () => void }) {
  const choices = coverChoices(view);
  const row = (c: (typeof choices)[number]) => (
    <ActionItem key={c.key} label={c.label} icon={<c.Glyph aria-hidden="true" />} onClick={() => { onClose(); c.run(); }} />
  );
  const second = choices.filter((c) => c.second);
  return (
    <>
      <BackRow title={title} onBack={onBack} />
      <Group>{choices.filter((c) => !c.second).map(row)}</Group>
      {second.length > 0 && <Group>{second.map(row)}</Group>}
    </>
  );
}

type CoverMenuRequest = { x: number; y: number; items: ContextMenuItem[] };
let listener: ((req: CoverMenuRequest) => void) | null = null;

/** Open the cover's menu for this editor, under `anchor`. */
export function openCoverMenu(view: EditorView, anchor: HTMLElement): void {
  if (!view.editable) return;
  const r = anchor.getBoundingClientRect();
  listener?.({ x: r.left, y: r.bottom + 4, items: coverMenuRows(view) });
}

/** Draws the cover's menu when one is asked for. One per window. */
export function CoverMenuHost() {
  const menu = useContextMenu();
  const open = useRef(menu.open);
  open.current = menu.open;
  useEffect(() => {
    const mine = (req: CoverMenuRequest) => {
      open.current({ clientX: req.x, clientY: req.y, preventDefault: () => {}, stopPropagation: () => {} }, req.items);
    };
    listener = mine;
    return () => { if (listener === mine) listener = null; };
  }, []);
  return <ContextMenu state={menu.state} onClose={menu.close} />;
}
