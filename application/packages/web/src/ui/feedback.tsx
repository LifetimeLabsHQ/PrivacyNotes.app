import type { AnchorHTMLAttributes, ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle, CircleNotch, Info, Warning, WarningCircle, type Icon } from '../icons';
import { SETTINGS_BTN } from '../settingsUI';
import { ACTIONS, type ActionName } from './actions';
import { Button } from './Button';
import { IconTile } from './misc';

type FeedbackActionProps =
  | { action: ActionName; icon?: never }
  | { action?: never; icon: ReactNode };

type FeedbackLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> &
  FeedbackActionProps & {
    href: string;
    iconEnd?: boolean;
    children?: ReactNode;
  };

type FeedbackButtonProps =
  | (ComponentProps<typeof Button> & { href?: never })
  | FeedbackLinkProps;

/**
 * @catalog FeedbackButton
 * use: recovery, navigation and dismissal actions inside Callout or Banner. A neutral surface and theme-text border keep the same outline visible on every feedback tone. Pass the canonical Button action or icon.
 * never: separate Retry and banner-action border styles; a primary fill for routine feedback recovery.
 */
export function FeedbackButton(props: FeedbackButtonProps) {
  const { t } = useTranslation('common');
  const skin = `!border-pn/25 bg-surface-1 hover:!border-pn/50${props.className ? ` ${props.className}` : ''}`;
  if (props.href !== undefined) {
    const { action, icon, iconEnd = false, className: _c, children, ...rest } = props;
    const spec = action ? ACTIONS[action] : null;
    const Glyph = spec?.icon;
    const after = action === 'next' || iconEnd;
    return (
      <a {...rest} className={`${SETTINGS_BTN} ${skin}`}>
        {!after && (Glyph ? <Glyph aria-hidden="true" className="shrink-0" /> : icon)}
        {children ?? (spec?.label ? t(`actions.${spec.label}`) : null)}
        {after && (Glyph ? <Glyph aria-hidden="true" className="shrink-0" /> : icon)}
      </a>
    );
  }
  const { href: _h, ...btnProps } = props;
  return <Button {...btnProps} variant="secondary" className={skin} />;
}

export type Tone = 'info' | 'warning' | 'danger' | 'success';

const BOX: Record<Tone, string> = {
  info: 'border-accent/30 bg-accent/10',
  warning: 'border-warning/40 bg-warning/10',
  danger: 'border-danger/40 bg-danger/10',
  success: 'border-success/30 bg-success/10',
};
const INK: Record<Tone, string> = { info: 'text-accent', warning: 'text-warning', danger: 'text-danger', success: 'text-success' };
const GLYPH = { info: Info, warning: Warning, danger: WarningCircle, success: CheckCircle };

/**
 * @catalog Callout
 * use: persistent feedback inside a pane, window or form: info for a fact, warning for a risk requiring attention, danger for a failed action with a recovery instruction, success for a confirmed result. Each tone owns its Phosphor icon. Danger announces an alert. Optional title and action (a Button with the matching action icon). Keep form errors beside the actions until corrected; never auto-dismiss them. `look="card"` is the browser extension's look: a raised card, the tone's icon in a small IconTile, no tint; the app keeps the tinted box.
 * never: an amber, red or green box of your own; a red border-red-300 bg-red-50 box; a warning as a grey helper line; `look="card"` in the app.
 */
