import type { ComponentProps, ReactNode } from 'react';
import { Lock, LockOpen } from '../../icons';
import { SectionEyebrow, ROW_TITLE, SETTINGS_CARD as CARD, SETTINGS_CARD_GRID as CARD_GRID, SETTINGS_CARD_REST as CARD_REST, SettingsCardIcon as RowIcon } from '../../settingsUI';
import { ProMark } from '../../ui';

/** The app's own mark, for the rows that read or write our own format. */
export const PN_ICON = '/favicon.svg';

/** One source card: the mark beside the name, the file types under it. A
 *  click opens the source's panel (`SourcePanel`) under the card's row; a
 *  second click closes it. Spec: docs/internal/design/patterns/151-160.md (section 157) */
export function SourceTile({ icon, label, detail, open, panelId, disabled, onToggle, ...rest }: {
  icon: ReactNode;
  label: string;
  /** The line under the name: the file types. */
  detail: string;
  open: boolean;
  panelId: string;
  disabled?: boolean;
  onToggle: () => void;
  'data-setting'?: string;
}) {
  return (
    <button
      {...rest}
      type="button"
      disabled={disabled}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
      className={`${CARD} ${disabled ? 'border-divider opacity-40 cursor-not-allowed' : open ? 'border-accent bg-accent/5' : CARD_REST}`}
    >
      {icon}
      <span className="min-w-0 flex-1 flex flex-col">
        <span className="text-small font-medium leading-tight hyphens-auto break-words">{label}</span>
        <span className="truncate text-meta text-pn-muted mt-0.5">{detail}</span>
      </span>
    </button>
  );
}

/** One group of cards under its heading, the same on both tabs. */
export function SourceGroup({ icon, title, children }: { icon?: ComponentProps<typeof SectionEyebrow>['icon']; title: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <SectionEyebrow icon={icon} className="pt-1">{title}</SectionEyebrow>
      <div className={CARD_GRID}>{children}</div>
    </section>
  );
}

/** Expanded detail panel of the active source tile: full title, description,
 *  and primary actions across the full grid row (`grid-flow-dense` moves
 *  remaining tiles on that row above the panel). */
export function SourcePanel({ id, label, desc, children }: { id: string; label: string; desc: ReactNode; children: ReactNode }) {
  return (
    <div id={id} role="region" aria-label={label} className="col-span-full rounded-lg border border-divider bg-surface-2 px-3 py-2.5">
      <span className={`block ${ROW_TITLE}`}>{label}</span>
      <span className="block text-small text-pn-soft mt-0.5">{desc}</span>
      <div className="mt-2.5 flex flex-wrap items-start gap-2">{children}</div>
    </div>
  );
}

/** An export title's name and its file type: every title ends in the type
 *  in brackets ("HTML archive (.zip)"), which the settings search keeps and
 *  the card shows on its second line. A title without one keeps it whole. */
export function splitFileType(title: string): { name: string; type: string } {
  const m = /^(.*?)\s*[(\uff08](\.[a-z]+)[)\uff09]$/.exec(title);
  return m?.[1] && m[2] ? { name: m[1], type: m[2] } : { name: title, type: '' };
}

/** One Restore or Trackers row: mark, title, optional Pro lock, description.
 *  Shared by both tabs so a file type looks the same wherever it appears -
 *  the mark names the FORMAT (.zip, .html, .json), and our own two formats
 *  take the app icon. */
export function ActionRow({
  setting,
  title,
  description,
  locked,
  unlocked,
  pro,
  type,
  glyph,
  src,
  disabled,
  onClick,
}: {
  /** The settings search id of this row. */
  setting: string;
  title: string;
  description: string;
  locked?: boolean;
  /** A file anyone can read: the open lock, in red. `locked` is green. */
  unlocked?: boolean;
  /** A Pro action: the rocket after the title, as on every Pro door. */
  pro?: boolean;
  /** The file type, quiet after the title (Export's Full backup). */
  type?: string;
  glyph?: ReactNode;
  src?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      data-setting={setting}
      onClick={onClick}
      disabled={disabled}
      className={`w-full text-start rounded-lg border border-divider px-3 py-2.5 transition flex items-center gap-3 ${
        disabled ? 'opacity-40 cursor-not-allowed' : 'hover:border-accent hover:bg-accent/5 cursor-pointer'
      }`}
    >
      <RowIcon src={src} glyph={glyph} />
      <span className="min-w-0">
        <span className="block font-medium text-body flex items-center gap-1.5">
          {title}
          {type && <span className="font-normal text-small text-pn-muted">{type}</span>}
          {locked && (
            <Lock className="text-success shrink-0" />
          )}
          {unlocked && <LockOpen className="text-danger shrink-0" />}
          {pro && <ProMark />}
        </span>
        <span className="block text-small text-pn-soft mt-0.5">{description}</span>
      </span>
    </button>
  );
}
