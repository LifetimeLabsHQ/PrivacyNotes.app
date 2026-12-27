import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { canReadPosition } from '../currentPosition';
import { Trans, useTranslation } from 'react-i18next';
import i18n, { activeLocale } from '../i18n';
import { isNativeStoreBuild } from '../devices';
import { appSizeSupported, appZoomSupported } from '../appZoom';
import { captureBlockSupported } from '../privacyScreen';
import { clearClipboardSupported } from '../clipboard';
import { isPhoneAutofillShown } from '../phoneAutofillRelease';
import { canUseHealthSync } from '../healthSyncRelease';
import { commandLineShown, localAccessShown } from '../cliRelease';
import { ownRecordHere, ownStorageOpen } from '../ownStorageRelease';
import { pluginsShown } from '../onDeviceAi';
import { isDemoMode } from '../demo';
import { exemptOpts } from '../i18nExempt';
import type { Topic } from '../SettingsOverview';
import { Highlighted } from '../search/Highlights';
import { textMatcher } from '../textMatch';
import { ArrowSquareOut, CaretRight, X } from '../icons';
import { helpPath } from '../localeRoutes';
import { SETTINGS_EYEBROW } from '../settingsUI';
import { Button, EmptyState } from '../ui';
import { siteHref } from '../siteLinks';
import { isTouchOnly } from '../touchOnly';
import { SECTION_LABEL, TAB_LABEL, type SectionId, type SettingEntry } from './registry';
import { searchSettings, type SettingHit } from './searchSettings';

export type { SettingHit } from './searchSettings';

/** The catalogs i18next holds, read with no fallback. */
function fromCatalog(lng: string, key: string): string | undefined {
  const at = key.indexOf(':');
  const value = i18n.getResource(lng, key.slice(0, at), key.slice(at + 1)) as unknown;
  return typeof value === 'string' ? value : undefined;
}

/** A row some devices never draw is left out where its pane leaves it out. */
function isShown(entry: SettingEntry, small: boolean): boolean {
  if (entry.tab === 'plugins' && !pluginsShown()) return false;
  if (entry.shownOn === 'wide') return !small;
  if (entry.shownOn === 'storeBuild') return isNativeStoreBuild();
  if (entry.shownOn === 'keyboard') return !isTouchOnly();
  if (entry.shownOn === 'realAccount') return !isDemoMode();
  if (entry.shownOn === 'desktopApp') return appZoomSupported();
  if (entry.shownOn === 'appSize') return appSizeSupported();
  if (entry.shownOn === 'captureBlock') return captureBlockSupported();
  if (entry.shownOn === 'clearClipboard') return clearClipboardSupported();
  if (entry.shownOn === 'localAccess') return commandLineShown() && localAccessShown() && !isDemoMode();
  if (entry.shownOn === 'commandLine') return commandLineShown();
  if (entry.shownOn === 'plugins') return pluginsShown();
  if (entry.shownOn === 'phoneApp') return canReadPosition();
  if (entry.shownOn === 'phoneAutofill') return isPhoneAutofillShown();
  if (entry.shownOn === 'healthSync') return canUseHealthSync();
  if (entry.shownOn === 'ownStorageOpen') return ownStorageOpen() || ownRecordHere();
  // vimPlatformOk's rule (vim/vimAllowed.ts) written out: imported into
  // this lazy file, vimAllowed.ts became a boot chunk of its own.
  if (entry.shownOn === 'vim') return __PN_BUILD_PLATFORM__ !== 'ios' && __PN_BUILD_PLATFORM__ !== 'android' && !isTouchOnly();
  return true;
}

const TRACKER_SETTING_IDS = new Set([
  'stats.wellness', 'stats.medication', 'stats.patterns', 'stats.moodTrend', 'stats.yearInPixels',
  'import.wellness', 'calendar.checkInReminder',
]);

