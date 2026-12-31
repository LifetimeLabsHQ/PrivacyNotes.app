import { useCallback, useRef, useState } from 'react';
import type { LocalNote } from '../db';
import type { TaskFields } from './taskChanges';

export interface TaskForm {
  text?: string;
  short?: string;
  literal?: boolean;
  today?: string;
  step?: string;
  patch?: TaskFields;
}

export function useTaskForm(kind: 'capture' | 'detail' | 'group', target?: LocalNote) {
  const [id, setId] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState<TaskForm>({});
  const current = useRef<TaskForm>({});
  const [original, setOriginal] = useState<LocalNote>();
  const editing = kind !== 'capture';

  function change(fields: TaskForm | null) {
    const next = fields ? { ...current.current, ...fields } : {};
    current.current = next;
    setValues(next);
    const patch = next.patch;
    const keep = !!(next.text || next.step || (patch && Object.keys(patch).length));
    // A picker can outlive the revision it opened on. Keep edits bound to that revision.
    setOriginal(editing && keep ? original ?? target : undefined);
  }

  const reset = useCallback(() => {
    current.current = {};
    setValues({});
    setOriginal(undefined);
    setId(crypto.randomUUID());
  }, []);

  function discard(done: () => void) {
    reset();
    done();
  }

  return { id, values, original, change, reset, discard };
}
