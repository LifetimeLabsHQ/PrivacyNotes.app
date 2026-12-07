import { useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ANDROID_DISGUISE_LABEL_KEYS,
  APP_ICON_PRESETS,
  appIconThemesSupported,
  isAndroidAppIconPlatform,
  isIosAppIconPlatform,
  setAppIcon,
  themeAppIconId,
  themeIdFromAppIcon,
  useAppIcon,
  type AppIconId,
  type AppIconPreset,
  type AppIconSelection,
} from './appIcon';
import {
  SHIPPED_THEME_ICONS,
  getShippedThemeLogoComponent,
  preloadAllThemeLogos,
  type ShippedThemeIcon,
} from './appIconThemeRender';
import { ConfirmModal } from './ConfirmModal';
import { isMac } from './devices';
import { ensureLooksLoaded } from './i18n';
import { AppWindow, CaretDown, CaretUp, CheckCircle } from './icons';
import { ListSearchInput } from './ListSearchInput';
import { NoteBoyMark } from './LogoIcon';
import { textMatcher } from './textMatch';
import { Button, Callout, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_GROUP, SETTINGS_HELP, SectionEyebrow } from './ui';

/**
 * Inline vector preview for each desktop app icon preset. Keeps zero extra
 * asset requests and matches the generated native icons in
 * `packages/desktop/scripts/make-alt-icons.py`.
 */
