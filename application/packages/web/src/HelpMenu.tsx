import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { Chat, Copy, Devices, FileArrowDown, Globe, Info, Keyboard, MapTrifold, Megaphone, Palette, Plug, PuzzlePiece, Question, Shapes, Star, TerminalWindow } from './icons';
import { NinjaIcon } from './NinjaIcon';
import { IconButton } from './ui';
import { UpdateDot } from './UpdateDot';
import { useUpdateAvailable } from './updateAvailable';
import { marketingHomeHref, siteHref } from './siteLinks';
import { helpPath } from './localeRoutes';
import { activeLocale } from './languages';
import { latestChangelogHref } from './latestRelease';
import { openExternal } from './openExternal';
import { keyText } from './shortcutMatch';
import { isTouchOnly } from './touchOnly';
import { pluginsShown } from './onDeviceAi';
import { commandLineShown } from './cliRelease';
import { VERSION } from './version';

/** What the sidebar logo right-click menu opens inside the app. */
export type LogoMenuActions = {
  onAbout: () => void;
  onCopyVersion: () => void;
  onDownloads: () => void;
  onFeedback: () => void;
  onRate: () => void;
};

/**
 * Right-click menu on the sidebar logo (GitHub #1157): About, Copy version,
 * Changelog, Roadmap, PrivacyNotes.app; Resources (Brand kit, Themes, Downloads,
 * Help Center); and Community (Feedback, Rate). Keeps the browser's "Save image
 * as..." menu off the app mark while offering fast doors to brand and about
 * info without removing anything from the ? Help menu.
 */
export function buildLogoMenuItems(
  t: TFunction<'shell'>,
  actions: LogoMenuActions,
  updateVersion: string | null = null,
): ContextMenuItem[] {
  const downloads = t('tagsRail.downloads');
  return [
    { type: 'header', label: t('notes:settings.groupBrand') },
    { label: t('notes:settings.aboutLabel'), icon: <Info />, onSelect: actions.onAbout },
    { label: t('logoMenu.copyVersion'), icon: <Copy />, shortcut: `v${VERSION}`, onSelect: actions.onCopyVersion },
    { label: t('common:updateToast.changelog'), icon: <Megaphone />, onSelect: () => openExternal(latestChangelogHref()) },
    { label: t('landing:header.roadmap'), icon: <MapTrifold />, onSelect: () => openExternal(siteHref('/roadmap')) },
    { label: 'PrivacyNotes.app', icon: <Globe />, onSelect: () => openExternal(marketingHomeHref()) },
    { type: 'separator' },
    { type: 'header', label: t('logoMenu.resources') },
    { label: t('logoMenu.brandKit'), icon: <Shapes />, onSelect: () => openExternal(siteHref('/brand')) },
    { label: t('landing:header.themes'), icon: <Palette />, onSelect: () => openExternal(siteHref('/themes')) },
    {
      label: updateVersion ? `${downloads} - ${t('common:updateToast.available')}` : downloads,
      icon: <Devices />,
      shortcut: updateVersion ? `v${updateVersion}` : undefined,
      onSelect: actions.onDownloads,
    },
    { label: t('landing:about.windowHelp'), icon: <Question />, onSelect: () => openExternal(siteHref(helpPath(activeLocale()))) },
    { type: 'separator' },
    { type: 'header', label: t('logoMenu.community') },
    { label: t('tagsRail.feedback'), icon: <Chat />, onSelect: actions.onFeedback },
    { label: t('tagsRail.rate'), icon: <Star />, onSelect: actions.onRate },
  ];
}

/** What the Help menu opens inside the app. */
export type HelpMenuActions = {
  onHotkeys: () => void;
  onNinja: () => void;
  onQuickTasks: () => void;
  onQuickEvents: () => void;
  onExtension: () => void;
  onPlugins: () => void;
  onDownloads: () => void;
  onCommandLine: () => void;
  onImport: () => void;
  onFeedback: () => void;
  onRate: () => void;
};

