import { Suspense, type ComponentType, type ReactNode, type RefObject } from 'react';
import { standaloneOf } from '../tasks/standaloneProjection';
import { isStandaloneType } from '../tasks/standaloneType';
import { TaskReadout } from '../tasks/TaskReadout';
import type { LocalNote } from '../db';
import type { PaletteGroup } from '../commandPalette';
import type { QuickAdd, QuickAddType } from '../quickAdd';
import type { Icon, IconProps } from '../icons';
import { COMMAND_PREFIX } from '../commandPalette';
import { CALCULATE_PREFIX, CREATE_PREFIX, FOLDER_PREFIX, HELP_PREFIX, SPACE_PREFIX, TAG_PREFIX } from '../switcherQuery';
import type { SpaceView } from '../spaces';
import { HoverLabel } from '../HoverLabel';
import type { CommonT, QuickSwitcherProps, ShellT } from './types';
import { lazyPart } from '../chunkLoad';
import { PreviewFrame } from '../HelpArticlePreview';
import { typeGlyph } from '../NoteRow';
import { PathGlyph, useNoteIconPaths } from '../looks/LookGlyph';
import { CalendarBlank, Compass, ListChecks, Palette, Plus, Sparkle, Terminal } from '../icons';
import { KATANA_AFTER_KEY, NinjaIcon } from '../NinjaIcon';
import { DESKTOP_APP, KEY_OS } from '../shortcutMatch';
import { Badge, Button, ButtonRow, Kbd, SETTINGS_EYEBROW } from '../ui';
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

export function ModeButtons({ t, tShell, quickAdd, filters, math, choose }: {
  t: CommonT;
  tShell: ShellT;
  quickAdd: boolean;
  filters: boolean;
  math: boolean;
  choose: (prefix: string) => void;
}) {
  const modes: [string, string, string][] = [];
  if (quickAdd) modes.push([CREATE_PREFIX, t('actions.add'), toneOf('task')]);
  modes.push([COMMAND_PREFIX, t('quickSwitcher.run'), ACCENT_TONE]);
  if (filters) modes.push([TAG_PREFIX, tShell('tagsRail.tags'), FILTER_TONE], [FOLDER_PREFIX, t('quickSwitcher.folders'), toneOf('file')]);
  if (math) modes.push([CALCULATE_PREFIX, t('quickSwitcher.math'), toneOf('journal')]);
  modes.push([HELP_PREFIX, t('notes:settings.helpLabel'), toneOf('event')]);
  return (
    <div className="px-3.5 pt-2 pb-1">
      <ButtonRow balanced gap="gap-1.5">
        {modes.map(([prefix, label, tone]) => (
          <Button
            key={prefix}
            tabIndex={-1}
            icon={<span className={`inline-flex shrink-0 rounded-md ${tone}`}><Kbd variant="keycap" dir="ltr" className="!bg-transparent !text-inherit !border-current/20">{prefix}</Kbd></span>}
            className="min-w-0 !px-1.5 hover:!border-accent/50 motion-safe:active:scale-95"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(prefix)}
          >
            <span className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">{label}</span>
          </Button>
        ))}
      </ButtonRow>
    </div>
  );
}

/** The three guides of Settings > Ninja, under an empty Help search. */
export function GuideButtons({ t, tShell, learn, onClose }: {
  t: CommonT;
  tShell: ShellT;
  learn: NonNullable<QuickSwitcherProps['learn']>;
  onClose: () => void;
}) {
  return (
    <div className="pb-1">
      <div className={GROUP_HEADER}>{t('shell:helpMenu.learn')}</div>
      <div className="flex flex-wrap items-center gap-1.5 px-3.5 pt-0.5 pb-1">
        <Button
          icon={<NinjaIcon size={16} />}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { learn.onOverview(); onClose(); }}
        >
          <span className="sm:hidden">{t('quickSwitcher.jumpTo')}</span>
          <span className="hidden sm:inline">{t('settings:ninjaGuide.overviewTab')}</span>
        </Button>
        <Button
          icon={<ListChecks aria-hidden="true" />}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { learn.onQuickTasks(); onClose(); }}
        >
          <span className="sm:hidden">{tShell('tagsRail.tasks')}</span>
          <span className="hidden sm:inline">{t('settings:ninjaGuide.tasksTab')}</span>
        </Button>
        <Button
          icon={<CalendarBlank aria-hidden="true" />}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { learn.onQuickEvents(); onClose(); }}
        >
          <span className="sm:hidden">{tShell('calendar.kinds.event')}</span>
          <span className="hidden sm:inline">{t('settings:ninjaGuide.eventsTab')}</span>
        </Button>
      </div>
    </div>
  );
}

