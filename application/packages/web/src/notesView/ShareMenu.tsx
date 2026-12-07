import { TOUCH_TARGET } from '../touchTarget';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { DrawingExportFormat, DrawingExportOptions } from '../drawing/exportDrawing';
import { canvasKindOf } from '../canvas/doc';
import type { CanvasExportFormat, CanvasExportOptions } from '../canvas/exportCanvas';
import type { DoodleExportFormat, DoodleExportOptions } from '../doodle/exportDoodle';
import type { NoteImageExportFormat } from '../exportImage';
import { BracketsSquare, Export, EXPORT_GLYPHS, LinkSimple } from '../icons';
import { shortcutNoun } from '../noteShortcut';
import type { PageNumbersSetting } from '../pageNumbers';
import { isUuid } from '../uuid';
import {
  Divider,
  HoverLabel,
  Popover,
  SectionEyebrow,
  SETTINGS_CARD,
  SETTINGS_CARD_REST,
  Switch,
} from '../ui';

/** One export tile inside the Share menu's 2-column grid. An orphaned final
 *  tile stretches across both columns via `last:odd:col-span-2`. */
function FormatTile({
  icon,
  label,
  ext,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  ext: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${SETTINGS_CARD} ${SETTINGS_CARD_REST} bg-track/55 last:odd:col-span-2`}
    >
      <span className="shrink-0 text-accent">{icon}</span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium text-pn">{label}</span>
        <span className="block truncate font-mono text-meta text-pn-muted">{ext}</span>
      </span>
    </button>
  );
}

const ROW_CLASS =
  'w-full text-start px-2 py-1.5 rounded-md flex items-start gap-2.5 hover:bg-track/70 transition';

export function ShareMenu({
  open,
  onClose,
  onToggle,
  triggerHidden,
  fallbackAnchorRef,
  selected,
  exportSingleMarkdown,
  exportSingleHtml,
  exportSingleImage,
  exportSingleDocx,
  printNote,
  handleBurnShare,
  exportDrawing,
  exportCanvas,
  exportDoodle,
  isDark = false,
  onCopyShortcut,
  onCopyNoteLink,
  pageNumbers,
  onCyclePageNumbers,
}: {
  open: boolean;
  onClose: () => void;
  onToggle: () => void;
  /** Zen and a compact header hide the button; the "..." strip opens the
   *  panel instead. */
  triggerHidden: boolean;
  /** Where the panel opens while its own button is hidden: the "..." button
   *  that opened it. A hidden trigger measures as a zero box at the window's
   *  corner, and the panel opened on top of the header there. */
  fallbackAnchorRef: RefObject<HTMLElement | null>;
  selected: LocalNote;
  exportSingleMarkdown: (n: LocalNote) => Promise<void> | void;
  exportSingleHtml: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  exportSingleImage?: (n: LocalNote, format: NoteImageExportFormat, titleOnly?: boolean) => Promise<void> | void;
  exportSingleDocx?: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  printNote: (n: LocalNote, titleOnly?: boolean) => Promise<void> | void;
  handleBurnShare: (n: LocalNote) => Promise<void> | void;
  /** A drawing's ways out, in place of the text formats and burn. */
  exportDrawing: (n: LocalNote, format: DrawingExportFormat, options?: DrawingExportOptions) => Promise<void> | void;
  exportCanvas?: (n: LocalNote, format: CanvasExportFormat, options?: CanvasExportOptions) => Promise<void> | void;
  exportDoodle?: (n: LocalNote, format: DoodleExportFormat, options?: DoodleExportOptions) => Promise<void> | void;
  /** Whether the app is currently in a dark theme, used as the initial default
   *  for the drawing export dark-colors switch. */
  isDark?: boolean;
  /** Copy the shortcut that opens this item from other apps. */
  onCopyShortcut: (n: LocalNote) => void;
  /** Copy the note-link to this item, for a link inside the notes; null
   *  when it has no name a note-link can carry. */
  onCopyNoteLink: ((n: LocalNote) => void) | null;
  /** Synced page-number setting for print and HTML export (#944). */
  pageNumbers?: PageNumbersSetting;
  /** Cycles placement directly from the share menu without leaving the note. */
  onCyclePageNumbers?: () => void;
}) {
  const { t } = useTranslation('notes');
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [drawingExportBg, setDrawingExportBg] = useState(true);
  const [drawingExportDarkOverride, setDrawingExportDarkOverride] = useState<boolean | null>(null);
  const drawingExportDark = drawingExportDarkOverride ?? isDark;
  /** Applies to every rendered note export (HTML, DOCX, PNG, JPG, and Print/PDF):
   *  off keeps the title and drops date, folder, and tags. */
  const [includeDetails, setIncludeDetails] = useState(true);
  const titleOnly = !includeDetails;

  const hasShortcut = isUuid(selected.id);
  const hasCopySection = hasShortcut || Boolean(onCopyNoteLink);

  return (
    <>
      {/* Share / Export button. It holds its place on any header wide
          enough for it, because it is the action people reach for and the
          header no longer carries burn, pin or trash to crowd it. Zen and a
          compact header are where it stands down, and the "..." menu grows
          a Share cell there instead. The dropdown owns both per-note exports
          and whole-vault backups. */}
      <div ref={anchorRef} className={`shrink-0 ${triggerHidden ? 'hidden' : 'block'}`}>
        {/* Same tip placement as the "..." button beside it: both sit at
            the end of the row, and a centred tip on the last control is cut
            by the window edge. */}
        <HoverLabel label={t('share.hover')} position="below-end">
          <button
            onClick={onToggle}
            aria-label={t('share.ariaLabel')}
            aria-expanded={open}
            className={`shrink-0 flex items-center justify-center w-8 h-8 rounded-md transition ${TOUCH_TARGET} ${
              open
                ? 'text-accent-strong bg-accent/15'
                : 'text-pn-soft active:scale-95 [@media(hover:hover)]:hover:text-accent [@media(hover:hover)]:hover:bg-pn/10'
            }`}
          >
            {/* 18px in a 32px box, the size every button in the editor header
                wears. Spec: docs/internal/design/ui-patterns.md (section 80) */}
            <Export />
          </button>
        </HoverLabel>
      </div>
      <Popover
        open={open}
        anchorRef={triggerHidden ? fallbackAnchorRef : anchorRef}
        onClose={onClose}
        align="end"
        label={t('share.ariaLabel')}
        className="w-80 max-w-[calc(100vw-1rem)] !p-0 text-body"
      >
        {/* Copy section: shortcut and note-link, shared by notes and drawings.
            Spec: docs/internal/specs/note-shortcuts.md (4) */}
        {hasCopySection && (
          <>
            <div className="p-2">
              <SectionEyebrow className="px-2 pt-0.5 pb-1">{t('common:actions.copy')}</SectionEyebrow>
              {onCopyNoteLink && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCopyNoteLink(selected);
                  }}
                  className={ROW_CLASS}
                >
                  <span className="shrink-0 mt-0.5 text-accent"><BracketsSquare aria-hidden="true" /></span>
                  <span className="min-w-0">
                    <span className="block font-medium text-pn">{t('editor:formatBar.items.notelink')}</span>
                    <span className="block text-small text-pn-muted">{t('share.noteLinkDesc')}</span>
                  </span>
                </button>
              )}
              {hasShortcut && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCopyShortcut(selected);
                  }}
                  className={ROW_CLASS}
                >
                  <span className="shrink-0 mt-0.5 text-accent"><LinkSimple aria-hidden="true" /></span>
                  <span className="min-w-0">
                    <span className="block font-medium text-pn">
                      {t(shortcutNoun(selected.type) === 'item' ? 'share.shortcutItem' : 'share.shortcutNote')}
                    </span>
                    <span className="block text-small text-pn-muted">
                      {t('share.shortcutDesc')}
                    </span>
                  </span>
                </button>
              )}
            </div>
            <Divider />
          </>
        )}

        {/* A drawing has no text to print or burn: it leaves as a PNG, SVG,
            or Excalidraw file (the orphaned 3rd tile stretches full width).
            Spec: docs/internal/specs/drawing.md (section 7, Export) */}
        {selected.type === 'drawing' ? (
          <>
            <div className="p-2">
              <SectionEyebrow className="px-2 pt-0.5 pb-1.5">{t('shell:selectionToolbar.export')}</SectionEyebrow>
              <div className="grid grid-cols-2 gap-1.5 px-1">
                <FormatTile
                  icon={<EXPORT_GLYPHS.png aria-hidden="true" />}
                  label={t('share.formatPicture')}
                  ext=".png"
                  onClick={() => {
                    onClose();
                    void exportDrawing(selected, 'png', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.svg aria-hidden="true" />}
                  label={t('share.formatVector')}
                  ext=".svg"
                  onClick={() => {
                    onClose();
                    void exportDrawing(selected, 'svg', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.drawing aria-hidden="true" />}
                  label={t('newMenu.drawing')}
                  ext=".excalidraw"
                  onClick={() => {
                    onClose();
                    void exportDrawing(selected, 'excalidraw');
                  }}
                />
              </div>
            </div>
            <Divider />
            <div className="px-3 py-2.5 flex flex-col gap-2">
              <Switch
                label={t('share.drawingExportBackground')}
                checked={drawingExportBg}
                onChange={setDrawingExportBg}
                labelClassName="text-small text-pn-muted"
              />
              <Switch
                label={t('share.drawingExportDarkMode')}
                checked={drawingExportDark}
                onChange={setDrawingExportDarkOverride}
                labelClassName="text-small text-pn-muted"
              />
            </div>
          </>
        ) : selected.type === 'canvas' && exportCanvas ? (
          <>
            <div className="p-2">
              <SectionEyebrow className="px-2 pt-0.5 pb-1.5">{t('shell:selectionToolbar.export')}</SectionEyebrow>
              <div className="grid grid-cols-2 gap-1.5 px-1">
                <FormatTile
                  icon={<EXPORT_GLYPHS.png aria-hidden="true" />}
                  label={t('share.formatPicture')}
                  ext=".png"
                  onClick={() => {
                    onClose();
                    void exportCanvas(selected, 'png', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.svg aria-hidden="true" />}
                  label={t('share.formatVector')}
                  ext=".svg"
                  onClick={() => {
                    onClose();
                    void exportCanvas(selected, 'svg', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.json aria-hidden="true" />}
                  label={t('share.formatJson')}
                  ext=".json"
                  onClick={() => {
                    onClose();
                    void exportCanvas(selected, 'json');
                  }}
                />
                {canvasKindOf(selected.body) === 'mindmap' && (
                  <FormatTile
                    icon={<EXPORT_GLYPHS.markdown aria-hidden="true" />}
                    label={t('shell:tagsRail.markdown')}
                    ext=".md"
                    onClick={() => {
                      onClose();
                      void exportCanvas(selected, 'md');
                    }}
                  />
                )}
              </div>
            </div>
            <Divider />
            <div className="px-3 py-2.5 flex flex-col gap-2">
              <Switch
                label={t('share.drawingExportBackground')}
                checked={drawingExportBg}
                onChange={setDrawingExportBg}
                labelClassName="text-small text-pn-muted"
              />
              <Switch
                label={t('share.drawingExportDarkMode')}
                checked={drawingExportDark}
                onChange={setDrawingExportDarkOverride}
                labelClassName="text-small text-pn-muted"
              />
            </div>
          </>
        ) : selected.type === 'doodle' && exportDoodle ? (
          <>
            <div className="p-2">
              <SectionEyebrow className="px-2 pt-0.5 pb-1.5">{t('shell:selectionToolbar.export')}</SectionEyebrow>
              <div className="grid grid-cols-2 gap-1.5 px-1">
                <FormatTile
                  icon={<EXPORT_GLYPHS.png aria-hidden="true" />}
                  label={t('share.formatPicture')}
                  ext=".png"
                  onClick={() => {
                    onClose();
                    void exportDoodle(selected, 'png', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.svg aria-hidden="true" />}
                  label={t('share.formatVector')}
                  ext=".svg"
                  onClick={() => {
                    onClose();
                    void exportDoodle(selected, 'svg', { background: drawingExportBg, darkMode: drawingExportDark });
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.json aria-hidden="true" />}
                  label={t('share.formatJson')}
                  ext=".json"
                  onClick={() => {
                    onClose();
                    void exportDoodle(selected, 'json');
                  }}
                />
              </div>
            </div>
            <Divider />
            <div className="px-3 py-2.5 flex flex-col gap-2">
              <Switch
                label={t('share.drawingExportBackground')}
                checked={drawingExportBg}
                onChange={setDrawingExportBg}
                labelClassName="text-small text-pn-muted"
              />
              <Switch
                label={t('share.drawingExportDarkMode')}
                checked={drawingExportDark}
                onChange={setDrawingExportDarkOverride}
                labelClassName="text-small text-pn-muted"
              />
            </div>
          </>
        ) : (
          <>
            <div className="p-2">
              <SectionEyebrow className="px-2 pt-0.5 pb-1.5">{t('shell:selectionToolbar.export')}</SectionEyebrow>
              <div className="grid grid-cols-2 gap-1.5 px-1">
                <FormatTile
                  icon={<EXPORT_GLYPHS.markdown aria-hidden="true" />}
                  label={t('shell:tagsRail.markdown')}
                  ext=".md"
                  onClick={() => {
                    onClose();
                    void exportSingleMarkdown(selected);
                  }}
                />
                <FormatTile
                  icon={<EXPORT_GLYPHS.html aria-hidden="true" />}
                  label={t('share.formatWebPage')}
                  ext=".html"
                  onClick={() => {
                    onClose();
                    void exportSingleHtml(selected, titleOnly);
                  }}
                />
                {exportSingleImage && (
                  <>
                    <FormatTile
                      icon={<EXPORT_GLYPHS.notePng aria-hidden="true" />}
                      label={t('share.formatPicture')}
                      ext=".png"
                      onClick={() => {
                        onClose();
                        void exportSingleImage(selected, 'png', titleOnly);
                      }}
                    />
                    <FormatTile
                      icon={<EXPORT_GLYPHS.noteJpg aria-hidden="true" />}
                      label={t('share.formatPicture')}
                      ext=".jpg"
                      onClick={() => {
                        onClose();
                        void exportSingleImage(selected, 'jpg', titleOnly);
                      }}
                    />
                  </>
                )}
                {exportSingleDocx && (
                  <FormatTile
                    icon={<EXPORT_GLYPHS.docx aria-hidden="true" />}
                    label={t('share.formatWord')}
                    ext=".docx"
                    onClick={() => {
                      onClose();
                      void exportSingleDocx(selected, titleOnly);
                    }}
                  />
                )}
                <FormatTile
                  icon={<EXPORT_GLYPHS.print aria-hidden="true" />}
                  label={t('share.formatPrint')}
                  ext=".pdf"
                  onClick={() => {
                    onClose();
                    void printNote(selected, titleOnly);
                  }}
                />
              </div>
            </div>
            <Divider />
            <div className="p-2">
              {/* Burn keeps its orange, because color in this header means
                  burn or destructive and never decoration. */}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void handleBurnShare(selected);
                }}
                className="w-full text-start px-2 py-1.5 rounded-md flex items-start gap-2.5 hover:bg-track/70 transition"
              >
                <span className="shrink-0 mt-0.5 text-orange-800 dark:text-orange-400">
                  <EXPORT_GLYPHS.burn aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block font-medium text-orange-800 dark:text-orange-400">
                    {t('share.burnTitle')}
                  </span>
                  <span className="block text-small text-pn-muted">
                    {t('share.burnDesc')}
                  </span>
                </span>
              </button>
            </div>
            <Divider />
            <div className="px-3 py-2.5 flex flex-col gap-2">
              <Switch
                label={t('share.includeDetails')}
                checked={includeDetails}
                onChange={setIncludeDetails}
                labelClassName="text-small text-pn-muted"
              />
              {pageNumbers && onCyclePageNumbers && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-small text-pn-muted">{t('settings:appearance.pageNumbersTitle')}</span>
                  <button
                    type="button"
                    onClick={onCyclePageNumbers}
                    className="text-small font-medium text-accent hover:underline transition"
                  >
                    {t(
                      pageNumbers.placement === 'off' || !pageNumbers.print
                        ? 'settings:appearance.noteColorsOff'
                        : pageNumbers.placement === 'left'
                          ? 'settings:appearance.pageNumbersLeft'
                          : pageNumbers.placement === 'center'
                            ? 'settings:appearance.pageNumbersCenter'
                            : 'settings:appearance.pageNumbersRight',
                    )}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </Popover>
    </>
  );
}
