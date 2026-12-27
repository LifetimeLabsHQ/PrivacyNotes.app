import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Kbd } from './misc';
import { useTranslation } from 'react-i18next';
import { HoverLabel, ProTip } from '../HoverLabel';
import { X } from '../icons';
import { ACTIONS, type ActionName } from './actions';
import { IconUpgrade, ProGlyph } from '../proMark';
import { SETTINGS_BTN, SETTINGS_BTN_DANGER, SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SUCCESS, SETTINGS_BTN_UPGRADE } from '../settingsUI';
import { TOUCH_ACTIVE_SQ, TOUCH_TARGET } from '../touchTarget';

type Variant = 'secondary' | 'primary' | 'success' | 'danger' | 'successSoft' | 'upgrade';

// Settings callouts also use Button; read their tokens after modules initialize.
function buttonLook(variant: Variant): string {
  switch (variant) {
    case 'secondary': return SETTINGS_BTN;
    case 'primary': return SETTINGS_BTN_PRIMARY;
    case 'success': return SETTINGS_BTN_SUCCESS;
    case 'danger': return SETTINGS_BTN_DANGER;
    case 'successSoft': return `${SETTINGS_BTN} !border-success/30 bg-success/10 hover:!bg-success/10 [&_svg]:text-success`;
    case 'upgrade': return SETTINGS_BTN_UPGRADE;
  }
}

/**
 * @catalog Button
 * use: every labeled action. Name it with `action` (save, add, create, done, confirm, apply, next, restore, delete, remove, cancel, back, edit, rename, copy, search, open): that brings the one icon, the label and the look of that action (`ui/actions.ts`), so a Save is the same everywhere. Words that say more ("Add medication") go in `children`; the icon stays. `icon` and `variant` only for an action the map does not have. One size for every button, everywhere; `pro` adds the rocket; `iconEnd` puts the glyph after the label, as Next's arrow, for a button that moves a flow on to its next step (a Done that opens the next step of a wizard). Five app variants (`secondary`, `primary`, `success`, `danger`, `upgrade`) share one calm tinted-border grammar; `successSoft` is the green done state of the browser extension's SaveButton (pattern 177).
 * never: a <button> with its own border, fill or padding classes; a Save, Add or Remove without its icon; a second icon for an action the map has; a smaller or larger button.
 */
export function Button({
  action,
  variant,
  icon,
  pro = false,
  iconEnd = false,
  keys,
  className = '',
  type = 'button',
  children,
  ...rest
}: ComponentProps<'button'> & {
  variant?: Variant;
  /** Shows the Pro rocket after the label (a free account's Pro door). */
  pro?: boolean;
  /** The glyph follows the label, as Next's arrow does: for a button that
   *  moves a flow on to its next step. */
  iconEnd?: boolean;
  /** The action's keyboard shortcut, shown after the label (Save's Mod+Enter). */
  keys?: string;
  children?: ReactNode;
} & (
  /** The action this button does: its icon, label and look come from the map. */
  | { action: ActionName; icon?: never }
  /** A 15px glyph before the label, for an action the map does not have; give it `aria-hidden`. */
  | { action?: never; icon: ReactNode }
)) {
  const { t } = useTranslation('common');
  const spec = action ? ACTIONS[action] : null;
  const look = variant ?? spec?.variant ?? 'secondary';
  const Glyph = spec?.icon;
  const after = action === 'next' || iconEnd;
  const fullWidth = /\bw-full\b/.test(className);
  const btn = (
    <button type={type} {...rest} className={`${buttonLook(look)}${pro ? ' flex-1' : ''}${className ? ` ${className}` : ''}`}>
      {/* Next points the way it goes: its arrow follows the label ("Connect ->"),
          and so does the glyph of any button that moves a flow on (iconEnd). */}
      {!after && (Glyph ? <Glyph aria-hidden="true" className="shrink-0" /> : icon)}
      {children ?? (spec?.label ? t(`actions.${spec.label}`) : null)}
      {after && (Glyph ? <Glyph aria-hidden="true" className="shrink-0" /> : icon)}
      {pro && <IconUpgrade size={12} />}
      {keys && <Kbd>{keys}</Kbd>}
    </button>
  );
  return pro ? (
    <ProTip pro position="above" className={fullWidth ? 'flex w-full' : 'inline-flex'}>
      {btn}
    </ProTip>
  ) : btn;
}

