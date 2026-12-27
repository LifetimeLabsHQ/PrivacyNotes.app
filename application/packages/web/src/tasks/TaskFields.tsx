import { lazyModal } from '../chunkLoad';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../ui';
import { BellSimple, CalendarBlank, Flag, Repeat } from '../icons';
import { formatTaskAlertLabel, formatTaskDateRangeLabel, formatTaskRepeatLabel } from '../taskReminderText';
import { formatTaskReminderSpec, type TaskReminder } from '../taskReminderSyntax';
import { taskPriorityLabel, taskPriorityToneClass, type TaskPriority } from '../taskPrioritySyntax';
import type { TaskPort } from '../notesView/useStandalone';

const Reminder = lazyModal(() => import('../TaskReminderPopover').then(m => m.default));
const Priority = lazyModal(() => import('../TaskPriorityPopover').then(m => m.default));

export type FieldChange = { priority: TaskPriority | null } | { reminder: TaskReminder | null };

function useFieldPicker(priority: TaskPriority | undefined, reminder: TaskReminder | undefined, onChange?: (change: FieldChange) => void) {
  const [picker, setPicker] = useState<{
    field: 'date' | 'priority'; priority?: TaskPriority; reminder?: TaskReminder; save: NonNullable<typeof onChange>;
  } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const open = (field: 'date' | 'priority', button: HTMLElement) => {
    anchor.current = button;
    // Save against the owner revision that opened this picker, even after a pull.
    if (onChange) setPicker({ field, priority, reminder, save(change) {
      if ('priority' in change) {
        if (change.priority !== (priority ?? null)) onChange(change);
      } else if ((reminder && formatTaskReminderSpec(reminder)) !== (change.reminder ? formatTaskReminderSpec(change.reminder) : undefined)) {
        onChange(change);
      }
    } });
  };
  return { picker, anchor, open, close: () => setPicker(null) };
}

function PickerPortal({ port, picker, anchor, close }: {
  port: TaskPort;
  picker: ReturnType<typeof useFieldPicker>['picker'];
  anchor: ReturnType<typeof useFieldPicker>['anchor'];
  close: () => void;
}) {
  if (!picker) return null;
  return picker.field === 'priority' ? (
    <Priority open anchorRef={anchor} current={picker.priority ?? null} onClose={close} onSave={priority => picker.save({ priority })} />
  ) : (
    <Reminder open singleSave anchorRef={anchor} current={picker.reminder ?? null}
      alertsUnlocked={!!port.scope.access()?.paid} showPro={port.showPro} onUpgrade={port.upgrade}
      onClose={close} onSave={reminder => picker.save({ reminder })} />
  );
}

/** Hover/focus quick-set icons for desktop rows (hidden on touch where tapping the row opens detail). */
export function TaskQuickActions({ port, priority, reminder, onChange }: {
  port: TaskPort;
  priority?: TaskPriority;
  reminder?: TaskReminder;
  onChange?: (change: FieldChange) => void;
}) {
  const { t } = useTranslation('shell');
  const { picker, anchor, open, close } = useFieldPicker(priority, reminder, onChange);
  if (!onChange || (priority && reminder)) return null;
  return (
    <>
      <span className="hidden [@media(hover:hover)]:inline-flex shrink-0 items-center gap-0.5 -my-1 opacity-0 transition-opacity group-hover/task:opacity-100 group-focus-within/task:opacity-100">
        {!reminder && <IconButton label={t('standalone.pickDate')} data-tasks-quick-date=""
          onClick={e => open('date', e.currentTarget)}><CalendarBlank /></IconButton>}
        {!priority && <IconButton label={t('standalone.pickPriority')} data-tasks-quick-priority=""
          onClick={e => open('priority', e.currentTarget)}><Flag /></IconButton>}
      </span>
      <PickerPortal port={port} picker={picker} anchor={anchor} close={close} />
    </>
  );
}