/**
 * The Help icon in the footer and the menu behind it: Learn (help pages,
 * Ninja, Quick tasks, Quick events, keyboard shortcuts), Extras (import,
 * plugins, downloads, browser extension, CLI on desktop), and PrivacyNotes
 * (Rate, Feedback, changelog with the running version). Rows inside each group
 * run short to long so the version anchors the bottom of the menu. The update
 * dot sits on the icon, since Downloads is the row that leads to a newer build.
 * Spec: docs/internal/design/ui-patterns.md section 46
 */
export function HelpMenuButton({
  onHotkeys,
  onNinja,
  onQuickTasks,
  onQuickEvents,
  onExtension,
  onPlugins,
  onDownloads,
  onCommandLine,
  onImport,
  onFeedback,
  onRate,
  align = 'end',
  tipPosition = 'above-end',
  iconSize = 20,
  className,
  tabIndex,
}: HelpMenuActions & {
  /** Align the menu's start or end edge to the button (`start` when placed on the left side of the footer). */
  align?: 'start' | 'end';
  tipPosition?: 'above-start' | 'above' | 'above-end';
  iconSize?: number;
  className?: string;
  tabIndex?: number;
}) {
  const { t } = useTranslation('shell');
  const updateVersion = useUpdateAvailable();
  const [menu, setMenu] = useState<ContextMenuState>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const downloads = t('tagsRail.downloads');
  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const keyboard = !isTouchOnly();
    const items: ContextMenuItem[] = [
      { type: 'header', label: t('helpMenu.learn') },
      { label: t('notes:settings.helpLabel'), icon: <Question />, onSelect: () => openExternal(siteHref(helpPath(activeLocale()))) },
      { label: t('settings:ninjaGuide.overviewTab'), icon: <NinjaIcon size={16} />, onSelect: onNinja },
      { label: t('settings:ninjaGuide.tasksTab'), icon: <NinjaIcon size={16} />, onSelect: onQuickTasks },
      { label: t('settings:ninjaGuide.eventsTab'), icon: <NinjaIcon size={16} />, onSelect: onQuickEvents },
      ...(keyboard ? [{ label: t('common:palette.commands.help'), icon: <Keyboard />, shortcut: keyText('help'), onSelect: onHotkeys }] : []),
      { type: 'separator' },
      { type: 'header', label: t('dashboard.groups.keep') },
      { label: t('tagsRail.import'), icon: <FileArrowDown />, onSelect: onImport },
      ...(pluginsShown() ? [{ label: t('notes:settings.pluginsLabel'), icon: <Plug />, onSelect: onPlugins }] : []),
      {
        label: updateVersion ? `${downloads} - ${t('common:updateToast.available')}` : downloads,
        icon: <Devices />,
        shortcut: updateVersion ? `v${updateVersion}` : undefined,
        onSelect: onDownloads,
      },
      { label: t('apps.title'), icon: <PuzzlePiece />, onSelect: onExtension },
      ...(commandLineShown() ? [{ label: t('cli.title'), icon: <TerminalWindow />, onSelect: onCommandLine }] : []),
      { type: 'separator' },
      { type: 'header', label: t('notes:settings.groupBrand') },
      { label: t('tagsRail.rate'), icon: <Star />, onSelect: onRate },
      { label: t('tagsRail.feedback'), icon: <Chat />, onSelect: onFeedback },
      { label: t('common:updateToast.changelog'), icon: <Megaphone />, shortcut: `v${VERSION}`, onSelect: () => openExternal(latestChangelogHref()) },
    ];
    setMenu({
      x: align === 'start' ? rect.left : rect.right,
      y: rect.top,
      alignEnd: align === 'end',
      // The row sits at the foot of the window, so the menu opens above it
      // and leaves the icons in view.
      clear: () => ({ top: rect.top - 4, bottom: rect.bottom }),
      items,
    });
  };
  return (
    <>
      <IconButton
        ref={buttonRef}
        label={t('notes:settings.helpLabel')}
        position={tipPosition}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={() => (menu ? setMenu(null) : open())}
        className={`relative${className ? ` ${className}` : ''}`}
        tabIndex={tabIndex}
      >
        <Question size={iconSize} />
        {updateVersion && <UpdateDot ring="ring-surface-0" />}
      </IconButton>
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </>
  );
}
