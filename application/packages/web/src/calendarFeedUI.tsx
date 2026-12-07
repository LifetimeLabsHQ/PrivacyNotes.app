import { lazy, Suspense, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Eye, EyeSlash, Gear, Globe } from './icons';
import { Button, ButtonRow, DeleteButton, GlyphTile, IconButton, ListSearchInput, Popover, Select, Spinner, StatusLine, Switch, TextField } from './ui';
import { HoverLabel } from './HoverLabel';
import { ColorSwatchRow } from './ColorSwatch';
import { NO_TEXT_ASSIST } from './formFields';
import { ROW_TITLE } from './settingsUI';
import { useSpaces } from './SpacesContext';
import type { SpaceView } from './spaces';
import { useAuth } from './auth';
import type { ClipErrorReason } from './clipDownload';
import { sessionTokenOf } from './sessionToken';
import { calendarFeedUrl } from './import/calendarFeed';
import { addCalendarFeed, CALENDAR_FEED_MAX, liveCalendarFeeds, removeCalendarFeed, type CalendarFeeds } from './calendarFeeds';
import { feedHost, forgetFeed, refreshFeed, useFeedStates, type FeedError } from './calendarFeedStore';
import { formatInstant } from './intlFormat';
import { feedLookKey, isLookColor, lookOf, type ItemStyles, type LookAttr } from './itemStyles';
import { inkStyle, LooksContext, PathGlyph } from './looks/LookGlyph';
import { useLookPaths } from './looks/lookIconsLoader';
import { dayKindColor } from './MonthGrid';
import { textMatcher } from './textMatch';

const LookPicker = lazy(() => import('./looks/LookPicker').then((m) => ({ default: m.LookPicker })));

/**
 * The parts of a calendar subscription (GitHub #619) that two screens share:
 * the Webcal panel in Settings > Import, and the Subscribe window the
 * calendar's top row opens. Both write through the one `FeedsControl`.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (section 14)
 */

/** The subscribed calendars and their one writer. `spaces` is there while
 *  Spaces is on: the space each calendar shows in (#772). */
export type FeedsControl = {
  list: CalendarFeeds;
  onChange: (update: (prev: CalendarFeeds) => CalendarFeeds) => void;
  spaces?: { of: (id: string) => SpaceView; set: (id: string, space: SpaceView) => void };
  /** Each calendar's icon and color, which its events wear (#811). */
  looks?: { styles: ItemStyles; set: (id: string, patch: Partial<Record<LookAttr, string | null>>) => void };
  /** Pause or resume each calendar: hidden from calendars and skipped by background fetches (#1106). */
  paused?: {
    of: (id: string) => boolean;
    set: (id: string, paused: boolean) => void;
    setAll?: (ids: readonly string[], paused: boolean) => void;
  };
};

/** The message for a calendar address that did not download. */
export const FEED_ERROR: Record<ClipErrorReason, string> = {
  'refused': 'webcal.errors.refused',
  'wrong-type': 'webcal.errors.wrongType',
  'too-large': 'webcal.errors.tooLarge',
  'timeout': 'webcal.errors.timeout',
  'blocked': 'webcal.errors.blocked',
  'offline': 'webcal.errors.offline',
  'limit': 'webcal.errors.limit',
  'demo-limit': 'webcal.errors.limit',
  'insecure': 'webcal.errors.insecure',
  'failed': 'webcal.errors.failed',
};

/** The message for a feed whose download failed: a refusal, or a file
 *  that is not a calendar. */
const feedError = (reason: FeedError): string => (reason === 'not-calendar' ? 'webcal.errors.wrongType' : FEED_ERROR[reason]);

/**
 * Subscribe to a typed address: check it, download it once, and keep it
 * only when that worked. The error is a sentence for the field.
 */
