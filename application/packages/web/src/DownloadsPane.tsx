import { useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  AndroidLogo,
  AppleLogo,
  ArrowSquareOut,
  CaretDown,
  CheckCircle,
  Cube,
  Desktop,
  DeviceMobile,
  Devices,
  GithubLogo,
  LockSimple,
  Package,
  Plug,
  PuzzlePiece,
  WindowsLogo,
} from './icons';
import { APP_STORE_URL, PLAY_STORE_URL } from './hosts';
import {
  ANDROID_APK_URL,
  detectCurrentOs,
  GITHUB_RELEASES_URL,
  HOMEBREW_CMD,
  LINUX_BUILDS,
  MAC_DMG_URL,
  OBTAINIUM_ADD_URL,
  OBTAINIUM_SITE_URL,
  OBTAINIUM_SOURCE_URL,
  useLinuxArch,
  usePlatformVersions,
  WINDOWS_SETUP_URL,
  WINGET_CMD,
  ZAPSTORE_LISTING_URL,
  ZAPSTORE_SITE_URL,
  type DownloadOs,
  type LinuxArch,
} from './downloadLinks';
import { openExternal } from './openExternal';
import { activeLocale } from './languages';
import { helpPath } from './localeRoutes';
import { NinjaIcon } from './NinjaIcon';
import { handleNinjaHelpClick } from './ninjaHelpOpener';
import { siteHref } from './siteLinks';
import { usePaneTab } from './settingsPaneTab';
import {
  ROW_TITLE,
  SectionEyebrow,
  SETTINGS_CARD,
  SETTINGS_CARD_ON,
  SETTINGS_CARD_REST,
  SETTINGS_GROUP,
  SETTINGS_HELP,
  SettingsTabStrip,
  settingsTabClass,
} from './settingsUI';
import { Badge, Button, Callout, SettingsTabLabel, TerminalBlock } from './ui';
import { useAvailableUpdate } from './updateAvailable';
import { SCOOP_SWITCH_CMD, openDesktopDownloads } from './DesktopUpdater';
import { useCopyToClipboard } from './clipboard';
import { isTouchOnly } from './touchOnly';
import { VERSION } from './version';

type DownloadsTab = 'extension' | 'plugins' | 'apps';

function directUrlForOs(os: DownloadOs | null, linuxArch: LinuxArch | null): string {
  if (os === 'macOS') return MAC_DMG_URL;
  if (os === 'Windows') return WINDOWS_SETUP_URL;
  if (os === 'Linux') return LINUX_BUILDS[linuxArch ?? 'x86_64'].appimage;
  if (os === 'iOS') return APP_STORE_URL;
  if (os === 'Android') return ANDROID_APK_URL;
  return GITHUB_RELEASES_URL;
}

function ShaLink({ href, label }: { href: string; label: string }) {
  const { t } = useTranslation('landing');
  return (
    <a
      href={`${href}.sha256`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('downloads.checksumAria', { label })}
      className="inline-flex shrink-0 items-center gap-1 text-meta text-pn-muted hover:text-accent transition"
    >
      <LockSimple size={12} aria-hidden="true" />
      <span>SHA-256</span>
    </a>
  );
}

