import { useCallback, useEffect, useRef, useState } from 'react';
import { hasRunningCheckboxEffects, whenCheckboxEffectsIdle } from './checkboxConfetti';
import type { TaskItem } from './tasks';

function taskToggleKey(task: Pick<TaskItem, 'noteId' | 'lineIdx'>): string {
  return `${task.noteId}:${task.lineIdx}`;
}

/**
 * Holds newly ticked tasks visually checked in place while checkbox special
 * effects play out, then commits them once active effects finish.
 *
 * Used by both `TasksList` and the Home `TasksWidget` so checked rows never
 * vanish, sink, or jump their note group out from under a running animation.
 * When special effects are off (no effect started on the click), toggles commit
 * immediately with zero delay. Rapid ticks wait together until the last effect
 * finishes and flush bottom-to-top per note so lower-line moves never shift
 * `lineIdx` for pending lines above them.
 */
export function useDeferredTaskToggle(
  tasks: readonly TaskItem[],
  onToggleTask: (task: TaskItem, checked: boolean) => void | Promise<void>,
  isReadOnly?: (task: TaskItem) => boolean,
): {
  isPendingChecked: (task: TaskItem) => boolean;
  handleToggle: (task: TaskItem, checked: boolean) => void;
  flushPending: (noteId?: string) => void;
} {
  const pendingRef = useRef<Map<string, TaskItem>>(new Map());
  const committingRef = useRef<Map<string, string>>(new Map());
  const unsubIdleRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const onToggleRef = useRef(onToggleTask);
  onToggleRef.current = onToggleTask;
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;

  const [visualChecked, setVisualChecked] = useState<ReadonlyMap<string, string>>(() => new Map());

  const syncVisualChecked = useCallback(() => {
    if (!mountedRef.current) return;
    const next = new Map<string, string>();
    for (const [k, task] of pendingRef.current) next.set(k, task.text);
    for (const [k, text] of committingRef.current) next.set(k, text);
    setVisualChecked((prev) => {
      if (prev.size === next.size) {
        let same = true;
        for (const [k, v] of next) {
          if (prev.get(k) !== v) {
            same = false;
            break;
          }
        }
        if (same) return prev;
      }
      return next;
    });
  }, []);

  const flushPending = useCallback((noteId?: string) => {
    if (pendingRef.current.size === 0) return;
    const batch: [string, TaskItem][] = [];
    for (const [k, task] of pendingRef.current) {
      if (noteId !== undefined && task.noteId !== noteId) continue;
      batch.push([k, task]);
      pendingRef.current.delete(k);
    }
    if (pendingRef.current.size === 0) {
      unsubIdleRef.current?.();
      unsubIdleRef.current = null;
    }
    if (batch.length === 0) return;

    // Commit bottom-to-top so sinking, folding, or repeating a lower task never
    // shifts the lineIdx of pending tasks above it in the same note.
    batch.sort((a, b) => b[1].lineIdx - a[1].lineIdx);
    for (const [k, task] of batch) committingRef.current.set(k, task.text);
    syncVisualChecked();

    void (async () => {
      for (const [k, task] of batch) {
        try {
          await onToggleRef.current(task, true);
        } finally {
          committingRef.current.delete(k);
          syncVisualChecked();
        }
      }
    })();
  }, [syncVisualChecked]);

  // Drop pending entries if the task was already checked, edited, or removed externally.
  useEffect(() => {
    if (pendingRef.current.size === 0) return;
    const liveOpen = new Map<string, string>();
    for (const t of tasks) {
      if (!t.checked) liveOpen.set(taskToggleKey(t), t.text);
    }
    let changed = false;
    for (const [k, pendingTask] of pendingRef.current) {
      if (liveOpen.get(k) !== pendingTask.text) {
        pendingRef.current.delete(k);
        changed = true;
      }
    }
    if (!changed) return;
    if (pendingRef.current.size === 0) {
      unsubIdleRef.current?.();
      unsubIdleRef.current = null;
    }
    syncVisualChecked();
  }, [tasks, syncVisualChecked]);

  // Flush pending ticks when leaving the page or unmounting the list.
  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = () => flushPending();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onPageHide);
      flushPending();
    };
  }, [flushPending]);

  const handleToggle = useCallback((task: TaskItem, checked: boolean) => {
    const key = taskToggleKey(task);
    if (!checked && pendingRef.current.has(key)) {
      pendingRef.current.delete(key);
      if (pendingRef.current.size === 0) {
        unsubIdleRef.current?.();
        unsubIdleRef.current = null;
      }
      syncVisualChecked();
      return;
    }
    if (
      checked &&
      !task.checked &&
      !isReadOnlyRef.current?.(task) &&
      hasRunningCheckboxEffects()
    ) {
      pendingRef.current.set(key, task);
      syncVisualChecked();
      if (!unsubIdleRef.current) {
        unsubIdleRef.current = whenCheckboxEffectsIdle(() => {
          unsubIdleRef.current = null;
          flushPending();
        });
      }
      return;
    }
    void onToggleRef.current(task, checked);
  }, [flushPending, syncVisualChecked]);

  const isPendingChecked = useCallback(
    (task: TaskItem) => !task.checked && visualChecked.get(taskToggleKey(task)) === task.text,
    [visualChecked],
  );

  return { isPendingChecked, handleToggle, flushPending };
}
