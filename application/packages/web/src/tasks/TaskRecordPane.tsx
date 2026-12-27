import { useMemo, type ReactNode } from 'react';
import type { LocalNote } from '../db';
import { useToday } from '../ListGroupHeader';
import type { TaskPort } from '../notesView/useStandalone';
import TaskDetail from './TaskDetail';

// Outside the manager a routed owner still uses the same guarded detail.
// A protected item can be matched by its title without opening its body.
export default function TaskRecordPane({ port, owner, newTabButton, onClose }: {
  port: TaskPort; owner: LocalNote; newTabButton?: ReactNode; onClose: () => void;
}) {
  const today = useToday();
  const { gated, notes } = port;
  const groups = useMemo(() => new Map(notes.filter(n => n.type === 'taskGroup' &&
    !n.trashed && !n.deleted && !n.archived && !gated(n)).map(n => [n.id, n])),
  [notes, gated]);
  return <TaskDetail key={owner.id} port={port} owner={owner} today={today} groups={groups}
    embedded newTabButton={newTabButton} onClose={onClose} onSaved={onClose} steps={port.intent === 'steps'} />;
}
