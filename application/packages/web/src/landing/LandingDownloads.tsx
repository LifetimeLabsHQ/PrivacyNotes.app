import { Trans, useTranslation } from 'react-i18next';
import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from 'react';
import { AndroidLogo, AppleLogo, Archive, ArrowUpRight, CaretDown, CheckCircle, Cube, GithubLogo, LockSimple, Package, WindowsLogo } from '../icons';
import { CmdBlock } from '../LandingCmdBlock';
import { KEY_OS } from '../shortcutMatch';
import { Kbd } from '../ui';
import { installLinks } from '../extensionStores';
import { helpPath } from '../localeRoutes';
import { HelpChip } from '../HelpChip';
import { activeLocale } from '../languages';
import { APP_STORE_URL, PLAY_STORE_URL } from '../hosts';
import { ANDROID_APK_URL, GITHUB_RELEASES_URL, HOMEBREW_CMD, LINUX_BUILDS, MAC_DMG_URL, OBTAINIUM_ADD_URL, OBTAINIUM_SITE_URL, OBTAINIUM_SOURCE_URL, WINDOWS_SETUP_URL, WINGET_CMD, ZAPSTORE_LISTING_URL, ZAPSTORE_SITE_URL } from '../downloadLinks';
import type { LinuxArch, usePlatformVersions } from '../downloadLinks';
import { CtaPair, Kicker } from './shared';

/**
 * The digest link at the end of a download row: a padlock, the word, and a new tab. Every
 * release pipeline publishes a `.sha256` beside every artifact it serves, on every
 * platform, so the URL is always the download URL plus a suffix.
 *
 * A new tab, because the digest is a plain-text file the browser renders in place:
 * same-tab would replace the download page with a bare line of hex and leave the reader to
 * find their way back to the build they came for.
 *
 * `relative` is load-bearing. Both callers stretch their own download link across the
 * whole row with an `::after`, so without a stacking context of its own this link would
 * sit underneath it and never take the click.
 */
function ChecksumLink({ href, label, className }: { href: string; label: string; className?: string }) {
  const { t } = useTranslation('landing');
  return (
    <a
      href={`${href}.sha256`}
      target="_blank"
      rel="noopener"
      aria-label={t('downloads.checksumAria', { label })}
      className={`relative flex shrink-0 items-center gap-1 font-mono text-meta text-accent transition hover:opacity-80${className ? ` ${className}` : ''}`}
    >
      <LockSimple weight="fill" aria-hidden="true" />
      sha256
    </a>
  );
}

/**
 * One row in the Linux download disclosure: the format link, its one-line description,
 * and the digest CI publishes beside every artifact, so a download from this page can be
 * checked without trusting this page. The `.sha256` sibling names the R2 object rather
 * than the local build file, so `sha256sum -c` works on the file as it was downloaded.
 *
 * The row is a div rather than an anchor because it now holds two links, and an anchor
 * may not nest one. The format link stretches back over the whole row, so the click
 * target is exactly what it was, and the digest link sits above it on its own layer.
 */
function LinuxDl({ href, label, desc, icon, recommended, divider }: {
  href: string; label: string; desc: string; icon: ReactNode; recommended?: boolean; divider?: boolean;
}) {
  const { t } = useTranslation('landing');
  return (
    <div
      className={`relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 hover:bg-[var(--wl-ink)]/5${divider ? ' border-t border-[var(--wl-ink)]/10' : ''}`}
    >
      <a href={href} className="flex items-center gap-2 font-semibold text-[var(--wl-ink)] after:absolute after:inset-0">
        <span aria-hidden="true" className="shrink-0 text-accent">{icon}</span>
        {label}
      </a>
      {recommended && (
        <span className="shrink-0 rounded-full border border-[var(--wl-emerald)]/30 bg-[var(--wl-tint-green)] px-2.5 py-1 text-small font-semibold text-[var(--wl-emerald)]">
          {t('downloads.recommended')}
        </span>
      )}
      <span className="flex items-center gap-3 sm:ms-auto">
        <span className="text-body text-[var(--wl-sub)]">{desc}</span>
        <ChecksumLink href={href} label={label} />
      </span>
    </div>
  );
}