/** Whether a settings search entry surfaces tracker or medication UI. */
export function isTrackerSettingEntry(entry: SettingEntry): boolean {
  return entry.section === 'trackers'
    || entry.tab === 'wellness'
    || entry.tab === 'medication'
    || entry.tab === 'mood'
    || TRACKER_SETTING_IDS.has(entry.id)
    || entry.id.startsWith('wellness.');
}

// Match the displayed section labels, including names kept in English by i18nExempt.
export function runSettingsSearch(
  query: string,
  railLabels: ReadonlyMap<string, string>,
  small = false,
  opts?: { allowedSections?: ReadonlySet<string>; trackersVisible?: boolean },
): SettingHit[] {
  const lng = activeLocale();
  const sectionOf = new Map(Object.entries(SECTION_LABEL).map(([section, key]) => [key, section]));
  const resolve = (at: string, key: string) => {
    const section = at === lng ? sectionOf.get(key) : undefined;
    return (section && railLabels.get(section)) || fromCatalog(at, key);
  };
  const allowed = opts?.allowedSections;
  const showTrackers = opts?.trackersVisible ?? true;
  const raw = searchSettings(query, lng, resolve, (entry) => {
    if (!isShown(entry, small)) return false;
    if (allowed && !allowed.has(entry.section)) return false;
    if (!showTrackers && isTrackerSettingEntry(entry)) return false;
    return true;
  });
  // Drop a whole-section hit when a concrete setting row in the same section
  // already carries the exact same visible label (e.g. searching "local"
  // matched both section.language and language.language as "Language", SA-16).
  const rowLabelsBySection = new Map<string, Set<string>>();
  for (const hit of raw) {
    if (hit.entry.isSection) continue;
    let set = rowLabelsBySection.get(hit.entry.section);
    if (!set) { set = new Set(); rowLabelsBySection.set(hit.entry.section, set); }
    set.add(hit.label);
  }
  const ids = new Set(raw.map(hit => hit.entry.id));
  return raw.filter(({ entry, label, tier }) => {
    if (entry.isSection && tier === 2 && rowLabelsBySection.has(entry.section)) return false;
    if (entry.isSection && rowLabelsBySection.get(entry.section)?.has(label)) return false;
    if (entry.id === 'section.downloads' && ids.has('downloads.plugins')) return false;
    if (entry.id === 'about.favicons' && ids.has('appearance.favicons')) return false;
    if (entry.id === 'appearance.smartConnectionsLink' && ids.has('plugins.smartConnections')) return false;
    if (entry.id === 'appearance.confirmLeakCheck' && ids.has('appearance.leakChecks')) return false;
    return true;
  });
}

// Ninja needs the same section labels even when Settings is closed.
export function railLabels(): Map<string, string> {
  return new Map(Object.entries(SECTION_LABEL).map(([section, key]) => [section, i18n.t(key, exemptOpts(key))]));
}

export type WindowHit = SettingHit | { topic: Topic };

/** The window also offers the topics shown on its home screen. A precise
 * topic name takes priority, while a cue comes after the matching controls. */
export function withTopics(query: string, topics: Topic[], hits: SettingHit[]): WindowHit[] {
  const match = textMatcher(query);
  const rows: WindowHit[] = [...hits];
  for (const topic of topics) {
    const title = match(topic.label);
    if (title && title.start === 0 && title.end === topic.label.length) rows.unshift({ topic });
    else if (title || topic.cues.some(cue => match(cue.label))) rows.push({ topic });
  }
  return rows;
}

/** The id the results list gives each option, for `aria-activedescendant`. */
export function resultOptionId(index: number): string {
  return `settings-search-result-${index}`;
}

/** The inner tab a row lives on, when the row is not that tab itself. */
export function tabOf(hit: SettingHit): string | null {
  const key = hit.entry.tab ? TAB_LABEL[`${hit.entry.section}/${hit.entry.tab}`] : undefined;
  if (!key || key === hit.entry.label) return null;
  return i18n.t(key);
}

