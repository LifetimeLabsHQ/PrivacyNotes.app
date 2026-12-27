/**
 * Show the destination on hover or, with touch confirmation on, before opening it.
 *
 * A reader should be able to see the address before they commit to it, which
 * is the habit a browser teaches with the bar in its bottom corner, and the
 * reason GitHub #406 asks for it inside a note as well.
 *
 * The address lands in the bottom corner of the pane's visible area, flush
 * against both edges, the place and the look of a browser's status bar. A tip
 * hung on the link is clipped: the note scroller clips horizontally, so a
 * centered pill over a link near either margin loses an end, and an address
 * is both long and the one string that must never be read half. The corner
 * is as wide as the pane and holds a long address whole. It is fixed to the
 * pane, not to the note, so a short note does not carry it up under its last
 * line, where it reads as a stray element of the note.
 *
 * It is not the `title` attribute either, which the house forbids for every
 * tip: it waits about a second, wears OS chrome, and differs per platform.
 *
 * A link with hover text (`[text](url "hover text")`, GitHub #702) also
 * shows that text in a house tip under the line of the link, after the
 * pointer, where a native tip would land. The editor keeps the text in `data-title` (`LINK_TITLE_ATTRIBUTE`
 * in `editorLinks.ts`), so no native tip shows beside it. The tip is fixed
 * and placed by `placeFixedTip` inside the pane's visible box, so it is
 * never clipped, and a scroll hides it rather than leave it behind.
 *
 * Two kinds of link stay out of it. A note-link carries a note title rather
 * than an address and has its own tip in its node view, and it is a `span`,
 * so it never matches here. An attachment chip is an anchor whose href is an
 * internal file id, which tells a reader nothing.
 */

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { LONG_PRESS_MS } from './ContextMenu';
import { ConfirmModal } from './ConfirmModal';
import { ArrowSquareOut } from './icons';
import { editorTapAddress, openExternal } from './openExternal';
import { readLinkModifier } from './theme';
import { isTouchPointer } from './useIsMobile';
import { createPortal } from 'react-dom';
import { TIP_SKIN, placeFixedTip, visibleBox } from './HoverLabel';

/** The link element under the pointer whose address is worth showing, or null.
 *  Covers inline `<a href>` marks and linked images (`[data-link-href]`, #970). */
function linkOf(target: EventTarget | null): { el: Element; href: string } | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a[href]');
  if (anchor && !anchor.hasAttribute('data-attachment') && anchor.closest('.ProseMirror')) {
    const href = anchor.getAttribute('href');
    if (href) return { el: anchor, href };
  }
  const linkedImg = target.closest('[data-link-href]');
  if (linkedImg && linkedImg.closest('.ProseMirror')) {
    const href = linkedImg.getAttribute('data-link-href');
    if (href) return { el: linkedImg, href };
  }
  return null;
}

/** An inline `#tag` pill carrying a hover hint (`editorInlineTags.ts`), or null. */
function inlineTagTipOf(target: EventTarget | null): { el: Element; text: string; keys?: string } | null {
  if (!(target instanceof Element)) return null;
  const tag = target.closest('.pn-inline-tag[data-pn-tip]');
  if (tag && tag.closest('.ProseMirror')) {
    const text = tag.getAttribute('data-pn-tip');
    if (text) {
      const keys = tag.getAttribute('data-pn-tip-keys') ?? undefined;
      return { el: tag, text, keys };
    }
  }
  return null;
}

/** The line box of `anchor` the pointer is on: a link that wraps has one
 *  box per line, and the tip belongs over the one being pointed at. */
function lineUnder(anchor: Element, x: number, y: number): DOMRect {
  for (const r of anchor.getClientRects()) {
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return r;
  }
  return anchor.getBoundingClientRect();
}

type Box = { left: number; top: number; right: number; bottom: number };
type HoverTip = { text: string; keys?: string; line: Box; x: number; box: Box; rtl: boolean };
type Shown = { href: string | null; left: number; right: number; bottom: number; rtl: boolean; tip: HoverTip | null };

