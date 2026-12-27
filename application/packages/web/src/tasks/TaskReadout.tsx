import { useTranslation } from 'react-i18next';
import { useToday } from '../ListGroupHeader';
import { CheckCircle, Circle } from '../icons';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { formatTaskReminderLabel, formatTaskRepeatLabel, taskDoneFullLabel } from '../taskReminderText';
import type { TaskBody } from './standaloneFormat';

// Ninja and history share this inert view. Neither can write a checkbox
// or resolve an old group ID as the name of a list in another space.
export function TaskReadout({ item }: { item: TaskBody }) {
  const { t } = useTranslation('shell');
  const today = useToday();
  const info = [
    item.priority && taskPriorityLabel(item.priority),
    item.reminder ? formatTaskReminderLabel(item.reminder, today) : t('standalone.undated'),
    item.reminder?.repeat && formatTaskRepeatLabel(item.reminder.repeat, t),
    item.done ? taskDoneFullLabel(item.done) : item.checked && t('standalone.completed'),
  ].filter(Boolean).join(' · ');
  return (
    <>
      <p className="text-compact">{info}</p>
      {item.notes && <p className="whitespace-pre-wrap" dir="auto">{item.notes}</p>}
      {!!item.steps?.length && (
        <ul className="space-y-1">
          {item.steps.map(s => (
            <li key={s.id} className="flex items-baseline gap-2">
              {s.checked ? <CheckCircle className="shrink-0 text-success" aria-hidden="true" /> : <Circle className="shrink-0 text-pn-muted" aria-hidden="true" />}
              <span role="checkbox" aria-checked={s.checked} aria-readonly="true" dir="auto" className={s.checked ? 'min-w-0 line-through' : 'min-w-0'}>{s.title}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
