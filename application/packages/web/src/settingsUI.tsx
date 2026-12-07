import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ClockClockwise, Devices, Question, type Icon } from './icons';
import { observeTip, positionClasses, TIP_SKIN } from './HoverLabel';
import { TOUCH_CHIP, TOUCH_ROW, TOUCH_SEG } from './touchTarget';
import { ARMED_MS } from './ui/DeleteButton';

/**
 * Settings pane typography tokens - the single source of truth.
 * See docs/internal/design/ui-patterns.md section 36. Every pane rendered inside
 * SettingsShell uses these so section headers and helper text can never
 * drift back into per-pane styles.
 *
 * The ladder: accent = structure (eyebrows, functional icons), soft =
 * supporting prose (descriptions, helpers, hints), muted = metadata only
 * (timestamps, counts, price fine print, legal footers - inline
 * `text-pn-muted`, deliberately not a token here).
 *
 * - SETTINGS_EYEBROW: the one uppercase section-header style.
 * - SETTINGS_EYEBROW_DANGER: the red variant (e.g. the danger zone).
 * - SETTINGS_HELP: the one helper / description / footnote style.
 *
 * Use the SectionEyebrow component for plain section headers. For an
 * eyebrow that is not a plain <div> (a <span>, a centered field label,
 * a shared row label), keep the element and apply the constant.
 */
export const SETTINGS_EYEBROW =
  'text-meta font-semibold uppercase tracking-wide text-accent';
const SETTINGS_EYEBROW_DANGER =
  'text-meta font-semibold uppercase tracking-wide text-danger';
export const SETTINGS_HELP = 'text-help text-pn-soft';

/** A section heading's glyph: 13px, in the heading's own color. The heading
 *  takes `EYEBROW_ICON_ROW` so the glyph and the words sit on one line. */
export const EYEBROW_ICON_ROW = 'flex items-center gap-1.5';
export function EyebrowGlyph({ icon: Glyph }: { icon: Icon }) {
  return <Glyph className="shrink-0" aria-hidden="true" />;
}

/** A setting row's title with its glyph: an accent icon sized by the body
 *  role, larger than the words. Every row title in Settings carries one; the
 *  glyph a `Switch` wraps in a span takes the same size, so call sites need
 *  not size it. Spec: docs/contrib/design/type-scale.md */
export const ROW_TITLE = 'text-body font-medium flex items-center gap-1.5';
export function RowTitle({ icon: Glyph, children, hint }: { icon: Icon; children: ReactNode; hint?: ReactNode }) {
  return (
    <p className={ROW_TITLE}>
      <Glyph className="text-accent shrink-0" aria-hidden="true" />
      {children}
      {hint}
    </p>
  );
}

/** A setting kept on this device and never synced: a devices glyph beside the
 *  row title, its words in the tip, so the rows need not end on the same
 *  sentence. `phone` for a phone-only setting.
 *  Spec: docs/internal/design/patterns/201-210.md (section 209) */
export function DeviceOnlyTip({ phone = false }: { phone?: boolean }) {
  const { t } = useTranslation('settings');
  return <HelpTip end icon={Devices} text={t(phone ? 'appearance.phoneOnly' : 'appearance.deviceOnly')} />;
}

/** A setting row in a pane: label and helper on the left, the control on the
 *  right from lg up, stacked below lg. The Date pane uses it; the Design,
 *  Editor and Lists panes build the same row in AppearanceSheet.tsx. */
export const SETTINGS_ROW =
  'flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-5 lg:gap-y-2 py-3';
/** A segmented track and its two option states, as in Settings > Design. */
export const SETTINGS_TRACK = 'flex gap-1 rounded-md p-1 bg-track';
/** `fill` keeps the options sharing the track at every width; without it a
 *  wide pane lets them hug their labels. */
