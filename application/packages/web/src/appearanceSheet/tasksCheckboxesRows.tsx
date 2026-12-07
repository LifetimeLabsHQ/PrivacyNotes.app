import { CheckboxEffectsPicker } from '../CheckboxEffectsPicker';
import { ClockCounterClockwise, ListChecks, CheckSquare, Confetti } from '../icons';
import { ROW_TITLE, ResetDefaultsButton, RowTitle, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import { checkedTaskBehavior, type CheckedTaskBehavior } from '../userSettings';
import type { SheetT, SheetSettings } from './types';
import { WhenCheckedPreviewCards, CheckedStylePreviewCards } from './taskPreviewCards';

/**
 * Settings > Tasks > Checkboxes: what a tick does, how a ticked task looks,
 * the done stamp and the special effects.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function tasksCheckboxesRows({ t, resetCheckboxes, settings }: {
  t: SheetT;
  resetCheckboxes: () => void;
  settings: SheetSettings;
}) {
  const {
    sinkCheckedTasks, onSinkCheckedTasksChange, groupCheckedTasks, onGroupCheckedTasksChange, taskConfetti,
    onTaskConfettiChange, taskCheckboxEffects, onTaskCheckboxEffectsChange, checkedTaskStyle,
    onCheckedTaskStyleChange, taskDoneStamp, onTaskDoneStampChange,
  } = settings;
  // Checkboxes tab - what a tick does and special effects, in a note and in
  // the Tasks view alike. All synced across devices.
  const checkedBehavior = checkedTaskBehavior(sinkCheckedTasks, groupCheckedTasks);
  const setCheckedBehavior = (next: CheckedTaskBehavior) => {
    onSinkCheckedTasksChange(next !== 'keep');
    onGroupCheckedTasksChange(next === 'group');
  };
  const checkboxesRows = (
    <>
      <div data-setting="appearance.sinkChecked" className="py-3 space-y-2.5">
        <div className="min-w-0">
          <RowTitle icon={ListChecks}>{t('appearance.sinkCheckedTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.sinkCheckedDesc')}</p>
        </div>
        <WhenCheckedPreviewCards
          value={checkedBehavior}
          checkedTaskStyle={checkedTaskStyle}
          onChange={setCheckedBehavior}
        />
      </div>
      <div data-setting="appearance.checkedTaskStyle" className="py-3 space-y-2.5">
        <div className="min-w-0">
          <RowTitle icon={CheckSquare}>{t('appearance.checkedTaskStyleTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.checkedTaskStyleDesc')}</p>
        </div>
        <CheckedStylePreviewCards
          value={checkedTaskStyle}
          onChange={onCheckedTaskStyleChange}
        />
      </div>
      <Switch
        setting="appearance.taskDoneStamp"
        icon={<ClockCounterClockwise className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.taskDoneStampTitle')}
        description={t('appearance.taskDoneStampDesc')}
        checked={taskDoneStamp}
        onChange={onTaskDoneStampChange}
        className="gap-x-5 py-3"
      />
      <div className="flex-1 flex flex-col">
        <Switch
          setting="appearance.taskConfetti"
          icon={<Confetti className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.taskConfettiTitle')}
          description={t('appearance.taskConfettiDesc')}
          checked={taskConfetti}
          onChange={(next) => {
            onTaskConfettiChange(next);
            if (next && taskCheckboxEffects.length === 0) {
              onTaskCheckboxEffectsChange(['random']);
            }
          }}
          className="gap-x-5 py-3"
        />
        <CheckboxEffectsPicker
          enabled={taskConfetti}
          effects={taskCheckboxEffects}
          onEffectsChange={onTaskCheckboxEffectsChange}
          resetButton={<ResetDefaultsButton key="tasks" onReset={resetCheckboxes} className="" />}
        />
      </div>
    </>
  );
  return checkboxesRows;
}