// Vertical-only invisible hit expansion on touch so compact chips reach ~40px
// tall without bleeding horizontally into adjacent chips or inflating scrollWidth.
const TOUCH_CHIP_HIT =
  "relative [@media(hover:none)]:before:content-[''] [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-y-2 [@media(hover:none)]:before:inset-x-0";

export function TaskFields({ port, today, priority, reminder, checked, onChange, always = false, hideQuickActions = false }: {
  port: TaskPort;
  today: string;
  priority?: TaskPriority;
  reminder?: TaskReminder;
  checked?: boolean;
  onChange?: (change: FieldChange) => void;
  always?: boolean;
  hideQuickActions?: boolean;
}) {
  const { t } = useTranslation('shell');
  const { picker, anchor, open, close } = useFieldPicker(priority, reminder, onChange);
  const late = reminder && reminder.day < today;
  const day = reminder ? formatTaskDateRangeLabel(reminder, today) : t('noteOptionsMenu.schedule');
  const alert = reminder?.time ? formatTaskAlertLabel(reminder, today) : '';
  const repeat = reminder?.repeat ? formatTaskRepeatLabel(reminder.repeat, t) : '';
  const label = priority ? taskPriorityLabel(priority) : t('quickAdd.syntax.priority.label');
  const touchChip = !onChange ? '' : (always ? '[@media(hover:none)]:min-h-7 ' : '') + TOUCH_CHIP_HIT + ' ';
  return (
    <>
      {(priority || always) && (
        <button type="button" data-tasks-chip="priority" disabled={!onChange}
          aria-label={t('standalone.pickPriority') + ', ' + label}
          onClick={e => open('priority', e.currentTarget)}
          className={touchChip + (priority
            ? 'pn-task-priority-chip ' + taskPriorityToneClass(priority) + (checked ? ' pn-task-priority-done' : '')
            : 'pn-task-date-chip text-meta')}>
          <Flag weight={priority ? 'fill' : 'regular'} className="pn-task-priority-ico" aria-hidden="true" />
          <span>{label}</span>
        </button>
      )}
      {(reminder || always) && (
        <button type="button" data-tasks-chip="date" disabled={!onChange}
          aria-label={[t('standalone.pickDate'), day, alert, repeat].filter(Boolean).join(', ')}
          onClick={e => open('date', e.currentTarget)}
          className={touchChip + (reminder?.time ? 'pn-task-reminder-chip' : 'pn-task-date-chip') +
            ' max-w-full text-meta' + (checked ? ' pn-task-reminder-done' : late ? ' pn-task-reminder-overdue' : '')}>
          <CalendarBlank className="shrink-0" aria-hidden="true" />
          <span className="truncate">{day}</span>
          {alert && (
            <>
              <span className="opacity-50" aria-hidden="true">·</span>
              <BellSimple className="shrink-0" aria-hidden="true" />
              <span className="truncate" data-tasks-chip="alert">{alert}</span>
            </>
          )}
          {repeat && (
            <>
              <span className="opacity-50" aria-hidden="true">·</span>
              <Repeat className="shrink-0" aria-hidden="true" />
              <span className="truncate" data-tasks-chip="repeat">{repeat}</span>
            </>
          )}
        </button>
      )}
      {!hideQuickActions && onChange && !always && (!priority || !reminder) && (
        <span className="hidden [@media(hover:hover)]:inline-flex items-center gap-0.5 opacity-0 transition-opacity group-hover/task:opacity-100 group-focus-within/task:opacity-100">
          {!reminder && <IconButton label={t('standalone.pickDate')} data-tasks-quick-date=""
            onClick={e => open('date', e.currentTarget)}><CalendarBlank /></IconButton>}
          {!priority && <IconButton label={t('standalone.pickPriority')} data-tasks-quick-priority=""
            onClick={e => open('priority', e.currentTarget)}><Flag /></IconButton>}
        </span>
      )}
      {onChange && <PickerPortal port={port} picker={picker} anchor={anchor} close={close} />}
    </>
  );
}
