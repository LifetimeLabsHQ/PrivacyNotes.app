/**
 * Nested lists: bullets, numbers and tasks.
 */
import { letterDirection, listNumerals, type TextDirection } from '../textDirection';
import { sanitizeAlign } from './safeValues';
import { sanitizeEditorHtml } from './htmlBlock';
import { notePersian, textOfHtml, firstLetterOfHtml } from './direction';
import { taskCheckboxHtml, taskTextHtml } from './tasks';
import { renderInline } from './inline';

/**
 * The list gutter an ALIGNED item's negative margin has to cancel exactly.
 * Only lists that contain one state it (see parseListBlock), so ordinary
 * exported lists keep whatever indent the surrounding stylesheet gives them.
 *
 * `rem`, NOT `em`, and that is the whole point: the padding is set on the
 * list and the negative margin on the item, and an `em` resolves against
 * whichever element it sits on. Wherever those two font sizes differ - they
 * do in the editor, 18px on the list and 15px on the item - an em-for-em
 * cancel leaves the item a few px off centre, which is exactly what the
 * first attempt at this shipped. rem is the same length in both places.
 * 1.828rem is Tailwind prose's own 1.625em at the list's 18px.
 */
const LIST_GUTTER = '1.828rem';

// ─── Nested list parser ───────────────────────────────────────────────
//
// tiptap-markdown serializes nested lists with indentation (2 spaces per
// level). The old flat parser only matched items at column 0 and dropped
// everything else into the paragraph collector. This recursive version
// handles arbitrary nesting depth.

interface ParsedListItem {
  indent: number;
  ordered: boolean;
  start?: number;
  content: string;
  isTask: boolean;
  checked: boolean;
}

export function detectListItem(line: string): ParsedListItem | null {
  const indent = line.length - line.trimStart().length;
  const trimmed = line.trimStart();

  const ulMatch = trimmed.match(/^[-*+]\s+(.*)/);
  if (ulMatch) {
    const content = ulMatch[1]!;
    const taskMatch = content.match(/^\[([ xX])\]\s+(.*)/s);
    if (taskMatch) {
      return { indent, ordered: false, content: taskMatch[2]!, isTask: true, checked: taskMatch[1]!.toLowerCase() === 'x' };
    }
    return { indent, ordered: false, content, isTask: false, checked: false };
  }

  const olMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
  if (olMatch) {
    return { indent, ordered: true, start: Number(olMatch[1]), content: olMatch[2]!, isTask: false, checked: false };
  }

  return null;
}

interface CollectedItem {
  isTask: boolean;
  checked: boolean;
  body: string;
  subTree: CollectedList | null;
  align: string | null;
  gap: number;
}

interface CollectedList {
  isOrdered: boolean;
  hasTask: boolean;
  start?: number;
  baseIndent: number;
  items: CollectedItem[];
}

function collectListHtmlText(tree: CollectedList): string {
  return tree.items.map((c) => `${c.body}${c.subTree ? collectListHtmlText(c.subTree) : ''}`).join('');
}