function AppsDownloadTab() {
  const { t } = useTranslation(['settings', 'landing', 'common', 'auth']);
  const versions = usePlatformVersions(true);
  const currentOs = detectCurrentOs();
  const linuxArch = useLinuxArch();
  const update = useAvailableUpdate();
  const updateVersion = update?.version;
  const { copy, copied } = useCopyToClipboard();
  const [expanded, setExpanded] = useState<'linux' | 'android' | null>(
    currentOs === 'Linux' ? 'linux' : currentOs === 'Android' ? 'android' : null,
  );
  const [showOtherArch, setShowOtherArch] = useState(false);
  const [pkgOpen, setPkgOpen] = useState(true);

  const linuxSecondArch: LinuxArch = linuxArch === 'aarch64' ? 'x86_64' : 'aarch64';
  const linuxArchShown: LinuxArch[] =
    linuxArch === null || showOtherArch ? [linuxArch ?? 'x86_64', linuxSecondArch] : [linuxArch];

  const platformCard = (opts: {
    os: DownloadOs;
    icon: ReactNode;
    title: string;
    subtitle: string;
    version?: string;
    active?: boolean;
    onClick: () => void;
    trailing?: ReactNode;
  }) => {
    const isCurrent = currentOs === opts.os;
    return (
      <button
        type="button"
        onClick={opts.onClick}
        aria-expanded={opts.active}
        className={`${SETTINGS_CARD} ${opts.active || isCurrent ? SETTINGS_CARD_ON : SETTINGS_CARD_REST} text-body flex items-center gap-3 p-3 text-start transition hover:border-accent/50 cursor-pointer`}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-accent">
          {opts.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={ROW_TITLE}>{opts.title}</span>
            {isCurrent && <Badge tone="info">{t('settings:devices.thisDevice')}</Badge>}
          </span>
          <span className="mt-0.5 block text-meta text-pn-muted truncate">
            {opts.subtitle}
            {opts.version ? ` · v${opts.version}` : ''}
          </span>
        </span>
        {opts.trailing}
      </button>
    );
  };

  return (
    <div data-setting="downloads.apps" className="@container flex-1 min-h-0 overflow-y-auto px-6 pb-6 pt-4 flex flex-col gap-5">
      <p className={SETTINGS_HELP}>{t('settings:downloads.appsIntro')}</p>

      {updateVersion && (
        <Callout
          tone="info"
          title={`${t('common:updateToast.available')}: v${updateVersion}`}
          action={
            update?.channel === 'scoop' ? (
              <Button variant="primary" action="copy" onClick={() => copy(SCOOP_SWITCH_CMD, 'scoop')}>
                {copied === 'scoop' ? t('auth:copied') : t('common:updateToast.copyCommand')}
              </Button>
            ) : (
              <Button
                variant="primary"
                action="download"
                onClick={() => update?.channel === 'deb'
                  ? void openDesktopDownloads()
                  : openExternal(directUrlForOs(currentOs, linuxArch))}
              >
                {t('common:updateToast.download')}
              </Button>
            )
          }
        >
          {t('settings:downloads.runningVersion', { version: VERSION })}
        </Callout>
      )}

      {/* Platform cards: on phones/tablets put Phones & tablets first (SE-47). */}
      <div className="flex flex-col gap-5">
      {/* Desktop apps */}
      <section className={`flex flex-col gap-2.5 ${isTouchOnly() ? 'order-2' : ''}`}>
        <SectionEyebrow icon={Desktop}>{t('settings:downloads.desktop')}</SectionEyebrow>
        <div className="grid grid-cols-1 @md:grid-cols-3 gap-2">
          {platformCard({
            os: 'macOS',
            icon: <AppleLogo size={20} weight="fill" aria-hidden="true" />,
            title: 'macOS',
            subtitle: '.dmg',
            version: versions.macOS,
            onClick: () => openExternal(MAC_DMG_URL),
          })}
          {platformCard({
            os: 'Windows',
            icon: <WindowsLogo size={19} weight="fill" aria-hidden="true" />,
            title: 'Windows',
            subtitle: '.exe',
            version: versions.Windows,
            onClick: () => openExternal(WINDOWS_SETUP_URL),
          })}
          {platformCard({
            os: 'Linux',
            icon: <Cube size={20} aria-hidden="true" />,
            title: 'Linux',
            subtitle: 'AppImage / .deb',
            version: versions.Linux,
            active: expanded === 'linux',
            onClick: () => setExpanded((cur) => (cur === 'linux' ? null : 'linux')),
            trailing: (
              <CaretDown
                aria-hidden="true"
                className={`shrink-0 text-pn-muted transition-transform ${expanded === 'linux' ? 'rotate-180' : ''}`}
              />
            ),
          })}
        </div>

        {expanded === 'linux' && (
          <div className={SETTINGS_GROUP}>
            <p className="px-3.5 py-2.5 text-meta text-pn-soft">
              {t('landing:downloads.linuxRequirement')}
            </p>
            {linuxArchShown.map((arch) => {
              const build = LINUX_BUILDS[arch];
              return (
                <div key={arch} className="px-3.5 py-3 flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-small font-semibold text-accent">{t(`landing:${build.label}`)}</p>
                      <p className="text-meta text-pn-muted">{t(`landing:${build.desc}`)}</p>
                    </div>
                    {linuxArch === arch && (
                      <Badge tone="success" icon={<CheckCircle weight="fill" aria-hidden="true" />}>
                        {t('landing:downloads.linuxDetected')}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-divider bg-surface-1 px-3 py-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-small font-semibold text-pn">AppImage</span>
                          <Badge tone="success">{t('landing:downloads.recommended')}</Badge>
                        </div>
                        <p className="text-meta text-pn-muted">{t('landing:downloads.linuxAppImageDesc')}</p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <ShaLink href={build.appimage} label={`Linux AppImage (${arch})`} />
                        <Button variant="primary" action="download" onClick={() => openExternal(build.appimage)}>
                          {t('common:updateToast.download')}
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-divider bg-surface-1 px-3 py-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-small font-semibold text-pn">.deb</span>
                          <Badge tone="warning">{t('landing:downloads.manualUpdates')}</Badge>
                        </div>
                        <p className="text-meta text-pn-muted">{t('landing:downloads.linuxDebDesc')}</p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <ShaLink href={build.deb} label={`Linux .deb (${arch})`} />
                        <Button variant="secondary" action="download" onClick={() => openExternal(build.deb)}>
                          {t('common:updateToast.download')}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {linuxArch !== null && !showOtherArch && (
              <button
                type="button"
                onClick={() => setShowOtherArch(true)}
                className="flex w-full items-center gap-2 px-3.5 py-2.5 text-small font-medium text-accent hover:bg-surface-1 transition cursor-pointer"
              >
                <CaretDown size={14} aria-hidden="true" />
                <span>{t('landing:downloads.linuxShowOther', { arch: t(`landing:${LINUX_BUILDS[linuxSecondArch].label}`) })}</span>
              </button>
            )}
            <div className="px-3.5 py-3 flex flex-col gap-2">
              <p className="text-meta text-pn-soft">
                <Trans
                  i18nKey="landing:downloads.debFootnote"
                  components={{ highlight: <strong className="font-semibold text-pn" /> }}
                />
              </p>
              {linuxArchShown.map((arch) => (
                <TerminalBlock key={arch} value={`sudo apt install ~/Downloads/${LINUX_BUILDS[arch].debFile}`} copyLabel={t('common:actions.copy')} />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Mobile apps */}
      <section className={`flex flex-col gap-2.5 ${isTouchOnly() ? 'order-1' : ''}`}>
        <SectionEyebrow icon={DeviceMobile}>{t('settings:downloads.phones')}</SectionEyebrow>
        <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2">
          {platformCard({
            os: 'iOS',
            icon: <AppleLogo size={20} weight="fill" aria-hidden="true" />,
            title: 'iOS',
            subtitle: t('landing:downloads.appStore'),
            version: versions.iOS,
            onClick: () => openExternal(APP_STORE_URL),
            trailing: <ArrowSquareOut aria-hidden="true" className="shrink-0 text-pn-muted" />,
          })}
          {platformCard({
            os: 'Android',
            icon: <AndroidLogo size={20} weight="fill" aria-hidden="true" />,
            title: 'Android',
            subtitle: 'Google Play · Zapstore · APK',
            version: versions.Android,
            active: expanded === 'android',
            onClick: () => setExpanded((cur) => (cur === 'android' ? null : 'android')),
            trailing: (
              <CaretDown
                aria-hidden="true"
                className={`shrink-0 text-pn-muted transition-transform ${expanded === 'android' ? 'rotate-180' : ''}`}
              />
            ),
          })}
        </div>

        {expanded === 'android' && (
          <div className={SETTINGS_GROUP}>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-small font-semibold text-pn">Google Play</span>
                  {versions.Play && <span className="font-mono text-meta text-pn-muted">v{versions.Play}</span>}
                  <Badge tone="success">{t('landing:downloads.autoUpdates')}</Badge>
                </div>
                <p className="text-meta text-pn-muted mt-0.5">{t('landing:downloads.playDesc')}</p>
              </div>
              <Button variant="secondary" icon={<ArrowSquareOut aria-hidden="true" />} onClick={() => openExternal(PLAY_STORE_URL)}>
                Google Play
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <a href={ZAPSTORE_SITE_URL} target="_blank" rel="noopener noreferrer" className="text-small font-semibold text-pn hover:underline">
                    Zapstore
                  </a>
                  {versions.Android && <span className="font-mono text-meta text-pn-muted">v{versions.Android}</span>}
                  <Badge tone="success">{t('landing:downloads.recommended')}</Badge>
                  <Badge tone="success">{t('landing:downloads.autoUpdates')}</Badge>
                </div>
                <p className="text-meta text-pn-muted mt-0.5">
                  <Trans
                    i18nKey="landing:downloads.zapstoreDesc"
                    components={{ rec: <strong className="font-semibold text-pn" /> }}
                  />
                </p>
              </div>
              <Button variant="primary" icon={<ArrowSquareOut aria-hidden="true" />} onClick={() => openExternal(ZAPSTORE_LISTING_URL)}>
                Zapstore
              </Button>
            </div>
            <div className="flex flex-col gap-2 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a href={OBTAINIUM_SITE_URL} target="_blank" rel="noopener noreferrer" className="text-small font-semibold text-pn hover:underline">
                      Obtainium
                    </a>
                    {versions.Android && <span className="font-mono text-meta text-pn-muted">v{versions.Android}</span>}
                    <Badge tone="success">{t('landing:downloads.autoUpdates')}</Badge>
                  </div>
                  <p className="text-meta text-pn-muted mt-0.5">{t('landing:downloads.obtainiumDesc')}</p>
                </div>
                <Button variant="secondary" icon={<ArrowSquareOut aria-hidden="true" />} onClick={() => openExternal(OBTAINIUM_ADD_URL)}>
                  Obtainium
                </Button>
              </div>
              <TerminalBlock value={OBTAINIUM_SOURCE_URL} copyLabel={t('common:actions.copy')} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-small font-semibold text-pn">APK</span>
                  {versions.Android && <span className="font-mono text-meta text-pn-muted">v{versions.Android}</span>}
                  <Badge tone="warning">{t('landing:downloads.manualUpdates')}</Badge>
                </div>
                <p className="text-meta text-pn-muted mt-0.5">{t('landing:downloads.apkDesc')}</p>
              </div>
              <div className="flex items-center gap-2.5">
                <ShaLink href={ANDROID_APK_URL} label="Android APK" />
                <Button variant="secondary" action="download" onClick={() => openExternal(ANDROID_APK_URL)}>
                  {t('common:updateToast.download')}
                </Button>
              </div>
            </div>
            <p className="px-3.5 py-2.5 text-meta text-pn-muted">{t('landing:downloads.apkFootnote')}</p>
          </div>
        )}
      </section>
      </div>

      {/* Package managers (Homebrew / winget) */}
      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setPkgOpen((v) => !v)}
          aria-expanded={pkgOpen}
          className="inline-flex items-center gap-2 self-start text-small font-medium text-accent hover:underline cursor-pointer"
        >
          <Package size={16} aria-hidden="true" />
          <span>{t('landing:downloads.pkgToggle', { platforms: 'Homebrew, winget' })}</span>
          <CaretDown size={13} aria-hidden="true" className={`transition-transform ${pkgOpen ? 'rotate-180' : ''}`} />
        </button>
        {pkgOpen && (
          <div className={SETTINGS_GROUP}>
            <div className="px-3.5 py-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-small">
                <AppleLogo weight="fill" className="text-accent" aria-hidden="true" />
                <span className="font-semibold text-pn">macOS (Homebrew)</span>
                <Badge tone="success">{t('landing:downloads.autoUpdates')}</Badge>
              </div>
              <p className="text-meta text-pn-muted">{t('landing:downloads.pkgBrewDesc')}</p>
              <TerminalBlock value={HOMEBREW_CMD} copyLabel={t('common:actions.copy')} />
            </div>
            <div className="px-3.5 py-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-small">
                <WindowsLogo weight="fill" className="text-accent" aria-hidden="true" />
                <span className="font-semibold text-pn">Windows (winget)</span>
                <Badge tone="success">{t('landing:downloads.autoUpdates')}</Badge>
              </div>
              <p className="text-meta text-pn-muted">{t('landing:downloads.pkgWingetDesc')}</p>
              <TerminalBlock value={WINGET_CMD} copyLabel={t('common:actions.copy')} />
            </div>
            <p className="px-3.5 py-2.5 text-meta text-pn-muted">{t('landing:downloads.pkgFootnote')}</p>
          </div>
        )}
      </section>

      {/* Signed releases archive */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider bg-surface-1 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-small font-medium text-pn">{t('landing:downloads.availability')}</p>
          <a
            href={siteHref(`${helpPath(activeLocale())}/verify-download`)}
            data-pn-ninja-help="verify-download"
            onClick={(e) => handleNinjaHelpClick(e, 'verify-download')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-meta text-pn-muted hover:text-accent hover:underline transition"
          >
            <NinjaIcon size={14} tone="real" className="shrink-0" />
            <span>{t('landing:downloads.githubNote')}</span>
          </a>
        </div>
        <Button variant="secondary" icon={<GithubLogo aria-hidden="true" />} onClick={() => openExternal(GITHUB_RELEASES_URL)}>
          {t('landing:downloads.githubLink')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Settings > Downloads: Browser extension, Plugins, and Apps on three tabs of
 * one pane so every download (extension, on-device plugins, and desktop/mobile
 * installers) lives straight inside the app.
 */
export function DownloadsPane({
  initialTab,
  extension,
  plugins,
}: {
  initialTab?: string;
  extension: ReactNode;
  plugins?: ReactNode;
}) {
  const { t } = useTranslation(['shell', 'notes', 'settings']);
  const [tab, setTab] = usePaneTab<DownloadsTab>(
    'downloads',
    initialTab === 'plugins' && plugins
      ? 'plugins'
      : initialTab === 'apps'
        ? 'apps'
        : initialTab === 'extension'
          ? 'extension'
          : isTouchOnly()
            ? 'apps'
            : 'extension',
  );
  const tabs: { id: DownloadsTab; label: string; shortLabel?: string; icon: ReactNode }[] = [
    { id: 'extension', label: t('shell:apps.title'), shortLabel: t('shell:apps.railLabel'), icon: <PuzzlePiece aria-hidden="true" /> },
    ...(plugins ? [{ id: 'plugins' as const, label: t('notes:settings.pluginsLabel'), icon: <Plug aria-hidden="true" /> }] : []),
    { id: 'apps', label: t('settings:downloads.appsTab'), icon: <Devices aria-hidden="true" /> },
  ];
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <SettingsTabStrip role="tablist" aria-label={t('shell:tagsRail.downloads')} className="shrink-0 px-4 sm:px-6">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)}
            className={settingsTabClass(tab === tb.id)}
          >
            {tb.icon}
            <span>{tb.shortLabel ? <SettingsTabLabel full={tb.label} short={tb.shortLabel} /> : tb.label}</span>
          </button>
        ))}
      </SettingsTabStrip>
      {tab === 'plugins' && plugins ? <div data-setting="downloads.plugins" className="flex flex-col flex-1 min-h-0">{plugins}</div> : tab === 'apps' ? <AppsDownloadTab /> : extension}
    </div>
  );
}
