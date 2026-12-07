import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useEscapeToClose } from './useEscapeToClose';
import { useIsSmallScreen } from './useIsMobile';
import { HoverLabel } from './HoverLabel';
import { HelpTip, ToggleChip } from './settingsUI';
import { TOUCH_ROW } from './touchTarget';
import { Switch } from './Switch';
import { ViewModeContext } from './viewMode';
import { ViewModeToggle } from './ViewModeToggle';
import { setJournalCalendarMood, setJournalCalendarShown, useJournalCalendarMood, useJournalCalendarShown } from './JournalCalendar';
import { CheckSquare, Folder, LinkSimple, Paperclip, Pulse, Pill, Article, Calendar, Rows, Clock, Smiley, HardDrive, PencilSimpleSlash, PushPin, Shapes, Shield, SortAscending, SortDescending, Tag, TextAlignJustify } from './icons';
import { CloseButton, Select } from './ui';
import { PhoneSheet } from './ui/misc';
import {
  scopedPrefs,
  resolveGroupBy,
  resolvePrefs,
  setScopedPrefs,
  setPillarPrefs,
  type GroupBy,
  type ScopedListPrefsStore,
  type ListPrefs,
  type ListPrefsStore,
  type Pillar,
  type SortField,
} from './listPrefs';

/**
 * Preferences popover for the notes list:
 *   - LAYOUT: Auto / List / Grid, this device only (viewMode.ts)
 *   - SORT BY: Created / Modified / Title / Size as chips, the asc/desc
 *     button beside them, and Group by under them
 *   - A ROW SHOWS: every part of a row as one chip - Icon, Preview (+ Long
 *     preview), Date, Folder & tags, Status icons, plus File size in the
 *     lists whose rows print one (`showSizeToggle`). All off leaves the title.
 *   - ABOVE THE LIST: the cards over the rows, device-local like the layout:
 *     Check-in in the lists that draw the card (checkInCardSwitch.ts),
 *     Medication while one is set up, Calendar, and in Journals its moods
 *   - INCLUDE: Read-only / Protected
 * On/off is a `ToggleChip` without its tick, so no chip moves when one is
 * pressed. Spec: docs/internal/design/ui-patterns.md section 224
 *
 * The switch for what a pillar also finds inside other items (Files, Tasks,
 * Bookmarks) is the first chip of INCLUDE, and this menu is its one place: the
 * row each of those panes drew under its search is gone, so the list starts
 * sooner (ui-patterns.md section 220).
 *
 * Edits the copy the pane in front of you READS - `pillar`, defaulting to the
 * shared Global copy. This used to write Global unconditionally while every
 * list rendered from `resolvePrefs(store, pillar)`, so the moment a pillar
 * owned a copy the menu edited something that pillar no longer read: in Files,
 * one flip of the attachments toggle left "Show preview" reading ON in the
 * menu with the list stuck OFF forever. Passing the pillar is what keeps a
 * switch and its list from disagreeing.
 *
 * The store lives in UserSettings so changes sync across devices via
 * the encrypted user_settings pipeline.
 */
