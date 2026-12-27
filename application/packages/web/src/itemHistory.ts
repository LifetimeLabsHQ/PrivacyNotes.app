import { useCallback, useEffect, useRef, useState } from 'react';

/** The most steps kept. Older ones fall off the start. */
const LIMIT = 100;

type Visit = { id: string; key: number };

/**
 * Back and forward through the items opened this session, across item types,
 * as in a browser; memory only. A step the walk made is not recorded again,
 * and `open` returning false (deleted or trashed since) skips that step.
 */
export function useItemHistory(
  selectedId: string | null,
  open: (id: string, retry: () => void) => boolean | 'pending',
  canOpen?: (id: string) => boolean,
) {
  const steps = useRef<Visit[]>([]);
  const nextKey = useRef(0);
  const at = useRef(-1);
  const walking = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  // Bumped whenever `steps` or `at` changes so `canGoBack` / `canGoForward`
  // re-evaluate for the header's Back/Forward buttons.
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!selectedId) return;
    if (walking.current === selectedId) {
      walking.current = null;
      return;
    }
    walking.current = null;
    if (steps.current[at.current]?.id === selectedId) return;
    const kept = steps.current.slice(0, at.current + 1);
    kept.push({ id: selectedId, key: nextKey.current++ });
    steps.current = kept.slice(-LIMIT);
    at.current = steps.current.length - 1;
    setVersion((v) => v + 1);
  }, [selectedId]);

  const move = useCallback(function move(i: number): boolean {
    const visit = steps.current[i];
    const from = steps.current[at.current];
    if (!visit || visit === from) return false;
    if (visit.id !== selectedId) {
      walking.current = visit.id;
      // A draft prompt pauses a walk. Retry only if both visits still belong to this walk.
      const opened = openRef.current(visit.id, () => {
        if (steps.current[at.current] === from) move(steps.current.indexOf(visit));
      });
      if (opened !== true) {
        walking.current = null;
        return opened === 'pending';
      }
    }
    at.current = i;
    setVersion((v) => v + 1);
    return true;
  }, [selectedId]);

  const step = useCallback((direction: 1 | -1) => {
    for (let i = at.current + direction; i >= 0 && i < steps.current.length; i += direction) {
      if (steps.current[i]!.id !== selectedId && move(i)) return;
    }
  }, [selectedId, move]);

  const remove = (visit: Visit) => {
    const i = steps.current.indexOf(visit);
    if (i < 0 || i === at.current) return;
    steps.current.splice(i, 1);
    if (i < at.current) at.current--;
    setVersion((v) => v + 1);
  };

  const hasReachable = (direction: 1 | -1): boolean => {
    for (let i = at.current + direction; i >= 0 && i < steps.current.length; i += direction) {
      const { id } = steps.current[i]!;
      if (id === selectedId) continue;
      if (!canOpen || canOpen(id)) return true;
    }
    return false;
  };

  /** The items opened in this session, newest first, each once. */
  const recent = useCallback(() => [...new Set(steps.current.map(v => v.id).reverse())], []);

  /** Clears the stack (e.g. when a closed side-by-side pane drops its history). */
  const reset = useCallback(() => {
    if (steps.current.length === 0 && at.current === -1) return;
    steps.current = [];
    at.current = -1;
    walking.current = null;
    setVersion((v) => v + 1);
  }, []);

  return {
    step,
    current: steps.current[at.current],
    visits: () => steps.current.filter(v => !canOpen || canOpen(v.id)),
    jump: (visit: Visit) => { move(steps.current.indexOf(visit)); },
    remove,
    recent,
    reset,
    canGoBack: hasReachable(-1),
    canGoForward: hasReachable(1),
  };
}