export function LinkAddressPill({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation('editor');
  const [tapAddress, setTapAddress] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // `mouseover` alone covers every move INSIDE the editor, because it
    // fires again on each element the pointer enters and the answer for
    // plain text is null. Leaving the editor enters no element here, so
    // that one case needs its own listener.
    const onOver = (e: MouseEvent) => {
      const hit = linkOf(e.target) ?? inlineTagTipOf(e.target);
      if (!hit) return setShown(null);
      // A scroll hides the tip, so the box only needs measuring on entry.
      const box = visibleBox(root);
      const rtl = getComputedStyle(root).direction === 'rtl';
      const text = 'href' in hit ? hit.el.getAttribute('data-title') : hit.text;
      setShown({
        href: 'href' in hit ? hit.href : null,
        left: box.left,
        right: window.innerWidth - box.right,
        bottom: window.innerHeight - box.bottom,
        rtl,
        tip: text ? { text, keys: 'keys' in hit ? hit.keys : undefined, line: lineUnder(hit.el, e.clientX, e.clientY), x: e.clientX, box, rtl } : null,
      });
    };
    const onLeave = () => setShown(null);
    // Some touch browsers send a click after a hold. Leave that gesture to the link menu.
    let touchStart: number | undefined;
    const onDown = (event: PointerEvent) => {
      touchStart = event.pointerType === 'touch' ? event.timeStamp : undefined;
    };
    const onTap = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const anchor = event.target.closest('a[href]');
      if (!anchor || anchor.closest('.ProseMirror.pn-format-painter') || !readLinkModifier() || !isTouchPointer()) return;
      const address = editorTapAddress(anchor);
      if (!address) return;
      event.preventDefault();
      if (event.detail && touchStart !== undefined && event.timeStamp - touchStart >= LONG_PRESS_MS) return;
      setTapAddress(address);
    };
    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('click', onTap, true);
    root.addEventListener('mouseover', onOver);
    root.addEventListener('mouseleave', onLeave);
    root.addEventListener('mousedown', onLeave);
    window.addEventListener('scroll', onLeave, true);
    return () => {
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('click', onTap, true);
      root.removeEventListener('mouseover', onOver);
      root.removeEventListener('mouseleave', onLeave);
      root.removeEventListener('mousedown', onLeave);
      window.removeEventListener('scroll', onLeave, true);
    };
  }, [rootRef]);

  if (tapAddress) return (
    <ConfirmModal
      variant="info" title={t('link.menuOpen')} titleIcon={ArrowSquareOut}
      confirmLabel={t('shell:contacts.open')} confirmIcon={ArrowSquareOut}
      onConfirm={() => openExternal(tapAddress, { browser: true })}
      onClose={() => setTapAddress(null)}
    >
      <bdi dir="ltr" className="block max-h-[30dvh] overflow-y-auto [overflow-wrap:anywhere]">{tapAddress}</bdi>
    </ConfirmModal>
  );
  if (!shown) return null;
  const width = window.innerWidth - shown.left - shown.right;
  return createPortal(
    <>
      {/* The pane's start corner: the bottom left, or the bottom right in a
          right-to-left layout. Only the corner that faces into the pane is
          round. The pill itself is always left to right (an address), so its
          classes name physical sides. */}
      {shown.href !== null && (
        <div
          aria-hidden="true"
          dir="ltr"
          className={`pointer-events-none fixed z-50 truncate border-t border-divider bg-surface-2 px-2 py-0.5 text-meta leading-4 text-pn-muted [@media(hover:none)]:hidden ${shown.rtl ? 'border-l rounded-tl-md' : 'border-r rounded-tr-md'}`} // rtl-ok: physical sides of an always-LTR pill, chosen by the pane's direction
          style={{
            bottom: shown.bottom,
            maxWidth: Math.max(0, width * 0.75),
            ...(shown.rtl ? { right: shown.right } : { left: shown.left }), // rtl-ok: the pane's own start edge, measured
          }}
        >
          {shown.href}
        </div>
      )}
      {shown.tip && <LinkHoverText key={`${shown.tip.text}|${shown.tip.line.top}|${shown.tip.line.left}`} tip={shown.tip} />}
    </>,
    document.body,
  );
}

/** The hover text tip: measured hidden once, then placed. */
function LinkHoverText({ tip }: { tip: HoverTip }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(placeFixedTip(tip.line, tip.x, { width: r.width, height: r.height }, tip.box, tip.rtl));
  }, [tip]);
  return (
    <div
      ref={ref}
      role="tooltip"
      // w-max: its own width, up to the cap, as in OverflowTip.
      className={`pointer-events-none fixed z-[60] ${TIP_SKIN} w-max max-w-[280px] ${tip.keys ? 'flex items-center gap-2 whitespace-nowrap' : 'whitespace-normal break-words'} [@media(hover:none)]:hidden`}
      style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      <span>{tip.text}</span>
      {/* rtl-ok: a key sequence never reorders */}
      {tip.keys && <span dir="ltr" /* theme-ok: on the dark tooltip pill */ className="text-neutral-400">{tip.keys}</span>}
    </div>
  );
}