function collectListTree(lines: string[], startI: number, baseIndent: number): [CollectedList | null, number] {
  const first = detectListItem(lines[startI]!);
  if (!first) return [null, startI];

  const isOrdered = first.ordered;
  const firstIsTask = first.isTask;
  let hasTask = false;
  const collected: CollectedItem[] = [];
  // The blank lines before the next item. The editor writes one between
  // every two items, so the HTML stays tight; `data-gap` (and `--pn-gap`, the
  // lines past the first) only lets a view whose text a person typed (a vault
  // item's Notes, .pn-detail-notes) keep the space they put before an item.
  let gap = 0;
  let i = startI;

  while (i < lines.length) {
    // A blank line between items makes the list LOOSE, not two lists. The
    // editor writes tight lists normally, so this went unnoticed until
    // alignment: a list holding an aligned item is always serialized loose,
    // and every item became its own <ol> - which restarted the numbering at
    // 1 on every line of an exported numbered list.
    if ((lines[i] ?? '').trim() === '') {
      let ahead = i;
      while (ahead < lines.length && (lines[ahead] ?? '').trim() === '') ahead++;
      const next = ahead < lines.length ? detectListItem(lines[ahead]!) : null;
      if (!next || next.indent !== baseIndent || next.ordered !== isOrdered || next.isTask !== firstIsTask) break;
      gap = ahead - i;
      i = ahead;
      continue;
    }
    const item = detectListItem(lines[i]!);
    if (!item || item.indent < baseIndent) break;
    // Skip items indented deeper than expected (shouldn't happen at
    // this level - they're handled by recursion from the parent item).
    if (item.indent > baseIndent) break;
    // A marker of a different kind starts a NEW list, exactly as the editor
    // splits them into separate nodes: `1.` after a bullet used to be
    // swallowed into the <ul> and render as a bullet, and a task item after
    // a plain bullet turned the whole list marker-less.
    if (item.ordered !== isOrdered || item.isTask !== firstIsTask) break;

    i++;

    // A hard break inside an item: the editor writes a trailing `\` and the
    // next line indented under the marker. Those lines belong to the item.
    // Read one line each, the continuation ended the list, came out as a
    // paragraph of its own, and the next item started a new list at 1.
    const continuation: string[] = [];
    while (i < lines.length) {
      const line = lines[i]!;
      if (line.trim() === '' || detectListItem(line)) break;
      if (line.length - line.trimStart().length <= baseIndent) break;
      continuation.push(line.trim());
      i++;
    }

    // Check for a sub-list: the next ITEM at a deeper indent belongs to the
    // item just emitted. The search skips blank lines, because the editor
    // serializes lists LOOSE - a blank line between every item, the nested
    // ones included - so the line directly after a parent is almost always
    // empty.
    let subTree: CollectedList | null = null;
    {
      let ahead = i;
      while (ahead < lines.length && (lines[ahead] ?? '').trim() === '') ahead++;
      const next = ahead < lines.length ? detectListItem(lines[ahead]!) : null;
      if (next && next.indent > baseIndent) {
        const [sub, newI] = collectListTree(lines, ahead, next.indent);
        subTree = sub;
        i = newI;
      }
    }

    // An aligned item arrives as `- <p style="text-align: center">text</p>`,
    // because alignment has no markdown syntax and the editor writes the
    // block as HTML. Lift the alignment onto the <li> and render what was
    // inside the wrapper - it is already HTML (marks come out of the editor
    // as <strong>/<a>), so it is sanitized rather than parsed as markdown.
    const wrapped = item.content.match(
      /^<p style="text-align:\s*([a-z]+);?"\s*>([\s\S]*)<\/p>\s*$/i,
    );
    const align = wrapped ? sanitizeAlign(wrapped[1] ?? '') : null;
    const body = wrapped && align
      ? sanitizeEditorHtml(wrapped[2] ?? '')
      : [item.content, ...continuation].map((l) => renderInline(l.replace(/\\$/, ''))).join('<br />');
    if (item.isTask) hasTask = true;
    collected.push({ isTask: item.isTask, checked: item.checked, body, subTree, align, gap });
    gap = 0;
  }

  return [{ isOrdered, hasTask, start: first.start, baseIndent, items: collected }, i];
}

