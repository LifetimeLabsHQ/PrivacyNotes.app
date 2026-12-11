import { useCallback, useEffect, useRef, useState } from 'react';

/** The most steps kept. Older ones fall off the start. */
const LIMIT = 100;

/**
 * Back and forward through the items opened this session, across item types,
 * as in a browser; memory only. A step the walk made is not recorded again,
 * and `open` returning false (deleted or trashed since) skips that step.
 */
export function useItemHistory(
  selectedId: string | null,
  open: (id: string) => boolean,
  canOpen?: (id: string) => boolean,
) {
  const steps = useRef<string[]>([]);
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
    if (steps.current[at.current] === selectedId) return;
    const kept = steps.current.slice(0, at.current + 1);
    kept.push(selectedId);
    steps.current = kept.slice(-LIMIT);
    at.current = steps.current.length - 1;
    setVersion((v) => v + 1);
  }, [selectedId]);

  const step = useCallback((direction: 1 | -1) => {
    for (let i = at.current + direction; i >= 0 && i < steps.current.length; i += direction) {
      const id = steps.current[i]!;
      if (id === selectedId) continue;
      walking.current = id;
      if (openRef.current(id)) {
        at.current = i;
        setVersion((v) => v + 1);
        return;
      }
      walking.current = null;
    }
  }, [selectedId]);

  const hasReachable = (direction: 1 | -1): boolean => {
    for (let i = at.current + direction; i >= 0 && i < steps.current.length; i += direction) {
      const id = steps.current[i]!;
      if (id === selectedId) continue;
      if (!canOpen || canOpen(id)) return true;
    }
    return false;
  };

  /** The items opened in this session, newest first, each once. */
  const recent = useCallback(() => [...new Set([...steps.current].reverse())], []);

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
    recent,
    reset,
    canGoBack: hasReachable(-1),
    canGoForward: hasReachable(1),
  };
}
