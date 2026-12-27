import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { CheckCircle } from './icons';
import { atomDeleteKeys } from './editorAtomKeys';
import { redecorateTextblocks } from './changedRanges';
import { OverflowTip } from './OverflowTip';
import { Badge } from './ui';
import { toLocalIso } from './intlFormat';
import {
  formatTaskDoneSpec,
  parseTaskDoneSpec,
  TASK_DONE_HEAD_RE,
  taskDoneMarkdown,
  type TaskDone,
} from './taskDoneSyntax';
import { taskDoneDayLabel, taskDoneFullLabel } from './taskReminderText';

/**
 * Inline atom for the moment a checkbox was ticked: `:done[YYYY-MM-DD HH:MM]`.
 * The task node view (`editorTasks.ts`) writes it on tick and takes it off on
 * untick, in the same transaction, so one undo reverts both. It renders as a
 * quiet "Done today" chip; the hover tip carries the full date and time.
 */

export interface TaskParseState {
  src: string;
  pos: number;
  posMax: number;
  push: (type: string, tag: string, nesting: number) => { content: string };
}

function taskDoneRule(state: TaskParseState, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3a) return false;
  const slice = state.src.slice(state.pos, Math.min(state.posMax, state.pos + 32));
  const m = TASK_DONE_HEAD_RE.exec(slice);
  if (!m) return false;
  const parsed = parseTaskDoneSpec(m[1]!);
  if (!parsed) return false;
  if (!silent) {
    state.push('html_inline', '', 0).content = `<span data-pn-task-done="${formatTaskDoneSpec(parsed)}"></span>`;
  }
  state.pos += m[0].length;
  return true;
}

function TaskDoneChipView({ node }: ReactNodeViewProps) {
  const { t } = useTranslation('shell');
  const spec = String(node.attrs.spec ?? '');
  const parsed = parseTaskDoneSpec(spec);
  if (!parsed) return null;
  const short = t('taskDone.label', { when: taskDoneDayLabel(parsed, toLocalIso(new Date())) });
  const full = t('taskDone.label', { when: taskDoneFullLabel(parsed) });
  return (
    <NodeViewWrapper as="span" className="pn-task-done-wrap" data-pn-task-done={spec}>
      {/* A fixed tip on the page's top layer, from the chip's end on: a tip
          inside the faded task was see-through, lay under the next task's
          chip, and covered the task below it. */}
      <OverflowTip always portal anchor="end" text={full}>
        <span role="img" aria-label={full}>
          <Badge icon={<CheckCircle weight="fill" className="text-success" aria-hidden="true" />}>{short}</Badge>
        </span>
      </OverflowTip>
    </NodeViewWrapper>
  );
}

/**
 * The space before a stamp, wrapped so a done task's line-through stops at
 * its text: a struck line otherwise runs on through that space up to the
 * chip. An inline-block takes no text decoration from its ancestors.
 */
function gapsBetween(doc: ProseMirrorNode, from = 0, to = doc.content.size): Decoration[] {
  const found: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos, parent) => {
    // A stamp lives only in a task's own line: other text is not walked.
    if (node.isTextblock) return parent?.type.name === 'taskItem';
    if (node.type.name !== 'taskDone') return !node.isInline;
    if (pos > 0 && doc.textBetween(pos - 1, pos) === ' ') {
      found.push(Decoration.inline(pos - 1, pos, { class: 'pn-task-done-gap' }));
    }
    return false;
  });
  return found;
}

function gapDecorations(doc: ProseMirrorNode): DecorationSet {
  return DecorationSet.create(doc, gapsBetween(doc));
}

/** After a change only the text blocks it touched are read again: reading
 * the whole note on every key is a walk per keystroke in a long note */
function updateGaps(tr: Transaction, old: DecorationSet): DecorationSet {
  return redecorateTextblocks(tr, old, (from, to) => gapsBetween(tr.doc, from, to)) ?? gapDecorations(tr.doc);
}

