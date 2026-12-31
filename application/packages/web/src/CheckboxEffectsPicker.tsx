import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHECKBOX_EFFECT_CATEGORIES,
  CHECKBOX_EFFECTS,
  pickCheckboxEffect,
  sortCheckboxEffects,
  type CheckboxEffectCategory,
  type CheckboxEffectId,
  type TaskCheckboxEffectChoice,
} from './checkboxEffectsCatalog';
import { activeLocale } from './i18n';
import { isRowRtl, measureCheckboxTextMetrics } from './checkboxConfetti';
import {
  Atom,
  CheckSquare,
  Checks,
  Confetti,
  GameController,
  Leaf,
  Lightning,
  MagicWand,
  MusicNotes,
  Palette,
  Shuffle,
  SquaresFour,
  XSquare,
  type Icon,
} from './icons';
import {
  Button,
  ListSearchInput,
  SETTINGS_HELP,
  settingsChipClass,
  TaskCheckbox,
} from './ui';
import { textMatcher } from './textMatch';

/**
 * Inline SVG Japan flag for the Japan category chip.
 * Never use the U+1F1EF U+1F1F5 emoji pair: Windows draws letters "JP" and
 * color emoji fonts historically triggered WebKitGTK crashes on Linux.
 */
function JapanFlag() {
  return (
    <svg
      viewBox="0 0 60 40"
      width="18"
      height="12"
      aria-hidden="true"
      className="inline-block shrink-0 rounded-[2px]"
    >
      <rect width="60" height="40" fill="#fff" />
      <circle cx="30" cy="20" r="12" fill="#BC002D" />
      <rect x="0.5" y="0.5" width="59" height="39" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth="1.5" />
    </svg>
  );
}

const CATEGORY_ICON: Partial<Record<CheckboxEffectCategory, Icon>> = {
  celebration: Confetti,
  artOffice: Palette,
  scienceSpace: Atom,
  musicAudio: MusicNotes,
  gamesSports: GameController,
  nature: Leaf,
  action: Lightning,
  sciFiFantasy: MagicWand,
};

interface Props {
  enabled: boolean;
  effects: readonly TaskCheckboxEffectChoice[];
  onEffectsChange: (effects: TaskCheckboxEffectChoice[]) => void;
  /** Optional "Reset to defaults" button placed beside Random (All) and Select all at the foot of the pane. */
  resetButton?: ReactNode;
}

type Filter = 'all' | 'checked' | CheckboxEffectCategory;

/**
 * Simple live-demo checklist for Settings > Tasks.
 * Checking any box both enables that effect in the synced mix and plays it
 * live right off that checkbox. Unchecking never folds the section or flips
 * the master switch, so ticking a box again replays it.
 */