export const settingsSegClass = (on: boolean, fill = false) =>
  `inline-flex items-center justify-center flex-1 ${fill ? '' : 'lg:flex-none '}px-3 text-small py-1.5 ${TOUCH_SEG} rounded transition ${on ? 'bg-surface-2 shadow-sm text-pn font-semibold' : 'text-pn-soft hover:text-pn font-medium'}`;

/** A segmented control: the track and option states above, for a choice
 *  that sits in a chart header, modal or toolbar instead of a setting row.
 *  Options hug their labels by default; pass `fill` (or `className="w-full"`)
 *  to share the full width evenly across every option with no empty tail. */
export function SettingsSegmented<T extends string>({
  value,
  options,
  onChange,
  label,
  fill = false,
  compact = false,
  className = '',
}: {
  value: T;
  options: readonly { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  /** The group's accessible name. */
  label: string;
  /** Share the full track width evenly across all options. */
  fill?: boolean;
  /** Inline beside compact pills (e.g. list filter strip): 30px touch buttons inside a tighter track. */
  compact?: boolean;
  /** Layout-only classes (spacing, wrapping). */
  className?: string;
}) {
  const stretched = fill || /\bw-full\b/.test(className);
  return (
    <div
      role="group"
      aria-label={label}
      className={`${stretched ? 'flex w-full' : 'inline-flex flex-wrap'} gap-1 rounded-md ${compact ? 'p-0.5' : 'p-1'} bg-track ${className}`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`inline-flex items-center justify-center ${stretched ? 'min-w-0 flex-auto truncate text-center px-2' : compact ? 'px-2.5' : 'px-3'} text-small ${compact ? 'py-1 [@media(hover:none)]:min-h-[30px]' : `py-1.5 ${TOUCH_SEG}`} rounded transition ${o.value === value ? 'bg-surface-2 shadow-sm text-pn font-semibold' : 'text-pn-soft hover:text-pn font-medium'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Buttons in a settings pane. One height (`py-1.5`, 14px text) for all
 *  four; width is the caller's (add `w-full` for a full-width action).
 *  Upgrade is the upgrade window's own amber, so a door to it and the
 *  window read as one action. */
const BTN_BASE = `inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 ${TOUCH_ROW} text-body transition disabled:opacity-40 disabled:cursor-not-allowed`;
export const PRIMARY_BTN_SKIN = 'border border-accent/35 bg-accent/12 text-accent-strong hover:border-accent/60 hover:bg-surface-2';
const SUCCESS_BTN_SKIN = 'border border-success/35 bg-success/12 text-success hover:border-success/60 hover:bg-surface-2';
export const DANGER_BTN_SKIN = 'border border-danger/35 bg-danger/12 text-danger hover:border-danger/60 hover:bg-surface-2';
export const WARNING_BTN_SKIN = 'border border-warning/38 bg-warning/12 text-warning hover:border-warning/60 hover:bg-surface-2';
const UPGRADE_BTN_SKIN = 'border border-warning/38 bg-warning/12 text-warning dark:border-pro/38 dark:bg-pro/14 dark:text-pro hover:border-warning/60 dark:hover:border-pro/60 hover:bg-surface-2';
export const SETTINGS_BTN = `${BTN_BASE} border border-divider font-medium text-pn-soft hover:text-pn hover:bg-surface-1`;
export const SETTINGS_BTN_PRIMARY = `${BTN_BASE} ${PRIMARY_BTN_SKIN} font-semibold`;
export const SETTINGS_BTN_SUCCESS = `${BTN_BASE} ${SUCCESS_BTN_SKIN} font-semibold`;
export const SETTINGS_BTN_UPGRADE = `${BTN_BASE} ${UPGRADE_BTN_SKIN} font-semibold`;
export const SETTINGS_BTN_DANGER = `${BTN_BASE} ${DANGER_BTN_SKIN} font-semibold`;

/** A select or a short text field in a settings pane. */
export const SETTINGS_SELECT = `rounded-md bg-track border border-divider ps-2.5 pe-3.5 py-1.5 ${TOUCH_ROW} text-body text-pn focus:border-accent focus:outline-none`;

/** One number with its label, as the Statistics tabs show a summary: a card,
 *  the label above, the value below, an optional line under it. `bare` drops
 *  the card for a tile that is already one (a Home widget). */
export function StatTile({ label, value, sub, children, bare = false }: { label: ReactNode; value: ReactNode; sub?: ReactNode; children?: ReactNode; bare?: boolean }) {
  return (
    <div className={bare ? 'min-w-0' : 'flex min-w-0 flex-col justify-center rounded-lg border border-divider bg-surface-2 px-3 py-2.5'}>
      <div className="text-meta text-pn-muted truncate">{label}</div>
      <div className="text-display font-semibold tabular-nums mt-0.5 truncate">{value}</div>
      {children}
      {sub && <div className="text-small text-pn-soft mt-1">{sub}</div>}
    </div>
  );
}

/**
 * "Reset to defaults" at the foot of a pane. Armed, not immediate: the first
 * click turns it into a confirm for six seconds (`ARMED_MS`), because one stray click
 * would otherwise undo every choice on the pane at once.
 */
export function ResetDefaultsButton({ onReset, className = 'pt-4' }: { onReset: () => void; /** Layout-only classes; the default spaces it under a pane's last row. */ className?: string }) {
  const { t } = useTranslation('settings');
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function click() {
    if (timer.current) clearTimeout(timer.current);
    if (armed) {
      setArmed(false);
      onReset();
      return;
    }
    setArmed(true);
    timer.current = setTimeout(() => setArmed(false), ARMED_MS);
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={click}
        className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 ${TOUCH_ROW} text-body font-medium transition ${
          armed
            ? 'border-red-500/40 text-danger'
            : 'border-divider text-pn-soft hover:text-pn'
        }`}
      >
        <ClockClockwise aria-hidden="true" />
        {armed ? t('appearance.resetDefaultsConfirm') : t('appearance.resetDefaults')}
      </button>
    </div>
  );
}

const SETTINGS_TAB_STRIP = 'pn-tab-strip grid grid-flow-col auto-cols-[minmax(min-content,1fr)] border-b border-divider';
/** Must match `.pn-tab-strip[data-row] > .pn-tab` in index.css. */
const ROW_GAP = 6;
const ROW_PAD = 8;
/** Minimum horizontal breathing room (both sides) before a tab swaps to its short label. */
const COMPACT_PAD = 16;

/**
 * A tab label with a shorter fallback for narrow strips (phones, docked panels,
 * narrow modals). `SettingsTabStrip` measures the full text and sets
 * `data-compact` whenever a full label would crowd or wrap inside its column,
 * so CSS swaps `.pn-tab-full` for `.pn-tab-short` without relying on a viewport
 * breakpoint alone.
 */
export function SettingsTabLabel({ full, short }: { full: string; short: string }) {
  return (
    <>
      <span className="pn-tab-full">{full}</span>
      <span className="pn-tab-short">{short}</span>
    </>
  );
}

/**
 * Settings tabs that share the strip width. Callers own spacing, semantics and navigation;
 * each child is a button styled by settingsTabClass, with an icon and a
 * <span> label (optionally wrapping a `SettingsTabLabel` and/or a trailing badge icon).
 *
 * A tab stacks its icon over the label, and the strip puts them side by side
 * only when EVERY label fits on one line beside its icon. That depends on the
 * pane width, the tab count and the language, so it is measured rather than
 * set at a breakpoint: a viewport breakpoint switched a narrow pane to the
 * row layout and broke long labels mid-word. Below 640px the strip always
 * stacks (index.css).
 *
 * When any tab carries a `SettingsTabLabel` whose full text would crowd or wrap
 * inside its column, the strip sets `data-compact` so short labels take over.
 *
 * A label wraps only between words: a column grows to its longest word and
 * the others share what is left, so "Passwords" never splits into
 * "Password / s". Only when the longest words together are wider than the
 * strip does it set data-tight, and index.css lets a word break anywhere.
 */
export function SettingsTabStrip({ className = '', children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState(false);
  const [tight, setTight] = useState(false);
  const [compact, setCompact] = useState(false);

  // Re-check when the tab children change (e.g. a language switch), without
  // tearing down the ResizeObserver on our own layout-state updates.
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip || typeof ResizeObserver === 'undefined') return;
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    let cancelled = false;
    const longestWord = (text: string, extra: number) => {
      const parts = text.split(/\s+/);
      return Math.max(
        0,
        ...parts.map((w, i) => ctx.measureText(w).width + (i === parts.length - 1 ? extra : 0)),
      );
    };
    const check = () => {
      if (cancelled) return;
      // All three answers come from the strip's width and the text alone, never
      // from the current column widths, which each answer changes.
      const ss = getComputedStyle(strip);
      const tabs = Array.from(strip.children);
      const width = strip.clientWidth - parseFloat(ss.paddingLeft) - parseFloat(ss.paddingRight);
      const share = width / Math.max(tabs.length, 1);
      const measured = tabs.map((child) => {
        const tab = child.classList.contains('pn-tab') ? child : child.querySelector('.pn-tab') ?? child;
        const label = tab.querySelector(':scope > span');
        const icon = tab.querySelector(':scope > svg')?.getBoundingClientRect().width ?? 0;
        const ts = getComputedStyle(tab);
        const pad = parseFloat(ts.paddingLeft) + parseFloat(ts.paddingRight);
        if (!label) {
          return { icon, pad, fullW: 0, shortW: 0, fullLongest: 0, shortLongest: 0, hasLabel: false, hasShort: false };
        }
        const cs = getComputedStyle(label);
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const fullEl = label.querySelector('.pn-tab-full');
        const shortEl = label.querySelector('.pn-tab-short');
        const fullText = (fullEl ? fullEl.textContent : label.textContent) ?? '';
        const shortText = shortEl ? (shortEl.textContent ?? '') : fullText;
        // Include trailing inline icons inside the label span (e.g. beta Flask, Pro rocket).
        const labelSvgs = Array.from(label.querySelectorAll('svg'));
        const labelGap = labelSvgs.length ? (parseFloat(cs.columnGap) || parseFloat(cs.gap) || 4) : 0;
        const extra = labelSvgs.reduce((sum, s) => sum + s.getBoundingClientRect().width + labelGap, 0);
        return {
          icon,
          pad,
          fullW: ctx.measureText(fullText).width + extra,
          shortW: ctx.measureText(shortText).width + extra,
          fullLongest: longestWord(fullText, extra),
          shortLongest: longestWord(shortText, extra),
          hasLabel: true,
          hasShort: Boolean(shortEl),
        };
      });
      const useCompact = measured.some((m) => m.hasShort && m.fullW + Math.max(m.pad, COMPACT_PAD) > share);
      let words = 0;
      let fits = true;
      for (const m of measured) {
        if (!m.hasLabel) { words += m.icon + m.pad; continue; }
        const textW = useCompact ? m.shortW : m.fullW;
        const longest = useCompact ? m.shortLongest : m.fullLongest;
        words += Math.max(m.icon, longest) + m.pad;
        if (m.icon + ROW_GAP + textW + ROW_PAD * 2 > share) fits = false;
      }
      setCompact(useCompact);
      setRow(fits);
      setTight(words > width);
    };
    check();
    void document.fonts?.ready.then(check);
    const observer = new ResizeObserver(check);
    observer.observe(strip);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [children]);

  return (
    <div
      ref={ref}
      {...rest}
      data-row={row || undefined}
      data-tight={tight || undefined}
      data-compact={compact || undefined}
      className={`${SETTINGS_TAB_STRIP} ${className}`}
    >
      {children}
    </div>
  );
}