export function Callout({ tone = 'info', title, action, look = 'tint', className = '', children }: {
  tone?: Tone;
  title?: ReactNode;
  action?: ReactNode;
  /** `card`: the extension's raised card (pattern 177). The app uses the default tint. */
  look?: 'tint' | 'card';
  className?: string;
  children?: ReactNode;
}) {
  const Glyph = GLYPH[tone];
  if (look === 'card') {
    // The text starts at the tile's middle line; an action lines up under it.
    return (
      <div role={tone === 'danger' ? 'alert' : undefined} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-divider bg-surface-2 px-3 py-2.5 text-small leading-relaxed text-pn-soft shadow-sm dark:bg-pn/[0.04]${className ? ` ${className}` : ''}`}>
        <div className="flex min-w-0 flex-[1_1_12rem] items-start gap-3">
          <IconTile tone={tone} size="sm"><Glyph aria-hidden="true" /></IconTile>
          <div className="min-w-0 flex-1 pt-1">
            {title && <p className="font-semibold text-pn">{title}</p>}
            {children}
          </div>
        </div>
        {action && <div className="ms-10 flex max-w-full flex-wrap items-center gap-2">{action}</div>}
      </div>
    );
  }
  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={`flex flex-wrap items-center gap-2 rounded-md border ps-9 pe-3 py-2 text-small leading-relaxed text-pn ${BOX[tone]}${className ? ` ${className}` : ''}`}>
      {/* Hang the icon in the start padding so a wrapped action lines up
          with the text without adding another indent to the 20rem wrap threshold. */}
      <div className="-ms-6 flex min-w-0 flex-[1_1_20rem] items-start gap-2">
        <Glyph className={`mt-0.5 shrink-0 ${INK[tone]}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          {title && <p className="font-semibold">{title}</p>}
          {children}
        </div>
      </div>
      {action && <div className="flex max-w-full flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/**
 * @catalog Banner
 * use: a strip across the top of a pane for a state of the whole app or account (storage full, sync paused, a pending Pro activation, a move): the tone's icon, one sentence, an optional `action` (a `Button`) and an optional dismiss (`onDismiss`).
 * never: a strip of your own with an underlined text link; a banner inside a window (use Callout).
 */
export function Banner({ tone = 'warning', icon, action, onDismiss, dismissLabel, compactMobile = false, children }: {
  tone?: Tone;
  icon?: Icon;
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  /** Keep icon, short message and actions on one row on phones, hiding the
   *  dismiss word behind its icon so the bar stays compact. */
  compactMobile?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  const Glyph = icon ?? GLYPH[tone];
  const dismissText = dismissLabel ?? t('updateToast.dismiss');
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`shrink-0 select-none flex items-center border-b py-2 text-compact text-pn ${
        compactMobile ? 'flex-nowrap sm:flex-wrap gap-2 sm:gap-3 px-3 sm:px-4' : 'flex-wrap gap-3 px-4'
      } ${BOX[tone]}`}
    >
      {/* As in Callout: on a phone the buttons wrap below the message and
          line up with its text (except compactMobile banners, which carry a
          short mobile label and stay on one row). */}
      <div className={`flex min-w-0 ${
        compactMobile ? 'flex-1 sm:flex-[1_1_20rem] items-center sm:items-start gap-2 sm:gap-3' : 'flex-[1_1_20rem] items-start gap-3'
      }`}>
        <Glyph className={`${compactMobile ? 'sm:mt-0.5' : 'mt-0.5'} shrink-0 ${INK[tone]}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {(action || onDismiss) && <div className={
        compactMobile
          ? 'ms-auto flex shrink-0 items-stretch gap-1.5 sm:gap-2'
          : 'ms-7 flex max-w-full flex-wrap items-center gap-2 sm:ms-auto'
      }>
        {onDismiss && (
          compactMobile
            ? <FeedbackButton action="cancel" onClick={onDismiss} aria-label={dismissText} className="max-sm:!px-2"><span className="hidden sm:inline">{dismissText}</span></FeedbackButton>
            : <FeedbackButton action="cancel" onClick={onDismiss}>{dismissText}</FeedbackButton>
        )}
        {action}
      </div>}
    </div>
  );
}

/**
 * @catalog Snackbar
 * use: a short message after an action, at the bottom centre, in the accent: "Moved to Work", with an optional action ("Undo"). The caller shows it and hides it after a few seconds.
 * never: a pill of your own; a toast card for a one-line message (UpdateToast is for an update or a reminder).
 */
export function Snackbar({
  tone = 'info',
  icon,
  actionLabel,
  onAction,
  children,
}: {
  tone?: 'info' | 'danger';
  icon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`fixed start-1/2 -translate-x-1/2 rtl:translate-x-1/2 bottom-[calc(var(--pn-safe-bottom,0px)+4rem)] [@media(min-width:768px)_and_(min-height:501px)]:bottom-[3.25rem] z-50 flex w-max max-w-[min(32rem,calc(100vw-2rem))] items-center gap-3 rounded-2xl ${tone === 'danger' ? 'bg-danger' : 'bg-accent-fill'} py-2 ps-4 text-body font-medium text-white shadow-lg ${actionLabel ? 'pe-2' : 'pe-4'}`}
    >
      {icon && <span className="shrink-0 flex items-center" aria-hidden="true">{icon}</span>}
      <span className="min-w-0 flex-1 leading-snug">{children}</span>
      {actionLabel && (
        <button type="button" onClick={onAction} className="shrink-0 rounded-full bg-black/15 px-3 py-1 hover:bg-black/25 transition">
          {actionLabel}
        </button>
      )}
    </div>
  );
}

const BADGE: Record<Tone | 'neutral', string> = {
  neutral: 'bg-track text-pn-muted',
  info: 'bg-accent/10 text-accent-strong',
  warning: 'bg-warning/10 text-warning-strong',
  danger: 'bg-danger/10 text-danger-strong',
  success: 'bg-success/10 text-success-strong',
};

const BADGE_SOLID: Record<Tone | 'neutral', string> = {
  neutral: 'bg-pn-muted text-surface-0',
  info: 'bg-accent-fill text-white',
  warning: 'bg-warning text-white dark:text-surface-0',
  danger: 'bg-danger text-white',
  success: 'bg-success text-white',
};

/**
 * @catalog Badge
 * use: a short status or count beside a name: "Default", "Stronger", "Not backed up", "3". Round ends, a tone; `size="md"` and `solid` give a high-contrast standalone promo chip that does not fade into warm surfaces. For Pro use ProMark.
 * never: a pill of your own in 9, 10 or 12px; an uppercase badge; a grey "Pro" badge.
 */
export function Badge({
  tone = 'neutral',
  size = 'sm',
  solid = false,
  icon,
  children,
}: {
  tone?: Tone | 'neutral';
  size?: 'sm' | 'md';
  solid?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const sizing =
    size === 'md'
      ? 'px-3 py-1 text-small font-semibold leading-snug'
      : 'px-2 py-0.5 text-meta font-medium leading-tight';
  const skin = solid ? BADGE_SOLID[tone] : BADGE[tone];
  return (
    <span className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-full ${sizing} ${skin}`}>
      {icon}
      {children}
    </span>
  );
}

/**
 * @catalog Spinner
 * use: something is running and its length is unknown: a 16px accent circle that turns (`size` for a bigger one in an empty pane). Give it a `label` for screen readers when no text says what runs.
 * never: a spinning ArrowsClockwise or a pulse of your own.
 */
export function Spinner({ size = 16, label, className = '' }: { size?: number; label?: string; className?: string }) {
  return <CircleNotch size={size} className={`shrink-0 animate-spin text-accent ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

/**
 * @catalog ProgressBar
 * use: how far a known job has come: a 6px accent fill on the track, `value` from 0 to 1; no `value` draws the running state. `tone` follows the result (info, success, warning or danger); it is not a substitute for a visible status. `label` names it for screen readers.
 * never: a fill bar of your own in another height or track color.
 */
export function ProgressBar({ value, label, tone = 'info' }: { value?: number; label: string; tone?: Tone }) {
  const fill = { info: 'bg-accent-fill', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' }[tone];
  const pct = value === undefined ? undefined : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 w-full overflow-hidden rounded-full bg-track">
      <div className={`h-full rounded-full ${fill} transition-[width] duration-300 ${pct === undefined ? 'w-1/3 animate-pulse' : ''}`} style={pct === undefined ? undefined : { width: `${pct}%` }} />
    </div>
  );
}

/**
 * @catalog StatusLine
 * use: one line that says what a running step does or how it ended: "Downloading pictures, 1 of 2", "Saved". `busy` adds the Spinner; `tone="danger"` for a failure. It is announced to screen readers.
 * never: a status sentence in the helper style with no role; a busy label of your own.
 */
export function StatusLine({ busy = false, tone, children }: { busy?: boolean; tone?: 'danger' | 'success'; children: ReactNode }) {
  return (
    <p role="status" className={`flex items-center gap-2 text-small ${tone === 'danger' ? 'text-danger' : tone === 'success' ? 'text-success' : 'text-pn-muted'}`}>
      {busy && <Spinner size={14} />}
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * @catalog EmptyState
 * use: a list, a pane or a picker with nothing in it: a 32px duotone glyph in a 64px round tile, a title, one line that says what goes here, and the actions (`Button`s: the primary, then Import). `compact` is one muted line, for a short list inside a pane; `flush` drops its outer padding inside an already-padded card.
 * never: a grey line of your own; a 64px circle of your own.
 */
export function EmptyState({ icon, title, children, actions, compact = false, flush = false }: {
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  flush?: boolean;
}) {
  if (compact) return <p className={`${flush ? '' : 'px-4 py-6 '}text-center text-compact text-pn-muted`}>{children ?? title}</p>;
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-track text-accent [&>svg]:h-8 [&>svg]:w-8">{icon}</div>}
      {title && <p className="text-title font-semibold text-pn">{title}</p>}
      {children && <p className="mt-1 max-w-xs text-body text-pn-muted">{children}</p>}
      {actions && <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}
