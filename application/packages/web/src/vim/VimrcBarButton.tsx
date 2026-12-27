import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Gear } from '../icons';
import { readVimrc, subscribeVimPrefs } from './vimPrefs';
import { vimrcLineCount } from './VimToggleControls';

/**
 * Compact `vimrc` button seated at the trailing end of the live Vim mode bar.
 * Opens Settings > Hotkeys > Vim directly.
 */
export function VimrcBarButton({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation('editor');
  const stored = useSyncExternalStore(subscribeVimPrefs, readVimrc);
  const count = vimrcLineCount(stored);
  if (!onOpen) return null;
  return (
    <span className="order-last shrink-0 border-t border-divider pt-1.5 ps-3 inline-flex items-center">
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('vim.settings.configTitle')}
        className="select-none inline-flex items-center gap-1 font-mono text-small leading-none text-pn-muted hover:text-success transition group/vimrc"
      >
        <Gear size={13} aria-hidden="true" />
        <span className="group-hover/vimrc:underline">{t('vim.settings.vimrc')}</span>
        {count > 0 && <span className="opacity-70">· {count}</span>}
      </button>
    </span>
  );
}