export function useFeedSubscribe(feeds: FeedsControl | undefined) {
  const { t } = useTranslation('importExport');
  const { supabase } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function subscribe(address: string): Promise<boolean> {
    const url = calendarFeedUrl(address);
    if (!url) {
      setError(t('webcal.errors.invalid'));
      return false;
    }
    if (!feeds) return false;
    const added = addCalendarFeed(feeds.list, url);
    if (added === 'full') {
      setError(t('webcal.errors.full', { max: CALENDAR_FEED_MAX }));
      return false;
    }
    setBusy(true);
    setError(null);
    const failed = await refreshFeed(added.id, url, sessionTokenOf(supabase));
    setBusy(false);
    if (failed) {
      if (!liveCalendarFeeds(feeds.list).some((f) => f.id === added.id)) forgetFeed(added.id);
      setError(t(feedError(failed)));
      return false;
    }
    feeds.onChange((prev) => {
      const next = addCalendarFeed(prev, url, added.id);
      return next === 'full' ? prev : next.feeds;
    });
    if (feeds.paused?.of(added.id)) feeds.paused.set(added.id, false);
    return true;
  }

  return { subscribe, busy, error, setError };
}

/** The address field and Subscribe: a new calendar joins the list and the
 *  field empties. The Subscribe window and Settings > Date & Time >
 *  Calendar draw it; the Webcal panel has its own, with Import beside it. */
export function FeedSubscribeForm({ feeds, autoFocus = false, onBusy }: { feeds: FeedsControl; autoFocus?: boolean; onBusy?: (busy: boolean) => void }) {
  const { t } = useTranslation('importExport');
  const [address, setAddress] = useState('');
  const sub = useFeedSubscribe(feeds);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onBusy?.(true);
        void sub.subscribe(address).then((ok) => {
          onBusy?.(false);
          if (ok) setAddress('');
        });
      }}
      className="flex flex-wrap items-start gap-2"
    >
      <div className="min-w-48 flex-1">
        <TextField
          type="url"
          inputMode="url"
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          autoFocus={autoFocus}
          aria-label={t('webcal.fieldLabel')}
          placeholder="webcal://"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            sub.setError(null);
          }}
          error={sub.error ?? undefined}
          className="w-full"
        />
      </div>
      <Button
        type="submit"
        variant="primary"
        icon={sub.busy ? <Spinner size={15} className="text-current" /> : <CalendarPlus aria-hidden="true" />}
        disabled={sub.busy || !address.trim()}
      >
        {sub.busy ? t('webcal.downloading') : t('webcal.subscribe')}
      </Button>
    </form>
  );
}

/** The subscribed calendars by name, each with its state, active switch and
 *  Remove; nothing while there are none. The address is never shown back.
 *  `heading` off where a section title above already names the list. */
