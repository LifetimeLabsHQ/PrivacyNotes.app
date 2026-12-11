/**
 * The persona form's undo: at most ten entries, each only the fields a roll
 * changed with their old values, so undoing never takes back later typing.
 */
const UNDO_DEPTH = 10;

export function pushUndo<T>(stack: readonly T[], entry: T, max = UNDO_DEPTH): T[] {
  const next = [...stack, entry];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function popUndo<T>(stack: readonly T[]): { stack: T[]; body: T | null } {
  if (stack.length === 0) return { stack: [], body: null };
  return { stack: stack.slice(0, -1), body: stack[stack.length - 1]! };
}