export function CheckboxEffectsPicker({ enabled, effects, onEffectsChange, resetButton }: Props) {
  const { t } = useTranslation(['settings', 'shell', 'notes']);
  const locale = activeLocale();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const lastRandomRef = useRef<CheckboxEffectId | null>(null);
  const categoryLabel = (cat: CheckboxEffectCategory) =>
    t(`settings:appearance.checkboxEffects.categories.${cat}`);

  const isRandom = effects.includes('random');
  const enabledSet = useMemo(() => new Set<TaskCheckboxEffectChoice>(effects), [effects]);
  const checkedCount = isRandom ? 0 : effects.length;
  const activeFilter: Filter = filter === 'checked' && checkedCount === 0 ? 'all' : filter;

  function firePreview(id: CheckboxEffectId, anchorEl: Element | null, rowEl: HTMLElement | null) {
    if (!anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const rtl = isRowRtl(rowEl, anchorEl);
    const metrics = rowEl
      ? measureCheckboxTextMetrics(rowEl, rect, rtl)
      : { rowWidth: Math.max(96, rect.width * 1.2), textOffset: rect.width / 2 + 8 };
    void import('./checkboxEffects')
      .then((m) =>
        m.playCheckboxEffect(id, rect, {
          rowWidth: metrics.rowWidth,
          textOffset: metrics.textOffset,
          rowEl,
          boxEl: anchorEl,
          rtl,
        }),
      )
      .catch(() => {});
  }

  function fireButtonPreview(id: CheckboxEffectId, buttonEl: HTMLElement | null) {
    if (!buttonEl) return;
    const iconEl = buttonEl.querySelector('svg') ?? buttonEl;
    firePreview(id, iconEl, buttonEl);
  }

  function handleActivateRandom(buttonEl: HTMLElement | null) {
    if (!isRandom) {
      onEffectsChange(['random']);
    }
    if (filter === 'checked') setFilter('all');
    const chosen = pickCheckboxEffect(['random'], lastRandomRef.current);
    if (chosen) {
      lastRandomRef.current = chosen;
      fireButtonPreview(chosen, buttonEl);
    }
  }

  function handleToggleEffect(id: CheckboxEffectId, inputEl: HTMLInputElement | null, rowEl: HTMLElement | null) {
    if (isRandom) {
      onEffectsChange([id]);
      firePreview(id, inputEl, rowEl);
      return;
    }
    if (enabledSet.has(id)) {
      onEffectsChange(effects.filter((e): e is CheckboxEffectId => e !== 'random' && e !== id));
      return;
    }
    onEffectsChange([...effects.filter((e) => e !== 'random'), id]);
    firePreview(id, inputEl, rowEl);
  }

  const hasQuery = query.trim().length > 0;
  const matchText = useMemo(() => (hasQuery ? textMatcher(query) : null), [hasQuery, query]);
  const sortedEffects = useMemo(
    () =>
      sortCheckboxEffects(
        CHECKBOX_EFFECTS,
        (id) => t(`settings:appearance.checkboxEffects.items.${id}`),
        locale,
      ),
    [locale, t],
  );
  const visible = useMemo(() => {
    return sortedEffects.filter((fx) => {
      if (activeFilter === 'checked' && !enabledSet.has(fx.id)) return false;
      if (activeFilter !== 'all' && activeFilter !== 'checked' && fx.category !== activeFilter) return false;
      if (matchText) {
        const cat = categoryLabel(fx.category);
        if (!matchText(fx.label) && !matchText(cat)) return false;
      }
      return true;
    });
  }, [activeFilter, enabledSet, matchText, sortedEffects, t]);

  // Show Select all / Deselect all dynamically when viewing a specific category,
  // a search subset, or the Checked filter - never on unfiltered All where
  // Random (All) already covers every effect.
  const showSelectAll = visible.length > 0 && (activeFilter !== 'all' || hasQuery);
  const allVisibleSelected = showSelectAll && !isRandom && visible.every((fx) => enabledSet.has(fx.id));

  function handleToggleSelectAllVisible(buttonEl: HTMLElement | null) {
    const visibleIds = visible.map((fx) => fx.id);
    if (allVisibleSelected) {
      const drop = new Set<CheckboxEffectId>(visibleIds);
      onEffectsChange(effects.filter((e): e is CheckboxEffectId => e !== 'random' && !drop.has(e)));
      return;
    }
    const base = isRandom ? [] : effects.filter((e): e is CheckboxEffectId => e !== 'random');
    const next = [...base];
    const seen = new Set<CheckboxEffectId>(base);
    const added: CheckboxEffectId[] = [];
    for (const id of visibleIds) {
      if (!seen.has(id)) {
        seen.add(id);
        next.push(id);
        added.push(id);
      }
    }
    onEffectsChange(next);
    const sample = pickCheckboxEffect(added.length > 0 ? added : visibleIds, lastRandomRef.current);
    if (sample) {
      lastRandomRef.current = sample;
      fireButtonPreview(sample, buttonEl);
    }
  }

  if (!enabled) {
    return resetButton ? (
      <div className="mt-auto sticky bottom-0 z-10 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2 bg-surface-2 border-t border-divider flex flex-wrap items-center gap-2">
        {resetButton}
      </div>
    ) : null;
  }

  return (
    <div className="flex-1 flex flex-col">
      <div className="space-y-3 pb-3">
        <p className={SETTINGS_HELP}>
          {t(!isRandom && checkedCount === 0
            ? 'settings:appearance.checkboxEffects.noneSelected'
            : 'settings:appearance.checkboxEffects.pickerHint')}
        </p>
        <ListSearchInput
          value={query}
          onChange={setQuery}
          placeholder={t('settings:appearance.checkboxEffects.searchPlaceholder')}
        />

        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('settings:appearance.checkboxEffects.filterLabel')}>
          <button
            type="button"
            aria-pressed={activeFilter === 'all'}
            onClick={() => setFilter('all')}
            className={`${settingsChipClass(activeFilter === 'all')} gap-1.5`}
          >
            <SquaresFour className="shrink-0" aria-hidden="true" />
            {t('shell:filesList.filterAll')} ({CHECKBOX_EFFECTS.length})
          </button>
          {CHECKBOX_EFFECT_CATEGORIES.map((cat) => {
            const CatIcon = CATEGORY_ICON[cat];
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={activeFilter === cat}
                onClick={() => setFilter(cat)}
                className={`${settingsChipClass(activeFilter === cat)} gap-1.5`}
              >
                {cat === 'japan' ? (
                  <JapanFlag />
                ) : CatIcon ? (
                  <CatIcon className="shrink-0" aria-hidden="true" />
                ) : null}
                {categoryLabel(cat)}
              </button>
            );
          })}
        </div>

        {visible.length === 0 ? (
          <p className={`${SETTINGS_HELP} py-2`}>
            {t('settings:appearance.checkboxEffects.noMatches')}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 pt-1 pb-2">
            {visible.map((fx) => {
              const checked = !isRandom && enabledSet.has(fx.id);
              return (
                <EffectCheckboxRow
                  key={fx.id}
                  id={fx.id}
                  label={fx.label}
                  checked={checked}
                  onToggle={(input, row) => handleToggleEffect(fx.id, input, row)}
                />
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-auto sticky bottom-0 z-10 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2 bg-surface-2 border-t border-divider flex flex-wrap items-center gap-2">
        {resetButton}
        <Button
          variant={isRandom ? 'primary' : 'secondary'}
          aria-pressed={isRandom}
          icon={<Shuffle aria-hidden="true" />}
          onClick={(e) => handleActivateRandom(e.currentTarget)}
        >
          {t('settings:appearance.checkboxEffects.random')}
        </Button>
        {checkedCount > 0 && (
          <Button
            variant={activeFilter === 'checked' ? 'primary' : 'secondary'}
            aria-pressed={activeFilter === 'checked'}
            icon={<CheckSquare aria-hidden="true" />}
            onClick={() => setFilter(activeFilter === 'checked' ? 'all' : 'checked')}
          >
            {t('settings:appearance.checkboxEffects.filterChecked', { count: checkedCount })}
          </Button>
        )}
        {showSelectAll && (
          <Button
            variant="secondary"
            icon={allVisibleSelected ? <XSquare aria-hidden="true" /> : <Checks aria-hidden="true" />}
            onClick={(e) => handleToggleSelectAllVisible(e.currentTarget)}
          >
            {t(allVisibleSelected ? 'notes:selection.deselectAll' : 'notes:selection.selectAll')}
          </Button>
        )}
      </div>
    </div>
  );
}

function EffectCheckboxRow({
  id,
  label,
  checked,
  onToggle,
}: {
  id: string;
  label: string;
  checked: boolean;
  onToggle: (input: HTMLInputElement | null, row: HTMLElement | null) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const inputId = `pn-fx-${id}`;
  const getInput = () => rowRef.current?.querySelector<HTMLInputElement>('input') ?? null;

  return (
    <div ref={rowRef} className="flex items-center gap-2 py-1 min-w-0 text-body">
      <TaskCheckbox
        id={inputId}
        checked={checked}
        data-pn-effect-preview="1"
        onChange={() => onToggle(getInput(), rowRef.current)}
      />
      <label
        htmlFor={inputId}
        className="flex-1 min-w-0 break-words leading-snug cursor-pointer select-none text-pn"
      >
        {label}
      </label>
    </div>
  );
}