function AppIconArtwork({ id, adaptiveDefault }: { id: AppIconId; adaptiveDefault?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const clip = `pn-ic-${uid}`;
  const grad = `pn-gr-${uid}`;
  const shine = `pn-sh-${uid}`;

  switch (id) {
    case 'default':
      if (adaptiveDefault) {
        return (
          <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
            <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
            <g clipPath={`url(#${clip})`}>
              <rect width="100" height="100" fill="#1E40AF" />
              <path fill="#4F6BD5" d="M50 0h50v50z" />
              <path fill="#18181A" d="M0 0L100 100H0Z" />
              <g transform="translate(-4.94 -27.7) scale(1.57)">
                <path fill="#FFFFFF" d="m22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z" />
                <path fill="#FFFFFF" d="m26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z" />
                <circle cx="48" cy="60" r="11" fill="#10B981" />
                <path fill="none" stroke="#FFFFFF" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="m42 61l4 3 8-8" />
              </g>
            </g>
          </svg>
        );
      }
      // falls through to Brand Blue on non-macOS platforms
    case 'brand-blue':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill="#1E40AF" />
            <path fill="#4F6BD5" d="M50 0h50v50z" />
            <g transform="translate(-4.94 -27.7) scale(1.57)">
              <path fill="#FFFFFF" d="m22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z" />
              <path fill="#FFFFFF" d="m26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z" />
              <circle cx="48" cy="60" r="11" fill="#10B981" />
              <path fill="none" stroke="#FFFFFF" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="m42 61l4 3 8-8" />
            </g>
          </g>
        </svg>
      );
    case 'dark':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill="#18181A" />
            <path fill="#2E2E33" d="M50 0h50v50z" />
            <g transform="translate(-4.94 -27.7) scale(1.57)">
              <path fill="#FFFFFF" d="m22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z" />
              <path fill="#FFFFFF" d="m26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z" />
              <circle cx="48" cy="60" r="11" fill="#10B981" />
              <path fill="none" stroke="#FFFFFF" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="m42 61l4 3 8-8" />
            </g>
          </g>
        </svg>
      );
    case 'tinted':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs>
            <clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath>
            <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#33363D" />
              <stop offset="100%" stopColor="#1E2025" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill={`url(#${grad})`} />
            <path fill="#4B505A" d="M50 0h50v50z" />
            <g transform="translate(-4.94 -27.7) scale(1.57)">
              <path fill="#C7CCD6" d="m22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z" />
              <path fill="#C7CCD6" d="m26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z" />
              <circle cx="48" cy="60" r="11" fill="#8C93A0" />
              <path fill="none" stroke="#1E2025" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="m42 61l4 3 8-8" />
            </g>
          </g>
        </svg>
      );
    case 'liquid':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs>
            <clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath>
            <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#E8EEF8" />
              <stop offset="50%" stopColor="#CBD6E8" />
              <stop offset="100%" stopColor="#A8B8D4" />
            </linearGradient>
            <linearGradient id={shine} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.72" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.32" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill={`url(#${grad})`} />
            <path fill="#FFFFFF" fillOpacity="0.42" d="M50 0h50v50z" />
            <rect width="100" height="100" fill={`url(#${shine})`} />
            <g transform="translate(-4.94 -27.7) scale(1.57)">
              <path fill="#FFFFFF" fillOpacity="0.92" d="m22 44h26c1.1 0 2 0.9 2 2v16c0 1.1-0.9 2-2 2h-26c-1.1 0-2-0.9-2-2v-16c0-1.1 0.9-2 2-2z" />
              <path fill="#FFFFFF" fillOpacity="0.92" d="m26 44v-8q0-8 9-8 9 0 9 8v8h-5v-8q0-3-4-3-4 0-4 3v8z" />
              <circle cx="48" cy="60" r="11" fill="#64748B" fillOpacity="0.58" />
              <path fill="none" stroke="#FFFFFF" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="m42 61l4 3 8-8" />
            </g>
            <rect x="1.5" y="1.5" width="97" height="97" rx="20.5" fill="none" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="3" />
          </g>
        </svg>
      );
    case 'note-boy':
      return <NoteBoyMark className="w-12 h-12 shrink-0 drop-shadow-sm" />;
    case 'plain-page':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill="#F4F1E8" />
            <rect width="100" height="20" fill="#E3DEC9" />
            <line x1="18" y1="36" x2="70" y2="36" stroke="#8F8A7C" strokeWidth="5.5" strokeLinecap="round" />
            <line x1="18" y1="52" x2="82" y2="52" stroke="#B6B1A2" strokeWidth="5" strokeLinecap="round" />
            <line x1="18" y1="67" x2="76" y2="67" stroke="#B6B1A2" strokeWidth="5" strokeLinecap="round" />
            <line x1="18" y1="82" x2="54" y2="82" stroke="#C7C2B4" strokeWidth="5" strokeLinecap="round" />
            <rect x="0.75" y="0.75" width="98.5" height="98.5" rx="21.25" fill="none" stroke="#D5D0C1" strokeWidth="1.5" />
          </g>
        </svg>
      );
    case 'journal':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill="#4B6B5C" />
            <rect x="0" y="0" width="22" height="100" fill="#365044" />
            <rect x="34" y="28" width="44" height="14" rx="4" fill="#E6EFEA" fillOpacity="0.9" />
            <rect x="34" y="50" width="28" height="6" rx="3" fill="#E6EFEA" fillOpacity="0.45" />
          </g>
        </svg>
      );
    case 'minimal-fold':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs><clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath></defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill="#334155" />
            <path fill="#64748B" d="M50 0h50v50z" />
          </g>
        </svg>
      );
    case 'weather':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs>
            <clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath>
            <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#155E75" />
              <stop offset="100%" stopColor="#0E7490" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill={`url(#${grad})`} />
            <circle cx="34" cy="34" r="14" fill="#F59E0B" />
            <g stroke="#FBBF24" strokeWidth="3" strokeLinecap="round">
              <line x1="34" y1="12" x2="34" y2="16" />
              <line x1="12" y1="34" x2="16" y2="34" />
              <line x1="18.5" y1="18.5" x2="21.5" y2="21.5" />
              <line x1="49.5" y1="18.5" x2="46.5" y2="21.5" />
            </g>
            <path d="M32 72 H76 C82.5 72 87 67.3 87 61.2 C87 55.6 82.8 51 77.2 50.4 C75.7 42.3 68.7 36.5 60.3 36.5 C52.2 36.5 45.4 42.2 44 50 C37.8 50.5 33 55.5 33 61.8 C33 67.6 32 72 32 72 Z" fill="#F1F5F9" />
            <g stroke="#7DD3FC" strokeWidth="3.6" strokeLinecap="round">
              <line x1="42" y1="79" x2="39" y2="86" />
              <line x1="56" y1="79" x2="53" y2="86" />
              <line x1="70" y1="79" x2="67" y2="86" />
            </g>
          </g>
        </svg>
      );
    case 'utilities':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs>
            <clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath>
            <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#64748B" />
              <stop offset="100%" stopColor="#334155" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill={`url(#${grad})`} />
            <g transform="rotate(-45 50 50)">
              <path fill="#F1F5F9" d="M26.5 43.5 H51.5 A17 17 0 0 1 82.8 42.5 H68.5 A3 3 0 0 0 65.5 45.5 V54.5 A3 3 0 0 0 68.5 57.5 H82.8 A17 17 0 0 1 51.5 56.5 H26.5 A6.5 6.5 0 0 1 26.5 43.5 Z" />
              <circle cx="27.5" cy="50" r="3" fill="#475569" />
            </g>
          </g>
        </svg>
      );
    case 'camera':
      return (
        <svg viewBox="0 0 100 100" className="w-12 h-12 shrink-0 drop-shadow-sm" aria-hidden="true">
          <defs>
            <clipPath id={clip}><rect width="100" height="100" rx="22" /></clipPath>
            <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3F3F46" />
              <stop offset="100%" stopColor="#18181B" />
            </linearGradient>
            <radialGradient id={shine} cx="38%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="45%" stopColor="#1E3A8A" />
              <stop offset="100%" stopColor="#090D16" />
            </radialGradient>
          </defs>
          <g clipPath={`url(#${clip})`}>
            <rect width="100" height="100" fill={`url(#${grad})`} />
            <rect x="16" y="24" width="68" height="54" rx="11" fill="#27272A" stroke="#52525B" strokeWidth="2" />
            <path d="M35 24 L40 16 H60 L65 24 Z" fill="#27272A" stroke="#52525B" strokeWidth="2" strokeLinejoin="round" />
            <circle cx="72" cy="34" r="3.2" fill="#F59E0B" />
            <circle cx="50" cy="52" r="20" fill="#18181B" stroke="#71717A" strokeWidth="3.2" />
            <circle cx="50" cy="52" r="13.5" fill={`url(#${shine})`} />
            <circle cx="45" cy="47" r="3.4" fill="#FFFFFF" fillOpacity="0.65" />
            <circle cx="55.5" cy="57" r="1.6" fill="#93C5FD" fillOpacity="0.55" />
          </g>
        </svg>
      );
  }
}