export function SubscribedFeeds({ feeds, heading = true }: { feeds: FeedsControl; heading?: boolean }) {
  const { t } = useTranslation('importExport');
  const { liveSpaces } = useSpaces();
  const states = useFeedStates();
  const live = useMemo(() => liveCalendarFeeds(feeds.list), [feeds.list]);
  if (live.length === 0) return null;
  return (
    <div>
      {heading && <span className={`block ${ROW_TITLE}`}>{t('webcal.subscribed')}</span>}
      <ul className={`${heading ? 'mt-1 ' : ''}divide-y divide-divider`}>
        {live.map((f) => {
          const st = states.get(f.id);
          const name = st?.name || feedHost(f.url);
          const paused = feeds.paused?.of(f.id) ?? false;
          return (
            <FeedRow key={f.id} id={f.id} name={name} paused={paused} looks={feeds.looks}>
              {/* The name keeps 10rem; a narrow window puts the space pick under it. */}
              <div className="min-w-0 flex-1 basis-40">
                <span dir="auto" className={`block truncate text-body ${paused ? 'text-pn-muted' : 'text-pn'}`}>{name}</span>
                <StatusLine busy={!paused && st?.busy} tone={!paused && st?.error ? 'danger' : undefined}>
                  {paused
                    ? t('webcal.paused')
                    : st?.busy
                      ? t('webcal.updating')
                      : st?.error
                        ? t(feedError(st.error))
                        : st?.checkedAt
                          ? t('webcal.updatedAt', { time: formatInstant(new Date(st.checkedAt), 'time'), count: st.items.length })
                          : t('webcal.notYet')}
                </StatusLine>
              </div>
              {feeds.spaces && (
                <Select
                  size="sm"
                  aria-label={`${t('shell:spaces.label')}: ${name}`}
                  value={feeds.spaces.of(f.id)}
                  onChange={(e) => feeds.spaces?.set(f.id, e.target.value as SpaceView)}
                >
                  <option value="all">{t('shell:spaces.allSpaces')}</option>
                  {liveSpaces.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </Select>
              )}
              <div className="ms-auto flex items-center gap-2 shrink-0">
                {feeds.paused && (
                  <HoverLabel label={paused ? t('webcal.resume') : t('webcal.pause')} position="above-end">
                    <Switch
                      label={t('webcal.toggle', { name })}
                      labelClassName="sr-only"
                      className="!gap-0"
                      checked={!paused}
                      onChange={(active) => feeds.paused?.set(f.id, !active)}
                    />
                  </HoverLabel>
                )}
                <DeleteButton
                  kind="remove"
                  label={t('trackers:factors.remove', { name })}
                  onConfirm={() => {
                    feeds.onChange((prev) => removeCalendarFeed(prev, f.id));
                    forgetFeed(f.id);
                  }}
                />
              </div>
            </FeedRow>
          );
        })}
      </ul>
    </div>
  );
}

/** Resolves a subscribed calendar's icon and color from `looks`, shared by
 *  Settings (`FeedRow`) and the Calendar header menu (`SubscribedFeedsMenu`). */
function useFeedGlyph(id: string, looks: FeedsControl['looks']) {
  const key = feedLookKey(id);
  const look = lookOf(looks?.styles ?? {}, key);
  const { customIcons } = useContext(LooksContext);
  const paths = useLookPaths(look.icon, customIcons);
  const color = isLookColor(look.color) ? look.color : null;
  const glyph = (size?: number) => (paths
    ? <PathGlyph paths={paths} size={size} />
    : <Globe size={size} aria-hidden="true" />);
  return { key, look, color, glyph };
}

/**
 * One subscribed calendar (#811): its tile (the icon in its color, a button
 * that opens the folder and tag icon picker), the name, the space, active
 * switch and Remove on the first line; under them, from the row's start edge,
 * as in Settings > Trackers > Custom, "Choose icon" and the color swatches.
 * Every row keeps the same columns, so a list of several calendars lines up.
 * Cancel in the picker puts back what it found.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (section 14)
 */
function FeedRow({ id, name, paused = false, looks, children }: { id: string; name: string; paused?: boolean; looks: FeedsControl['looks']; children: ReactNode }) {
  const { t } = useTranslation(['shell', 'editor', 'trackers']);
  const [before, setBefore] = useState<{ icon: string | null; color: string | null } | null>(null);
  const { key, look, color, glyph } = useFeedGlyph(id, looks);
  const open = () => setBefore({ icon: look.icon, color: look.color });
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {looks ? (
          <IconButton label={`${t('looks.menu')}: ${name}`} position="above-start" onClick={open} className={`!h-9 !w-9 hover:!bg-transparent ${paused ? 'opacity-50' : ''}`}>
            <GlyphTile size={36} color={color ? `var(--pn-label-${color}-ink)` : undefined}>{glyph(20)}</GlyphTile>
          </IconButton>
        ) : (
          <Globe size={16} aria-hidden="true" className={`shrink-0 text-accent ${paused ? 'opacity-50' : ''}`} />
        )}
        {children}
      </div>
      {looks && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button icon={<span className="inline-flex" style={inkStyle(color)}>{glyph(15)}</span>} onClick={open}>
            {t('trackers:config.chooseIcon')}
          </Button>
          <ColorSwatchRow
            selected={color ?? 'none'}
            noneLabel={t('noteOptionsMenu.colorNone')}
            colorLabel={(c) => t(`editor:color.names.${c}`)}
            onPick={(c) => looks.set(id, { color: c })}
          />
        </div>
      )}
      {looks && before && (
        <Suspense fallback={null}>
          <LookPicker
            target={{ kind: 'calendar', lookKey: key, name }}
            styles={looks.styles}
            noteColors="off"
            onNoteColors={() => {}}
            onPick={(patch) => looks.set(id, patch)}
            onCancel={() => looks.set(id, before)}
            onClose={() => setBefore(null)}
          />
        </Suspense>
      )}
    </li>
  );
}

/** One feed row inside the Calendar header's Calendars popover (#1106). */
function FeedToggleRow({ id, name, paused, looks, onToggle }: {
  id: string;
  name: string;
  paused: boolean;
  looks: FeedsControl['looks'];
  onToggle: (active: boolean) => void;
}) {
  const { color, glyph } = useFeedGlyph(id, looks);
  return (
    <Switch
      label={
        <span className={`flex min-w-0 items-center gap-2 ${paused ? 'text-pn-muted' : 'text-pn'}`}>
          <span className={`inline-flex shrink-0 ${color ? '' : dayKindColor('event')} ${paused ? 'opacity-50' : ''}`} style={inkStyle(color)}>
            {glyph()}
          </span>
          <span dir="auto" className="truncate">{name}</span>
        </span>
      }
      checked={!paused}
      onChange={onToggle}
      className="gap-2 py-1"
      labelClassName="text-small min-w-0"
    />
  );
}

