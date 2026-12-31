import type { ReactNode } from 'react';
import { VimrcBarButton } from '../vim/VimrcBarButton';
import type { SaveState } from './types';

export function statusLabel(state: SaveState, t: (k: string) => string): string {
  if (state.kind === 'dirty') return t('markdown.unsaved');
  if (state.kind === 'saving') return t('markdown.saving');
  if (state.kind === 'saved') return t('markdown.savedToDisk');
  if (state.kind === 'error') return state.message;
  if (state.kind === 'stale') return t('markdown.notSaved');
  return '';
}

/**
 * The bottom slots under the file pane's scrolling column: the vim editor's
 * mode bar (empty and no height without vim), the pinned footer row while
 * vim's bar shows, and the bottom format bar slot when the bar sits below.
 */
export function FilePaneBottomSlots({
  split,
  previewFirst,
  vimBar,
  onOpenVimSettings,
  setVimBarSlot,
  pinFooter,
  footer,
  barBelow,
  setBarSlot,
}: {
  split: boolean;
  previewFirst: boolean;
  vimBar: boolean;
  onOpenVimSettings?: () => void;
  setVimBarSlot: (el: HTMLDivElement | null) => void;
  pinFooter: boolean;
  footer: ReactNode;
  barBelow: boolean;
  setBarSlot: (el: HTMLDivElement | null) => void;
}) {
  return (
    <>
      <div className="shrink-0">
        <div
          className={`pn-content-col px-4 sm:px-6 ${split ? 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-6' : ''}`}
          data-split={split ? '' : undefined}
        >
          <div ref={setVimBarSlot} className={`min-w-0 flex items-stretch ${split && previewFirst ? 'col-start-2' : ''}`}>
            {vimBar && <VimrcBarButton onOpen={onOpenVimSettings} />}
          </div>
        </div>
      </div>
      {pinFooter && (
        <div className="shrink-0 pb-4">
          <div className="pn-content-col px-4 sm:px-6" data-split={split ? '' : undefined}>
            {footer}
          </div>
        </div>
      )}
      {barBelow && (
        <div className="shrink-0 border-t border-divider bg-surface-2">
          <div ref={setBarSlot} className="pn-content-col" data-split={split ? '' : undefined} />
        </div>
      )}
    </>
  );
}