/** With more tabs than this, only the open one shows its name: the others keep their icon. */
const SPACE_TABS_NAMED = 5;

/**
 * The spaces as tabs on Ninja's top edge, the open one lit: above another app
 * no sidebar says where a search looks and where a new item lands. A click
 * switches and Ninja stays open.
 */
export function SpaceTabs({ tabs, open, label, keys, onSwitch }: {
  tabs: readonly { id: SpaceView; name: string; hint: string; glyph: ReactNode }[];
  open: SpaceView;
  label: string;
  /** The key that opens the next space, as this device shows it; '' shows none. */
  keys: string;
  onSwitch: (space: SpaceView) => void;
}) {
  const crowded = tabs.length > SPACE_TABS_NAMED;
  return (
    <div role="tablist" aria-label={label} className="shrink-0 flex items-end gap-0.5 border-b border-divider bg-track ps-2 pe-3 pt-1.5">
      {tabs.map((s) => {
        const active = s.id === open;
        return (
          <HoverLabel key={s.id} label={s.hint} keys={`${SPACE_PREFIX}${s.name}`} position="below-start" disabled={active} className={`flex min-w-9 [@media(hover:none)]:min-w-11 ${active ? 'shrink-0 max-w-[55%]' : 'max-w-44'}`}>
            <button
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={s.name}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSwitch(s.id)}
              className={`flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 text-compact transition-colors [@media(hover:none)]:h-10 ${
                active
                  ? '-mb-px h-[calc(2rem+1px)] [@media(hover:none)]:h-[calc(2.5rem+1px)] border-divider bg-surface-2 font-medium text-pn [&_svg]:text-accent'
                  : 'cursor-pointer border-transparent text-pn-muted hover:bg-pn/5 hover:text-pn'
              }`}
            >
              <span className="flex shrink-0" aria-hidden="true">{s.glyph}</span>
              <bdi className={`min-w-0 truncate ${active ? '' : crowded ? 'hidden' : 'max-sm:hidden'}`}>{s.name}</bdi>
            </button>
          </HoverLabel>
        );
      })}
      {keys && (
        <span className="ms-auto mb-1.5 shrink-0 max-sm:hidden [@media(hover:none)]:hidden">
          <Kbd variant="keycap" dir="ltr" aria-hidden="true" className="!h-5 !min-w-5 !rounded !px-1 !text-small">{keys}</Kbd>
        </span>
      )}
    </div>
  );
}

export function ScopeBanner({ icon, name, badge }: { icon: ReactNode; name: string; badge?: string }) {
  return (
    <div
      data-ninja-scope=""
      className="shrink-0 flex items-center gap-2 border-b border-divider bg-track px-3.5 py-1.5 text-compact"
    >
      <span className="flex shrink-0 text-accent" aria-hidden="true">{icon}</span>
      <bdi className="min-w-0 truncate font-medium text-pn">{name}</bdi>
      {badge && <span className="ms-auto shrink-0"><Badge tone="info" size="sm">{badge}</Badge></span>}
    </div>
  );
}

const PreviewEditor = lazyPart(() => import('../Editor').then(m => m.Editor));
const noop = () => {};

export function ItemPreview({ note, title, group, scrollRef, onBack, onOpen, onReadingTouch, hideEncryptedMedia = false }: {
  note: LocalNote;
  title: string;
  group: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  onBack: () => void;
  onOpen: () => void;
  onReadingTouch?: () => void;
  hideEncryptedMedia?: boolean;
}) {
  const task = isStandaloneType(note.type) ? standaloneOf(note) : null;
  return (
    <PreviewFrame key={note.id} title={title} group={group} scrollRef={scrollRef}
      iconTone={toneOf(note.type)} icon={<ItemIcon noteId={note.id} fallback={typeGlyph(note.type).Icon} size={16} />}
      onBack={onBack} onOpen={onOpen} onReadingTouch={onReadingTouch}>
      {task ? (
        <div data-ninja-task-preview="" className="space-y-3 break-words text-body">
          {task.kind === 'task' && <TaskReadout item={task.value} />}
        </div>
      ) : (
        <Suspense fallback={<div aria-busy="true" className="min-h-32" />}>
          <div className="[&_.ProseMirror]:!min-h-0 [&_.ProseMirror]:!pt-0">
            <PreviewEditor value={note.body} onChange={noop} readOnly preview hideEncryptedMedia={hideEncryptedMedia} />
          </div>
        </Suspense>
      )}
    </PreviewFrame>
  );
}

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
function FooterHint({ keys, children }: { keys: string[]; children: string }) {
  return (
    <span className="group inline-flex shrink-0 items-center" aria-label={children}>
      {keys.map((k, i) => <Kbd key={k} variant="keycap" className={i ? 'ms-1' : ''} aria-hidden="true">{k}</Kbd>)}
      <span aria-hidden="true" className={HINT_WORD}>
        <span className="ps-1.5">{children}</span>
      </span>
    </span>
  );
}
/**
 * Ninja's footer. Key hints only: a touch screen has no keys to name.
 * `dual` is the selected row's second action, `picks` that Mod+1 to 9 has rows
 * to open, `inMenu` an item's own menu, `tab` that the row can open in a tab.
 */