export function settingsTabClass(active: boolean) {
  return `pn-tab inline-flex flex-col items-center justify-center gap-1 min-w-0 px-1 max-[360px]:px-0 py-2 ${TOUCH_ROW} -mb-px text-body max-sm:text-small max-[360px]:text-meta leading-tight font-medium border-b-2 transition [&>span]:min-w-0 [&>svg]:shrink-0 [&>svg]:text-accent ${active ? 'border-accent text-pn' : 'border-transparent text-pn-soft hover:text-pn'}`;
}

/** The 32px plate a settings card or row draws its mark on: a vendor logo
 *  (`src`, from public/help/icons) or a glyph. `glyph` wins over `src`, so an
 *  id must never carry both. `invertDark` flips monochrome black SVGs in dark
 *  themes so they stay readable on dark tiles.
 *  Spec: docs/internal/design/ui-patterns.md (section 71) */
export function SettingsCardIcon({ src, glyph, invertDark = false }: { src?: string; glyph?: ReactNode; invertDark?: boolean }) {
  if (!glyph && !src) return null;
  return (
    <span className="shrink-0 w-8 h-8 rounded-md bg-track flex items-center justify-center overflow-hidden text-pn-soft">
      {glyph ?? (
        <img
          src={src}
          alt=""
          width={20}
          height={20}
          className={invertDark ? 'w-5 h-5 object-contain dark:invert' : 'w-5 h-5 object-contain'}
          loading="lazy"
        />
      )}
    </span>
  );
}

