import type { LocalNote } from '../db';
import type { TaskAction } from './taskChanges';

interface Undo {
  owner: string;
  before: LocalNote[];
  after: LocalNote[];
  ids: string[];
  kind: TaskAction['kind'] | 'documentDates';
  at: string;
  expires: number;
}

const LIFETIME_MS = 60_000;
const entries = new Map<string, Undo>();
const latestByItem = new Map<string, string>();

function prune(now = Date.now()) {
  for (const [op, entry] of entries) {
    if (entry.expires <= now) discardCommand(op, entry.owner);
  }
}

export function discardCommand(operation: string, owner: string) {
  const old = entries.get(operation);
  if (!old || old.owner !== owner) return;
  entries.delete(operation);
  for (const id of old.ids) {
    if (latestByItem.get(id) === operation) latestByItem.delete(id);
  }
}

export function readCommand(operation: string, owner: string) {
  prune();
  const undo = entries.get(operation);
  if (!undo || undo.owner !== owner || !(undo.expires > Date.now())) return;
  for (const id of undo.ids) {
    if (latestByItem.get(id) !== operation) return;
  }
  return undo;
}

export function retainCommand(owner: string, operation: string, entry: Omit<Undo, 'owner' | 'expires'>) {
  prune();
  for (const id of entry.ids) {
    const old = latestByItem.get(id);
    if (old) discardCommand(old, owner);
    latestByItem.set(id, operation);
  }
  entries.set(operation, { ...entry, owner, expires: Date.now() + LIFETIME_MS });
}