/**
 * @catalog IconButton
 * use: a tool on a row or a bar (edit, delete, more, close), where words do not fit. The label is required: it names the button for screen readers and shows as the tooltip; `keys` adds the keyboard shortcut to the tooltip, as the app's toolbar shows it; `pro` adds the corner rocket and gold "· Pro" tooltip; `active` highlights a toggled-on state and sets `aria-pressed`.
 * never: a primary action (Save, Add, Remove); a <button> with only an icon and no label.
 */
export function IconButton({
  label,
  hideTooltip = false,
  tone = 'quiet',
  active = false,
  pro = false,
  position = 'above',
  keys,
  className = '',
  type = 'button',
  children,
  ...rest
}: ComponentProps<'button'> & {
  label: string;
  hideTooltip?: boolean;
  /** The shortcut that does the same, shown in the tooltip. */
  keys?: string;
  /** `danger` turns the glyph red on hover (delete). */
  tone?: 'quiet' | 'danger' | 'accent';
  /** Highlighted on-state for a toggle tool on a bar. */
  active?: boolean;
  /** Pro-gated for this user: corner rocket on the glyph and gold "· Pro" on the tooltip. */
  pro?: boolean;
  position?: 'above' | 'below' | 'above-end' | 'below-end' | 'above-start' | 'below-start' | 'start' | 'end';
  children: ReactNode;
}) {
  // One color class only: with two, the stylesheet's order picks the winner,
  // and it picked the muted one over the accent.
  const toneClass = active
    ? `bg-accent/15 text-accent hover:bg-accent/20 ${TOUCH_ACTIVE_SQ}`
    : tone === 'danger'
      ? 'text-pn-muted hover:text-danger hover:bg-pn/10'
      : tone === 'accent'
        ? 'text-accent hover:text-accent hover:bg-pn/10'
        : 'text-pn-muted hover:text-pn hover:bg-pn/10';
  return (
    <HoverLabel label={label} pro={pro} position={position} keys={keys} disabled={hideTooltip}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={rest['aria-pressed'] ?? (active || undefined)}
        {...rest}
        className={`inline-flex h-8 w-8 ${TOUCH_TARGET} shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${toneClass}${className ? ` ${className}` : ''}`}
      >
        <ProGlyph pro={pro}>{children}</ProGlyph>
      </button>
    </HoverLabel>
  );
}

/**
 * @catalog CloseButton
 * use: the one X that closes a window, a panel, a popover or a sheet, at its top end: the 18px X, the quiet IconButton look, "Close" as its label and tooltip. Modal and Popover draw it themselves; a surface that is not one of them places it.
 * never: an X button of your own (its own size, padding, hover or color); a second close control in the footer.
 */
export function CloseButton({
  onClick,
  onMouseDown,
  disabled,
  label,
  keys,
  position = 'below-end',
  className = '',
}: {
  onClick: () => void;
  onMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  label?: string;
  keys?: string;
  position?: 'above' | 'below' | 'above-end' | 'below-end' | 'above-start' | 'below-start' | 'start' | 'end';
  className?: string;
}) {
  const { t } = useTranslation('common');
  return (
    <IconButton
      label={label ?? t('actions.close')}
      keys={keys}
      position={position}
      onMouseDown={onMouseDown}
      onClick={onClick}
      disabled={disabled}
      className={className}
      data-close-button=""
    >
      <X aria-hidden="true" />
    </IconButton>
  );
}