function IconGrid({
  presets,
  selected,
  busy,
  mac,
  ios,
  onPick,
  columns = 6,
}: {
  presets: readonly AppIconPreset[];
  selected: AppIconSelection;
  busy: boolean;
  mac: boolean;
  ios: boolean;
  onPick: (id: AppIconId) => void;
  columns?: 5 | 6;
}) {
  const { t } = useTranslation(['settings', 'looks', 'notes', 'shell']);
  const gridCols = columns === 5 ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-3 sm:grid-cols-6';
  const adaptiveDefault = mac || ios;
  return (
    <div className={`grid ${gridCols} gap-2`}>
      {presets.map((preset) => {
        const active = preset.id === selected;
        const descKey = ios && preset.iosDescKey
          ? preset.iosDescKey
          : mac && preset.macDescKey
            ? preset.macDescKey
            : preset.descKey;
        return (
          <button
            key={preset.id}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => onPick(preset.id)}
            className={`${SETTINGS_CARD} relative flex-col justify-start gap-1.5 px-1.5 py-2.5 text-center bg-surface-0 ${
              active ? `${SETTINGS_CARD_ON} ring-1 ring-accent/30` : SETTINGS_CARD_REST
            }`}
          >
            {active && (
              <span className="absolute top-1.5 end-1.5 text-accent text-meta leading-none" aria-hidden="true">
                <CheckCircle weight="fill" />
              </span>
            )}
            <AppIconArtwork id={preset.id} adaptiveDefault={adaptiveDefault} />
            <span className="text-compact font-medium text-pn leading-tight w-full text-center break-words">
              {t(preset.nameKey)}
            </span>
            <span className="text-meta text-pn-muted leading-tight w-full text-center break-words">
              {t(descKey)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Three full rows at the fixed 6-column desktop Settings layout. */
const THEME_ICONS_COLLAPSED = 18;

function ThemeIconTile({ entry }: { entry: ShippedThemeIcon }) {
  const Logo = getShippedThemeLogoComponent(entry.id);
  return Logo ? (
    <Logo className="w-12 h-12 shrink-0 drop-shadow-sm" />
  ) : (
    <span
      className="w-12 h-12 shrink-0 rounded-[22%] drop-shadow-sm"
      style={{ backgroundColor: entry.bg }}
      aria-hidden="true"
    />
  );
}

const DISCREET_PRESETS = APP_ICON_PRESETS.filter((p) => p.group === 'discreet');

export function AppIconPicker() {
  const { t } = useTranslation(['settings', 'editor', 'common', 'looks', 'notes']);
  const { icon, status, error, busy } = useAppIcon();
  const [, setLooksReady] = useState(false);
  const [, setThemeLogosReady] = useState(false);
  const [themeQuery, setThemeQuery] = useState('');
  const [themesExpanded, setThemesExpanded] = useState(false);
  const [pendingAndroidIcon, setPendingAndroidIcon] = useState<AppIconId | null>(null);
  const mac = isMac();
  const ios = isIosAppIconPlatform();
  const android = isAndroidAppIconPlatform();
  const adaptiveDefault = mac || ios;
  const themesSupported = appIconThemesSupported();
  const brandPresets = APP_ICON_PRESETS.filter((p) => p.group === 'brand' && (!p.adaptiveOnly || adaptiveDefault));

  useEffect(() => {
    let alive = true;
    void ensureLooksLoaded().then(() => {
      if (alive) setLooksReady(true);
    });
    if (themesSupported) {
      void preloadAllThemeLogos().then(() => {
        if (alive) setThemeLogosReady(true);
      });
    }
    return () => {
      alive = false;
    };
  }, [themesSupported]);

  const handlePickPreset = (next: AppIconId) => {
    if (next === icon) return;
    if (android) {
      setPendingAndroidIcon(next);
      return;
    }
    void setAppIcon(next);
  };

  const activeThemeId = themeIdFromAppIcon(icon);
  const trimmedQuery = themeQuery.trim();
  const visibleThemeIcons = useMemo(() => {
    if (!themesSupported) return [];
    if (trimmedQuery) {
      const match = textMatcher(trimmedQuery);
      return SHIPPED_THEME_ICONS.filter((entry) => match(entry.name));
    }
    if (themesExpanded || SHIPPED_THEME_ICONS.length <= THEME_ICONS_COLLAPSED) {
      return SHIPPED_THEME_ICONS;
    }
    const base = SHIPPED_THEME_ICONS.slice(0, THEME_ICONS_COLLAPSED);
    if (activeThemeId && !base.some((entry) => entry.id === activeThemeId)) {
      const activeEntry = SHIPPED_THEME_ICONS.find((entry) => entry.id === activeThemeId);
      if (activeEntry) {
        return [activeEntry, ...base.slice(0, THEME_ICONS_COLLAPSED - 1)];
      }
    }
    return base;
  }, [themesSupported, trimmedQuery, themesExpanded, activeThemeId]);

  const noteKey =
    status?.note === 'bundle_readonly'
      ? 'system.appIcon.noteBundleReadonly'
      : status?.note === 'wayland_relaunch'
        ? 'system.appIcon.noteWaylandRelaunch'
        : status?.note === 'windows_pinned'
          ? 'system.appIcon.noteWindowsPinned'
          : status?.note === 'no_shortcuts'
            ? 'system.appIcon.noteWindowsNoShortcuts'
            : status?.note === 'android_restart'
              ? 'system.appIcon.noteAndroidRestart'
              : status
                ? 'system.appIcon.applied'
                : null;

  const descKey = ios
    ? 'system.appIcon.iosDesc'
    : android
      ? 'system.appIcon.androidDesc'
      : 'system.appIconDesc';

  const hintKey = ios
    ? 'system.appIcon.iosHint'
    : android
      ? 'system.appIcon.androidHint'
      : 'system.appIcon.timingHint';

  const pendingAndroidLabelKey = pendingAndroidIcon ? ANDROID_DISGUISE_LABEL_KEYS[pendingAndroidIcon] : undefined;

  return (
    <section data-setting="system.appIcon" className="space-y-2">
      <SectionEyebrow icon={AppWindow}>{t('system.appIconTitle')}</SectionEyebrow>
      <div className={`${SETTINGS_GROUP} bg-surface-2`}>
        <div className="p-3.5 space-y-3.5">
          <p className={SETTINGS_HELP}>{t(descKey)}</p>

          <div className="space-y-1.5">
            <p className="text-small font-medium text-pn-soft">{t('system.appIcon.groupBrand')}</p>
            <IconGrid presets={brandPresets} selected={icon} busy={busy} mac={mac} ios={ios} onPick={handlePickPreset} columns={brandPresets.length === 5 ? 5 : 6} />
          </div>

          <div className="space-y-1.5">
            <p className="text-small font-medium text-pn-soft">{t('system.appIcon.groupDiscreet')}</p>
            <IconGrid presets={DISCREET_PRESETS} selected={icon} busy={busy} mac={mac} ios={ios} onPick={handlePickPreset} columns={6} />
          </div>

          {themesSupported && (
          <div className="space-y-2 pt-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <p className="text-small font-medium text-pn-soft">{t('system.appIcon.groupThemes')}</p>
                <span className="text-meta text-pn-muted bg-surface-0 border border-divider rounded-full px-2 py-0.5 tabular-nums leading-none">
                  {SHIPPED_THEME_ICONS.length}
                </span>
              </div>
              <div className="flex min-w-0 w-44 sm:w-52">
                <ListSearchInput
                  value={themeQuery}
                  onChange={setThemeQuery}
                  placeholder={t('system.appIcon.searchThemeIcons')}
                />
              </div>
            </div>

            {visibleThemeIcons.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {visibleThemeIcons.map((entry) => {
                  const selection = themeAppIconId(entry.id);
                  const active = icon === selection;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      title={entry.name}
                      disabled={busy}
                      aria-pressed={active}
                      onClick={() => void setAppIcon(selection)}
                      className={`${SETTINGS_CARD} relative flex-col justify-start gap-1.5 px-1.5 py-2.5 text-center bg-surface-0 ${
                        active ? `${SETTINGS_CARD_ON} ring-1 ring-accent/30` : SETTINGS_CARD_REST
                      }`}
                    >
                      {active && (
                        <span className="absolute top-1.5 end-1.5 text-accent text-meta leading-none" aria-hidden="true">
                          <CheckCircle weight="fill" />
                        </span>
                      )}
                      <ThemeIconTile entry={entry} />
                      <span className="text-compact font-medium text-pn leading-tight w-full text-center break-words">
                        {entry.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-small text-pn-muted text-center py-3">{t('common:state.noResults')}</p>
            )}

            {!trimmedQuery && SHIPPED_THEME_ICONS.length > THEME_ICONS_COLLAPSED && (
              <div className="flex justify-center pt-0.5">
                <Button
                  icon={themesExpanded ? <CaretUp aria-hidden="true" /> : <CaretDown aria-hidden="true" />}
                  aria-expanded={themesExpanded}
                  onClick={() => setThemesExpanded((v) => !v)}
                >
                  {themesExpanded
                    ? t('editor:codeBlock.showLess')
                    : t('system.appIcon.showAllThemeIcons', { count: SHIPPED_THEME_ICONS.length })}
                </Button>
              </div>
            )}
          </div>
          )}

          {error ? (
            <Callout tone="danger">{t('system.appIcon.error')}</Callout>
          ) : noteKey ? (
            <Callout tone={noteKey === 'system.appIcon.applied' ? 'success' : 'info'}>{t(noteKey)}</Callout>
          ) : (
            <p className={SETTINGS_HELP}>{t(hintKey)}</p>
          )}
        </div>
      </div>

      {pendingAndroidIcon && (
        <ConfirmModal
          layer="z-[60]"
          variant="info"
          title={t('system.appIcon.androidConfirmTitle')}
          confirmLabel={t('system.appIcon.androidConfirmAction')}
          onConfirm={() => void setAppIcon(pendingAndroidIcon)}
          onClose={() => setPendingAndroidIcon(null)}
        >
          <div className="space-y-3">
            <div className="flex justify-center">
              <AppIconArtwork id={pendingAndroidIcon} />
            </div>
            <p>{t('system.appIcon.androidConfirmBody')}</p>
            {pendingAndroidLabelKey && (
              <p className="text-pn">
                {t('system.appIcon.androidConfirmLabel', { label: t(pendingAndroidLabelKey) })}
              </p>
            )}
          </div>
        </ConfirmModal>
      )}
    </section>
  );
}