/** The Calendar header legend's Calendars button and its popover of per-feed
 *  switches (#1106). Toggles the same synced pause state as Settings >
 *  Calendar > General, so pausing from the calendar also stops background
 *  fetches. Hidden when the account has no subscribed calendars. */
export function SubscribedFeedsMenu({ feeds, onSettings }: { feeds: FeedsControl; onSettings?: () => void }) {
  const { t } = useTranslation(['shell', 'importExport']);
  const states = useFeedStates();
  const live = useMemo(() => liveCalendarFeeds(feeds.list), [feeds.list]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const anchor = useRef<HTMLButtonElement | null>(null);
  if (live.length === 0 || !feeds.paused) return null;

  const pausedApi = feeds.paused;
  const rows = live.map((f) => {
    const st = states.get(f.id);
    return { id: f.id, name: st?.name || feedHost(f.url), paused: pausedApi.of(f.id) };
  });
  const activeCount = rows.filter((r) => !r.paused).length;
  const pausedCount = rows.length - activeCount;
  const allPaused = activeCount === 0;
  const match = textMatcher(query);
  const filtered = query.trim() ? rows.filter((r) => match(r.name) !== null) : rows;
  const label = t('calendar.feedsMenu');

  return (
    <>
      <HoverLabel label={label} position="below" className="@min-[560px]/calhead:[&>:last-child]:hidden">
        <button
          ref={anchor}
          type="button"
          aria-label={label}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1 min-h-6 text-small transition ${
            allPaused
              ? 'text-pn-muted opacity-45 line-through'
              : pausedCount > 0
                ? 'text-pn'
                : 'text-pn-muted'
          } hover:text-pn`}
        >
          <Globe aria-hidden="true" className={dayKindColor('event')} />
          <span aria-hidden="true" className="hidden @min-[560px]/calhead:inline">{label}</span>
          {pausedCount > 0 && activeCount > 0 && (
            <span className="text-meta tabular-nums text-pn-muted">
              {activeCount}/{rows.length}
            </span>
          )}
        </button>
      </HoverLabel>
      <Popover open={open} anchorRef={anchor} onClose={() => { setOpen(false); setQuery(''); }} title={label} align="end">
        <div className="max-h-80 overflow-y-auto space-y-0.5">
          {rows.length > 8 && (
            <div className="mb-2">
              <ListSearchInput
                value={query}
                onChange={setQuery}
                placeholder={t('calendar.findFeed')}
                ariaLabel={t('calendar.findFeed')}
              />
            </div>
          )}
          {filtered.map((r) => (
            <FeedToggleRow
              key={r.id}
              id={r.id}
              name={r.name}
              paused={r.paused}
              looks={feeds.looks}
              onToggle={(active) => pausedApi.set(r.id, !active)}
            />
          ))}
        </div>
        {(onSettings || rows.length > 1) && (
          <ButtonRow className="mt-2 pt-2 border-t border-divider">
            {onSettings && (
              <Button
                variant="secondary"
                icon={<Gear aria-hidden="true" />}
                onClick={() => { setOpen(false); setQuery(''); onSettings(); }}
                className="w-full"
              >
                {t('contextMenu.settings')}
              </Button>
            )}
            {rows.length > 1 && (
              <Button
                variant="secondary"
                icon={allPaused ? <Eye aria-hidden="true" /> : <EyeSlash aria-hidden="true" />}
                onClick={() => {
                  const ids = rows.map((r) => r.id);
                  const nextPaused = !allPaused;
                  if (pausedApi.setAll) pausedApi.setAll(ids, nextPaused);
                  else for (const id of ids) pausedApi.set(id, nextPaused);
                }}
                className="w-full"
              >
                {allPaused ? t('calendar.feedsAllOn') : t('calendar.trackersOff')}
              </Button>
            )}
          </ButtonRow>
        )}
      </Popover>
    </>
  );
}
