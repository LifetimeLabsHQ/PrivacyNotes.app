import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { lazy, Suspense, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { HoverLabel } from './HoverLabel';
import { ProGlyph } from './ui';
import { Briefcase, CaretDown, Cube, Gear, House, Plus, SlidersHorizontal, Stack, UserPlus, UsersThree, type IconWeight } from './icons';
import { Brand } from './Brand';
import { OverflowTip } from './OverflowTip';
import { closedMenuJustNow, ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { setItemLook } from './itemStyles';
import type { CustomIcons } from './customIcons';
import { isLiveLookIcon, LooksContext, PathGlyph } from './looks/LookGlyph';
import { useLookPaths } from './looks/lookIconsLoader';
import { useSpaces } from './SpacesContext';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { runAfterDraftLeave } from './editorMergeGuard';
import { defaultSpaceIcon, type SpaceDefaultIcon, type SpaceId, type SpaceView } from './spaces';

const LookPicker = lazy(() => import('./looks/LookPicker').then((m) => ({ default: m.LookPicker })));

function DefaultSpaceIcon({ space, size, weight, className }: {
  space: SpaceView;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  if (space === 'all') return <Stack size={size} weight={weight} className={className} aria-hidden="true" />;
  const kind = defaultSpaceIcon(space);
  const Glyph = kind === 'house' ? House : kind === 'briefcase' ? Briefcase : Cube;
  return <Glyph size={size} weight={weight} className={className} aria-hidden="true" />;
}

/**
 * The one glyph for any space (`'all'`, `'personal'`, `'work'`, `'s1'`-`'s4'`),
 * reading custom icons synchronously via `LooksContext` + `useLookPaths` and
 * falling back to its default Phosphor glyph.
 */
export function SpaceGlyph({
  space,
  iconOverride,
  size,
  weight,
  className,
}: {
  space: SpaceView;
  iconOverride?: string | null;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  const { spaceById, spaceSlots } = useSpaces();
  const { customIcons } = useContext(LooksContext);
  const resolvedIcon = space === 'all'
    ? null
    : iconOverride !== undefined
      ? iconOverride
      : (spaceById.get(space)?.icon ?? spaceSlots[`${space}.icon`]?.v ?? null);
  const strokeWeight = weight && weight !== 'fill' && weight !== 'duotone' ? weight : undefined;
  const paths = useLookPaths(resolvedIcon, customIcons, strokeWeight);
  if (space === 'all' || !paths) {
    return <DefaultSpaceIcon space={space} size={size} weight={weight} className={className} />;
  }
  return <PathGlyph paths={paths} size={size} className={className} />;
}

/** Render a Shared Space's custom icon when set, falling back to `UsersThree`. */
export function SharedSpaceGlyph({
  icon,
  size,
  weight,
  className,
}: {
  icon?: string | null;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  const { customIcons } = useContext(LooksContext);
  const strokeWeight = weight && weight !== 'fill' && weight !== 'duotone' ? weight : undefined;
  const paths = useLookPaths(icon ?? null, customIcons, strokeWeight);
  if (!paths) {
    return <UsersThree size={size} weight={weight} className={className} aria-hidden="true" />;
  }
  return <PathGlyph paths={paths} size={size} className={className} />;
}

/** "Move to <space>" with the space's resolved name in bold. */
export function SpaceMoveLabel({ to }: { to: SpaceId }) {
  const { spaceName } = useSpaces();
  return <Trans i18nKey="shell:spaces.moveToSpace" values={{ space: spaceName(to) }} components={{ b: <b className="font-semibold" /> }} />;
}

/** The same words as plain text, where only a string fits (a title). */
export function spaceMoveText(t: TFunction, name: string): string {
  return t('shell:spaces.moveToSpace', { space: name }).replace(/<\/?b>/g, '');
}

/** Icon-only LookPicker wrapper for a space slot or draft space. */
export function SpaceIconPicker({
  name,
  icon,
  defaultIcon,
  onPick,
  onClose,
}: {
  name: string;
  icon: string | null;
  defaultIcon: SpaceDefaultIcon;
  onPick: (icon: string | null) => void;
  onClose: () => void;
}) {
  const { styles: ctxStyles } = useContext(LooksContext);
  const lookKey = 'space:draft';
  const styles = useMemo(() => setItemLook(ctxStyles, lookKey, { icon }), [ctxStyles, icon]);
  return (
    <Suspense fallback={null}>
      <LookPicker
        target={{ kind: 'space', lookKey, name, defaultIcon }}
        styles={styles}
        onPick={(patch) => onPick(patch.icon ?? null)}
        onClose={onClose}
      />
    </Suspense>
  );
}

// The header name steps down through these type roles until it fits, largest
// first. Past the last one it keeps that size and ends in an ellipsis; the
// tip and the menu still spell it out.
const NAME_ROLES = ['text-heading', 'text-title', 'text-row', 'text-body'] as const;

function useFitName(ref: RefObject<HTMLSpanElement | null>, name: string, hasGlyph = false) {
  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.closest('button')?.parentElement;
    if (!el || !row) return;
    const fit = () => {
      for (const role of NAME_ROLES) {
        el.classList.remove(...NAME_ROLES);
        el.classList.add(role);
        if (el.scrollWidth - el.clientWidth <= 1) return;
      }
    };
    fit();
    // Larger system text can change the observed header's height while we
    // fit the name. Writing in the callback makes WebKit drop the next resize.
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    ro.observe(row);
    return () => { ro.disconnect(); cancelAnimationFrame(frame); };
  }, [ref, name, hasGlyph]);
}

/**
 * Whether the expanded sidebar header renders `<SpaceGlyph>` beside the space name.
 * Non-personal spaces always show their glyph; Personal shows it only when a live
 * custom icon is set, keeping the default Personal header uncluttered.
 */
export function shouldShowSpaceHeaderGlyph(
  active: SpaceView,
  noAll: boolean,
  customIcon: string | null | undefined,
  customIcons?: CustomIcons,
): boolean {
  if (noAll || active === 'all') return false;
  if (active !== 'personal') return true;
  return Boolean(customIcon && isLiveLookIcon(customIcon, customIcons));
}

/**
 * The space switch: the open space's name in the sidebar header (or Graph
 * header when `compact` is set), with a dropdown menu of All spaces and every
 * live space, plus New space / Manage spaces in the sidebar footer.
 */
export function SpaceMenu({
  active,
  onChange,
  locked = false,
  noAll = false,
  rail = false,
  footer = true,
  compact = false,
  includeShared = !compact,
  tabIndex,
  onBeforeAction,
}: {
  active: SpaceView;
  onChange: (view: SpaceView) => void;
  /** Not Pro: non-active options carry the Pro mark. */
  locked?: boolean;
  noAll?: boolean;
  rail?: boolean;
  footer?: boolean;
  compact?: boolean;
  /** Include Shared Spaces in the compact pill trigger and menu (off by default in Graph). */
  includeShared?: boolean;
  tabIndex?: number;
  onBeforeAction?: () => void;
}) {
  const { t } = useTranslation(['shell', 'settings']);
  const { liveSpaces, spaceById, spaceSlots, spaceName, emptyOffSlot, openCreateSpace, openManageSpaces } = useSpaces();
  const shared = useSharedSpacesContext();
  const { customIcons } = useContext(LooksContext);
  const [menu, setMenu] = useState<ContextMenuState>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const sharedOpen = includeShared && shared.activeSpace;
  const name = sharedOpen ? sharedOpen.name : active === 'all' ? t('spaces.allSpaces') : spaceName(active);
  const headerName = sharedOpen ? sharedOpen.name : active === 'all' ? t('settings:appearance.spacesTitle') : name;
  const activeCustomIcon = active === 'all' ? null : (spaceById.get(active)?.icon ?? spaceSlots[`${active}.icon`]?.v ?? null);
  const strongRail = Boolean(sharedOpen) || (!noAll && active !== 'all' && active !== 'personal');
  const showHeaderGlyph = Boolean(sharedOpen) || shouldShowSpaceHeaderGlyph(active, noAll, activeCustomIcon, customIcons);
  useFitName(nameRef, compact || rail ? '' : headerName, showHeaderGlyph);
  const tip = noAll ? t('spaces.label') : `${t('spaces.label')}: ${name}`;
  const toggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (menu) { setMenu(null); return; }
    if (buttonRef.current && closedMenuJustNow(buttonRef.current)) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const items: ContextMenuItem[] = [];
    const hasSharedSection = includeShared && shared.enabled && shared.spaces.length > 0;
    if (hasSharedSection) {
      items.push({ type: 'header', label: t('spaces.privateSpaces') });
    }
    if (!noAll) {
      items.push({
        label: t('spaces.allSpaces'),
        icon: <SpaceGlyph space="all" />,
        checked: !sharedOpen && active === 'all',
        onSelect: () => {
          runAfterDraftLeave(() => {
            shared.closeSharedSpace();
            onChange('all');
          });
        },
      });
    }
    for (const s of liveSpaces) {
      items.push({
        label: <span dir="auto" className="truncate">{s.name}</span>,
        icon: <SpaceGlyph space={s.id} />,
        checked: !sharedOpen && !noAll && active === s.id,
        pro: locked && (noAll || active !== s.id),
        onSelect: () => {
          runAfterDraftLeave(() => {
            shared.closeSharedSpace();
            onChange(s.id);
          });
        },
      });
    }
    if (hasSharedSection) {
      items.push({ type: 'separator' });
      items.push({ type: 'header', label: t('spaces.sharedSpaces') });
      for (const sp of shared.spaces) {
        items.push({
          label: <span dir="auto" className="truncate">{sp.name}</span>,
          icon: <SharedSpaceGlyph icon={sp.icon} />,
          checked: shared.activeSpaceId === sp.spaceId,
          pro: locked && shared.activeSpaceId !== sp.spaceId,
          onSelect: () => {
            runAfterDraftLeave(() => {
              onBeforeAction?.();
              shared.openSharedSpace(sp.spaceId);
            });
          },
        });
      }
    }
    if (sharedOpen && shared.activeNav) {
      const nav = shared.activeNav;
      items.push({ type: 'separator' });
      items.push({
        label: t('spaces.spaceSettings'),
        icon: <Gear aria-hidden="true" />,
        onSelect: () => {
          onBeforeAction?.();
          nav.onOpenSettings();
        },
      });
      if (nav.canInvite) {
        items.push({
          label: t('collab:workspace.invite', { defaultValue: 'Invite' }),
          icon: <UserPlus aria-hidden="true" />,
          onSelect: () => {
            onBeforeAction?.();
            nav.onOpenInvite();
          },
        });
      }
    }
    if (footer && (!noAll || shared.enabled)) {
      items.push({ type: 'separator' });
      if (!noAll && (emptyOffSlot !== null || shared.enabled)) {
        items.push({
          label: t('spaces.newSpace'),
          icon: <Plus aria-hidden="true" />,
          pro: locked,
          onSelect: () => {
            runAfterDraftLeave(() => {
              onBeforeAction?.();
              openCreateSpace();
            });
          },
        });
      }
      if (shared.enabled) {
        items.push({
          label: t('spaces.joinSharedSpace'),
          icon: <UserPlus aria-hidden="true" />,
          onSelect: () => {
            runAfterDraftLeave(() => {
              onBeforeAction?.();
              shared.openJoinSharedSpace();
            });
          },
        });
      }
      if (!noAll) {
        items.push({
          label: t('spaces.manageSpaces'),
          icon: <SlidersHorizontal aria-hidden="true" />,
          pro: locked,
          onSelect: () => {
            runAfterDraftLeave(() => {
              if (sharedOpen) shared.closeSharedSpace();
              onBeforeAction?.();
              openManageSpaces();
            });
          },
        });
      }
    }
    const rtl = document.documentElement.dir === 'rtl';
    setMenu({
      x: rail ? (rtl ? rect.left - 8 : rect.right + 8) : (rtl ? rect.right : rect.left),
      y: rail ? rect.top : rect.bottom + 4,
      keyboard: event.detail === 0,
      items,
    });
  };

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
            data-strong={strongRail ? 'on' : undefined}
            className={`pn-rail-space w-9 h-9 flex items-center justify-center rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_TARGET} ${
              strongRail
                ? 'bg-accent-fill text-white hover:bg-accent-fill-hover'
                : 'text-pn-muted hover:bg-pn/5 hover:text-accent'
            }`}
          >
            <ProGlyph pro={noAll}>
              {noAll
                ? <Stack size={20} weight="regular" aria-hidden="true" />
                : sharedOpen
                  ? <SharedSpaceGlyph icon={sharedOpen.icon} size={20} weight="fill" />
                  : <SpaceGlyph space={active} size={20} weight={strongRail ? 'fill' : 'regular'} />}
            </ProGlyph>
          </button>
        </HoverLabel>
      ) : compact ? (
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-label={tip}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          tabIndex={tabIndex}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-accent/10 px-2.5 py-1.5 text-compact font-medium text-accent-strong transition-colors hover:bg-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          {sharedOpen
            ? <SharedSpaceGlyph icon={sharedOpen.icon} weight="fill" className="shrink-0" />
            : <SpaceGlyph space={active} weight={active !== 'all' ? 'fill' : 'regular'} className="shrink-0" />}
          <span dir="auto" className="truncate max-w-36">{name}</span>
          <CaretDown className={`shrink-0 text-accent-strong/70 transition-transform duration-150 ${menu ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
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
          {showHeaderGlyph && (sharedOpen
            ? <SharedSpaceGlyph icon={sharedOpen.icon} weight="fill" className="text-accent shrink-0" />
            : <SpaceGlyph space={active} weight="fill" className="text-accent shrink-0" />)}
          <OverflowTip text={noAll ? t('spaces.label') : headerName} className="min-w-0">
            <span ref={nameRef} dir="auto" className="block truncate">{noAll ? <Brand /> : headerName}</span>
          </OverflowTip>
          <CaretDown className={`shrink-0 text-pn-muted transition-transform duration-150 ${menu ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}
