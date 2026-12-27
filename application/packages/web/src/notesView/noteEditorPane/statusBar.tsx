import { TextAa, ArticleMedium } from '../../icons';
import { setFooterPinnedPref } from '../../editorPrefs';
import { StatusLineMenu } from '../StatusLineMenu';
import type { useEditorSession } from '../../useNoteEditing';
import { WordCount } from '../../WordCount';
import type { SelectionCounts } from '../../wordCountUtils';
import { storedNoteBytes } from '../../sync';
import { readPageNumbers, toggleEditorPageNumbersSetting } from '../../pageNumbers';
import { VimFooterToggle } from '../../vim/VimToggleControls';
import type { NoteEditorPaneProps } from './types';
import type { useTextViews } from './useTextViews';
import type { TFunction } from 'i18next';

/**
 * The note status bar: the counts, the view menu, the page number and the Markdown switch.
 */
export function renderStatusBar(args: Pick<ReturnType<typeof useTextViews>,
    'hasCenterPage' | 'editorPageBadge' | 'footerScreen' | 'toggleEditorMode'
  >
  & Pick<NoteEditorPaneProps, 'selected' | 'view' | 'selectedEditorMode' | 'invisibles' | 'setInvisibles' | 'mutateSettings'>
  & Pick<NoteEditorPaneProps['noteMenu'], 'splitNote' | 'onOverSyncLimit'>
  & {
    showStatusBar: boolean;
    footerDivider: boolean;
    vimBar: boolean;
    pageNumbers: ReturnType<typeof readPageNumbers>;
    session: ReturnType<typeof useEditorSession>;
    isTemplate: boolean;
    showEditorPageNumbers: boolean;
    footerPinned: boolean;
    readOnlyText: boolean;
    t: TFunction<'notes', undefined>;
    selectionCounts: SelectionCounts | null;
    vimFooterDoor?: { on: boolean; isPro: boolean; onToggle: () => void };
  }) {
  const {
    showStatusBar, footerDivider, vimBar, hasCenterPage, pageNumbers, editorPageBadge, session, selected, splitNote, view, isTemplate,
    onOverSyncLimit, selectedEditorMode, invisibles, setInvisibles, showEditorPageNumbers, mutateSettings, footerScreen,
    footerPinned, readOnlyText, toggleEditorMode, t, selectionCounts, vimFooterDoor,
  } = args;
  return showStatusBar && (
    <div
      data-pn-status-bar=""
      className={`@container/status shrink-0 border-t ${footerDivider && !vimBar ? 'border-divider/60' : 'border-transparent'} ${vimBar ? 'pt-1' : 'pt-2'} ${hasCenterPage ? 'grid grid-cols-[1fr_auto_1fr]' : 'flex justify-between'} items-center gap-3`}
    >
      <div className="min-w-0 flex items-start gap-1.5">
        {pageNumbers.placement === 'left' && editorPageBadge && (
          <span className="shrink-0 inline-flex items-center me-1.5">
            {editorPageBadge}
          </span>
        )}
        {/* Keyed on the note so a switch counts the new note at once
            instead of showing the last one through the debounce
            (beta.privacynotes.app #286). */}
        <WordCount
          key={selected.id}
          body={session.liveBody}
          selection={selectionCounts}
          sizeOf={(body) => storedNoteBytes({ ...selected, body })}
          onSplit={splitNote && view !== 'trash' && !isTemplate ? () => splitNote(selected) : undefined}
          onOverLimit={() => onOverSyncLimit(selected.id)}
        />
        {/* The view switches of this line, behind one "...": invisible
            characters (the formatted view only), page numbers, line
            numbers, the optional divider line, and pinning the bar. */}
        <StatusLineMenu
          invisibles={selectedEditorMode !== 'markdown' ? { on: invisibles, toggle: () => setInvisibles(!invisibles) } : undefined}
          pageNumbers={{
            on: showEditorPageNumbers,
            toggle: () => mutateSettings((prev) => ({
              ...prev,
              pageNumbers: toggleEditorPageNumbersSetting(readPageNumbers(prev.pageNumbers)),
            })),
          }}
          pin={footerScreen ? { on: footerPinned, toggle: () => setFooterPinnedPref(!footerPinned) } : undefined}
        />
      </div>
      {hasCenterPage && (
        <div className="shrink-0 flex items-center justify-center">
          {editorPageBadge}
        </div>
      )}
      <div className="shrink-0 flex items-center justify-end gap-3">
        {vimFooterDoor && (
          <VimFooterToggle
            checked={vimFooterDoor.on}
            pro={!vimFooterDoor.isPro}
            onClick={vimFooterDoor.onToggle}
          />
        )}
        {view !== 'trash' && !readOnlyText && (
          <button
            type="button"
            onClick={toggleEditorMode}
            aria-label={selectedEditorMode === 'markdown' ? t('editor.showFormatted') : t('editor:formatBar.items.markdownView')}
            className="shrink-0 h-4 select-none inline-flex items-center gap-1.5 text-small text-pn-muted hover:text-pn-soft transition group/mode"
          >
            {/* The same two glyphs the note options menu shows for this
                toggle, and the same state decides which: one control in
                two places must not be learned twice. Accent, like the
                invisible-characters glyph at the other end of this
                footer, and after its label rather than before it, so
                both glyphs sit on the footer's outer edges and the two
                blocks of text face each other. Below 34rem the text
                label hides so the status bar stays on one line on
                phones and narrow panes. */}
            <span className="hidden @[34rem]/status:inline whitespace-nowrap group-hover/mode:underline">
              {selectedEditorMode === 'markdown' ? t('editor.showFormatted') : t('editor:formatBar.items.markdownView')}
            </span>
            {selectedEditorMode === 'markdown'
              ? <TextAa weight="light" size={16} className="text-accent shrink-0" aria-hidden="true" />
              : <ArticleMedium weight="light" size={16} className="text-accent shrink-0" aria-hidden="true" />}
          </button>
        )}
        {pageNumbers.placement === 'right' && editorPageBadge}
      </div>
    </div>
  );
}