/** The settings card look (Import, Export, Settings > Extension): a grid that
 *  fits as many 9.5rem columns as there is room for (two on a phone), and a
 *  framed card with the mark beside the name and one line under it.
 *  `SETTINGS_CARD_ON` marks the open or current card.
 *  Spec: docs/internal/design/patterns/151-160.md (section 157) */
export const SETTINGS_CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] grid-flow-dense gap-1.5';
export const SETTINGS_CARD = 'min-w-0 rounded-lg border px-2 py-2 flex items-center gap-2.5 text-start transition';
export const SETTINGS_CARD_REST = 'border-divider hover:border-accent hover:bg-accent/5 cursor-pointer';
export const SETTINGS_CARD_ON = 'border-accent bg-accent/5';

/** A framed group of rows with a line between them (the import check step,
 *  Settings > Extension). */
export const SETTINGS_GROUP = 'rounded-lg border border-divider divide-y divide-divider';

/** Standard uppercase section header for a settings pane. */
export function SectionEyebrow({
  children,
  className,
  danger = false,
  setting,
  icon,
}: {
  children: ReactNode;
  /** A glyph before the words; every section heading in Settings takes one. */
  icon?: Icon;
  /** Layout-only classes (spacing), e.g. "mb-2". */
  className?: string;
  danger?: boolean;
  /** The settings search id of the section this header names. */
  setting?: string;
}) {
  const base = `${danger ? SETTINGS_EYEBROW_DANGER : SETTINGS_EYEBROW}${icon ? ` ${EYEBROW_ICON_ROW}` : ''}`;
  return (
    <div data-setting={setting} className={className ? `${base} ${className}` : base}>
      {icon && <EyebrowGlyph icon={icon} />}
      {children}
    </div>
  );
}

