import { InputRule, mergeAttributes, Node, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { Flag } from './icons';
import { atomDeleteKeys } from './editorAtomKeys';
import { findEnclosingTaskItemPos } from './editorTaskReminder';
import { suppressSoftKeyboard } from './softKeyboard';
import {
  parseTaskPriority,
  TASK_PRIORITY_HEAD_RE,
  taskPriorityLabel,
  taskPriorityMarkdown,
  taskPriorityToneClass,
  type TaskPriority,
} from './taskPrioritySyntax';

/**
 * Inline TipTap atom node for per-checkbox priority: `:p[1]`, `:p[2]`, `:p[3]`.
 *
 * Sibling of `TaskReminderNode` (`editorTaskReminder.tsx`): round-trips cleanly
 * through `tiptap-markdown`, travels with the task on drag, indent, copy/paste,
 * sync, and Markdown export, and renders as a clickable priority chip.
 */

interface PriorityParseState {
  src: string;
  pos: number;
  posMax: number;
  push: (type: string, tag: string, nesting: number) => { content: string };
}

function taskPriorityRule(state: PriorityParseState, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3a) return false;
  const slice = state.src.slice(state.pos, Math.min(state.posMax, state.pos + 8));
  const m = TASK_PRIORITY_HEAD_RE.exec(slice);
  if (!m) return false;
  const level = parseTaskPriority(m[1]);
  if (!level) return false;
  if (!silent) {
    state.push('html_inline', '', 0).content = `<span data-pn-task-priority="${level}"></span>`;
  }
  state.pos += m[0].length;
  return true;
}

/** Find the first `taskPriority` child in a `taskItem`'s first paragraph. */
export function findTaskPriorityInItem(
  item: ProseMirrorNode,
): { offsetInPara: number; nodeSize: number; priority: TaskPriority } | null {
  const first = item.firstChild;
  if (!first || !first.isTextblock) return null;
  let found: { offsetInPara: number; nodeSize: number; priority: TaskPriority } | null = null;
  first.forEach((child, offset) => {
    if (found || child.type.name !== 'taskPriority') return;
    const priority = parseTaskPriority(child.attrs.level);
    if (priority) found = { offsetInPara: offset, nodeSize: child.nodeSize, priority };
  });
  return found;
}

/** True when a `taskItem` holds a valid `taskPriority` in its first paragraph. */
export function hasTaskPriorityInItem(item: ProseMirrorNode): boolean {
  return findTaskPriorityInItem(item) !== null;
}

export interface TaskPriorityNodeOptions {
  onOpenPriority?: (anchor: HTMLElement, taskPos: number, current: TaskPriority) => void;
}

function TaskPriorityChipView({ node, editor, getPos, extension }: ReactNodeViewProps) {
  const { t } = useTranslation('shell');
  const level = parseTaskPriority(node.attrs.level);
  if (!level) return null;

  const label = taskPriorityLabel(level);
  const name = t(`taskPriority.level.${level}`);
  const editable = editor.isEditable;
  const opts = extension.options as TaskPriorityNodeOptions;

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editable || typeof getPos !== 'function') return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const taskPos = findEnclosingTaskItemPos(editor.state.doc, pos);
    if (taskPos === null) return;
    opts.onOpenPriority?.(e.currentTarget, taskPos, level);
  };

  return (
    <NodeViewWrapper as="span" className="pn-task-priority-wrap" data-pn-task-priority={String(level)}>
      <button
        type="button"
        disabled={!editable}
        onMouseDown={(e) => e.preventDefault()}
        onTouchStart={() => suppressSoftKeyboard(editor.view.dom as HTMLElement)}
        onClick={handleClick}
        aria-label={`${t('taskPriority.edit')}: ${name} (${label})`}
        className={`pn-task-priority-chip ${taskPriorityToneClass(level)}`}
      >
        <Flag weight="fill" className="pn-task-priority-ico" aria-hidden="true" />
        <span>{label}</span>
      </button>
    </NodeViewWrapper>
  );
}

/** Parse typed priority shorthand inside a checkbox line (`p1 `, `!1 `, `!high `, `!med `, `!low `). */
function priorityFromTypedToken(token: string): TaskPriority | null {
  if (token === 'p1' || token === '!1' || /^!high$/i.test(token)) return 1;
  if (token === 'p2' || token === '!2' || /^!med(?:ium)?$/i.test(token)) return 2;
  if (token === 'p3' || token === '!3' || /^!low$/i.test(token)) return 3;
  return null;
}