/**
 * @catalog ButtonRow
 * use: a full-width row of action buttons that lays out in two equal columns when every button fits on one line, and stacks below each other at full width as soon as any label would wrap or squeeze. Used by `ModalFooter` and two-button action bars across dialogs, popovers, and settings. For a toolbar of shortcuts, `balanced` also tries a single row and three columns before pairs or a stack.
 * never: a fixed `grid-cols-2` or `flex gap-2` with `flex-1` buttons that squeezes long or localized labels onto two lines.
 */
export function ButtonRow({
  children,
  className = '',
  gap = 'gap-2',
  balanced = false,
  ...rest
}: Omit<ComponentProps<'div'>, 'children'> & {
  children: ReactNode;
  /** Gap utility between buttons (`gap-2` default, `gap-1.5` for compact popovers). */
  gap?: 'gap-1.5' | 'gap-2';
  /** A toolbar can show more than two actions on a line. */
  balanced?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<'row' | 'thirds' | 'pairs' | 'stack'>('pairs');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    let measuring = false;
    const measure = () => {
      if (measuring) return;
      measuring = true;
      try {
        const width = el.clientWidth;
        if (width <= 0) return;

        const visible: HTMLElement[] = [];
        for (const node of Array.from(el.children)) {
          if (node instanceof HTMLElement && getComputedStyle(node).display !== 'none') {
            visible.push(node);
          }
        }

        // Single visible button (or none): stack so it spans full width even if hidden siblings exist.
        if (visible.length <= 1) {
          setLayout('stack');
          return;
        }

        const cs = getComputedStyle(el);
        const gapPx = parseFloat(cs.columnGap) || parseFloat(cs.rowGap) || 8;
        const colWidth = (width - gapPx) / 2;

        // Measure each button's true single-line width synchronously before paint.
        const saved: Array<{
          node: HTMLElement;
          width: string;
          minWidth: string;
          whiteSpace: string;
          justifySelf: string;
          alignSelf: string;
        }> = [];
        for (const node of visible) {
          saved.push({
            node,
            width: node.style.width,
            minWidth: node.style.minWidth,
            whiteSpace: node.style.whiteSpace,
            justifySelf: node.style.justifySelf,
            alignSelf: node.style.alignSelf,
          });
          node.style.width = 'max-content';
          node.style.minWidth = 'max-content';
          node.style.whiteSpace = 'nowrap';
          node.style.justifySelf = 'start';
          node.style.alignSelf = 'flex-start';
        }

        const widths = visible.map(node => node.getBoundingClientRect().width);
        const fitsRow = balanced && widths.reduce((sum, w) => sum + w, 0) + gapPx * (widths.length - 1) <= width + 0.5;
        const fitsThirds = balanced && widths.length % 3 === 0 && Math.max(...widths) * 3 + gapPx * 2 <= width + 0.5;
        // An odd last button spans both columns, so only the pairs have to fit.
        const paired = widths.length - widths.length % 2;
        const fitsPairs = widths.every((w, i) => i >= paired || w <= colWidth + 0.5);

        for (const s of saved) {
          s.node.style.width = s.width;
          s.node.style.minWidth = s.minWidth;
          s.node.style.whiteSpace = s.whiteSpace;
          s.node.style.justifySelf = s.justifySelf;
          s.node.style.alignSelf = s.alignSelf;
        }
        setLayout(fitsRow ? 'row' : fitsThirds ? 'thirds' : fitsPairs ? 'pairs' : 'stack');
      } finally {
        measuring = false;
      }
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(measure) : null;
    mo?.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'hidden'],
    });
    let alive = true;
    document.fonts?.ready.then(() => { if (alive) measure(); }).catch(() => {});

    return () => {
      alive = false;
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [balanced]);

  const columns = layout === 'row' ? 'flex [&>*]:grow'
    : layout === 'thirds' ? 'grid grid-cols-3'
    : layout === 'stack' ? 'flex flex-col'
    : 'grid grid-cols-2 [&>:only-child]:col-span-2 [&>:last-child:nth-child(odd)]:col-span-2';

  return (
    <div {...rest} ref={ref} className={`${columns} ${gap}${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  );
}
