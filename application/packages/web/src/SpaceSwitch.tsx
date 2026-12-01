import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { HoverLabel } from './HoverLabel';
import { ProGlyph } from './ui';
import { Briefcase, CaretDown, House, Stack, type Icon } from './icons';
import { Brand } from './Brand';
import { OverflowTip } from './OverflowTip';
import { ContextMenu, type ContextMenuState } from './ContextMenu';
import type { Space, SpaceView } from './spaces';

/** The one glyph of each space, wherever a space is named: the switch, the
 *  move rows, the folder picker, the calendar. A house, not a person: the
 *  person glyph is a contact's and the account's. */
export const SPACE_ICONS: Record<Space, Icon> = { personal: House, work: Briefcase };

const MOVE_KEY: Record<Space, string> = { personal: 'shell:spaces.moveToPersonal', work: 'shell:spaces.moveToWork' };

/** "Move to Work" with the space's name in bold, for every menu row that
 *  moves an item or a folder to the other space. */
export function SpaceMoveLabel({ to }: { to: Space }) {
  return <Trans i18nKey={MOVE_KEY[to]} components={{ b: <b className="font-semibold" /> }} />;
}

/** The same words as plain text, where only a string fits (a title). */
export function spaceMoveText(t: TFunction, to: Space): string {
  return t(MOVE_KEY[to]).replace(/<\/?b>/g, '');
}

// All comes first: it is the whole library, and the one view a free account
// has.
// `label` is the short name on the Graph window's track; `menuLabel` is the
// name in the sidebar header and its menu, where "All" alone would read as
// the All list beside it.
const VIEWS: readonly { key: SpaceView; icon: Icon; label: 'spaces.all' | 'spaces.personal' | 'spaces.work'; menuLabel: 'spaces.allSpaces' | 'spaces.personal' | 'spaces.work' }[] = [
  { key: 'all', icon: Stack, label: 'spaces.all', menuLabel: 'spaces.allSpaces' },
  { key: 'personal', icon: SPACE_ICONS.personal, label: 'spaces.personal', menuLabel: 'spaces.personal' },
  { key: 'work', icon: SPACE_ICONS.work, label: 'spaces.work', menuLabel: 'spaces.work' },
];

// The header name steps down through these type roles until it fits, largest
// first. Past the last one it keeps that size and ends in an ellipsis; the
// tip and the menu still spell it out.
const NAME_ROLES = ['text-heading', 'text-title', 'text-row', 'text-body'] as const;

/**
 * Fit the space name to the room the header leaves it. A translated name can
 * be twice as long as the English one, and the sidebar is dragged from 200px
 * to 420px, so nothing can pick the size up front: each role is applied and
 * then measured (`scrollWidth` read straight after the write flushes it), the
 * way the collapsed rail picks its fit tier. Runs again when the name or the
 * width of the row changes.
 */
function useFitName(ref: RefObject<HTMLSpanElement | null>, name: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.closest('button')?.parentElement;
    if (!el || !row) return;
    const fit = () => {
      for (const role of NAME_ROLES) {
        el.classList.remove(...NAME_ROLES);
        el.classList.add(role);
        // 1px of slack: both numbers are rounded off fractional widths.
        if (el.scrollWidth - el.clientWidth <= 1) return;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    return () => ro.disconnect();
  }, [ref, name]);
}

/**
 * The space switch: the open space's name in the sidebar header, with a
 * menu of All spaces, Personal and Work behind it. It took the place of the
 * wordmark there, and of a track of three icons whose names only showed on
 * hover. On the collapsed rail (`rail`) it is one icon, the open space's
 * glyph, with the same menu beside it.
 *
 * `locked` marks Personal and Work as Pro: on a free account, where the
 * parent's `onChange` opens the upgrade window, and in the demo, where both
 * open. `noAll` is a free account: All is its only view, so the header keeps
 * the wordmark as the name and the menu lists the two Pro spaces, two ways
 * into the upgrade window.
 * Spec: docs/internal/specs/spaces.md (section 6)
 */