/**
 * The green or amber chip beside a download route, answering the one thing the route's
 * own name cannot: who installs the next version. Green means the app does it, amber
 * means the reader does. Every route in the downloads section carries one, so somebody
 * who reads no prose at all still learns which routes keep themselves current, and a
 * route with no chip reads as an oversight rather than as a route with nothing to say.
 */
function UpdatePill({ auto }: { auto: boolean }) {
  const { t } = useTranslation('landing');
  return auto ? (
    <span className="whitespace-nowrap rounded-full bg-[var(--wl-tint-green)] px-2 py-0.5 text-small font-semibold text-[var(--wl-emerald)]">{t('downloads.autoUpdates')}</span>
  ) : (
    <span className="whitespace-nowrap rounded-full bg-[var(--wl-tint-amber)] px-2 py-0.5 text-small font-semibold text-[var(--wl-amber-text)]">{t('downloads.manualUpdates')}</span>
  );
}

/**
 * One `sudo apt install` line in the Linux disclosure's update footnote, labelled with the
 * architecture it belongs to. The label carries the same weight, size and accent colour as
 * the architecture heading in the artifact list above, because it names the same thing and a
 * reader scans down for the one that matches. It is labelled rather than bare, and follows the same
 * `linuxArchShown` set as the download rows above, because the filenames differ by one token
 * and the failure mode for picking wrong is unreadable: installing the arm64 `.deb` on an x86
 * machine dies deep in apt's dependency solver (foreign-arch deps are "not installable", plus
 * a conflict against the installed native package), which reads as a broken package rather
 * than as the wrong download.
 *
 * Soft-wrap rather than scroll: at this card width the command is ~40px too long, and a
 * horizontal scroller hides the tail of the filename, which is the part that has to be right.
 * The wrap falls at the space before the path and never enters the DOM, so a copy still
 * yields one line.
 */
function DebCmd({ arch, file }: { arch: string; file: string }) {
  return (
    <>
      <div className="mt-2.5 font-semibold text-accent">{arch}</div>
      <CmdBlock className="mt-1" cmd={`sudo apt install ~/Downloads/${file}`} />
    </>
  );
}

/**
 * One package-manager row inside the downloads disclosure: platform icon, the OS name
 * with the tool in brackets, a one-line note, then the command.
 *
 * The command block is CmdBlock, shared with DebCmd, so /download keeps a single way
 * of presenting a shell command: one rounded mono block, one copy button.
 */
function PkgCmd({ icon, name, tool, selfUpdates, desc, cmd, divider }: {
  icon: ReactNode; name: string; tool: string; selfUpdates: boolean; desc: string; cmd: string; divider?: boolean;
}) {
  return (
    <div className={`px-4 py-3${divider ? ' border-t border-[var(--wl-ink)]/10' : ''}`}>
      <span className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--wl-ink)]">
        <span aria-hidden="true" className="shrink-0 text-accent">{icon}</span>
        <span>{name} <span className="font-normal text-[var(--wl-sub)]">({tool})</span></span>
        <UpdatePill auto={selfUpdates} />
      </span>
      <span className="mt-0.5 block text-body text-[var(--wl-sub)]">{desc}</span>
      <CmdBlock className="mt-2" cmd={cmd} />
    </div>
  );
}

/** Tux, drawn multi-path so the feet and beak can carry the brand amber.
 *  Landing-only. The colors are canonical and fixed: the platform tiles
 *  keep their light tints in BOTH modes (see DownloadTile's tileBg doc),
 *  so the black body always sits on the light tan - an inverted cream
 *  penguin was tried on 2026-08-25 and rejected the same hour. */
function TuxMark({ size = 46 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="8.6" cy="21" rx="2.5" ry="1.4" fill="#E08A0B" />
      <ellipse cx="15.4" cy="21" rx="2.5" ry="1.4" fill="#E08A0B" />
      <path d="M12 2.2c-3.1 0-5 2.6-5 6 0 2-.9 3.2-.9 5.6 0 3.4 2.6 6.4 5.9 6.4s5.9-3 5.9-6.4c0-2.4-.9-3.6-.9-5.6 0-3.4-1.9-6-5-6z" fill="#171717" />
      <ellipse cx="12" cy="14.4" rx="3.1" ry="4.4" fill="#ffffff" />
      <ellipse cx="9.9" cy="7.8" rx="1.3" ry="1.8" fill="#ffffff" />
      <ellipse cx="14.1" cy="7.8" rx="1.3" ry="1.8" fill="#ffffff" />
      <circle cx="10.2" cy="8.3" r="0.7" fill="#171717" />
      <circle cx="13.8" cy="8.3" r="0.7" fill="#171717" />
      <path d="M10.5 9.8h3l-1.5 1.8z" fill="#E08A0B" />
    </svg>
  );
}