type Props = {
  /** Live prefs store - owner keeps this in sync with UserSettings. */
  store: ListPrefsStore;
  /** Called with the next store on every edit. Owner persists it. */
  onChange: (next: ListPrefsStore) => void;
  /** Called when the user clicks outside or presses Escape. */
  onClose: () => void;
  /** Anchor element - clicks on the trigger don't count as "outside". */
  anchorRef?: React.RefObject<HTMLElement | null>;
  /**
   * Which copy of the prefs this menu edits. Defaults to the shared Global
   * copy, which is what Notes, Tasks, Markdown, All, Pinned and Trash use.
   * A pillar that owns its view (bookmarks, files, journal, vault) passes its
   * own name, and MUST be the same pillar its list renders from.
   */
  pillar?: Pillar;
  /**
   * The one folder or tag open in a list that reads Global (`prefsScopeOf`):
   * the menu offers "Keep for this folder" or "Keep for this tag", and while
   * it has its own settings every edit here, the layout included, goes to its
   * copy in `scopeStore`.
   * Spec: docs/internal/design-decisions.md (per-folder and per-tag list settings)
   */
  prefsScope?: string | null;
  /** The scopes' own settings (`UserSettings.scopedListPrefs`) and their
   *  writer. Required with `prefsScope`. */
  scopeStore?: ScopedListPrefsStore;
  onScopeChange?: (next: ScopedListPrefsStore) => void;
  /** This list draws the calendar card: show its device switches. */
  calendarRows?: boolean;
  /** The Journals calendar's mood look switch, under Show calendar. */
  moodRow?: boolean;
  /** This list draws the daily check-in card: its switch, above Show calendar.
   *  The one place the card is switched on and off, besides the gear's
   *  "Hide this card". Spec: docs/internal/issues/0439.md (Spec) */
  checkInCard?: { checked: boolean; onChange: (on: boolean) => void };
  /** The medication card's switch, under the check-in's, while a medication
   *  is set up (GitHub #649, checkInCardSwitch.ts). */
  medicationCard?: { checked: boolean; onChange: (on: boolean) => void };
  /** CSS classes merged onto the popover container. Positioning only. */
  className?: string;
  /** Hide the VIEW toggles section (preview, date, tags). */
  hideViewSection?: boolean;
  /**
   * Add "Show file size" to the VIEW section. Only the lists that print a size
   * on every row pass it, so the other pillars do not offer a switch for
   * something their rows never show.
   */
  showSizeToggle?: boolean;
  /**
   * Grouping options offered in the Group by dropdown directly under SORT BY.
   * Omit on panes that do not draw group headers (e.g. Markdown folder).
   * Spec: docs/internal/specs/list-groups.md
   */
  groupOptions?: readonly GroupBy[];
  /** Hide the OTHER toggles section (read-only, protected). */
  hideOtherSection?: boolean;
  /** Label for the title/name sort option. Defaults to "Title". */
  titleLabel?: string;
  /** Label for the created sort option, which Journals reads as the day each
   *  entry is for. Defaults to "Date created". */
  createdLabel?: string;
};

/** What a pillar also finds inside other items, and the switch that shows it. */
const IN_OTHER_ITEMS: Partial<Record<Pillar, {
  key: 'showAttachedNotes' | 'showNoteTasks' | 'showNoteLinks';
  label: 'filesList.inOtherItems' | 'tasksList.tasksFromOtherItems' | 'bookmarks.fromNotesHeading';
  icon: React.ReactNode;
}>> = {
  files: { key: 'showAttachedNotes', label: 'filesList.inOtherItems', icon: <Paperclip aria-hidden="true" className="shrink-0" /> },
  tasks: { key: 'showNoteTasks', label: 'tasksList.tasksFromOtherItems', icon: <CheckSquare aria-hidden="true" className="shrink-0" /> },
  bookmarks: { key: 'showNoteLinks', label: 'bookmarks.fromNotesHeading', icon: <LinkSimple aria-hidden="true" className="shrink-0" /> },
};

/** The menu's width (w-72) and its gap to the list pane. */
const MENU_W = 288;
const MENU_GAP = 8;

/** Where the menu sits beside its list pane, or null when the window has no
 *  room there. The end side of the pane: right, or left in a right-to-left
 *  language. */
function besideList(anchor: HTMLElement | null): { top: number; left: number } | null {
  const pane = anchor?.closest<HTMLElement>('.pn-list-panel');
  if (!anchor || !pane) return null;
  const a = anchor.getBoundingClientRect();
  const p = pane.getBoundingClientRect();
  if (p.width === 0) return null;
  const rtl = getComputedStyle(pane).direction === 'rtl';
  const room = rtl ? p.left : window.innerWidth - p.right;
  if (room < MENU_W + MENU_GAP * 2) return null;
  return { top: a.top, left: rtl ? p.left - MENU_GAP - MENU_W : p.right + MENU_GAP };
}