/**
 * Accent bar that prefixes a floating headline. Always paired with
 * HeadlineRule in the same `flex items-center gap-2.5` row:
 * bar, title, rule.
 */
export function AccentBar() {
  return <span className="w-[3px] h-4 rounded-full bg-accent-fill shrink-0" aria-hidden="true" />;
}

/**
 * Hairline that extends a floating headline to the row's end. Place it
 * after the title inside a `flex items-center gap-2.5` row, with an
 * AccentBar before the title. Only for headlines with no bordered bar
 * of their own - inside a `border-b` header bar it would read as a
 * doubled line.
 */
export function HeadlineRule() {
  return <div className="h-px flex-1 bg-divider" aria-hidden="true" />;
}

/** A chip in Settings (a tracker, a factor, a custom tracker's type, a
 *  medication's form): on takes the accent tint every selected option in
 *  Settings takes, not the logged green of the journal pills. Off carries a
 *  divider border on surface-2 so it stays crisp on both surface-2 panes and
 *  surface-1 cards across every theme (including Cream and OLED). */
export function settingsChipClass(on: boolean): string {
  return `inline-flex items-center h-7 ${TOUCH_CHIP} px-2.5 rounded-md border text-small font-medium transition-colors ${
    on
      ? 'border-accent/40 bg-accent/12 text-accent-strong'
      : 'border-divider bg-surface-2 text-pn-soft hover:border-pn-muted/40 hover:bg-surface-1 hover:text-pn'
  }`;
}

