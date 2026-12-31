import { useCallback, useEffect, useRef, useState } from 'react';
import { hasRunningCheckboxEffects, whenCheckboxEffectsIdle } from './checkboxConfetti';
import type { TaskItem } from './tasks';
import type { TaskToggle } from './tasks/noteWrites';

export function taskToggleKey(task: TaskItem): string {
  return `${task.noteId}:${task.lineIdx}:${task.source?.item ?? ''}`;
}

/**
 * Holds newly ticked tasks visually checked while checkbox effects play, then
 * commits them (TasksList, Home TasksWidget), so rows never vanish mid-animation.
 * With no effect running, a toggle commits at once. Flushes go bottom-to-top
 * per note, tracking insertions into earlier Done columns.
 */
export function useDeferredTaskToggle(
  tasks: readonly TaskItem[] | ((task: TaskItem) => boolean),
  onToggleTask: (task: TaskToggle, checked: boolean) => void | Promise<void>,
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

  // Drop pending entries if the task was already checked, edited, or removed externally.
  const source = useRef(tasks);
  source.current = tasks;
  const prune = useCallback(() => {
    if (pendingRef.current.size === 0) return;
    const live = source.current;
    const open = new Map<string, string>();
    if (typeof live !== 'function') {
      for (const t of live) if (!t.checked) open.set(taskToggleKey(t), t.text);
    }
    let changed = false;
    for (const [k, pendingTask] of pendingRef.current) {
      if (typeof live === 'function' ? !live(pendingTask) : open.get(k) !== pendingTask.text) {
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
  }, [syncVisualChecked]);
  useEffect(prune, [prune, tasks]);

  const flushPending = useCallback((noteId?: string) => {
    if (pendingRef.current.size === 0) return;
    prune();
    const batch: [string, TaskToggle][] = [];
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

    batch.sort((a, b) => b[1].lineIdx - a[1].lineIdx || (b[1].source?.item ?? 0) - (a[1].source?.item ?? 0));
    for (const [k, task] of batch) committingRef.current.set(k, task.text);
    syncVisualChecked();

    void (async () => {
      for (const [i, [k, task]] of batch.entries()) {
        // A refused write leaves every pending line in place. Only the writer
        // knows how many lines an earlier Done column actually gained.
        const inserted = (at: number, count: number, body: string) => {
          if (!count) return;
          for (let j = i + 1; j < batch.length; j++) {
            const entry = batch[j]!;
            const row = entry[1];
            if (row.noteId !== task.noteId || row.lineIdx < at) continue;
            const source = row.source && { ...row.source, line: row.source.line + count };
            entry[1] = { ...row, lineIdx: row.lineIdx + count, source, batchBody: body };
          }
        };
        try {
          await onToggleRef.current(i + 1 < batch.length ? { ...task, inserted } : task, true);
        } catch {
          console.warn('[tasks] Deferred checkbox write failed');
        } finally {
          committingRef.current.delete(k);
          syncVisualChecked();
        }
      }
    })();
  }, [prune, syncVisualChecked]);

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