export function SpaceMenu({
  active,
  onChange,
  locked = false,
  noAll = false,
  rail = false,
  tabIndex,
}: {
  active: SpaceView;
  onChange: (view: SpaceView) => void;
  /** Not Pro: Personal and Work carry the Pro mark. */
  locked?: boolean;
  noAll?: boolean;
  rail?: boolean;
  tabIndex?: number;
}) {
  const { t } = useTranslation(['shell', 'settings']);
  const [menu, setMenu] = useState<ContextMenuState>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const current = VIEWS.find((v) => v.key === active) ?? VIEWS[0]!;
  const name = t(current.menuLabel);
  // Header shows the shorter "Spaces" when viewing all spaces so it fits
  // cleanly across narrow sidebars and long translations; the dropdown keeps
  // "All spaces" so the active option reads unambiguously.
  const headerName = active === 'all' ? t('settings:appearance.spacesTitle') : name;
  useFitName(nameRef, headerName);
  const tip = noAll ? t('spaces.label') : `${t('spaces.label')}: ${name}`;
  const toggle = () => {
    if (menu) { setMenu(null); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenu({
      x: rail ? rect.right + 8 : rect.left,
      y: rail ? rect.top : rect.bottom + 4,
      items: VIEWS.filter((v) => !noAll || v.key !== 'all').map(({ key, icon: SpaceIcon, menuLabel }) => ({
        label: t(menuLabel),
        icon: <SpaceIcon aria-hidden="true" />,
        checked: !noAll && active === key,
        // The open space shows its check alone: a Pro mark beside the check
        // crowds the row, and says nothing about a space already open.
        pro: locked && key !== 'all' && (noAll || active !== key),
        onSelect: () => onChange(key),
      })),
    });
  };
  const RailIcon = noAll ? SPACE_ICONS.work : current.icon;
  return (
    <>
      {rail ? (
        <HoverLabel label={tip} pro={noAll} position="end">
          <button
            ref={buttonRef}
            type="button"
            onClick={toggle}
            aria-label={tip}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            className={`w-9 h-9 flex items-center justify-center rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_TARGET} bg-accent/10 text-accent-strong hover:bg-accent/20`}
          >
            <ProGlyph pro={noAll}><RailIcon size={20} weight={noAll ? 'regular' : 'fill'} aria-hidden="true" /></ProGlyph>
          </button>
        </HoverLabel>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-label={tip}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          tabIndex={tabIndex}
          className={`flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-heading font-semibold tracking-tight text-pn transition-colors [@media(hover:hover)]:hover:bg-pn/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${TOUCH_ROW}`}
        >
          {/* The role on this span is set by useFitName, not here: React
              leaves a class list alone while the prop does not change. */}
          <OverflowTip text={noAll ? t('spaces.label') : headerName} className="min-w-0">
            <span ref={nameRef} className="block truncate">{noAll ? <Brand /> : headerName}</span>
          </OverflowTip>
          <CaretDown className={`shrink-0 text-pn-muted transition-transform duration-150 ${menu ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}

/**
 * The space track of the Graph window: All, Personal and Work, one click
 * each, icons with a tip. Open Work takes the accent fill. The sidebar draws
 * `SpaceMenu` above instead. `locked` marks Personal and Work as Pro; both
 * tips say Pro, but only Work wears the rocket: two rockets side by side
 * crowd a three-segment track.
 * Spec: docs/internal/specs/spaces.md (section 6)
 */
export function SpaceSwitch({
  active,
  onChange,
  locked = false,
}: {
  active: SpaceView;
  onChange: (view: SpaceView) => void;
  /** Not Pro: Personal and Work carry the Pro mark. */
  locked?: boolean;
}) {
  const { t } = useTranslation('shell');
  return (
    <div role="group" aria-label={t('spaces.label')} className="flex shrink-0 gap-0.5 rounded-md bg-accent/10 p-0.5">
      {VIEWS.map(({ key, icon: SpaceIcon, label }) => {
        const on = active === key;
        // Active space uses the raised surface-2 pill consistently across All, Personal and Work.
        const look = `flex items-center justify-center gap-1.5 rounded transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${
          on
            ? 'bg-surface-2 text-accent-strong'
            : 'text-accent-strong/60 hover:text-accent-strong hover:bg-surface-2/60'
        }`;
        const pro = locked && key !== 'all';
        return (
          <HoverLabel key={key} label={t(label)} pro={pro} position="below">
            <button type="button" onClick={() => onChange(key)} aria-pressed={on} aria-label={pro ? `${t(label)} (Pro)` : t(label)} className={`${look} min-w-8 h-7`}>
              {/* Outline while closed, solid while open: the state reads without color. */}
              <ProGlyph pro={pro && key === 'work'}><SpaceIcon size={18} weight={on ? 'fill' : 'regular'} aria-hidden="true" /></ProGlyph>
            </button>
          </HoverLabel>
        );
      })}
    </div>
  );
}
