import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, type ContextMenuState } from '../ContextMenu';
import { HoverLabel } from '../HoverLabel';
import { BookOpen, DotsThree, Hash, Minus, Paragraph, PushPin } from '../icons';
import { setFooterDividerPref, setLineNumbersPref, useFooterDividerPref, useLineNumbersPref } from '../editorPrefs';
import { useIsPhoneLayout } from '../useIsMobile';
import { keyText } from '../shortcutMatch';

type Toggle = { on: boolean; toggle: () => void };

/**
 * The "..." at the end of the counts under a note: the view switches for that
 * line (invisible characters, page numbers, line numbers, optional top divider
 * line, and pinning the line). A check marks the ones that are on, so one
 * label serves both states. A switch that does not apply to the note on screen
 * is absent, as its glyph was.
 * Spec: docs/internal/design/ui-patterns.md section 217
 */
export function StatusLineMenu({ invisibles, pageNumbers, pin }: {
  /** Absent over the Markdown source, which has nothing to decorate. */
  invisibles?: Toggle;
  pageNumbers: Toggle;
  /** Only for a note that scrolls, on a screen with the desktop footer. */
  pin?: Toggle;
}) {
  const { t } = useTranslation('notes');
  const lineNumbers = useLineNumbersPref();
  const footerDivider = useFooterDividerPref();
  const phone = useIsPhoneLayout();
  const [menu, setMenu] = useState<ContextMenuState>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenu({
      x: rect.left,
      y: rect.top,
      // The line ends the note, so the menu opens above it.
      clear: () => ({ top: rect.top - 4, bottom: rect.bottom }),
      items: [
        ...(invisibles ? [{ label: t('editor.invisiblesShow'), icon: <Paragraph />, checked: invisibles.on, shortcut: keyText('invisibles'), onSelect: invisibles.toggle }] : []),
        { label: t('fullScreen.showPageNumbers'), icon: <BookOpen />, checked: pageNumbers.on, onSelect: pageNumbers.toggle },
        // No room for the numbers in the phone layout.
        ...(phone ? [] : [{ label: t('editor.lineNumbersShow'), icon: <Hash />, checked: lineNumbers, onSelect: () => setLineNumbersPref(!lineNumbers) }]),
        { label: t('editor.footerDividerShow'), icon: <Minus />, checked: footerDivider, onSelect: () => setFooterDividerPref(!footerDivider) },
        ...(pin ? [{ label: t('editor.footerPin'), icon: <PushPin />, checked: pin.on, onSelect: pin.toggle }] : []),
      ],
    });
  };
  return (
    <>
      <HoverLabel label={t('editor.footerMore')}>
        {/* h-4 is the line box of the counts beside it, so the glyph centers
            on their first line; grey like the counts, accent on hover. */}
        <button
          ref={buttonRef}
          type="button"
          onClick={() => (menu ? setMenu(null) : open())}
          aria-label={t('editor.footerMore')}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          className="shrink-0 h-4 flex items-center text-pn-muted hover:text-accent transition"
        >
          <DotsThree size={18} />
        </button>
      </HoverLabel>
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}
