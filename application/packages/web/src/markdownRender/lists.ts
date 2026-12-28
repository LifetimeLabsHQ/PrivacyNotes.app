/**
 * Nested lists: bullets, numbers and tasks.
 */
import { letterDirection, listNumerals } from '../textDirection';
import { sanitizeAlign } from './safeValues';
import { sanitizeEditorHtml } from './htmlBlock';
import { notePersian, textOfHtml, firstLetterOfHtml, dirAttr } from './direction';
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

/**
 * Recursively parse a list block starting at `startI`. Items at
 * `baseIndent` are siblings; deeper-indented items form sub-lists.
 * Returns [html, nextIndex].
 */
export function parseListBlock(lines: string[], startI: number, baseIndent: number): [string, number] {
  const first = detectListItem(lines[startI]!);
  if (!first) return ['', startI];

  const isOrdered = first.ordered;
  const firstIsTask = first.isTask;
  let hasTask = false;
  // Set by an aligned item below: the negative margin that pulls it out of
  // the gutter is only exact if the gutter itself is a known number, and
  // out here it is whatever the consumer's CSS says (Tailwind prose in the
  // burn viewer, the export stylesheet in a saved .html, the UA default in
  // neither). So a list that contains an aligned item states its own.
  let gutterPinned = false;
  interface CollectedItem {
    isTask: boolean;
    checked: boolean;
    body: string;
    subHtml: string;
    align: string | null;
    gap: number;
  }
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
    // empty. A lookahead that read only `lines[i]` therefore found no child,
    // the loop returned to the blank-line branch above, that branch saw an
    // indent it did not expect and ended the list, and the orphaned child
    // fell through to the paragraph collector and rendered as the literal
    // text `- [ ] child` in the .html, the PDF and the burn viewer. Nested
    // checklists made in the editor were unreadable everywhere outside it.
    // The scan stops at the first non-blank line, so a paragraph between two
    // lists still separates them.
    let subHtml = '';
    {
      let ahead = i;
      while (ahead < lines.length && (lines[ahead] ?? '').trim() === '') ahead++;
      const next = ahead < lines.length ? detectListItem(lines[ahead]!) : null;
      if (next && next.indent > baseIndent) {
        const [sub, newI] = parseListBlock(lines, ahead, next.indent);
        subHtml = sub;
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
    collected.push({ isTask: item.isTask, checked: item.checked, body, subHtml, align, gap });
    gap = 0;
  }

  // Resolve list direction before building <li> alignment styles so RTL lists
  // treat `left` as their far edge (moving the marker inside) and `right` as
  // their natural start, mirroring editor-lists.css.
  const letter = firstLetterOfHtml(collected.map((c) => `${c.body}${c.subHtml}`).join(''));
  const listDir = letter ? letterDirection(letter) : null;
  const listRtl = listDir === 'rtl';

  const items = collected.map((entry) => {
    const { isTask, checked, body, subHtml, align } = entry;
    const gapAttr = entry.gap ? ` data-gap="${entry.gap}"` : '';
    const gapStyle = entry.gap > 1 ? `;--pn-gap:${entry.gap - 1}` : '';

    if (isTask) {
      const itemLetter = firstLetterOfHtml(body);
      const itemRtl = (itemLetter ? letterDirection(itemLetter) : listDir) === 'rtl';
      const justify =
        align === 'center' ? ';justify-content:center'
        : align === 'right' ? (itemRtl ? ';justify-content:flex-start' : ';justify-content:flex-end')
        : align === 'left' ? (itemRtl ? ';justify-content:flex-end' : '')
        : '';
      return (
        `<li${dirAttr(itemLetter)}${gapAttr} style="list-style:none;display:flex;align-items:flex-start;gap:0.5em;margin:0.2em 0${gapStyle}${justify}">` +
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
  // item can only cancel the PADDING it can see, so whatever margin the
  // surrounding stylesheet adds shifts the centring axis right by that much
  // and the item lands off centre in the .html and the PDF while looking
  // correct in the editor. Pinned only for a list that holds an aligned
  // item, so ordinary exported lists keep the indent they have always had.
  const body = items.join('');
  const dir = dirAttr(letter);
  const styles = gutterPinned ? [`padding-inline-start:${LIST_GUTTER}`, 'margin-inline-start:0'] : [];
  if (isOrdered) {
    if (letter && letterDirection(letter) === 'rtl' && listNumerals(letter, () => textOfHtml(body), () => notePersian === true)) {
      styles.push('list-style-type:persian');
    }
    const startAttr = first.start !== undefined && first.start !== 1 ? ` start="${first.start}"` : '';
    return [`<ol${startAttr}${dir}${styles.length ? ` style="${styles.join(';')}"` : ''}>${body}</ol>`, i];
  }
  if (hasTask) {
    // Top-level checklists sit flush with headings and prose, matching the
    // editor (ul[data-type='taskList'] has no outer indent); nested checklists
    // keep the stylesheet's list indent so child tasks step in cleanly.
    const taskStyle = `list-style:none;padding-inline-start:0${gutterPinned || baseIndent === 0 ? ';margin-inline-start:0' : ''}`;
    return [`<ul${dir} style="${taskStyle}">${body}</ul>`, i];
  }
  return [`<ul${dir}${styles.length ? ` style="${styles.join(';')}"` : ''}>${body}</ul>`, i];
}
