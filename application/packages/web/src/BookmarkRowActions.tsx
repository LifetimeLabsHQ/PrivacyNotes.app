import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { HoverLabel } from './HoverLabel';
import { useIsTouchDevice } from './useIsMobile';
import { ArrowSquareOut, DotsThreeOutlineVertical, Trash } from './icons';
import { SETTINGS_BTN } from './ui';
import { ARMED_MS } from './ui/DeleteButton';

/**
 * The row / tile actions a saved bookmark wears across Bookmarks, All and Pinned.
 *
 * Clicking or tapping the bookmark row opens its detail pane (`BookmarkItem`,
 * matching Notes, Vault and Contacts) so accidental taps never launch the
 * browser (#981, #1027). The Open icon stays visible at rest on both phone and
 * desktop for fast 1-click launches, routed through the PIN-gated `onOpen`.
 *
 * On desktop, Delete sits to the start of Open inside `.pn-action-hover` and
 * fades in on hover with its inline armed "Delete?" pill (`ARMED_MS`).
 * On touch, a "..." menu button sits beside Open for edit, copy, delete, etc.
 *
 * Spec: docs/internal/design/ui-patterns.md (sections 74 and 104)
 */
export function BookmarkRowActions({
  note,
  onOpen,
  onTrash,
  onMenu,
  tipPos,
}: {
  note: LocalNote;
  /** Opens the bookmark URL behind the PIN gate. */
  onOpen: (note: LocalNote) => void;
  onTrash: (note: LocalNote) => void;
  /** Opens the row menu at the tap. Touch only. */
  onMenu: (note: LocalNote, e: React.MouseEvent) => void;
  /** Grid tiles put the tip above the cluster; list rows put it before it. */
  tipPos: 'above-start' | 'start';
}) {
  const { t } = useTranslation('shell');
  const isTouch = useIsTouchDevice();
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const openBtn = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen(note); }}
      onTouchStart={(e) => e.stopPropagation()}
      aria-label={t('shell:contacts.open')}
      className="w-7 h-7 rounded-md border border-divider bg-surface-1 text-accent inline-flex items-center justify-center transition hover:border-accent hover:bg-surface-2 active:scale-95"
    >
      <ArrowSquareOut aria-hidden="true" />
    </button>
  );

  if (isTouch) {
    return (
      <>
        {openBtn}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onMenu(note, e); }}
          // The row's long press selects it; a finger resting on this button
          // is aiming at the menu, not at the row.
          onTouchStart={(e) => e.stopPropagation()}
          aria-label={t('shell:selectionToolbar.more')}
          className="w-7 h-7 rounded-md border border-divider bg-surface-1 text-pn-muted inline-flex items-center justify-center transition active:scale-95"
        >
          <DotsThreeOutlineVertical aria-hidden="true" />
        </button>
      </>
    );
  }

  function arm(e: React.MouseEvent) {
    e.stopPropagation();
    if (timer.current) clearTimeout(timer.current);
    if (armed) {
      setArmed(false);
      onTrash(note);
      return;
    }
    setArmed(true);
    timer.current = setTimeout(() => setArmed(false), ARMED_MS);
  }

  if (armed) {
    return (
      <button
        type="button"
        onClick={arm}
        /* Opaque bg-surface-2, and bordered like the icon button it replaces,
           so the row title underneath never bleeds through.
           Spec: docs/internal/design/ui-patterns.md (section 74) */
        className={`${SETTINGS_BTN} !rounded-full !border-danger/50 !bg-surface-2 !px-2.5 !py-1 !text-small !text-danger hover:!border-danger`}
      >
        <Trash aria-hidden="true" />
        {t('common:actions.deleteConfirm')}
      </button>
    );
  }

  return (
    <>
      <span className="pn-action-hover">
        <HoverLabel label={t('common:actions.delete')} position={tipPos}>
          <button
            type="button"
            onClick={arm}
            aria-label={t('common:actions.delete')}
            /* Opaque bg-surface-1 / hover:bg-surface-2 so the row title underneath
               never bleeds through on hover (reported 2026-08-25).
               Spec: docs/internal/design/ui-patterns.md (section 74) */
            className="w-7 h-7 rounded-md border border-divider bg-surface-1 text-danger inline-flex items-center justify-center transition hover:border-danger hover:bg-surface-2"
          >
            <Trash aria-hidden="true" />
          </button>
        </HoverLabel>
      </span>
      <HoverLabel label={t('shell:contacts.open')} position={tipPos}>
        {openBtn}
      </HoverLabel>
    </>
  );
}