export function FooterHints({ t, reading, dual, picks, inMenu, tab }: {
  t: CommonT;
  reading: boolean;
  dual: 'link' | 'help' | null;
  picks: boolean;
  inMenu: boolean;
  tab: boolean;
}) {
  return (
    <div className="flex flex-nowrap gap-x-2.5 px-3.5 py-2 border-t border-divider text-small text-pn-muted [@media(hover:none)]:hidden">
      {reading ? (
        <>
          <FooterHint keys={['↑', '↓']}>{t('quickSwitcher.move')}</FooterHint>
          <FooterHint keys={['↵']}>{t('quickSwitcher.open')}</FooterHint>
          <FooterHint keys={['Esc']}>{t('quickSwitcher.back')}</FooterHint>
        </>
      ) : (
        <>
          <FooterHint keys={['↑', '↓']}>{t('quickSwitcher.move')}</FooterHint>
          <FooterHint keys={['↵']}>{t(dual === 'help' ? 'quickSwitcher.read' : 'quickSwitcher.open')}</FooterHint>
          {/* Mod+1 to 9, held to show each row's number (ui-patterns.md section 232). */}
          {DESKTOP_APP && picks && <FooterHint keys={[KEY_OS === 'mac' ? '⌘1–9' : 'Ctrl+1–9']}>{t('quickSwitcher.open')}</FooterHint>}
          {dual === 'link' && <FooterHint keys={['⇧↵']}>{t('quickSwitcher.edit')}</FooterHint>}
          {dual === 'help' && <FooterHint keys={['⇧↵']}>{t('quickSwitcher.open')}</FooterHint>}
          {inMenu && <FooterHint keys={['⇧Tab']}>{t('quickSwitcher.back')}</FooterHint>}
          {tab && (
            <FooterHint keys={[KEY_OS === 'mac' ? '⌥↵' : 'Alt+↵']}>{t('quickSwitcher.openInTab')}</FooterHint>
          )}
          <FooterHint keys={['Esc']}>{t('quickSwitcher.close')}</FooterHint>
        </>
      )}
      {/* The key's memory trick, at the free end of the row. */}
      <span className="ms-auto inline-flex min-w-0 items-center self-center ps-2 text-compact font-semibold text-pn-soft">
        <span className="inline-flex min-w-0 items-center gap-1.5" dir="ltr">
          <Kbd variant="keycap">{KEY_OS === 'mac' ? '⌘K' : 'Ctrl+K'}</Kbd>
          <span className="truncate">{KATANA_AFTER_KEY}</span>
        </span>
      </span>
    </div>
  );
}
/** The word's reveal: a max-width cap, not a grid track (see EditorSlotPill). */
const HINT_WORD = 'max-w-0 overflow-hidden whitespace-nowrap [@media(hover:hover)]:group-hover:max-w-[12rem] transition-[max-width] duration-100 ease-out';

export const optionId = (i: number) => `pn-quick-switcher-${i}`;
export const GROUP_RULE = 'mt-1.5 pt-1 border-t border-divider';
/** Sticks to the list's lower edge (or above the pinned row) and takes no room: a negative margin as tall as itself. */
export const LIST_FADE = 'pointer-events-none sticky z-10 -mt-8 h-8 bg-gradient-to-t from-surface-2 to-transparent';
export const GROUP_HEADER = `${SETTINGS_EYEBROW} min-w-0 [overflow-wrap:anywhere] px-3.5 pt-2.5 pb-1 !tracking-wider !text-accent`;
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