/**
 * A chip that turns one thing on or off (`aria-pressed`), in `settingsChipClass`.
 * `color` tints the icon. `check={false}` leaves the tick out where a row of
 * chips must not move when one is pressed (the list menu); the tint and the
 * outline then tell on from off.
 */
export function ToggleChip({ on, label, color, icon, check = true, onToggle }: {
  on: boolean;
  label: string;
  color?: string;
  icon?: ReactNode;
  check?: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" aria-pressed={on} onClick={onToggle} className={`${settingsChipClass(on)} gap-1.5`}>
      {check && on && <Check aria-hidden="true" />}
      {icon && <span aria-hidden="true" className="inline-flex shrink-0" style={color ? { color } : undefined}>{icon}</span>}
      {label}
    </button>
  );
}

/**
 * A "?" beside a label that shows a short explanation in a tooltip: on hover
 * with a pointer, and on a tap or click anywhere, which also works on a touch
 * screen with no hover. The next tap outside closes it; a blur cannot, because
 * a tapped button takes no focus on iOS. The button's name is the explanation
 * itself, so a screen reader reads it without opening anything. `icon`
 * swaps the "?" for a glyph that says what kind of note it is, as the
 * devices icon of a device-only setting does (`DeviceOnlyTip`).
 */
export function HelpTip({ text, icon: Glyph = Question, end = false }: {
  text: string;
  icon?: Icon;
  /** Opens after the glyph instead of under it. Shown only while open, so a
   *  hidden tip has no box to widen a narrow window; with no room beside the
   *  glyph it drops below it (`fitTip`). */
  end?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);
  return (
    <span ref={ref} className="group/help relative inline-flex">
      <button
        type="button"
        aria-label={text}
        aria-expanded={open}
        // Inside the switch's label: the click must not toggle the switch.
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        // A 16px glyph with a 40px touch target, through an invisible ring.
        // 1px down: the lowercase of the label centers below its line box,
        // and a glyph centered on the box reads high beside it.
        className="relative translate-y-px inline-flex items-center justify-center w-4 h-4 rounded-full text-pn-muted hover:text-accent transition before:absolute before:-inset-3 before:content-['']"
      >
        <Glyph aria-hidden="true" />
      </button>
      {end ? (
        <span
          aria-hidden="true"
          ref={observeTip}
          className={`pn-tip pointer-events-none absolute ${positionClasses.end} z-20 w-max max-w-[160px] ${TIP_SKIN} font-normal normal-case tracking-normal ${
            open ? 'block' : 'hidden [@media(hover:hover)]:group-hover/help:block'
          }`}
        >
          {text}
        </span>
      ) : (
        <span
          aria-hidden="true"
          // rtl-ok: centered under the button, the same in both directions
          className={`pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-1.5 z-20 w-max max-w-[160px] ${TIP_SKIN} font-normal normal-case tracking-normal ${
            open ? 'opacity-100' : 'opacity-0 [@media(hover:hover)]:group-hover/help:opacity-100'
          }`}
        >
          {text}
        </span>
      )}
    </span>
  );
}
