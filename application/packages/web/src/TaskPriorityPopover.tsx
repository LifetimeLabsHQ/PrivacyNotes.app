import { useEffect, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Flag, X } from './icons';
import { ActionItem, Group, OptionsMenu } from './OptionsMenu';
import { taskPriorityLabel, type TaskPriority } from './taskPrioritySyntax';

/**
 * Compact priority picker for individual checkboxes and whole task lists.
 * Shared by `Editor.tsx`, `TasksList.tsx`, and item menus; built on `OptionsMenu`.
 */

export interface TaskPriorityPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  current: TaskPriority | null;
  onSave: (next: TaskPriority | null) => void;
  onClose: () => void;
}

const LEVELS: readonly { level: TaskPriority; tone: 'danger' | 'warning' | 'accent' }[] = [
  { level: 1, tone: 'danger' },
  { level: 2, tone: 'warning' },
  { level: 3, tone: 'accent' },
];

export default function TaskPriorityPopover({
  open,
  anchorRef,
  current,
  onSave,
  onClose,
}: TaskPriorityPopoverProps) {
  const { t } = useTranslation('shell');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        e.preventDefault();
        onSave(Number(e.key) as TaskPriority);
        onClose();
      } else if (e.key === '0' && current !== null) {
        e.preventDefault();
        onSave(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, current, onSave, onClose]);

  if (!open) return null;

  return (
    <OptionsMenu
      anchorRef={anchorRef}
      label={t('quickAdd.syntax.priority.label')}
      view="main"
      picker="priority"
      onClose={onClose}
      className="w-56"
    >
      <Group>
        {LEVELS.map(({ level, tone }) => {
          const active = current === level;
          const color =
            tone === 'danger' ? 'text-danger'
            : tone === 'warning' ? 'text-warning'
            : 'text-accent';
          return (
            <ActionItem
              key={level}
              taskChoice={'p' + level}
              label={t(`taskPriority.level.${level}`)}
              icon={<Flag weight="fill" className={color} aria-hidden="true" />}
              value={active ? <Check className="text-accent" aria-hidden="true" /> : taskPriorityLabel(level)}
              onClick={() => {
                onSave(active ? null : level);
                onClose();
              }}
            />
          );
        })}
      </Group>
      {current !== null && (
        <Group>
          <ActionItem
            label={t('taskPriority.clear')}
            icon={<X aria-hidden="true" />}
            onClick={() => {
              onSave(null);
              onClose();
            }}
          />
        </Group>
      )}
    </OptionsMenu>
  );
}