/**
 * The extension's three shortcuts, as the homepage's extension band shows
 * them: the letter and the label key. Control and Shift on Mac, Alt and Shift
 * elsewhere. Spec: packages/extension/wxt.config.ts (`commands`)
 */
const EXTENSION_KEYS = [
  { key: 'S', label: 'downloads.extensionKeyOpen' },
  { key: 'L', label: 'downloads.extensionKeyLogin' },
  { key: 'B', label: 'downloads.extensionKeyBookmark' },
] as const;

function DownloadTile({
  href,
  icon,
  name,
  tileBg,
  iconColor,
  onClick,
  expanded,
  version,
  note,
  ariaLabel: ariaOverride,
  compact = false,
}: {
  href?: string;
  icon: ReactNode;
  name: string;
  /** Tile fill for BOTH modes: the platform tiles keep their light tints
   *  in dark (decided 2026-08-25) so the brand icons - Tux's canonical
   *  black body above all - never sit on a near-black card. Icon colors
   *  must therefore work on a light ground in both modes. A tile with no
   *  destination is the exception and renders dim and dashed below. */
  tileBg?: string;
  iconColor?: string;
  onClick?: () => void;
  expanded?: boolean;
  version?: string;
  /** Fills the version slot on a tile that has no version manifest to read.
   *  The App Store owns the iOS version and publishes no manifest we could
   *  poll, so that tile names the store instead of leaving the line blank. */
  note?: string;
  /** The tile's name for a screen reader, in place of "Download for X",
   *  which is wrong for a store listing (the browser extension row). */
  ariaLabel?: string;
  /** Tighter tile for a longer row (the browser extension links). */
  compact?: boolean;
}) {
  const { t } = useTranslation('landing');
  const outer = compact ? 'w-16 gap-1.5' : 'w-20 gap-2.5';
  const box = compact ? 'h-14 w-14 rounded-xl' : 'h-[72px] w-[72px] rounded-2xl';
  const labelCls = compact ? 'text-compact whitespace-nowrap' : 'text-body';
  if (!href && !onClick) {
    return (
      <div className={`flex ${outer} flex-col items-center`}>
        <span
          aria-hidden="true"
          className={`inline-flex ${box} items-center justify-center border-2 border-dashed border-[var(--wl-ink)]/15 bg-[var(--wl-tint)] text-[var(--wl-sub)] [&_img]:opacity-50`}
        >
          {icon}
        </span>
        <span className={`${labelCls} font-semibold text-[var(--wl-sub)]`}>{name}</span>
        {note && <span className="h-3.5 font-mono text-meta text-[var(--wl-muted)]">{note}</span>}
      </div>
    );
  }
  // No parentheses around the version: the accessible name must CONTAIN the
  // visible text ("macOS v0.448.0"), and "(v0.448.0)" breaks the substring.
  // Same rule for a note, which sits in the same slot and is equally visible.
  const suffix = version ? ` v${version}` : note ? ` ${note}` : '';
  const ariaLabel = `${ariaOverride ?? t('downloads.tileAria', { name })}${suffix}`;
  const tile = (
    <>
      <span
        aria-hidden="true"
        className={`pn-fx-conic-tile inline-flex ${box} items-center justify-center`}
        style={{ '--tile-bg-l': tileBg, color: iconColor } as CSSProperties}
      >
        {icon}
      </span>
      <span className={`${labelCls} font-semibold text-[var(--wl-ink)]`}>{name}</span>
      {(!compact || version || note) && (
        <span className="h-3.5 font-mono text-meta text-[var(--wl-muted)]">{version ? `v${version}` : note}</span>
      )}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-expanded={expanded}
        aria-label={ariaLabel}
        className={`group flex ${outer} cursor-pointer flex-col items-center`}
      >
        {tile}
      </button>
    );
  }
  return (
    <a href={href} aria-label={ariaLabel} className={`group flex ${outer} flex-col items-center`}>
      {tile}
    </a>
  );
}

