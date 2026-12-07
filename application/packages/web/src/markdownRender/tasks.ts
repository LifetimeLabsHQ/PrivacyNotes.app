/**
 * The task checkbox, the priority, reminder and done pills, and an aligned
 * task list, all as inline-styled HTML.
 */
import { checkedTaskInlineStyle } from '../theme';
import { formatTaskReminderSpec, parseTaskReminderSpec } from '../taskReminderSyntax';
import { parseTaskPriority, taskPriorityLabel, type TaskPriority } from '../taskPrioritySyntax';
import { formatTaskDoneSpec, parseTaskDoneSpec, type TaskDone } from '../taskDoneSyntax';
import { escapeHtml } from '../escapeHtml';
import { sanitizeAlign } from './safeValues';
import { sanitizeEditorHtml, parsedBody } from './htmlBlock';
import { BELL_ICON_PATH, CALENDAR_ICON_PATH, CHECK_CIRCLE_ICON_PATH, FLAG_ICON_PATH, inlineSvg } from './icons';
import { firstLetterOfHtml, dirAttr } from './direction';

/**
 * The editor's checkbox, restated as inline styles for the export and the
 * burn viewer: an appearance:none rounded box (the editor's 1.45em /
 * 0.33em / 1.5px proportions), filled with the brand accent and a white
 * check when checked. The box centres on the first line of text, as the
 * editor's label does (1lh is the line height it inherits through
 * `font:inherit`); a baseline nudge put it a third of a line too high.
 * The editor fills with the active theme's accent; a
 * standalone exported file has no theme, so it gets the brand default.
 * Checked task TEXT dims and strikes through exactly as in the editor -
 * on an inner span only, so a nested sub-list under a checked task does
 * not inherit the strike (the editor scopes it the same way).
 * Spec: docs/internal/design-decisions.md (brand accent)
 */
const TASK_CHECK_SVG =
  "url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22><path d=%22M3.5 8.5l3 3 6-7%22 fill=%22none%22 stroke=%22%23fff%22 stroke-width=%222.4%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22/></svg>')";

export function taskCheckboxHtml(checked: boolean): string {
  const base =
    'appearance:none;-webkit-appearance:none;flex-shrink:0;font:inherit;width:1.45em;height:1.45em;margin:calc((1lh - 1.45em) / 2) 0 0;border-radius:0.33em;border:1.5px solid #a3a3a3;background:transparent';
  const fill = `background-color:#1e40af;border-color:#1e40af;background-image:${TASK_CHECK_SVG};background-size:0.82em;background-position:center;background-repeat:no-repeat`;
  return `<input type="checkbox" disabled${checked ? ' checked' : ''} style="${base}${checked ? `;${fill}` : ''}" />`;
}

/** Styled inline priority pill shared by Markdown and aligned-HTML task exports. */
export function taskPriorityPillHtml(level: TaskPriority): string {
  const palette: Record<TaskPriority, { border: string; bg: string; fg: string }> = {
    1: { border: 'rgba(220,38,38,0.35)', bg: 'rgba(220,38,38,0.1)', fg: '#b91c1c' },
    2: { border: 'rgba(180,83,9,0.35)', bg: 'rgba(180,83,9,0.1)', fg: '#973c00' },
    3: { border: 'rgba(30,64,175,0.28)', bg: 'rgba(30,64,175,0.1)', fg: '#1e40af' },
  };
  const c = palette[level];
  const flag = inlineSvg([FLAG_ICON_PATH], '0.9em');
  return `<span class="pn-task-priority pn-task-priority-${level}" style="display:inline-flex;align-items:center;gap:0.25em;padding:0.1em 0.45em;border-radius:999px;border:1px solid ${c.border};background:${c.bg};color:${c.fg};font-size:0.78em;font-weight:600;line-height:1.35;white-space:nowrap;vertical-align:0.04em;margin-inline-start:0.25em">${flag}<span>${taskPriorityLabel(level)}</span></span>`;
}

/** Styled inline date or reminder pill shared by Markdown and aligned-HTML task exports. */
export function taskReminderPillHtml(parsed: Parameters<typeof formatTaskReminderSpec>[0]): string {
  const text = escapeHtml(formatTaskReminderSpec(parsed));
  if (!parsed.time) {
    const cal = inlineSvg([CALENDAR_ICON_PATH], '0.95em');
    return `<span class="pn-task-date" style="display:inline-flex;align-items:center;gap:0.3em;padding:0.1em 0.5em;border-radius:999px;border:1px solid rgba(115,115,115,0.28);background:rgba(115,115,115,0.1);color:#525252;font-size:0.8em;font-weight:500;line-height:1.35;white-space:nowrap;vertical-align:0.04em;margin-inline-start:0.25em">${cal}<span>${text}</span></span>`;
  }
  const bell = inlineSvg([BELL_ICON_PATH], '0.95em');
  return `<span class="pn-task-reminder" style="display:inline-flex;align-items:center;gap:0.3em;padding:0.1em 0.5em;border-radius:999px;border:1px solid var(--pn-rem-border,rgba(30,64,175,0.28));background:var(--pn-rem-bg,rgba(30,64,175,0.1));color:var(--pn-rem-fg,#1e40af);font-size:0.8em;font-weight:500;line-height:1.35;white-space:nowrap;vertical-align:0.04em;margin-inline-start:0.25em">${bell}<span>${text}</span></span>`;
}