/**
 * The results pane: grouped by section, the group header carrying the
 * section's rail icon. The active result is the one the arrows point at;
 * the field keeps the focus, so Enter opens the pane without changing a value.
 */
export function SettingsSearchResults({
  query,
  controls,
  hits,
  activeIndex,
  onPick,
  onHover,
  onClear,
  sectionLabel,
  sectionIcon,
}: {
  query: string;
  controls: Record<string, ReactNode>;
  hits: WindowHit[];
  activeIndex: number;
  onPick: (hit: WindowHit) => void;
  onHover: (index: number) => void;
  onClear: () => void;
  sectionLabel: (id: SectionId) => string;
  sectionIcon: (id: SectionId) => ReactNode;
}) {
  const { t } = useTranslation('settingsSearch');
  const listRef = useRef<HTMLDivElement | null>(null);
  const match = textMatcher(query);

  useEffect(() => {
    listRef.current?.querySelector(`#${resultOptionId(activeIndex)}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (hits.length === 0) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-10">
        <p role="status" className="sr-only">{t('resultCount', { count: 0 })}</p>
        <EmptyState
          flush
          title={<>{t('common:state.noResults')}: <bdi>“{query}”</bdi></>}
          actions={<Button icon={<X aria-hidden="true" />} onClick={onClear}>{t('common:actions.clearSearch')}</Button>}
        >
          <a
            href={siteHref(`${helpPath(activeLocale())}?q=${encodeURIComponent(query)}`)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-body text-accent hover:underline"
          >
            <span>
              <Trans t={t} i18nKey="searchHelp" values={{ query }} components={{ q: <bdi /> }} />
            </span>
            <ArrowSquareOut className="shrink-0" aria-hidden="true" />
          </a>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-4">
      <p role="status" className="sr-only">{t('resultCount', { count: hits.length })}</p>
      <div ref={listRef} role="grid" aria-colcount={1} id="settings-search-results" aria-label={t('common:actions.search')}>
        {hits.map((hit, i) => {
          const previous = hits[i - 1];
          const newGroup = !('topic' in hit) && (!previous || 'topic' in previous || hit.entry.section !== previous.entry.section);
          const control = 'topic' in hit ? undefined : controls[hit.entry.id];
          const crumb = 'topic' in hit ? null : tabOf(hit);
          return (
            <Fragment key={'topic' in hit ? hit.topic.id : hit.entry.id}>
              {newGroup && (
                <div role="presentation" className={`flex items-center gap-1.5 px-2 pt-3 pb-1 first:pt-1 ${SETTINGS_EYEBROW}`}>
                  <span className="shrink-0">{sectionIcon(hit.entry.section)}</span>
                  {sectionLabel(hit.entry.section)}
                </div>
              )}
              <div
                id={resultOptionId(i)}
                role="row"
                aria-selected={i === activeIndex}
                onMouseMove={() => { if (i !== activeIndex) onHover(i); }}
                className={`rounded-lg px-3 text-start [overflow-wrap:anywhere] ${i === activeIndex ? 'bg-surface-1' : ''}`}
              >
                <div role="gridcell" className="text-body">
                  {'topic' in hit ? (
                    <button type="button" className="flex items-center gap-2 w-full text-start py-3 font-medium" onClick={() => onPick(hit)}>
                      <span className="text-accent">{hit.topic.icon}</span>
                      <span>
                        <Highlighted text={hit.topic.label} mark={match(hit.topic.label)} />
                        <span className="block text-small font-normal text-pn-soft">
                          {hit.topic.cues.map((c, j) => (
                            <Fragment key={j}>{j > 0 && ' · '}<Highlighted text={c.label} mark={match(c.label)} /></Fragment>
                          ))}
                        </span>
                      </span>
                      <CaretRight aria-hidden="true" className="ms-auto text-pn-muted" />
                    </button>
                  ) : control ?? (
                    <button type="button" className="w-full text-start py-2" onClick={() => onPick(hit)}>
                      <Highlighted text={hit.label} mark={hit.why ? null : hit.mark} />
                      {crumb && <span className="text-small text-pn-soft"> · {crumb}</span>}
                      {hit.entry.section === 'help' && <ArrowSquareOut className="inline ms-1.5 text-accent" aria-hidden="true" />}
                      {hit.why && (
                        <span className="block text-small text-pn-muted">
                          {hit.english ? t('matchedInEnglish') : t('matched')} <bdi><Highlighted text={hit.why} mark={hit.mark} /></bdi>
                        </span>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function accentColor(alpha: number): string {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--pn-accent').trim() || '40 88 217';
  return `rgb(${rgb} / ${alpha})`;
}

/** The landing mark on a settings row: an accent wash behind the row, reaching
 * a little past its sides, with a short accent bar at its start edge. It sits
 * behind the text (`isolation` on the row, layer at z-index -1) so the words
 * keep their color. It fades in, holds, fades out, then removes itself and
 * restores the row's styles; reduced motion skips the fade.
 */
function flashRow(el: HTMLElement): void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before = { position: el.style.position, isolation: el.style.isolation };
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.isolation = 'isolate';
  const wash = document.createElement('div');
  wash.setAttribute('aria-hidden', 'true');
  Object.assign(wash.style, {
    position: 'absolute', insetBlock: '2px', insetInline: '-12px', zIndex: '-1',
    borderRadius: '10px', background: accentColor(0.1), pointerEvents: 'none', opacity: '0',
  });
  const bar = document.createElement('div');
  Object.assign(bar.style, {
    position: 'absolute', insetInlineStart: '0', insetBlock: '8px', width: '3px',
    borderRadius: '3px', background: accentColor(0.9),
  });
  wash.appendChild(bar);
  el.appendChild(wash);
  const frames: Keyframe[] = reduced
    ? [{ opacity: 1 }, { opacity: 1 }]
    : [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }];
  const anim = wash.animate(frames, { duration: reduced ? 1200 : 2200, easing: 'ease-out' });
  const done = () => {
    wash.remove();
    el.style.position = before.position;
    el.style.isolation = before.isolation;
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

/** The visible height of the nearest ancestor that scrolls `el`, or the window's. */
function scrollerHeight(el: HTMLElement): number {
  for (let a = el.parentElement; a; a = a.parentElement) {
    const y = getComputedStyle(a).overflowY;
    if (y === 'auto' || y === 'scroll') return a.clientHeight;
  }
  return window.innerHeight;
}

/** Scroll the row marked `data-setting="<id>"` inside `root` into view and
 * flash it. A pane paints from a cache and then updates (ui-patterns section
 * 84), so the row is looked up every frame and re-centered until its place
 * holds for five frames or the time runs out. A row this device does not draw
 * is never found. Returns a function that stops the walk.
 */
export function jumpToSetting(root: HTMLElement, id: string): () => void {
  const start = performance.now();
  let foundAt = 0;
  let lastTop = Number.NaN;
  let stableFrames = 0;
  let frame = 0;
  let stopped = false;
  const step = () => {
    if (stopped) return;
    const now = performance.now();
    const el = root.querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"]`)
      ?? (id === 'appearance.confirmLeakCheck' ? root.querySelector<HTMLElement>('[data-setting="appearance.leakChecks"]') : null);
    if (!el) {
      if (now - start < 1500) frame = requestAnimationFrame(step);
      return;
    }
    if (!foundAt) foundAt = now;
    const top = el.getBoundingClientRect().top;
    stableFrames = Math.abs(top - lastTop) < 1 ? stableFrames + 1 : 0;
    lastTop = top;
    // A row taller than the pane that scrolls it (the theme gallery) lands at
    // its top, so its heading shows; centred, it opened mid-gallery.
    el.scrollIntoView({ block: el.offsetHeight > scrollerHeight(el) ? 'start' : 'center', inline: 'nearest' });
    if (stableFrames >= 5 || now - foundAt > 1200) {
      flashRow(el);
      return;
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
  };
}