/* ── Downloads ─────────────────────────────────────────
    One framed panel, the way to get the app: the platforms, the
    routes and the call to action in its footer. Unframed, the
    centered stack floated between the Markdown slab and the
    Under-the-hood card. */
export function LandingDownloads({
  platformVersions,
  linuxOpen,
  setLinuxOpen,
  androidOpen,
  setAndroidOpen,
  pkgOpen,
  setPkgOpen,
  linuxArch,
  linuxOtherArch,
  setLinuxOtherArch,
  linuxSecondArch,
  linuxArchShown,
  onOpenAuth,
}: {
  platformVersions: ReturnType<typeof usePlatformVersions>;
  linuxOpen: boolean;
  setLinuxOpen: Dispatch<SetStateAction<boolean>>;
  androidOpen: boolean;
  setAndroidOpen: Dispatch<SetStateAction<boolean>>;
  pkgOpen: boolean;
  setPkgOpen: Dispatch<SetStateAction<boolean>>;
  linuxArch: LinuxArch | null;
  linuxOtherArch: boolean;
  setLinuxOtherArch: Dispatch<SetStateAction<boolean>>;
  linuxSecondArch: LinuxArch;
  linuxArchShown: LinuxArch[];
  onOpenAuth: (intent: 'create' | 'login') => void;
}) {
  const { t } = useTranslation('landing');
  return (
    <div id="downloads" className="mx-auto mt-8 sm:mt-10 mb-14 scroll-mt-24 text-center rounded-3xl border-2 border-accent/40 bg-[var(--wl-tint-blue-deep)] px-5 pt-12 pb-10 sm:px-10 sm:pt-14">
      <Kicker>{t('landing:header.downloads')}</Kicker>
      <h2 className="text-display-3 sm:text-display-4 font-black tracking-tight text-[var(--wl-ink)]">
        {t('downloads.heading')}
      </h2>
      {/* Below sm the row is width-capped to three tiles, so the five
          platforms always wrap 3+2. Uncapped, widths between about 420
          and 500px wrapped 4+1, one orphan tile under the row. */}
      <div className="mx-auto mt-9 flex max-w-[22rem] flex-wrap justify-center gap-5 sm:max-w-none sm:gap-7">
        <DownloadTile href={MAC_DMG_URL} name="macOS" version={platformVersions.macOS} tileBg="#EDE8D8" iconColor="#1C1917" icon={<AppleLogo size={42} weight="fill" />} />
        <DownloadTile href={WINDOWS_SETUP_URL} name="Windows" version={platformVersions.Windows} tileBg="#E7EFF8" iconColor="#0078D4" icon={<WindowsLogo size={42} weight="fill" />} />
        <DownloadTile onClick={() => { setAndroidOpen(false); setPkgOpen(false); setLinuxOpen((v) => !v); }} expanded={linuxOpen} name="Linux" version={platformVersions.Linux} tileBg="#F5E9C8" icon={<TuxMark size={46} />} />
        <DownloadTile onClick={() => { setLinuxOpen(false); setPkgOpen(false); setAndroidOpen((v) => !v); }} expanded={androidOpen} name="Android" version={platformVersions.Android} tileBg="#E7F0E0" iconColor="#3DDC84" icon={<AndroidLogo size={44} weight="fill" />} />
        <DownloadTile href={APP_STORE_URL} name="iOS" version={platformVersions.iOS} note={t('downloads.appStore')} tileBg="#EDE8D8" iconColor="#1C1917" icon={<AppleLogo size={42} weight="fill" />} />
      </div>
      {linuxOpen && (
        <div dir="ltr" className="mx-auto mt-6 max-w-lg overflow-hidden rounded-2xl border border-[var(--wl-ink)]/15 bg-[var(--wl-card)]/70 text-left"> {/* rtl-ok: code sample stays LTR */}
          {/* The distro floor sits ABOVE the artifact list, not in debFootnote below it:
              it applies to the AppImage as much as the .deb (both are built against
              libwebkit2gtk-4.1-0), and a floor read after the download has already
              started is the false-hope failure issue #227 reported on macOS. */}
          <p className="border-b border-[var(--wl-ink)]/10 px-4 py-3 text-small leading-relaxed text-[var(--wl-sub)]">
            {t('downloads.linuxRequirement')}
          </p>
          {/* One group per architecture, detected one first. The AppImage carries the
              Recommended pill because of the formats offered here it is the one that
              updates itself, the .deb being root-owned. One pill per panel, the same
              rule the Android panel follows: a second one turns a recommendation into
              a category. */}
          {linuxArchShown.map((a, i) => (
            <div key={a} className={i > 0 ? 'border-t border-[var(--wl-ink)]/10' : undefined}>
              <div className="flex items-start justify-between gap-3 px-4 pt-3 pb-1.5">
                <span>
                  <span className="block font-semibold text-accent">{t(LINUX_BUILDS[a].label)}</span>
                  <span className="mt-0.5 block text-small leading-relaxed text-[var(--wl-sub)]">{t(LINUX_BUILDS[a].desc)}</span>
                </span>
                {linuxArch === a && (
                  <span className="flex shrink-0 items-center gap-1 text-small font-semibold text-[var(--wl-emerald)]">
                    <CheckCircle weight="fill" aria-hidden="true" />
                    {t('downloads.linuxDetected')}
                  </span>
                )}
              </div>
              <LinuxDl recommended icon={<Cube weight="fill" />} href={LINUX_BUILDS[a].appimage} label="AppImage" desc={t('downloads.linuxAppImageDesc')} />
              <LinuxDl divider icon={<Archive weight="fill" />} href={LINUX_BUILDS[a].deb} label=".deb" desc={t('downloads.linuxDebDesc')} />
            </div>
          ))}
          {linuxArch !== null && !linuxOtherArch && (
            <button
              type="button"
              onClick={() => setLinuxOtherArch(true)}
              className="flex w-full cursor-pointer items-center gap-2 border-t border-[var(--wl-ink)]/10 px-4 py-3 text-body font-semibold text-accent transition hover:bg-[var(--wl-ink)]/5"
            >
              <CaretDown weight="bold" aria-hidden="true" />
              {t('downloads.linuxShowOther', { arch: t(LINUX_BUILDS[linuxSecondArch].label) })}
            </button>
          )}
          {/* The .deb cannot self-update (root-owned /usr), so every release is a
              manual re-install - and the obvious move, double-clicking the file,
              dead-ends in Ubuntu's App Center, which reports "Installed" and offers
              no update or remove action. Uninstalling first is never necessary:
              installing over the old version IS the upgrade. App Center's untrusted-source note persists until a signed apt repo ships. */}
          <div className="border-t border-[var(--wl-ink)]/10 px-4 py-3">
            <p className="text-small leading-relaxed text-[var(--wl-sub)]">
              <Trans
                i18nKey="landing:downloads.debFootnote"
                components={{
                  highlight: (
                    <strong className="font-semibold text-[var(--wl-ink)]" />
                  ),
                }}
              />
            </p>
            {linuxArchShown.map((a) => (
              <DebCmd key={a} arch={t(LINUX_BUILDS[a].label)} file={LINUX_BUILDS[a].debFile} />
            ))}
          </div>
        </div>
      )}
      {androidOpen && (
        <div dir="ltr" className="mx-auto mt-6 max-w-lg overflow-hidden rounded-2xl border border-[var(--wl-ink)]/15 bg-[var(--wl-card)]/70 text-left"> {/* rtl-ok: code sample stays LTR */}
          {/* The self-updating routes lead, and each badge sits at the end of its own
              row rather than under it: the badge art already carries the store's name, so
              a title line above it would print the same word twice. What the row adds is
              the one thing the art cannot say - who installs the next version. That is the
              chip, and it is why the APK carries an amber one: a reader who skips every
              sentence still learns that two routes keep themselves current and one is a
              chore. Zapstore takes the Recommended word because it is the only route that
              verifies before it installs: it holds the file hash and the signing
              certificate we published and refuses a mismatch, which is the check this
              whole page asks people to care about. The row wraps below about 384px, so a
              phone stacks the badge under the text instead of squeezing both. */}
          {/* Google Play leads because it is the store most Android readers already have.
              It is not the Recommended one: Zapstore keeps that word, and the footnote
              says why the other routes exist. The Play build is signed with Google's key,
              so moving between it and the routes below means an uninstall first.
              The badge is Google's own, unchanged apart from the transparent margin cropped
              off; the row reads like the Zapstore one below. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-[var(--wl-ink)]/10 px-4 py-3">
            <div className="min-w-[175px] flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--wl-ink)]">
                <a href={PLAY_STORE_URL} target="_blank" rel="noopener" className="underline hover:no-underline">Google Play</a>
                {platformVersions.Play && <span className="font-mono text-meta font-normal text-[var(--wl-muted)]">v{platformVersions.Play}</span>}
                <UpdatePill auto />
              </span>
              <span className="mt-0.5 block text-body text-[var(--wl-sub)]">{t('downloads.playDesc')}</span>
            </div>
            <a href={PLAY_STORE_URL} target="_blank" rel="noopener" className="shrink-0 transition hover:opacity-80">
              <img
                src="/marketing/badge-google-play.webp"
                alt={t('downloads.playBadgeAlt')}
                width={161}
                height={48}
                loading="lazy"
                className="block h-12 w-auto"
              />
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
            <div className="min-w-[175px] flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--wl-ink)]">
                <a href={ZAPSTORE_SITE_URL} target="_blank" rel="noopener" className="underline hover:no-underline">Zapstore</a>
                {platformVersions.Android && <span className="font-mono text-meta font-normal text-[var(--wl-muted)]">v{platformVersions.Android}</span>}
                <UpdatePill auto />
              </span>
              <span className="mt-0.5 block text-body text-[var(--wl-sub)]">
                <Trans
                  i18nKey="landing:downloads.zapstoreDesc"
                  components={{ rec: <strong className="font-semibold text-[var(--wl-emerald)]" /> }}
                />
              </span>
            </div>
            {/* Zapstore's own badge, served from our origin like every other image here.
                It links the listing rather than an install scheme, which is the whole
                difference from the Obtainium badge below: that one hands the phone an app
                entry to add, this one opens a page a person reads first. No copy block
                underneath for the same reason - the URL is a destination, not something
                to paste into another app. Kept as the supplied SVG rather than rasterised
                to match its neighbour, because vector art stays sharp at any density and
                the row renders it at 48px on a phone and a desktop alike. */}
            <a href={ZAPSTORE_LISTING_URL} target="_blank" rel="noopener" className="shrink-0 transition hover:opacity-80">
              <img
                src="/marketing/badge-zapstore.svg"
                alt={t('downloads.zapstoreBadgeAlt')}
                width={157}
                height={48}
                loading="lazy"
                className="block h-12 w-auto"
              />
            </a>
          </div>
          <div className="border-t border-[var(--wl-ink)]/10 px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-[175px] flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--wl-ink)]">
                  <a href={OBTAINIUM_SITE_URL} target="_blank" rel="noopener" className="underline hover:no-underline">Obtainium</a>
                  {platformVersions.Android && <span className="font-mono text-meta font-normal text-[var(--wl-muted)]">v{platformVersions.Android}</span>}
                  <UpdatePill auto />
                </span>
                <span className="mt-0.5 block text-body text-[var(--wl-sub)]">{t('downloads.obtainiumDesc')}</span>
              </div>
              {/* Obtainium's own badge, served from our origin like every other image here.
                  It is the whole point of the row on a phone, so it sits in the row itself:
                  the copy block below is the fallback for a desktop reader and for a browser
                  that refuses to hand a custom scheme to an app. */}
              <a href={OBTAINIUM_ADD_URL} target="_blank" rel="noopener" className="shrink-0 transition hover:opacity-80">
                <img
                  src="/marketing/badge-obtainium.webp"
                  alt={t('downloads.obtainiumBadgeAlt')}
                  width={161}
                  height={48}
                  loading="lazy"
                  className="block h-12 w-auto"
                />
              </a>
            </div>
            {/* The URL is what Obtainium wants pasted, and nothing else on this page has a
                use for it, so it hangs inside this row with no rule on either side. A rule
                would read as a route of its own and invite a reader to paste it somewhere
                that has no idea what to do with it. */}
            <CmdBlock className="mt-2.5" cmd={OBTAINIUM_SOURCE_URL} />
            {/* The house FAQ-link design, same component the sign-in and settings
                modals use, so a /help link looks identical wherever it appears. It
                carries the real FAQ question rather than a label of our own, which
                is why this row needs no string of its own. */}
            <HelpChip surface="downloads" className="mt-2.5" />
          </div>
          {/* The APK you update by hand. The row is its own positioned block because the
              digest link cannot nest inside the download link, so the anchor is stretched
              across the row. This is the one Android route where a checksum earns its
              place, because a sideloaded APK is installed by hand outside any store's
              verification. */}
          <div className="border-t border-[var(--wl-ink)]/10 py-1">
            <div className="relative px-4 py-2 hover:bg-[var(--wl-ink)]/5">
              <span className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--wl-ink)]">
                <a href={ANDROID_APK_URL} className="flex items-center gap-2 after:absolute after:inset-0">
                  <span aria-hidden="true" className="shrink-0 text-accent"><AndroidLogo weight="fill" /></span>
                  APK
                </a>
                {platformVersions.Android && <span className="font-mono text-meta font-normal text-[var(--wl-muted)]">v{platformVersions.Android}</span>}
                <UpdatePill auto={false} />
                <ChecksumLink href={ANDROID_APK_URL} label="APK" className="ms-auto" />
              </span>
              <span className="mt-0.5 block text-body text-[var(--wl-sub)]">{t('downloads.apkDesc')}</span>
            </div>
          </div>
          <p className="border-t border-[var(--wl-ink)]/10 px-4 py-3 text-small leading-relaxed text-[var(--wl-sub)]">
            {t('downloads.apkFootnote')}
          </p>
        </div>
      )}
      {/* Package managers are a minority path, so they get a closed disclosure rather
          than room next to the tiles: the macOS and Windows tiles stay one-click
          downloads for everyone else. Same panel shape as the Linux and Android
          disclosures above, and only one of the three is ever open.

          Every row carries the update chip the Android rows carry, because "who
          installs the next version" is the question that separates these three and
          a row without the chip reads as the one route that has no answer. A
          channel that RUNS our installer lands the app where the self-updater
          installs, so the app keeps itself current; a channel that UNPACKS it does
          not, and gets the amber chip. Scoop is such a channel and is off this panel.
          Apply that test to any channel added here.
          Spec: mockups/downloads-pkgmgr.html */}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => { setLinuxOpen(false); setAndroidOpen(false); setPkgOpen((v) => !v); }}
          aria-expanded={pkgOpen}
          className="flex cursor-pointer items-start gap-2 text-start rounded-full border border-[var(--wl-ink)]/15 bg-[var(--wl-card)] px-4 py-2 text-body font-semibold text-[var(--wl-ink)] transition hover:border-accent/60"
        >
          {/* Centred inside a 20px box, which is the text's own line height, so the
              mark sits on the first line instead of floating between two. These
              labels name their platforms, so they are long in English and longer in
              German, and a centred icon beside a wrapped label reads as orphaned.
              Same box the help chip uses, for the same reason. */}
          <span className="flex h-5 shrink-0 items-center text-accent">
            <Package weight="fill" aria-hidden="true" />
          </span>
          {/* This label names the rows in the panel below. Adding or removing a row
              means editing both, or it promises a platform nobody finds. */}
          <span>{t('downloads.pkgToggle', { platforms: 'macOS, Windows' })}</span>
        </button>
        <a
          href={GITHUB_RELEASES_URL}
          target="_blank"
          rel="noopener"
          className="flex items-start gap-2 rounded-full border border-[var(--wl-ink)]/15 bg-[var(--wl-card)] px-4 py-2 text-body font-semibold text-[var(--wl-ink)] transition hover:border-accent/60"
        >
          <span className="flex h-5 shrink-0 items-center text-accent">
            <GithubLogo weight="fill" aria-hidden="true" />
          </span>
          <span>
            {t('downloads.githubLink')}
            <ArrowUpRight className="ms-1.5 inline align-[-1px] text-[var(--wl-sub)]" aria-hidden="true" />
          </span>
        </a>
      </div>
      <p className="mt-4 font-mono text-meta font-semibold uppercase tracking-[0.18em] leading-relaxed text-[var(--wl-emerald)]">
        <a
          href={`${helpPath(activeLocale())}/verify-download`}
          className="hover:underline"
        >
          {t('downloads.githubNote')}
        </a>
      </p>
      {pkgOpen && (
        <div dir="ltr" className="mx-auto mt-5 max-w-lg overflow-hidden rounded-2xl border border-[var(--wl-ink)]/15 bg-[var(--wl-card)]/70 text-left"> {/* rtl-ok: code sample stays LTR */}
          <PkgCmd
            icon={<AppleLogo weight="fill" />}
            name="macOS"
            tool="Homebrew"
            selfUpdates
            desc={t('downloads.pkgBrewDesc')}
            cmd={HOMEBREW_CMD}
          />
          <PkgCmd
            divider
            icon={<WindowsLogo weight="fill" />}
            name="Windows"
            tool="winget"
            selfUpdates
            desc={t('downloads.pkgWingetDesc')}
            cmd={WINGET_CMD}
          />
          <p className="border-t border-[var(--wl-ink)]/10 px-4 py-3 text-small leading-relaxed text-[var(--wl-sub)]">
            {t('downloads.pkgFootnote')}
          </p>
        </div>
      )}
      <p className="mt-8 text-body text-[var(--wl-sub)]">
        {t('downloads.availability')}
      </p>
      {/* ── Browser extension, a band of its own under the apps ──
          Under the routes, not between the tiles and the two pills: those
          pills install the apps, and between them the extension read as
          theirs. Its three shortcuts are the feature list, so the band
          says clipper and password manager without a list of checks.
          The keys are the manifest's defaults (`commands` in
          packages/extension/wxt.config.ts), in this device's names. */}
      <div className="-mx-5 sm:-mx-10 mt-10 border-t border-accent/20 bg-[var(--wl-card)]/60 px-5 pt-9 pb-8 sm:px-10">
        <Kicker className="text-[var(--wl-sub)]">{t('shell:apps.title')}</Kicker>
        <h3 className="text-display-2 sm:text-display-3 font-black tracking-tight text-[var(--wl-ink)]">{t('downloads.extensionHeading')}</h3>
        <dl className="mx-auto mt-7 flex max-w-2xl flex-wrap justify-center gap-x-8 gap-y-5">
          {EXTENSION_KEYS.map(({ key, label }) => (
            <div key={key} className="flex flex-col-reverse items-center gap-1.5">
              <dt className="text-body text-[var(--wl-sub)]">{t(label)}</dt>
              <dd dir="ltr" className="flex gap-1">
                {(KEY_OS === 'mac' ? ['⌃', '⇧', key] : ['Alt', 'Shift', key]).map((k) => <Kbd key={k}>{k}</Kbd>)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mx-auto mt-8 flex max-w-3xl flex-wrap justify-center gap-4 sm:gap-5">
          {installLinks().map(({ browser, icon, url }) => (
            <DownloadTile
              key={browser}
              compact
              href={url ?? undefined}
              name={browser}
              note={url ? undefined : t('shell:noteOptionsMenu.comingSoon')}
              ariaLabel={t('downloads.extensionAria', { name: browser })}
              tileBg="#EDE8D8"
              icon={<img src={`/help/icons/${icon}.svg`} alt="" width={36} height={36} className="h-9 w-9 object-contain" loading="lazy" />}
            />
          ))}
        </div>
        <p className="mt-6 text-small text-[var(--wl-sub)]">{t('downloads.extensionNote')}</p>
      </div>
      {/* ── CTA repeat, as the panel's footer ── */}
      <div className="-mx-5 sm:-mx-10 border-t border-accent/20 px-5 pt-9 sm:px-10">
        <CtaPair className="justify-center" label={t('ctaRepeat.getStarted')} onCreate={() => onOpenAuth('create')} />
        <p className="text-center mt-3 text-small text-[var(--wl-sub)]">
          {t('hero.microcopy')}
        </p>
      </div>
    </div>
  );
}
