import { useTranslation } from 'react-i18next';
import { HoverLabel } from '../HoverLabel';
import { ToggleTrack } from '../OptionsMenu';
import { IconUpgrade } from '../proMark';
import { TOUCH_ROW } from '../touchTarget';
import { SETTINGS_CARD, SETTINGS_CARD_REST } from '../ui';

/** Count non-blank lines in a vimrc string for compact status badges. */
export function vimrcLineCount(text: string): number {
  if (!text.trim()) return 0;
  return text.split('\n').filter((line) => line.trim().length > 0).length;
}

/**
 * Iconic Vim diamond emblem styled purely with theme tokens (`fill-success` /
 * `fill-current` / `fill-white`) so it adapts to every built-in and custom palette.
 */
export function VimDiamond({
  size = 16,
  muted = false,
  soft = false,
  hoverColor = false,
  className = '',
}: {
  size?: number | string;
  muted?: boolean;
  soft?: boolean;
  hoverColor?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={`shrink-0 transition-colors ${
        muted ? `text-pn-muted${hoverColor ? ' group-hover/vim:!text-success' : ''}` : '!text-success'
      }${className ? ` ${className}` : ''}`}
    >
      <polygon
        points="12,1.5 22.5,12 12,22.5 1.5,12"
        fill="currentColor"
        className={
          muted
            ? (hoverColor ? 'opacity-30 group-hover/vim:opacity-100 transition-opacity' : 'opacity-30')
            : soft ? 'opacity-80' : 'opacity-100'
        }
      />
      <polygon
        points="12,3.2 20.8,12 12,20.8 3.2,12"
        fill="none"
        stroke="currentColor"
        strokeOpacity={muted ? 0.55 : 0.35}
        strokeWidth="1.2"
      />
      <path
        d="M6.4 7.5h4.3v1.6H9.6v6.2l5.7-6.2h-1.1V7.5h4.2v1.6h-1.1l-7.2 7.8H7.5V9.1H6.4z"
        className={muted ? `fill-current${hoverColor ? ' group-hover/vim:fill-white' : ''}` : 'fill-white'}
      />
    </svg>
  );
}

/**
 * The Vim switch in the note options menu, drawn as a keycap: a card of the app
 * at rest, in the theme's success colour while Vim keys are on.
 */
export function VimKeycapPill({
  checked,
  pro,
  onClick,
}: {
  checked: boolean;
  pro?: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <button
      type="button"
      aria-pressed={checked}
      aria-label={checked ? t('vim.door.toggleOff') : t('vim.door.toggleOn')}
      onClick={onClick}
      className={`${SETTINGS_CARD} ${checked ? 'border-success bg-success/10 ring-1 ring-success/20' : `${SETTINGS_CARD_REST} bg-track/55`} flex-auto min-w-fit !justify-between !gap-2 !px-2.5 !py-1.5 ${TOUCH_ROW} outline-none`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <VimDiamond soft={!checked} />
        <span className="whitespace-nowrap font-mono text-small font-semibold text-pn">
          {t('vim.door.label')}
        </span>
        {checked && (
          <span className="rounded bg-success/15 px-1.5 py-0.5 font-mono text-meta font-bold leading-none text-success">
            {t('vim.door.on')}
          </span>
        )}
        {pro && (
          <span className="shrink-0 inline-flex items-center">
            <IconUpgrade size={12} />
          </span>
        )}
      </span>
      <ToggleTrack checked={checked} tone="success" />
    </button>
  );
}

/**
 * Quiet Vim toggle in the Markdown view footer beside "Show formatted".
 * Hidden in the formatted view, on phones/touch-only devices, and on
 * protected or read-only notes.
 */
export function VimFooterToggle({
  checked,
  pro,
  onClick,
}: {
  checked: boolean;
  pro?: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation('editor');
  const label = checked ? t('vim.door.toggleOff') : t('vim.door.toggleOn');
  return (
    <HoverLabel label={label} pro={pro} position="above-end" className="flex">
      <button
        type="button"
        aria-pressed={checked}
        aria-label={label}
        onClick={onClick}
        className={`shrink-0 h-4 select-none inline-flex items-center gap-1.5 text-small transition group/vim hover:text-success ${
          checked ? 'text-success font-medium' : 'text-pn-muted'
        }`}
      >
        <VimDiamond muted={!checked} hoverColor />
        <span className="hidden @[24rem]/status:inline font-mono whitespace-nowrap group-hover/vim:underline">
          {t('vim.door.label')}
        </span>
      </button>
    </HoverLabel>
  );
}
