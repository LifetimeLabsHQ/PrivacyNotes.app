/**
 * Inline Markdown syntax for per-checkbox priority and tracker helper for whole items.
 *
 * Stored directly on a checkbox line as `:p[1]`, `:p[2]`, or `:p[3]`, sibling of
 * `:remind[...]` (`taskReminderSyntax.ts`) and `:icon[name]` (`editorIconSyntax.ts`):
 *   - `:p[1]` = High (P1)
 *   - `:p[2]` = Medium (P2)
 *   - `:p[3]` = Low (P3)
 *
 * Whole items (task lists, notes, events) store the same 1 | 2 | 3 level under
 * `trackers.priority` so it syncs and merges per key with zero schema changes.
 *
 * Leaf module: no TipTap, DOM, or i18n imports so boot-path readers
 * (`tasks.ts`, `notesViewUtils.ts`, `quickAdd.ts`, importers) stay light.
 */

export type TaskPriority = 1 | 2 | 3;

/** Global regex matching `:p[1]`, `:p[2]`, `:p[3]` tokens in a line or body. */
export const TASK_PRIORITY_RE = /:p\[([123])\]/g;

/** Anchored regex for parsing at the start of a slice (markdown-it inline rule). */
export const TASK_PRIORITY_HEAD_RE = /^:p\[([123])\]/;

/** Parse a raw value (`1`, `'1'`, etc.) into a valid TaskPriority, or null. */
export function parseTaskPriority(raw: unknown): TaskPriority | null {
  if (raw === 1 || raw === '1') return 1;
  if (raw === 2 || raw === '2') return 2;
  if (raw === 3 || raw === '3') return 3;
  return null;
}

/** Read a whole item's priority from its `trackers` object. */
export function priorityOfTrackers(trackers: Record<string, unknown> | undefined): TaskPriority | null {
  return trackers ? parseTaskPriority(trackers.priority) : null;
}

/** Return a copy of `trackers` with `priority` set or cleared. */
export function withPriority(
  trackers: Record<string, unknown> | undefined,
  priority: TaskPriority | null,
): Record<string, unknown> | undefined {
  if (priority === null) {
    if (!trackers || !('priority' in trackers)) return trackers;
    const { priority: _, ...rest } = trackers;
    return Object.keys(rest).length ? rest : undefined;
  }
  return { ...(trackers ?? {}), priority };
}

/** Canonical Markdown token `:p[1]`, `:p[2]`, `:p[3]`. */
export function taskPriorityMarkdown(p: TaskPriority): string {
  return `:p[${p}]`;
}

/** Short pill label shown in chips: `P1`, `P2`, `P3`. */
export function taskPriorityLabel(p: TaskPriority): string {
  return `P${p}`;
}

/** CSS modifier class for a priority level's semantic tone. */
export function taskPriorityToneClass(p: TaskPriority): string {
  return `pn-task-priority-${p}`;
}

/** Extract the first valid `:p[1..3]` priority from a task line's text. */
export function extractTaskPriority(text: string): TaskPriority | null {
  TASK_PRIORITY_RE.lastIndex = 0;
  const m = TASK_PRIORITY_RE.exec(text);
  return m ? parseTaskPriority(m[1]) : null;
}

/** Strip every valid `:p[1..3]` token from text. */
export function stripTaskPriority(text: string): string {
  return text
    .replace(TASK_PRIORITY_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Replace, append, or remove the `:p[1..3]` token inside a task line's text.
 * Keeps surrounding text (and any `:remind[...]` token) intact; passing `null`
 * removes all valid priority tokens.
 */
export function replaceTaskPriorityInText(text: string, next: TaskPriority | null): string {
  let replaced = false;
  const out = text.replace(TASK_PRIORITY_RE, () => {
    if (!next || replaced) return '';
    replaced = true;
    return taskPriorityMarkdown(next);
  });
  if (!next) {
    return out.replace(/[ \t]{2,}/g, ' ').trim();
  }
  if (replaced) {
    return out.replace(/[ \t]{2,}/g, ' ').trim();
  }
  const trimmed = out.trimEnd();
  return trimmed ? `${trimmed} ${taskPriorityMarkdown(next)}` : taskPriorityMarkdown(next);
}