export function ListPrefsPopover({
  store,
  onChange,
  onClose,
  anchorRef,
  className = '',
  hideViewSection = false,
  hideOtherSection = false,
  showSizeToggle = false,
  groupOptions,
  titleLabel,
  createdLabel,
  pillar = 'global',
  prefsScope = null,
  scopeStore = {},
  onScopeChange,
  calendarRows = false,
  moodRow = false,
  checkInCard,
  medicationCard,
}: Props) {
  const { t } = useTranslation('shell');
  // Read and write the SAME copy the pane's list renders from.
  const scoped = scopedPrefs(scopeStore, prefsScope);
  const prefs: ListPrefs = scoped?.prefs ?? resolvePrefs(store, pillar);
  const scopeIsTag = prefsScope?.startsWith('tag:') ?? false;
  const calendarShown = useJournalCalendarShown();
  const moodLook = useJournalCalendarMood();
  const resolvedTitleLabel = titleLabel ?? t('listPrefs.title');

  const layout = useContext(ViewModeContext);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isPhone = useIsSmallScreen();

  // Click-outside to close (desktop popover only; PhoneSheet owns backdrop dismiss on phones).
  useEffect(() => {
    if (isPhone) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current && popoverRef.current.contains(target)) return;
      if (anchorRef?.current && anchorRef.current.contains(target)) return;
      onClose();
    }
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  }, [isPhone, onClose, anchorRef]);

  useEscapeToClose(onClose);

  // Every other overlay in the app caps its height; this one hangs off its
  // trigger, so a viewport unit cannot express the room it has. Measure the
  // top it was placed at and keep the bottom inside the window. The floor
  // keeps a trigger near the window bottom from opening a menu too short to
  // read, which then overflows the way it always did - the lesser of the two.
  const [maxHeight, setMaxHeight] = useState<number | null>(null);

  // Beside the list, not over it: the menu changes the rows, so it opens at
  // the list pane's end edge, level with its button, where every switch shows
  // its effect at once. Without room for it there (a phone, a narrow window)
  // it hangs off its button inside the pane, as the pane's className says.
  const [beside, setBeside] = useState<{ top: number; left: number } | null>(() => besideList(anchorRef?.current ?? null));
  // Measured again after every render as well: a layout switch in this very
  // menu re-renders it in the commit that moves the pane's edge. The state is
  // set only when the place changed, so this cannot loop.
  useLayoutEffect(() => {
    const next = besideList(anchorRef?.current ?? null);
    setBeside((cur) => (cur?.top === next?.top && cur?.left === next?.left ? cur : next));
  });
  useLayoutEffect(() => {
    const place = () => setBeside(besideList(anchorRef?.current ?? null));
    window.addEventListener('resize', place);
    // The pane moves its edge without a window resize: a switch to the grid
    // in this very menu widens it, and the menu must step aside with it.
    const pane = anchorRef?.current?.closest('.pn-list-panel');
    const ro = pane ? new ResizeObserver(place) : null;
    if (pane) ro!.observe(pane);
    return () => {
      window.removeEventListener('resize', place);
      ro?.disconnect();
    };
  }, [anchorRef]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    function fit() {
      const top = el!.getBoundingClientRect().top;
      setMaxHeight(Math.max(240, window.innerHeight - top - 8));
    }
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [beside]);

  function update<K extends keyof ListPrefs>(key: K, value: ListPrefs[K]) {
    writePrefs({ ...prefs, [key]: value });
  }

  function writePrefs(nextPrefs: ListPrefs) {
    if (scoped && prefsScope && onScopeChange) onScopeChange(setScopedPrefs(scopeStore, prefsScope, { ...scoped, prefs: nextPrefs }));
    else onChange(setPillarPrefs(store, pillar, nextPrefs));
  }

  function setGroupBy(next: GroupBy) {
    writePrefs({ ...prefs, groupBy: next, showGroups: next !== 'none' });
  }

  const inOtherItems = IN_OTHER_ITEMS[pillar];
  const groupSelectId = useId();
  const groupBy = resolveGroupBy(prefs);
  const activeGroupChoice: GroupBy =
    groupOptions && groupOptions.includes(groupBy) ? groupBy : 'none';

  /** On: the folder or tag starts from what the list shows now. Off: it follows
   *  Global and this device's layout again. */
  function rememberForScope(on: boolean) {
    if (!prefsScope || !onScopeChange) return;
    onScopeChange(setScopedPrefs(scopeStore, prefsScope, on ? { prefs, layout: layout?.mode ?? 'auto' } : null));
  }

  function setSort(field: SortField) {
    update('sortField', field);
  }

  function toggleDir() {
    update('sortDir', prefs.sortDir === 'asc' ? 'desc' : 'asc');
  }

  const body = (
    <>
      {/* ── LAYOUT ───────────────────────────────────────────────── */}
      {layout && (
      <div className="px-4 pt-3 pb-3 border-b border-divider">
        <div className="text-meta font-semibold tracking-wider text-pn-muted uppercase mt-1">
          {t('listPrefs.layout')}
        </div>
        {/* The note scopes the whole section, so it sits under the heading. */}
        <div className="mb-2 text-small text-pn-muted">
          {t(!scoped ? 'listPrefs.layoutDeviceOnly' : scopeIsTag ? 'listPrefs.layoutForTag' : 'listPrefs.layoutForFolder')}
        </div>
        {/* One row like Compact rows: it decides where the rest of the menu
            saves, so it sits above the controls it scopes. */}
        {prefsScope && onScopeChange && (
          <div className="mb-2">
            <ToggleRow
              label={t(scopeIsTag ? 'listPrefs.rememberForTag' : 'listPrefs.rememberForFolder')}
              icon={scopeIsTag ? <Tag aria-hidden="true" className="shrink-0" /> : <Folder aria-hidden="true" className="shrink-0" />}
              hint={<HelpTip text={t('listPrefs.rememberHint')} />}
              checked={scoped !== null}
              onChange={rememberForScope}
            />
          </div>
        )}
        <ViewModeToggle mode={layout.mode} onChange={layout.set} />
      </div>
      )}

      {/* ── SORT BY, with Group by under it ──────────────────────── */}
      <div className="px-4 pt-3 pb-3">
        <div className={EYEBROW}>{t('listPrefs.sortBy')}</div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('listPrefs.sortBy')}>
          {([
            ['created', createdLabel ?? t('listPrefs.dateCreated')],
            ['modified', t('listPrefs.dateModified')],
            ['title', resolvedTitleLabel],
            ['size', t('listPrefs.size')],
          ] as const).map(([field, label]) => (
            <ToggleChip key={field} check={false} on={prefs.sortField === field} label={label} onToggle={() => setSort(field)} />
          ))}
          <HoverLabel label={prefs.sortDir === 'asc' ? t('listPrefs.ascending') : t('listPrefs.descending')} position="above-end" className="ms-auto">
            <button
              type="button"
              onClick={toggleDir}
              aria-label={prefs.sortDir === 'asc' ? t('listPrefs.switchToDescending') : t('listPrefs.switchToAscending')}
              className="shrink-0 flex items-center gap-1 px-1.5 h-7 rounded hover:bg-pn/5 transition"
            >
              <span className="text-meta font-medium text-accent uppercase">{prefs.sortDir === 'asc' ? t('listPrefs.asc') : t('listPrefs.desc')}</span>
              {prefs.sortDir === 'asc' ? <SortAscending className="text-accent" /> : <SortDescending className="text-accent" />}
            </button>
          </HoverLabel>
        </div>
        {groupOptions && groupOptions.length > 0 && (
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <label htmlFor={groupSelectId} className="flex items-center gap-1.5 text-body text-pn shrink-0">
            <span className="inline-flex text-accent"><Rows aria-hidden="true" className="shrink-0" /></span>
            <span>{t('listPrefs.groupBy')}</span>
          </label>
          <Select
            id={groupSelectId}
            size="sm"
            value={activeGroupChoice}
            onChange={(e) => setGroupBy(e.target.value as GroupBy)}
            className="min-w-0 max-w-[9.5rem]"
          >
            {groupOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt === 'none'
                  ? t('alerts.none')
                  : opt === 'date'
                    ? t('contacts.itemDate')
                    : opt === 'letter'
                      ? t('listPrefs.groupLetter')
                      : opt === 'type'
                        ? t('quickAdd.syntax.type.label')
                        : opt === 'folder'
                          ? t('folders.chipUnfiled')
                          : t('contacts.groupWebsite')}
              </option>
            ))}
          </Select>
        </div>
        )}
      </div>

      {/* ── A ROW SHOWS: every part of a row is one chip ─────────── */}
      {!hideViewSection && (
      <ChipSection title={t('listPrefs.rowShows')}>
        <ToggleChip check={false} on={prefs.showIcon} label={t('listPrefs.chipIcon')} icon={<Shapes />} onToggle={() => update('showIcon', !prefs.showIcon)} />
        <ToggleChip check={false} on={prefs.showPreview} label={t('trackers:config.preview')} icon={<Article />} onToggle={() => update('showPreview', !prefs.showPreview)} />
        {prefs.showPreview && (
          <ToggleChip check={false} on={prefs.longPreview} label={t('listPrefs.chipLongPreview')} icon={<TextAlignJustify />} onToggle={() => update('longPreview', !prefs.longPreview)} />
        )}
        <ToggleChip check={false} on={prefs.showDate} label={t('contacts.itemDate')} icon={<Clock />} onToggle={() => update('showDate', !prefs.showDate)} />
        {showSizeToggle && (
          <ToggleChip check={false} on={prefs.showSize} label={t('listPrefs.chipSize')} icon={<HardDrive />} onToggle={() => update('showSize', !prefs.showSize)} />
        )}
        <ToggleChip check={false} on={prefs.showTags} label={t('listPrefs.chipTags')} icon={<Tag />} onToggle={() => update('showTags', !prefs.showTags)} />
        <ToggleChip check={false} on={prefs.showStatus} label={t('listPrefs.chipStatus')} icon={<PushPin />} onToggle={() => update('showStatus', !prefs.showStatus)} />
      </ChipSection>
      )}

      {/* ── ABOVE THE LIST: the cards over the rows, in the order they
          stand, all device-local like the layout ─────────────────── */}
      {layout && (checkInCard || medicationCard || calendarRows) && (
      <ChipSection title={t('listPrefs.aboveList')}>
        {checkInCard && (
          <ToggleChip check={false} on={checkInCard.checked} label={t('dashboard.w.checkIn.name')} icon={<Pulse />} onToggle={() => checkInCard.onChange(!checkInCard.checked)} />
        )}
        {medicationCard && (
          <ToggleChip check={false} on={medicationCard.checked} label={t('trackers:labels.medication')} icon={<Pill />} onToggle={() => medicationCard.onChange(!medicationCard.checked)} />
        )}
        {calendarRows && (
          <ToggleChip check={false} on={calendarShown} label={t('tagsRail.calendar')} icon={<Calendar />} onToggle={() => setJournalCalendarShown(!calendarShown)} />
        )}
        {calendarRows && calendarShown && moodRow && (
          <ToggleChip check={false} on={moodLook} label={t('listPrefs.chipMoods')} icon={<Smiley />} onToggle={() => setJournalCalendarMood(!moodLook)} />
        )}
      </ChipSection>
      )}

      {/* ── INCLUDE: which items the list holds ──────────────────── */}
      {!hideOtherSection && (
      <ChipSection title={t('notes:graph.include')}>
        {inOtherItems && (
          <ToggleChip check={false} on={prefs[inOtherItems.key]} label={t(inOtherItems.label)} icon={inOtherItems.icon} onToggle={() => update(inOtherItems.key, !prefs[inOtherItems.key])} />
        )}
        <ToggleChip check={false} on={prefs.showLocked} label={t('notes:noteRow.readOnly')} icon={<PencilSimpleSlash />} onToggle={() => update('showLocked', !prefs.showLocked)} />
        <ToggleChip check={false} on={prefs.showProtected} label={t('tagsRail.sectionProtected')} icon={<Shield />} onToggle={() => update('showProtected', !prefs.showProtected)} />
      </ChipSection>
      )}
    </>
  );
  if (isPhone) {
    return (
      <PhoneSheet
        onClose={onClose}
        title={t('listPrefs.listPreferences')}
        panelRef={popoverRef}
      >
        {body}
      </PhoneSheet>
    );
  }
  const panel = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={t('listPrefs.listPreferences')}
      className={`z-50 w-72 rounded-lg border border-divider bg-surface-2 shadow-lg overflow-y-auto overscroll-contain ${beside ? '' : className}`}
      style={{
        ...(maxHeight === null ? {} : { maxHeight }),
        ...(beside ? { position: 'fixed' as const, top: beside.top, left: beside.left } : {}),
      }}
    >
      {/* Closing is one click away wherever the menu opens: beside the list it
          sits far from the button that opened it. Escape and a click outside
          still close it too. */}
      <div className="absolute top-2 end-2 z-10">
        <CloseButton onClick={onClose} />
      </div>
      {body}
    </div>
  );
  return beside ? createPortal(panel, document.body) : panel;
}

