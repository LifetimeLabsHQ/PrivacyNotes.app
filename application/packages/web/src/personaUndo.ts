/**
 * The persona form's undo: what each roll replaced, newest last, at most
 * ten. An entry holds only the fields the roll changed, with their values
 * before it, so undoing never takes back text typed after the roll. It lives
 * in memory with the open form only.
 * Spec: docs/contrib/personas.md (decision 14, section 5.5)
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
