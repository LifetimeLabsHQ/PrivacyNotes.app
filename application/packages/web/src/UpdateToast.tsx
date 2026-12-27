import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, ArrowClockwise } from './icons';
import { Button, CloseButton } from './ui/Button';
import { ProgressBar, Spinner, type Tone } from './ui/feedback';

const BORDER_TONE: Record<Tone, string> = {
  info: 'border-s-accent border-e-accent',
  warning: 'border-s-warning border-e-warning',
  danger: 'border-s-danger border-e-danger',
  success: 'border-s-success border-e-success',
};

const TILE_TONE: Record<Tone, string> = {
  info: 'bg-accent/10 text-accent',
  warning: 'bg-warning/10 text-warning',
  danger: 'bg-danger/10 text-danger',
  success: 'bg-success/10 text-success',
};

/**
 * Shared corner toast - single source of truth for the web refresh prompt
 * (VersionUpdateToast), the desktop restart prompt (DesktopUpdater), calendar
 * reminders, and minimized file uploads (UploadProgressModal). Purely
 * presentational; the caller supplies the action label/handler and optional
 * progress bar.
 *
 * `required` is the manual-install channels' severity flag (direct APK, Linux
 * .deb): the caller passes it when the running build is below the release
 * floor, which swaps the title and tints the toast warning. It only changes
 * how the toast LOOKS - whether a dismiss button exists is decided by the
 * caller passing onDismiss or not. A missing or unreachable policy must fail open to optional.
 */
export function UpdateToast({
  version,
  actionLabel,
  onAction,
  onChangelog,
  onDismiss,
  required = false,
  tone,
  progress,
  sizeBytes,
  title,
  icon,
  meta,
  secondary,
  busy = false,
  layer = 'z-[95]',
}: {
  /** Omitted by the store builds (Play/iOS), which only know the floor, not
   *  what the store will install - the meta line then collapses away. */
  version?: string;
  actionLabel: string;
  onAction: () => void;
  onChangelog?: () => void;
  onDismiss?: () => void;
  required?: boolean;
  /** Semantic border/tile/bar tone; defaults to 'warning' when `required`, else 'info'. */
  tone?: Tone;
  /** Optional progress bar under `meta`: 0..1 for known progress, null for indeterminate. */
  progress?: number | null;
  sizeBytes?: number;
  /** The calendar reminder / upload variant: its own title, glyph and meta line,
   *  and an optional secondary action beside the primary button. */
  title?: string;
  icon?: ReactNode;
  meta?: string;
  secondary?: { label: string; onAction: () => void };
  /** Disables the action button while an update restart is flushing editors. */
  busy?: boolean;
  /** Stacking layer: updates and reminders default above LockScreen (`z-[95]`);
   *  background upload status passes `z-40` so it never covers open sheets or modals. */
  layer?: 'z-40' | 'z-[95]';
}) {
  const { t } = useTranslation('common');
  const resolvedTone: Tone = tone ?? (required ? 'warning' : 'info');
  const resolvedTitle = title ?? t(required ? 'updateToast.required' : 'updateToast.available');
  // Decimal MB, matching how every store and download page quotes an APK size.
  const size = sizeBytes ? `${Math.round(sizeBytes / 1_000_000)} MB` : null;
  const hasMeta = !!(version || size || onChangelog || meta);
  const hasProgress = progress !== undefined;
  const desktopWidth = secondary
    ? 'sm:w-[30rem] sm:max-w-[calc(100vw-2rem)]'
    : hasProgress
      ? 'sm:w-[27rem] sm:max-w-[calc(100vw-2rem)]'
      : 'sm:max-w-sm';
  return (
    <div
      role="status"
      aria-live="polite"
      // A second button or progress metadata needs wider room on desktop so
      // title and speed/size never crush; on phones start-4/end-4 fills cleanly.
      // Above LockScreen (z-[90]) and modals (<= z-[80]) by default; callers
      // like minimized uploads pass z-40 to stay under open sheets and modals.
      className={`fixed ${layer} start-4 end-4 sm:start-auto sm:end-4 ${desktopWidth} pn-toast-in`}
      // Account for the iPhone home-indicator stripe (and any other bottom
      // safe-area inset). On platforms without a safe area env() returns 0,
      // so this collapses to a plain 1rem.
      style={{ bottom: 'calc(var(--pn-safe-bottom) + 1rem)' }}
    >
      <div
        // Two buttons leave a phone toast no room for its text: below sm the
        // buttons take their own line below the text and the close X.
        className={`flex items-center gap-3 ${secondary ? 'flex-wrap sm:flex-nowrap' : ''} rounded-lg border border-divider border-s-[3px] border-e-[3px] bg-surface-2 px-3 py-2.5 shadow-2xl ${BORDER_TONE[resolvedTone]}`}
      >
        <div
          className={`shrink-0 flex items-center justify-center w-9 h-9 rounded-lg ${TILE_TONE[resolvedTone]}`}
        >
          {icon ?? (
            <ArrowUp
              className={`w-4 h-4 ${resolvedTone === 'warning' ? 'text-warning' : 'text-accent'}`}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="flex-1 min-w-0 leading-tight">
          <div className={`text-body font-medium text-pn${hasProgress ? ' truncate tabular-nums' : ''}`}>
            {resolvedTitle}
          </div>
          {hasMeta && (
            <div className={`text-small text-pn-muted mt-0.5${hasProgress ? ' sm:truncate tabular-nums' : ''}`}>
              {meta}
              {version && `v${version}`}
              {size && (version ? ` · ${size}` : size)}
              {onChangelog && (
                <>
                  {(version || size) && ' · '}
                  <button
                    type="button"
                    onClick={onChangelog}
                    className="text-accent hover:underline"
                  >
                    {t('updateToast.changelog')}
                  </button>
                </>
              )}
            </div>
          )}
          {hasProgress && (
            <div className="mt-1.5">
              <ProgressBar
                label={resolvedTitle}
                value={progress === null ? undefined : progress}
                tone={resolvedTone}
              />
            </div>
          )}
        </div>
        <div className={`flex flex-wrap shrink-0 items-center gap-2 ${secondary ? 'order-last basis-full justify-end sm:order-none sm:basis-auto' : ''}`}>
        {secondary && (
          <Button variant="secondary" icon={null} onClick={secondary.onAction} className="shrink-0">
            {secondary.label}
          </Button>
        )}
        <Button
          variant="primary"
          icon={!icon ? (busy ? <Spinner size={14} className="text-current" /> : <ArrowClockwise aria-hidden="true" />) : null}
          onClick={onAction}
          disabled={busy}
          className="shrink-0"
        >
          {actionLabel}
        </Button>
        </div>
        {onDismiss && <CloseButton onClick={onDismiss} label={t('updateToast.dismiss')} className="-me-1" />}
      </div>
    </div>
  );
}
