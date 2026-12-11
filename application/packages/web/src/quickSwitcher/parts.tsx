import type { ComponentType, ReactNode } from 'react';
import type { LocalNote } from '../db';
import type { PaletteGroup } from '../commandPalette';
import type { QuickAdd, QuickAddType } from '../quickAdd';
import type { Icon, IconProps } from '../icons';
import type { Mark, ShellT } from './types';
import { typeGlyph } from '../NoteRow';
import { PathGlyph, useNoteIconPaths } from '../looks/LookGlyph';
import { Compass, Palette, Plus, Sparkle, Terminal } from '../icons';
import { Kbd, SETTINGS_EYEBROW } from '../ui';
import { describeSchedule } from '../scheduleText';
import { taskPriorityLabel } from '../taskPrioritySyntax';

/**
 * The icon tile's color for each kind of item, so a vault entry or a
 * bookmark reads apart from a note before its title does: the type's own
 * color from `typeGlyph`, the one table of type colors, on a tint of itself.
 */
export function toneOf(type: LocalNote['type']): string {
  return `${typeGlyph(type).color} bg-current/15`;
}
export const ACCENT_TONE = 'bg-accent/10 text-accent';
/** A tag or a folder: the sidebar's filter color, under the item's own color if it has one. */
export const FILTER_TONE = 'bg-label/15 text-label';

/** An item's own icon when it has one, else its section's. */
export function ItemIcon({ noteId, fallback: Fallback, size }: { noteId: string; fallback: Icon | undefined; size?: number }) {
  const paths = useNoteIconPaths(noteId);
  if (paths) return <PathGlyph paths={paths} size={size} />;
  return Fallback ? <Fallback size={size} /> : null;
}

/**
 * One key hint of the footer: the keys only, and the word slides out beside
 * them on hover (as EditorSlotPill.tsx does), so the row of hints always fits
 * on one line. A touch screen hides the whole row.
 */
export function FooterHint({ keys, children }: { keys: string[]; children: string }) {
  return (
    <span className="group inline-flex shrink-0 items-center" aria-label={children}>
      {keys.map((k, i) => <Kbd key={k} variant="keycap" className={i ? 'ms-1' : ''} aria-hidden="true">{k}</Kbd>)}
      <span aria-hidden="true" className={HINT_WORD}>
        <span className="ps-1.5">{children}</span>
      </span>
    </span>
  );
}
/** The word's reveal: a max-width cap, not a grid track (see EditorSlotPill). */
const HINT_WORD = 'max-w-0 overflow-hidden whitespace-nowrap [@media(hover:hover)]:group-hover:max-w-[12rem] transition-[max-width] duration-100 ease-out';

export const optionId = (i: number) => `pn-quick-switcher-${i}`;
export const GROUP_RULE = 'mt-1.5 pt-1 border-t border-divider';
/** Sticks to the list's lower edge (or above the pinned row) and takes no room: a negative margin as tall as itself. */
export const LIST_FADE = 'pointer-events-none sticky z-10 -mt-8 h-8 bg-gradient-to-t from-surface-2 to-transparent';
export const GROUP_HEADER = `${SETTINGS_EYEBROW} px-3.5 pt-2.5 pb-1 !tracking-wider !text-accent`;
export const GROUP_ICONS: Record<PaletteGroup, Icon> = { features: Sparkle, commands: Terminal, new: Plus, goTo: Compass, themes: Palette };

export function Glyph({ as: C }: { as: ComponentType<IconProps> }) {
  return <C size={16} />;
}

/** The words that ask for the themes: the reader's own, then the English ones. */
export function themeWords(t: (...args: [key: string] | [key: string, opts: { lng: string }]) => string): string[] {
  const keys = ['palette.groups.themes', 'ninja.themes.word'];
  return [...new Set([...keys.map((k) => t(k)), ...keys.map((k) => t(k, { lng: 'en' }))])];
}

/** A theme's three stripes (sidebar, accent, text), as its Design card shows them, filling the row's tile. */
export function ThemeSwatch({ colors }: { colors: readonly string[]; size?: number }) {
  return (
    <span className="flex h-full w-full">
      {colors.map((c, i) => <span key={i} className="flex-1" style={{ backgroundColor: c }} />)}
    </span>
  );
}

/** The part of a title the query matched, marked as the settings search marks it. */
export function Highlighted({ text, mark }: { text: string; mark: Mark }) {
  if (!mark) return <>{text}</>;
  const ranges = mark.ranges ?? [[mark.start, mark.end] as const];
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i]!;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={i} className="rounded-sm bg-accent/20 text-inherit">{text.slice(start, end)}</mark>);
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** What a quick add makes, in words: the day, the time, the repeat, the alerts, and priority. */
export function sentenceOf(parsed: QuickAdd, type: QuickAddType, tShell: ShellT): string | null {
  const bits: string[] = [];
  if (parsed.day) {
    bits.push(describeSchedule({
      day: parsed.day,
      ...(parsed.end ? { end: parsed.end } : {}),
      ...(parsed.time ? { time: parsed.time } : {}),
      ...(parsed.timeEnd ? { timeEnd: parsed.timeEnd } : {}),
      ...(parsed.repeat && type !== 'journal' ? { repeat: parsed.repeat } : {}),
      ...(parsed.alerts.length ? { alerts: parsed.alerts } : {}),
    }, tShell));
  }
  if (parsed.priority) {
    bits.push(`${tShell(`taskPriority.level.${parsed.priority}`)} (${taskPriorityLabel(parsed.priority)})`);
  }
  return bits.length ? bits.join(' · ') : null;
}