const gapKey = new PluginKey<DecorationSet>('pnTaskDoneGap');

export const TaskDoneNode = Node.create({
  name: 'taskDone',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return { spec: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-pn-task-done]',
        getAttrs: (el) => {
          const parsed = parseTaskDoneSpec((el as HTMLElement).getAttribute('data-pn-task-done') ?? '');
          return parsed ? { spec: formatTaskDoneSpec(parsed) } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { spec, ...rest } = HTMLAttributes;
    return ['span', mergeAttributes(rest, { 'data-pn-task-done': spec })];
  },

  renderText({ node }) {
    const parsed = parseTaskDoneSpec(String(node.attrs.spec ?? ''));
    return parsed ? taskDoneMarkdown(parsed) : '';
  },

  addNodeView() {
    return ReactNodeViewRenderer(TaskDoneChipView as never);
  },

  addKeyboardShortcuts() {
    return atomDeleteKeys(this.editor, this.type);
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: gapKey,
        state: {
          init: (_, state) => gapDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? updateGaps(tr, old) : old),
        },
        props: { decorations: (state) => gapKey.getState(state) },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: { attrs: { spec?: string } }) {
          const parsed = parseTaskDoneSpec(String(node.attrs.spec ?? ''));
          if (parsed) state.write(taskDoneMarkdown(parsed));
        },
        parse: {
          setup(md: { inline: { ruler: { push: (name: string, fn: typeof taskDoneRule) => void } } }) {
            md.inline.ruler.push('pnTaskDone', taskDoneRule);
          },
        },
      },
    };
  },
});

export function childrenWithoutTaskAtom(para: ProseMirrorNode, atom: 'taskDone' | 'taskReminder'): ProseMirrorNode[] {
  const kept: ProseMirrorNode[] = [];
  para.forEach((child) => {
    if (child.type.name !== atom) {
      kept.push(child);
      return;
    }
    // The separator space belongs to the atom.
    const prev = kept[kept.length - 1];
    if (prev?.isText && prev.text?.endsWith(' ')) {
      const trimmed = prev.text.slice(0, -1);
      if (trimmed) kept[kept.length - 1] = prev.type.schema.text(trimmed, prev.marks);
      else kept.pop();
    }
  });
  return kept;
}

/**
 * A task's first paragraph with its `taskDone` stamp set to `done`, or taken
 * off when `done` is null. The stamp goes last on the line, after one space.
 */
export function paragraphWithTaskDone(para: ProseMirrorNode, done: TaskDone | null): ProseMirrorNode {
  const kept = childrenWithoutTaskAtom(para, 'taskDone');
  const doneType = para.type.schema.nodes.taskDone;
  if (done && doneType) {
    const last = kept[kept.length - 1];
    // An unmarked space, so a trailing link or code mark does not take it.
    if (last && !(last.isText && last.text?.endsWith(' '))) kept.push(para.type.schema.text(' '));
    kept.push(doneType.create({ spec: formatTaskDoneSpec(done) }));
  }
  return para.type.create(para.attrs, kept, para.marks);
}

/**
 * Set or take off the done stamp on the `taskItem` at `pos` inside `tr`.
 * Leaves the document alone when the stamp is already as asked, so a check
 * that changes nothing adds no step.
 */
export function stampTaskItemDone(tr: Transaction, pos: number, done: TaskDone | null): void {
  const item = tr.doc.nodeAt(pos);
  const para = item?.firstChild;
  if (!item || item.type.name !== 'taskItem' || !para?.isTextblock) return;
  let has = false;
  para.forEach((child) => { if (child.type.name === 'taskDone') has = true; });
  if (!done && !has) return;
  const next = paragraphWithTaskDone(para, done);
  if (next.eq(para)) return;
  tr.replaceWith(pos + 1, pos + 1 + para.nodeSize, next);
}