/* ────────────────────────────────────────────────────────────────
 * Sub-components
 * ──────────────────────────────────────────────────────────────── */

export function SortRow({
  label,
  hint,
  active,
  dir,
  onSelect,
  onToggleDir,
}: {
  label: string;
  /**
   * One line under the label, shown only while the row is selected. The
   * folder tree's Custom order needs it: no single word says "drag the
   * folders around", and a label long enough to say it does not fit
   * beside two one-word siblings.
   */
  hint?: string;
  active: boolean;
  dir: 'asc' | 'desc' | null;
  onSelect: () => void;
  onToggleDir: () => void;
}) {
  const { t } = useTranslation('shell');
  return (
    <>
    <div className="flex items-center gap-2 py-1">
      <button
        type="button"
        onClick={onSelect}
        className={`flex items-center gap-1.5 flex-1 ${TOUCH_ROW} text-start group`}
      >
        <span
          // 14 px, the size of the switch rows' icons, so both columns of labels start at one edge.
          className={`shrink-0 w-3.5 h-3.5 rounded-full border-[1.5px] flex items-center justify-center transition ${
            active
              ? 'border-accent'
              : 'border-pn-muted/50 group-hover:border-pn-muted'
          }`}
        >
          {active && (
            <span className="w-1.5 h-1.5 rounded-full bg-accent-fill" aria-hidden />
          )}
        </span>
        <span className="text-body text-pn">
          {label}
        </span>
      </button>
      {active && dir && (
        <HoverLabel label={dir === 'asc' ? t('listPrefs.ascending') : t('listPrefs.descending')} position="above">
        <button
          type="button"
          onClick={onToggleDir}
          aria-label={dir === 'asc' ? t('listPrefs.switchToDescending') : t('listPrefs.switchToAscending')}
          // -my-1: the button keeps its 28 px target without making its row taller than a switch row.
          className={`shrink-0 flex items-center gap-1 px-1.5 h-7 ${TOUCH_ROW} -my-1 rounded hover:bg-pn/5 transition`}
        >
          <span className="text-meta font-medium text-accent uppercase">{dir === 'asc' ? t('listPrefs.asc') : t('listPrefs.desc')}</span>
          {dir === 'asc' ? (
            <SortAscending className="text-accent" />
          ) : (
            <SortDescending className="text-accent" />
          )}
        </button>
        </HoverLabel>
      )}
    </div>
    {active && hint && (
      <div className="ps-5 pb-1 -mt-0.5 text-small text-pn-muted">{hint}</div>
    )}
    </>
  );
}

function ToggleRow({
  label,
  icon,
  checked,
  disabled,
  description,
  hint,
  onChange,
}: {
  label: React.ReactNode;
  icon?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  description?: string;
  hint?: React.ReactNode;
  onChange: (v: boolean) => void;
}) {
  return (
    <Switch
      label={label}
      hint={hint}
      icon={icon && <span className="inline-flex text-accent">{icon}</span>}
      checked={checked}
      disabled={disabled}
      // Indented past the icon, so the hint lines up with the label it explains.
      description={description && <span className="block ps-5">{description}</span>}
      onChange={onChange}
      className="gap-2 py-1 select-none"
      labelClassName="flex items-center gap-1.5 text-body text-pn"
    />
  );
}

/** The heading of a section of this menu. */
const EYEBROW = 'text-meta font-semibold tracking-wider text-pn-muted uppercase mb-1.5 mt-1';

/** A section of on/off chips under its heading. */
function ChipSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-4 pt-2 pb-3 border-t border-divider">
      <div className={EYEBROW}>{title}</div>
      <div role="group" aria-label={title} className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}