/** Gray "done" pill with a green check, shared by Markdown and aligned-HTML task exports. */
export function taskDonePillHtml(parsed: TaskDone): string {
  const text = escapeHtml(formatTaskDoneSpec(parsed));
  const check = `<span style="display:inline-flex;color:#16a34a">${inlineSvg([CHECK_CIRCLE_ICON_PATH], '0.95em')}</span>`;
  return `<span class="pn-task-done-stamp" style="display:inline-flex;align-items:center;gap:0.3em;padding:0.1em 0.5em;border-radius:999px;background:rgba(115,115,115,0.12);color:#737373;font-size:0.8em;font-weight:500;line-height:1.35;white-space:nowrap;vertical-align:0.04em;margin-inline-start:0.25em">${check}<span>${text}</span></span>`;
}

/** Task text, styled per the checked task setting when done - sub-lists stay outside. */
export function taskTextHtml(checked: boolean, body: string, subHtml: string): string {
  const inline = checked ? checkedTaskInlineStyle() : '';
  const text = checked
    ? `<span class="pn-task-done"${inline ? ` style="${inline}"` : ''}>${body}</span>`
    : body;
  return `<span>${text}${subHtml}</span>`;
}

/**
 * Re-render an aligned task list into the same inline-styled markup the
 * markdown path produces for `- [ ] item`.
 *
 * A task list with an aligned item is stored as one HTML block (see
 * TaskListWithMarkdown in editorTasks.ts). Passing that through raw
 * would export a checklist that only looks right with the app's own CSS
 * loaded - a bullet, a checkbox and the text on separate lines. Returns
 * null for any other list, which then takes the ordinary path.
 */
export function renderTaskListHtml(block: string): string | null {
  const doc = new DOMParser().parseFromString(`<body>${block}</body>`, 'text/html');
  const list = parsedBody(doc).querySelector('ul[data-type="taskList"]');
  if (!list) return null;
  const items = [...list.children].map((li) => {
    const checked = li.getAttribute('data-checked') === 'true';
    const holder = li.querySelector('div');
    const para = holder?.querySelector('p');
    const align = sanitizeAlign(para?.style.textAlign ?? '');
    const rawInner = sanitizeEditorHtml((para ?? holder)?.innerHTML ?? '');
    const inner = rawInner
      .replace(
        /<span\b[^>]*\bdata-pn-task-reminder="([^"]*)"[^>]*><\/span>/gi,
        (_m, attrVal: string) => {
          const parsed = parseTaskReminderSpec(attrVal.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
          return parsed ? taskReminderPillHtml(parsed) : '';
        },
      )
      .replace(
        /<span\b[^>]*\bdata-pn-task-priority="([^"]*)"[^>]*><\/span>/gi,
        (_m, attrVal: string) => {
          const level = parseTaskPriority(attrVal);
          return level ? taskPriorityPillHtml(level) : '';
        },
      )
      .replace(
        /<span\b[^>]*\bdata-pn-task-done="([^"]*)"[^>]*><\/span>/gi,
        (_m, attrVal: string) => {
          const parsed = parseTaskDoneSpec(attrVal);
          return parsed ? taskDonePillHtml(parsed) : '';
        },
      );
    const justify =
      align === 'center' ? ';justify-content:center'
      : align === 'right' ? ';justify-content:flex-end'
      : '';
    return (
      `<li${dirAttr(firstLetterOfHtml(inner))} style="list-style:none;display:flex;align-items:flex-start;gap:0.5em;margin:0.2em 0${justify}">` +
        taskCheckboxHtml(checked) +
        taskTextHtml(checked, inner, '') +
      `</li>`
    );
  });
  // The start margin too: this path only runs for a list that HAS an aligned
  // item, and the surrounding stylesheet's own list indent would otherwise
  // shift the centring axis (see parseListBlock's closing tags for the long form).
  const body = items.join('');
  return `<ul${dirAttr(firstLetterOfHtml(body))} style="list-style:none;padding-inline-start:0;margin-inline-start:0">${body}</ul>`;
}
