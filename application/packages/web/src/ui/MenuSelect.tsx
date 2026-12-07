/**
 * A choice from a list in a form field that opens the app's own menu (ContextMenu) under the field, the same on the
 * web, Windows and Android: a native select draws Android's own full-screen list. Each option's section becomes a
 * menu header, the current row carries the menu's check, a row's first letter picks it while the menu is open, and
 * an optional Write your own row ends the list. A long list scrolls inside a dropdown's height.
 * Spec: docs/contrib/personas.md (section 15.1)
 */
import { useRef, type ReactNode } from 'react';
import { ContextMenu, closedMenuJustNow, useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { FIELD_CLASS } from '../formFields';
import { PencilSimple } from '../icons';

export interface MenuSelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  /** The header the option sits under; options of one section are given together. */
  section?: string;
}

/** A dropdown's height: a long list scrolls inside it instead of filling the screen. */
export const MENU_MAX_HEIGHT = 320;
/** A dropdown's width at most, or its field's when wider: a long row (a value written by hand) is cut. */
const MENU_MAX_WIDTH = 320;

/** The chevron the app's Select draws (`select.pn-select` in index.css), so the two look alike closed. */
function Chevron() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" className="shrink-0 text-pn-muted">
      <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MenuSelect({ value, options, onChange, ariaLabel, disabled = false, icon, writeOwnLabel, onWriteOwn, className = '' }: {
  value: string;
  options: MenuSelectOption[];
  onChange: (value: string) => void;
  /** The field's name for a screen reader (the visible label sits above it, as for a Select); the value follows it. */
  ariaLabel: string;
  disabled?: boolean;
  /** The closed field's glyph when the current option has none of its own. */
  icon?: ReactNode;
  /** A last row, after a separator, for a value of one's own. */
  writeOwnLabel?: string;
  onWriteOwn?: () => void;
  className?: string;
}) {
  const menu = useContextMenu();
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.value === value);
  const shownIcon = current?.icon ?? icon;
  // A value no option has (typed by hand, or from another build) shows as it is.
  const shown = current?.label ?? value;

  const openMenu = (keyboard: boolean) => {
    const el = button.current;
    if (!el || disabled) return;
    const r = el.getBoundingClientRect();
    const items: ContextMenuItem[] = [];
    let section: string | undefined;
    // A value listed twice (under Recent and again under all of them) is checked once, on its first row.
    const checkedAt = options.findIndex((o) => o.value === value);
    for (const [at, o] of options.entries()) {
      if (o.section && o.section !== section) items.push({ type: 'header', label: o.section });
      // Rows with no header after a section stand apart from it.
      else if (!o.section && section) items.push({ type: 'separator' });
      section = o.section;
      items.push({ label: o.label, icon: o.icon, checked: at === checkedAt, pick: o.label.charAt(0).toLowerCase(), onSelect: () => onChange(o.value) });
    }
    // The pencil the Add question menu gives its own question.
    if (writeOwnLabel && onWriteOwn) items.push({ type: 'separator' }, { label: writeOwnLabel, icon: <PencilSimple />, onSelect: onWriteOwn });
    // Under the field, or above it when there is no room below, 4 px clear of it and never over it (the field read
    // again when a soft keyboard moves the page); at least as wide as the field.
    const band = () => {
      const b = button.current?.getBoundingClientRect() ?? r;
      return { top: b.top - 4, bottom: b.bottom + 4 };
    };
    menu.open({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {}, stopPropagation: () => {} }, items, keyboard, band, false, MENU_MAX_HEIGHT, r.width, Math.max(r.width, MENU_MAX_WIDTH));
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        // The field's name and its value ("Country, France"), as a screen reader says a select's.
        aria-label={shown ? `${ariaLabel}, ${shown}` : ariaLabel}
        aria-haspopup="menu"
        aria-expanded={!!menu.state}
        disabled={disabled}
        onClick={(e) => {
          if (closedMenuJustNow(e.currentTarget)) return;
          openMenu(e.detail === 0);
        }}
        onKeyDown={(e) => {
          // An open menu takes the keys itself (they reach it through the window), the first one included,
          // which arrives here while the field still has the focus.
          if (menu.state || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          openMenu(true);
        }}
        className={`${FIELD_CLASS} flex items-center gap-2 text-start ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}${className ? ` ${className}` : ''}`}
      >
        {shownIcon && <span className="shrink-0 inline-flex">{shownIcon}</span>}
        {/* A space when empty, so the field keeps a text field's height. */}
        <span className="flex-1 min-w-0 truncate">{shown || '\u00a0'}</span>
        <Chevron />
      </button>
      <ContextMenu
        state={menu.state}
        onClose={() => {
          menu.close();
          button.current?.focus();
        }}
      />
    </>
  );
}