function renderListTree(tree: CollectedList, inheritedDir: TextDirection | null): string {
  const { isOrdered, hasTask, start, baseIndent, items: collected } = tree;
  // Set by an aligned item below: the negative margin that pulls it out of
  // the gutter is only exact if the gutter itself is a known number, and
  // out here it is whatever the consumer's CSS says.
  let gutterPinned = false;

  // Resolve list direction once at the outermost list; nested lists inherit
  // that side so sub-bullets, sub-numbers and subtasks stay under their parent.
  const ownLetter = firstLetterOfHtml(collectListHtmlText(tree));
  const listDir: TextDirection | null = inheritedDir ?? (ownLetter ? letterDirection(ownLetter) : null);
  const listRtl = listDir === 'rtl';

  const items = collected.map((entry) => {
    const { isTask, checked, body, subTree, align } = entry;
    const subHtml = subTree ? renderListTree(subTree, listDir) : '';
    const gapAttr = entry.gap ? ` data-gap="${entry.gap}"` : '';
    const gapStyle = entry.gap > 1 ? `;--pn-gap:${entry.gap - 1}` : '';

    if (isTask) {
      const justify =
        align === 'center' ? ';justify-content:center'
        : align === 'right' ? (listRtl ? ';justify-content:flex-start' : ';justify-content:flex-end')
        : align === 'left' ? (listRtl ? ';justify-content:flex-end' : '')
        : '';
      return (
        `<li${gapAttr} style="list-style:none;display:flex;align-items:flex-start;gap:0.5em;margin:0.2em 0${gapStyle}${justify}">` +
          taskCheckboxHtml(checked) +
          taskTextHtml(checked, body, subHtml) +
        `</li>`
      );
    }

    // Same three-part treatment as the editor (ui-patterns.md section 65):
    // centered or opposite-side items move the marker inside and cancel the
    // list gutter so they share the text's line without shifting off-axis.
    const farEdge = align === 'center' || (listRtl ? align === 'left' : align === 'right');
    if (farEdge) gutterPinned = true;
    const itemAlign = farEdge
      ? `;list-style-position:inside;text-align:${align};margin-inline-start:-${LIST_GUTTER}`
      : align === 'justify' ? ';text-align:justify'
      : align === 'right' && listRtl ? ';text-align:right'
      : align === 'left' && !listRtl ? ';text-align:left'
      : '';
    return `<li${gapAttr} style="margin:0.15em 0${itemAlign}${gapStyle}">${body}${subHtml}</li>`;
  });

  // `margin-inline-start:0` is not decoration. The export stylesheet indents lists
  // with `margin: 0 0 1em 1.5em` and Tailwind prose has its own; an aligned
  // item can only cancel the PADDING it can see.
  const body = items.join('');
  const dir = listDir ? ` dir="${listDir}"` : '';
  const styles = gutterPinned ? [`padding-inline-start:${LIST_GUTTER}`, 'margin-inline-start:0'] : [];
  if (isOrdered) {
    if (listRtl && ownLetter && listNumerals(ownLetter, () => textOfHtml(body), () => notePersian === true)) {
      styles.push('list-style-type:persian');
    }
    const startAttr = start !== undefined && start !== 1 ? ` start="${start}"` : '';
    return `<ol${startAttr}${dir}${styles.length ? ` style="${styles.join(';')}"` : ''}>${body}</ol>`;
  }
  if (hasTask) {
    // Top-level checklists sit flush with headings and prose, matching the
    // editor (ul[data-type='taskList'] has no outer indent); nested checklists
    // keep the stylesheet's list indent so child tasks step in cleanly.
    const taskStyle = `list-style:none;padding-inline-start:0${gutterPinned || baseIndent === 0 ? ';margin-inline-start:0' : ''}`;
    return `<ul${dir} style="${taskStyle}">${body}</ul>`;
  }
  return `<ul${dir}${styles.length ? ` style="${styles.join(';')}"` : ''}>${body}</ul>`;
}

/**
 * Recursively parse a list block starting at `startI`. Items at
 * `baseIndent` are siblings; deeper-indented items form sub-lists.
 * Returns [html, nextIndex].
 */
export function parseListBlock(lines: string[], startI: number, baseIndent: number): [string, number] {
  const [tree, nextI] = collectListTree(lines, startI, baseIndent);
  if (!tree) return ['', startI];
  return [renderListTree(tree, null), nextI];
}
