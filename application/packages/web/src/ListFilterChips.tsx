import { createContext, useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hasAdvancedQuerySyntax, searchQueryModule } from './search/lazySearch';
import { ListEntryCard } from './ListEntryCard';
import { OverflowTip } from './OverflowTip';
import { Backspace, Folder, Folders, FunnelSimple, Hash, Prohibit, X } from './icons';
import { Select, SettingsSegmented } from './ui';
import { PRIMARY_BTN_SKIN } from './settingsUI';
import type { FocusAnswer } from './trackerFocusStore';

export { SearchCountStrip, SearchMetaStrip } from './search/SearchMetaStrip';

/**
 * Dismissable "this list is filtered" chips, one per active filter, under the
 * title row of every scoped pillar list. The theme's warning color on purpose:
 * they answer "why am I not seeing everything?", not accent furniture.
 */

/**
 * The Subfolders switch beside the folder chip, or null while no folder with
 * subfolders is open. A context because every scoped pillar draws this band
 * and none reads the switch itself; `NotesView` provides it.
 */
export const SubfoldersSwitchContext = createContext<{ on: boolean; onToggle: () => void } | null>(null);

/** Sentinel for the "Untagged" bucket - notes carrying no tag the sidebar lists (`isUntagged`). */
const UNTAGGED = '__untagged__';

const CHIP_CLASS =
  'max-w-full inline-flex items-center gap-1.5 rounded-full bg-warning/10 hover:bg-warning/15 text-warning-strong ps-2.5 pe-2 py-1 [@media(hover:none)]:min-h-[30px] text-small font-medium transition';

/**
 * The tracker in focus in Journals, as a third chip: its name and the "x",
 * and beside it the answer of a yes or no tracker (Yes, No, Any answer) or
 * the tag of a tag set.
 */
export interface TrackerChip {
  name: string;
  /** The tracker's own icon (`TrackerIcon`). */
  icon: ReactNode;
  answer?: { value: FocusAnswer; onChange: (answer: FocusAnswer) => void };
  tags?: { value: string; options: readonly { value: string; label: string }[]; onChange: (tag: string) => void };
  onClear: () => void;
}

/** Only top-level filters are removable without changing the meaning of a group. */
export function QueryFilterChips({ search, onChange, tabIndex }: {
  search: string;
  onChange: (value: string) => void;
  tabIndex?: number;
}) {
  const { t } = useTranslation('notes');
  const engine = hasAdvancedQuerySyntax(search) && searchQueryModule();
  if (!engine) return null;
  const chips = engine.extractFilterChips(search);
  if (!chips.length) return null;
  return (
    <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-2 max-h-24 overflow-y-auto border-b border-divider">
      {chips.map((chip) => (
        <OverflowTip key={chip.start} text={chip.raw} className="min-w-0 flex max-w-full">
          <button
            type="button"
            tabIndex={tabIndex}
            onClick={() => onChange(engine.removeFilterChip(search, chip))}
            aria-label={t('search.clearFilter', { filter: chip.raw })}
            className={CHIP_CLASS}
          >
            <bdi className="truncate">{chip.raw}</bdi>
            <X size={11} className="shrink-0" aria-hidden="true" />
          </button>
        </OverflowTip>
      ))}
    </div>
  );
}