export const TaskPriorityNode = Node.create<TaskPriorityNodeOptions>({
  name: 'taskPriority',
  group: 'inline',
  inline: true,
  atom: true,

  addOptions() {
    return {
      onOpenPriority: undefined,
    };
  },

  addAttributes() {
    return { level: { default: 1 } };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-pn-task-priority]',
        getAttrs: (el) => {
          const level = parseTaskPriority((el as HTMLElement).getAttribute('data-pn-task-priority'));
          return level ? { level } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { level, ...rest } = HTMLAttributes;
    return ['span', mergeAttributes(rest, { 'data-pn-task-priority': String(level) })];
  },

  renderText({ node }) {
    const level = parseTaskPriority(node.attrs.level);
    return level ? taskPriorityMarkdown(level) : '';
  },

  addNodeView() {
    return ReactNodeViewRenderer(TaskPriorityChipView as never);
  },

  addKeyboardShortcuts() {
    return atomDeleteKeys(this.editor, this.type);
  },

  addInputRules() {
    const nodeType = this.type;
    return [
      new InputRule({
        // Word-start boundary so "mp3 " or "Fix P1 " never convert; triggers on trailing space.
        find: /(?:^|\s)(p[123]|![123]|!high|!medium|!med|!low)\s$/i,
        handler: ({ state, range, match }) => {
          const token = match[1]!;
          const level = priorityFromTypedToken(token);
          if (!level) return null;
          // Only inside a taskItem's first paragraph (never in normal prose).
          const taskPos = findEnclosingTaskItemPos(state.doc, range.from);
          if (taskPos === null) return null;
          const item = state.doc.nodeAt(taskPos);
          if (!item || !item.firstChild?.isTextblock) return null;
          const paraStart = taskPos + 1;
          const paraEnd = paraStart + item.firstChild.nodeSize;
          if (range.from < paraStart || range.to > paraEnd) return null;

          const leadingSpace = match[0]!.length - token.length - 1;
          const tokenFrom = range.from + leadingSpace;
          const tr = state.tr;
          // Replace any existing priority chip on this task item so only one exists.
          const existing = findTaskPriorityInItem(item);
          const paraContentStart = paraStart + 1;
          tr.replaceWith(tokenFrom, range.to, [nodeType.create({ level }), state.schema.text(' ')]);
          if (existing) {
            const oldFrom = tr.mapping.map(paraContentStart + existing.offsetInPara);
            const oldTo = tr.mapping.map(paraContentStart + existing.offsetInPara + existing.nodeSize);
            if (oldTo > oldFrom) {
              const charBefore = oldFrom > paraContentStart ? tr.doc.textBetween(oldFrom - 1, oldFrom) : '';
              tr.delete(charBefore === ' ' ? oldFrom - 1 : oldFrom, oldTo);
            }
          }
          return undefined;
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: { attrs: { level?: number } }) {
          const level = parseTaskPriority(node.attrs.level);
          if (level) state.write(taskPriorityMarkdown(level));
        },
        parse: {
          setup(md: { inline: { ruler: { push: (name: string, fn: typeof taskPriorityRule) => void } } }) {
            md.inline.ruler.push('pnTaskPriority', taskPriorityRule);
          },
        },
      },
    };
  },
});

/**
 * Set, update, or remove the `taskPriority` node inside the `taskItem` at
 * `taskPos`, in a single undoable ProseMirror transaction.
 */
export function setTaskItemPriority(
  editor: Editor,
  taskPos: number,
  priority: TaskPriority | null,
): boolean {
  const { state, view } = editor;
  const item = state.doc.nodeAt(taskPos);
  if (!item || item.type.name !== 'taskItem' || !item.firstChild?.isTextblock) return false;
  const paraStart = taskPos + 1;
  const paraContentStart = paraStart + 1;
  const para = item.firstChild;
  const existing = findTaskPriorityInItem(item);
  const tr = state.tr;

  if (!priority) {
    if (!existing) return true;
    const from = paraContentStart + existing.offsetInPara;
    const to = from + existing.nodeSize;
    const charBefore = from > paraContentStart ? state.doc.textBetween(from - 1, from) : '';
    tr.delete(charBefore === ' ' ? from - 1 : from, to);
    view.dispatch(tr);
    return true;
  }

  const nodeType = state.schema.nodes.taskPriority;
  if (!nodeType) return false;

  if (existing) {
    const nodePos = paraContentStart + existing.offsetInPara;
    tr.setNodeMarkup(nodePos, undefined, { level: priority });
  } else {
    const insertAt = paraContentStart + para.content.size;
    const needsSpace =
      para.content.size > 0 && !/\s$/.test(para.textBetween(Math.max(0, para.content.size - 1), para.content.size));
    const chip = nodeType.create({ level: priority });
    tr.insert(insertAt, needsSpace ? [state.schema.text(' '), chip] : chip);
  }
  view.dispatch(tr);
  return true;
}
