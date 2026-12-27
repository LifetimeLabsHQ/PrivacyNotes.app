import { useEffect, useState } from 'react';
import { triggerCheckboxEffectAt } from '../checkboxConfetti';
import { useTranslation } from 'react-i18next';
import { CHECKED_TASK_STYLES, type CheckedTaskStyle } from '../theme';
import { CaretDown, CaretRight } from '../icons';
import { TaskCheckbox } from '../ui';
import { SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST } from '../settingsUI';
import type { CheckedTaskBehavior } from '../userSettings';

interface PreviewTaskItem {
  id: string;
  done: boolean;
}

const INITIAL_WHEN_CHECKED: Record<CheckedTaskBehavior, PreviewTaskItem[]> = {
  keep: [
    { id: 'a', done: false },
    { id: 'b', done: true },
    { id: 'c', done: false },
  ],
  sink: [
    { id: 'a', done: false },
    { id: 'b', done: false },
    { id: 'c', done: true },
  ],
  group: [
    { id: 'a', done: false },
    { id: 'b', done: true },
  ],
};

export function WhenCheckedPreviewCards({
  value,
  checkedTaskStyle,
  onChange,
}: {
  value: CheckedTaskBehavior;
  checkedTaskStyle: CheckedTaskStyle;
  onChange: (next: CheckedTaskBehavior) => void;
}) {
  const { t } = useTranslation(['settings', 'notes', 'editor']);
  const [lists, setLists] = useState<Record<CheckedTaskBehavior, PreviewTaskItem[]>>(INITIAL_WHEN_CHECKED);
  const [groupOpen, setGroupOpen] = useState(true);

  const fade = checkedTaskStyle === 'fade-strike' || checkedTaskStyle === 'fade';
  const strike = checkedTaskStyle === 'fade-strike' || checkedTaskStyle === 'strike';

  function toggleItem(mode: CheckedTaskBehavior, itemId: string) {
    if (mode !== value) {
      onChange(mode);
      return;
    }
    const prevItem = lists[mode].find((item) => item.id === itemId);
    const willCheck = prevItem ? !prevItem.done : false;
    setLists((prev) => ({
      ...prev,
      [mode]: prev[mode].map((item) => (item.id === itemId ? { ...item, done: !item.done } : item)),
    }));
    if (willCheck) {
      const targetId = `pn-when-checked-${mode}-${itemId}`;
      const fallbackGroupBtnId = `pn-when-checked-group-toggle`;
      triggerCheckboxEffectAt(
        () =>
          document.getElementById(targetId) ??
          (mode === 'group' ? document.getElementById(fallbackGroupBtnId) : null),
        { waitFrames: 2 },
      );
    }
  }

  return (
    <div
      role="group"
      aria-label={t('appearance.sinkCheckedTitle')}
      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
    >
      {(['keep', 'sink', 'group'] as const).map((mode) => {
        const on = value === mode;
        const labelKey =
          mode === 'keep'
            ? 'appearance.sinkCheckedKeep'
            : mode === 'sink'
              ? 'appearance.sinkCheckedDown'
              : 'appearance.sinkCheckedGroup';
        const items = lists[mode];
        const openItems = items.filter((item) => !item.done);
        const doneItems = items.filter((item) => item.done);

        const renderRow = (item: PreviewTaskItem, indent = false) => {
          const inputId = `pn-when-checked-${mode}-${item.id}`;
          return (
            <div
              key={item.id}
              data-task-row="1"
              onClick={(e) => {
                if (!on) {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(mode);
                  return;
                }
                e.stopPropagation();
              }}
              className={`flex items-center gap-2 min-w-0${indent ? ' ps-4' : ''}`}
            >
              <TaskCheckbox
                id={inputId}
                checked={item.done}
                data-pn-effect-preview="1"
                onChange={() => toggleItem(mode, item.id)}
              />
              <label
                htmlFor={inputId}
                className={`truncate cursor-pointer select-none transition-colors duration-150 ${
                  item.done && strike ? 'line-through' : ''
                } ${item.done && fade ? 'text-pn-muted' : 'text-pn'}`}
              >
                {item.done ? t('appearance.checkedTaskStyleSample') : t('notes:newMenu.task')}
              </label>
            </div>
          );
        };

        return (
          <div
            key={mode}
            onClick={() => onChange(mode)}
            className={`${SETTINGS_CARD} px-3 py-2.5 items-stretch ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
          >
            <div className="min-w-0 w-full flex flex-col gap-2">
              <div className="flex flex-col gap-1.5 text-body min-w-0">
                {mode === 'keep' && items.map((item) => renderRow(item))}
                {mode === 'sink' && [...openItems, ...doneItems].map((item) => renderRow(item))}
                {mode === 'group' && (
                  <>
                    {openItems.map((item) => renderRow(item))}
                    {doneItems.length > 0 && (
                      <>
                        <button
                          id="pn-when-checked-group-toggle"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!on) {
                              onChange(mode);
                              return;
                            }
                            setGroupOpen((o) => !o);
                          }}
                          className="flex items-center gap-1 min-w-0 text-compact text-pn-soft hover:text-pn transition text-start"
                        >
                          {groupOpen ? (
                            <CaretDown weight="bold" className="text-pn-muted shrink-0" aria-hidden="true" />
                          ) : (
                            <CaretRight weight="bold" className="text-pn-muted shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate font-semibold text-pn">{t('editor:completedTasks.title')}</span>
                          <span className="text-pn-muted tabular-nums shrink-0">({doneItems.length})</span>
                        </button>
                        {groupOpen && doneItems.map((item) => renderRow(item, true))}
                      </>
                    )}
                  </>
                )}
              </div>
              <button
                type="button"
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(mode);
                }}
                className={`mt-auto text-start text-compact truncate ${on ? 'font-semibold text-accent-strong' : 'text-pn-soft'}`}
              >
                {t(labelKey)}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function makeCheckedStylePreviewMap(active: CheckedTaskStyle): Record<CheckedTaskStyle, boolean> {
  return {
    'fade-strike': active === 'fade-strike',
    fade: active === 'fade',
    strike: active === 'strike',
    none: active === 'none',
  };
}

export function CheckedStylePreviewCards({
  value,
  onChange,
}: {
  value: CheckedTaskStyle;
  onChange: (next: CheckedTaskStyle) => void;
}) {
  const { t } = useTranslation('settings');
  const [checkedMap, setCheckedMap] = useState<Record<CheckedTaskStyle, boolean>>(() =>
    makeCheckedStylePreviewMap(value),
  );

  // Sync preview ticks whenever the active style changes: active tile ticks checked
  // to demonstrate its style, inactive tiles rest unchecked by default.
  useEffect(() => {
    setCheckedMap(makeCheckedStylePreviewMap(value));
  }, [value]);

  function activateStyle(style: CheckedTaskStyle) {
    const wasChecked = checkedMap[style];
    onChange(style);
    setCheckedMap(makeCheckedStylePreviewMap(style));
    if (!wasChecked) {
      triggerCheckboxEffectAt(() => document.getElementById(`pn-checked-style-${style}`), { waitFrames: 1 });
    }
  }

  function toggleStyleBox(style: CheckedTaskStyle) {
    if (style !== value) {
      activateStyle(style);
      return;
    }
    const willCheck = !checkedMap[style];
    setCheckedMap((prev) => ({ ...prev, [style]: willCheck }));
    if (willCheck) {
      triggerCheckboxEffectAt(() => document.getElementById(`pn-checked-style-${style}`), { waitFrames: 1 });
    }
  }

  return (
    <div
      role="group"
      aria-label={t('appearance.checkedTaskStyleTitle')}
      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
    >
      {CHECKED_TASK_STYLES.map((style) => {
        const on = value === style;
        const checked = checkedMap[style];
        const fade = checked && (style === 'fade-strike' || style === 'fade');
        const strike = checked && (style === 'fade-strike' || style === 'strike');
        const labelKey =
          style === 'fade-strike'
            ? 'appearance.checkedTaskStyleFadeStrike'
            : style === 'fade'
              ? 'appearance.checkedTaskStyleFade'
              : style === 'strike'
                ? 'appearance.checkedTaskStyleStrike'
                : 'appearance.checkedTaskStyleNone';
        const inputId = `pn-checked-style-${style}`;

        return (
          <div
            key={style}
            onClick={() => activateStyle(style)}
            className={`${SETTINGS_CARD} px-3 py-2.5 items-stretch ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
          >
            <div className="min-w-0 w-full flex flex-col gap-2">
              <div
                data-task-row="1"
                onClick={(e) => {
                  if (e.target !== e.currentTarget) e.stopPropagation();
                }}
                className="flex items-center gap-2 text-body text-pn min-w-0"
              >
                <TaskCheckbox
                  id={inputId}
                  checked={checked}
                  data-pn-effect-preview="1"
                  onChange={() => toggleStyleBox(style)}
                />
                <label
                  htmlFor={inputId}
                  className={`truncate cursor-pointer select-none transition-colors duration-150 ${
                    strike ? 'line-through' : ''
                  } ${fade ? 'text-pn-muted' : 'text-pn'}`}
                >
                  {t('appearance.checkedTaskStyleSample')}
                </label>
              </div>
              <button
                type="button"
                aria-pressed={on}
                onClick={(e) => {
                  e.stopPropagation();
                  activateStyle(style);
                }}
                className={`text-start text-compact truncate ${on ? 'font-semibold text-accent-strong' : 'text-pn-soft'}`}
              >
                {t(labelKey)}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
