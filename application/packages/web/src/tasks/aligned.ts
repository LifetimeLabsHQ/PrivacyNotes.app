import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { QUOTE_PREFIX } from './taskLines';

const ITEM = 'ul[data-type="taskList"] > li[data-type="taskItem"][data-checked]';
const PARA = ':scope > div > p:first-child';

// An aligned list or table occupies one HTML line. The ordinal counts
// every checkbox, including checked siblings, placeholders and nested tasks.
export function alignedList(line: string) {
  if (!line.includes('taskList') || typeof document === 'undefined') return null;
  const html = line.replace(QUOTE_PREFIX, '').trimStart();
  if (!/^<(?:ul|table)(?:\s|>)/.test(html)) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  return {
    items: template.content.querySelectorAll<HTMLElement>(ITEM),
    // Match editorTables: a blank line in a code cell ends the HTML block.
    render: () => line.slice(0, line.length - html.length) + template.innerHTML.replace(/\n/g, '&#10;'),
  };
}

export function alignedText(item: HTMLElement): string {
  const para = item.querySelector(PARA);
  if (!para) return '';
  const copy = para.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[data-spoiler]')) hidden.replaceWith('•••');
  // Markdown task titles stop at a hard break. Literal punctuation in an
  // HTML text node needs the same escaping before preview stripping.
  // The displayed breadcrumb differs from the text used for reminder IDs.
  for (const link of copy.querySelectorAll<HTMLElement>('span[data-wiki-link][data-target]')) {
    link.textContent = link.dataset.label || link.dataset.target || '';
  }
  const br = copy.querySelector('br');
  if (br) {
    const range = copy.ownerDocument.createRange();
    range.selectNodeContents(copy);
    range.setEndBefore(br);
    copy.replaceChildren(range.cloneContents());
  }
  let text = guardMarkdownLineStart(escapeMarkdownText((copy.textContent ?? '').trim()));
  for (const [name, token] of [['reminder', 'remind'], ['priority', 'p'], ['done', 'done']] as const) {
    const attr = 'data-pn-task-' + name;
    const value = para.querySelector(`span[${attr}]`)?.getAttribute(attr);
    if (value) text += ` :${token}[${value}]`;
  }
  return text.trim();
}

function setChip(para: Element, name: string, value: string | null) {
  const attr = 'data-pn-task-' + name;
  const chip = para.querySelector(`span[${attr}]`);
  if (value === null) {
    const prev = chip?.previousSibling;
    if (prev?.nodeType === Node.TEXT_NODE && prev.textContent?.endsWith(' ')) prev.textContent = prev.textContent.slice(0, -1);
    chip?.remove();
  } else if (chip) {
    chip.setAttribute(attr, value);
  } else {
    const span = para.ownerDocument.createElement('span');
    span.setAttribute(attr, value);
    const before = para.querySelector(':scope > br');
    if (before ? before.previousSibling : para.lastChild) para.insertBefore(para.ownerDocument.createTextNode(' '), before);
    para.insertBefore(span, before);
  }
}

function check(item: HTMLElement, checked: boolean, done: string | null) {
  item.dataset.checked = String(checked);
  item.querySelector(':scope > label > input')?.toggleAttribute('checked', checked);
  const para = item.querySelector(PARA);
  if (para) setChip(para, 'done', checked ? done : null);
}

type Edit =
  | { kind: 'reminder' | 'priority'; value: string | null }
  | { kind: 'check'; checked: boolean; done: string | null; next?: string };

export function editAlignedTask(line: string, index: number, text: string, edit: Edit, openOnly = false): string | null {
  const list = alignedList(line);
  const item = list?.items[index];
  const para = item?.querySelector(PARA);
  if (!list || !item || !para || alignedText(item) !== text || (openOnly && item.dataset.checked !== 'false')) return null;
  if (edit.kind === 'check') {
    if (edit.next) {
      if (item.dataset.checked !== 'false') return null;
      const next = item.cloneNode(true) as HTMLElement;
      for (const child of next.querySelectorAll<HTMLElement>(ITEM)) check(child, false, null);
      check(next, false, null);
      setChip(next.querySelector(PARA)!, 'reminder', edit.next);
      item.before(next);
      setChip(para, 'reminder', null);
    }
    check(item, edit.checked, edit.done);
  } else {
    setChip(para, edit.kind, edit.value);
  }
  return list.render();
}