export function ListFilterChips({
  folderName,
  tag,
  onClearFolder,
  onClearTag,
  tracker = null,
}: {
  folderName: string | null;
  tag: string | null;
  onClearFolder: () => void;
  onClearTag: () => void;
  tracker?: TrackerChip | null;
}) {
  const { t } = useTranslation('notes');
  const subfolders = useContext(SubfoldersSwitchContext);
  if (folderName === null && tag === null && tracker === null) return null;
  const untagged = tag === UNTAGGED;
  const tagLabel = untagged ? t('shell:tagsRail.untagged') : tag;
  return (
    <div className="shrink-0 p-3 border-b border-divider flex flex-wrap items-center gap-1.5 min-w-0">
      {folderName !== null && (
        <OverflowTip text={folderName} className="min-w-0 flex">
          <button
            type="button"
            onClick={onClearFolder}
            aria-label={t('folderChip.clear', { folder: folderName })}
            className={CHIP_CLASS}
          >
            <Folder className="shrink-0" aria-hidden="true" />
            <span className="truncate" dir="auto">{folderName}</span>
            <X size={11} className="shrink-0" aria-hidden="true" />
          </button>
        </OverflowTip>
      )}
      {/* A switch, not a filter: accent rather than amber, and no X, so it
          never reads as a second chip to dismiss. */}
      {folderName !== null && subfolders && (
        <button
          type="button"
          onClick={subfolders.onToggle}
          aria-pressed={subfolders.on}
          aria-label={t('folderChip.subfoldersLabel')}
          className={`inline-flex items-center gap-1.5 rounded-full border ps-2.5 pe-2.5 py-1 [@media(hover:none)]:min-h-[30px] text-small font-medium transition ${
            subfolders.on
              ? 'border-transparent bg-accent-fill hover:bg-accent-fill-hover text-white'
              : 'border-accent/40 text-accent-strong hover:bg-accent/10'
          }`}
        >
          <Folders className="shrink-0" aria-hidden="true" />
          {t('folderChip.subfolders')}
        </button>
      )}
      {tagLabel !== null && (
        <OverflowTip text={tagLabel} className="min-w-0 flex">
          <button
            type="button"
            onClick={onClearTag}
            data-tag-chip={untagged ? undefined : tagLabel}
            aria-label={t('tagChip.clear', { tag: tagLabel })}
            className={CHIP_CLASS}
          >
            {untagged ? (
              <Prohibit className="shrink-0" aria-hidden="true" />
            ) : (
              <Hash className="shrink-0" aria-hidden="true" />
            )}
            <span className="truncate" dir="auto">{tagLabel}</span>
            <X size={11} className="shrink-0" aria-hidden="true" />
          </button>
        </OverflowTip>
      )}
      {tracker && (
        <OverflowTip text={tracker.name} className="min-w-0 flex">
          <button
            type="button"
            onClick={tracker.onClear}
            aria-label={t('trackerChip.clear', { tracker: tracker.name })}
            className={CHIP_CLASS}
          >
            <span className="inline-flex shrink-0" aria-hidden="true">{tracker.icon}</span>
            <span className="truncate" dir="auto">{tracker.name}</span>
            <X size={11} className="shrink-0" aria-hidden="true" />
          </button>
        </OverflowTip>
      )}
      {tracker?.tags && (
        <Select
          size="sm"
          aria-label={t('trackerChip.tagLabel', { tracker: tracker.name })}
          value={tracker.tags.value}
          onChange={(e) => tracker.tags!.onChange(e.target.value)}
          className="max-w-[10rem]"
        >
          <option value="">{t('trackerChip.anyTag')}</option>
          {tracker.tags.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      )}
      {tracker?.answer && (
        <SettingsSegmented<FocusAnswer>
          compact
          label={t('trackerChip.answerLabel', { tracker: tracker.name })}
          value={tracker.answer.value}
          onChange={tracker.answer.onChange}
          className="ring-1 ring-inset ring-divider/60"
          options={[
            { value: 'yes', label: t('trackers:custom.yes') },
            { value: 'no', label: t('trackers:custom.no') },
            { value: 'any', label: t('trackerChip.anyAnswer') },
          ]}
        />
      )}
    </div>
  );
}

/**
 * The empty state a list shows when its filters hid everything. "No notes yet."
 * on a filtered list reads as "your notes are gone", so the message names the
 * cause, says nothing was deleted, and offers the click that undoes it.
 */
export function FilteredEmpty({
  folderName,
  tag,
  onClearFolder,
  onClearTag,
  onClearTracker,
}: {
  folderName: string | null;
  tag: string | null;
  onClearFolder: () => void;
  onClearTag: () => void;
  /** The tracker in focus in Journals: present while one is. */
  onClearTracker?: () => void;
}) {
  const { t } = useTranslation('notes');
  if (folderName === null && tag === null && !onClearTracker) return null;
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-12">
      <div className="w-12 h-12 rounded-full bg-warning/10 flex items-center justify-center mb-3">
        <FunnelSimple size={22} className="text-warning" aria-hidden="true" />
      </div>
      {/* One sentence with the button inside it: "No items match your
          filters. [Clear filters] To display them." The button is the verb,
          so the copy never has to spell out what to press. Three keys rather
          than one because the fragments sit either side of an element; each
          locale phrases its own half. */}
      <p className="text-body font-medium text-pn-soft mb-3">
        {t('empty.filtered')}
      </p>
      <button
        type="button"
        onClick={() => { onClearFolder(); onClearTag(); onClearTracker?.(); }}
        className={`text-small font-semibold ${PRIMARY_BTN_SKIN} px-4 py-1.5 rounded-md transition`}
      >
        {t('common:palette.commands.clearFilters')}
      </button>
      {/* Same weight as the line above the button, never muted: the two are
          one sentence, and a muted half reads as a footnote instead. */}
      <p className="text-body font-medium text-pn-soft max-w-[260px] mt-3">
        {t('empty.filteredAfter')}
      </p>
    </div>
  );
}

/**
 * The standing "a filter is on" entry among a pillar's items: a short list
 * reads as the whole collection. It wears the import offer's shell, has no
 * dismiss button (clearing the filter removes it), and one click clears all.
 */
export function ActiveFilterEntry({
  folderName,
  tag,
  onClearFolder,
  onClearTag,
  onClearTracker,
  variant,
  as,
}: {
  folderName: string | null;
  tag: string | null;
  onClearFolder: () => void;
  onClearTag: () => void;
  /** The tracker in focus in Journals: present while one is. */
  onClearTracker?: () => void;
  /** 'tile' in a grid pane, 'row' in a list pane. */
  variant: 'row' | 'tile';
  /** 'div' in the Files pane, whose rows are buttons in a plain container. */
  as?: 'li' | 'div';
}) {
  const { t } = useTranslation('notes');
  if (folderName === null && tag === null && !onClearTracker) return null;
  return (
    <ListEntryCard
      variant={variant}
      as={as}
      tone="amber"
      icon={FunnelSimple}
      label={t('common:palette.commands.clearFilters')}
      onClick={() => {
        onClearFolder();
        onClearTag();
        onClearTracker?.();
      }}
    />
  );
}

/**
 * `ActiveFilterEntry`'s sibling for search, here because the two share a slot
 * and shape. It appears only when the search found nothing: with results the
 * typed text already explains itself.
 */
export function ActiveSearchEntry({
  search,
  onClearSearch,
  variant,
  as,
}: {
  search: string;
  onClearSearch: () => void;
  /** 'tile' in a grid pane, 'row' in a list pane. */
  variant: 'row' | 'tile';
  /** 'div' in the Files pane, whose rows are buttons in a plain container. */
  as?: 'li' | 'div';
}) {
  const { t } = useTranslation('common');
  if (!search.trim()) return null;
  return (
    <ListEntryCard
      variant={variant}
      as={as}
      tone="amber"
      icon={Backspace}
      label={t('actions.clearSearch')}
      onClick={onClearSearch}
    />
  );
}
