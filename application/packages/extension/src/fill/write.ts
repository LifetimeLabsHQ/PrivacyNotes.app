/**
 * Writing one value into one field so the page takes it as typed: keyboard
 * events, the value through the browser's own setter (intact in the isolated
 * world), then `input` and `change`. Only the value stays in the page.
 */
import { recordTrustedInputValue } from '../saveCapture';
import type { DestinationGuard } from './destinations';
import { documentView } from './nativeDom';
import { isUsable, isVisible, type Box, type FormControl } from './read';
import { fold } from './text';

const MARK_MS = 600;

export type WriteResult = 'written' | 'same' | 'readonly' | 'tooLong' | 'refused';

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const bubbles = { bubbles: true, cancelable: true, composed: true };

const inputSetter = Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement?.prototype ?? {}, 'value')?.set;
const textareaSetter = Object.getOwnPropertyDescriptor(globalThis.HTMLTextAreaElement?.prototype ?? {}, 'value')?.set;
const selectSetter = Object.getOwnPropertyDescriptor(globalThis.HTMLSelectElement?.prototype ?? {}, 'value')?.set;

function send(el: FormControl, event: Event): void {
  el.dispatchEvent(event);
}

function typed(el: HTMLInputElement | HTMLTextAreaElement, value: string, type: string, guard?: DestinationGuard): WriteResult | null {
  const single = el.localName === 'input' && value.length === 1;
  const key = single ? value : 'Unidentified';
  const keyInit: KeyboardEventInit = single && /^\d$/.test(value) ? { ...bubbles, key, code: `Digit${value}` } : { ...bubbles, key };
  // A form can replace or disable controls in any of these handlers.
  for (const event of [
    new KeyboardEvent('keydown', keyInit),
    new InputEvent('beforeinput', { ...bubbles, inputType: 'insertText', data: value }),
    new KeyboardEvent('keypress', keyInit),
  ]) {
    const problem = recheck(el, type, value, guard);
    if (problem) return problem;
    send(el, event);
  }
  const problem = recheck(el, type, value, guard);
  if (problem) return problem;
  const setter = el.localName === 'input' ? inputSetter : textareaSetter;
  setter?.call(el, value);
  send(el, new InputEvent('input', { ...bubbles, cancelable: false, inputType: 'insertText', data: value }));
  send(el, new KeyboardEvent('keyup', keyInit));
  send(el, new Event('change', { bubbles: true, composed: true }));
  return null;
}

/** A soft ring for a moment, so the person sees what was filled. An
 *  animation, not a style: nothing stays on the element. */
function mark(el: FormControl): void {
  const view = documentView(el.ownerDocument);
  if (typeof el.animate !== 'function' || view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    el.animate(
      [{ boxShadow: '0 0 0 3px rgba(59, 130, 246, 0.55)' }, { boxShadow: '0 0 0 3px rgba(59, 130, 246, 0)' }],
      { duration: MARK_MS, easing: 'ease-out' },
    );
  } catch {
    // A page that turned animations off loses only the ring.
  }
}

/** Focus the field. While the extension's window is open the page may get
 *  no focus events from the browser; then they are made by hand, so a page
 *  that waits for them still wakes up. */
export function focusField(el: FormControl): void {
  let real = false;
  const heard = (): void => {
    real = true;
  };
  el.addEventListener('focus', heard, { once: true });
  el.focus({ preventScroll: true });
  el.removeEventListener('focus', heard);
  if (real) return;
  send(el, new FocusEvent('focusin', { bubbles: true, composed: true }));
  send(el, new FocusEvent('focus', { composed: true }));
}

/** A code or masked field may show the value in groups ("960 350", "(415) 555-0199"):
 *  the same letters and digits in the same order are the same value. */
const sameCode = (shown: string, code: string): boolean => shown.replace(/[^\p{L}\p{N}]/gu, '') === code.replace(/[^\p{L}\p{N}]/gu, '');

/** A phone input mask may strip a leading country code ("+1 415-555-0199" -> "(415) 555-0199"). */
function samePhone(shown: string, phone: string): boolean {
  const a = shown.replace(/\D/g, '');
  const b = phone.replace(/\D/g, '');
  return a.length >= 7 && (a === b || b.endsWith(a));
}

/** After the scroll, the centre of the field's box lies inside its window. A
 *  field still outside (`position: fixed` far to the right or below) is one
 *  nobody can see, and the probe's on-top test skipped it. */
export function centreInWindow(el: Element, box: Box): boolean {
  const view = documentView(el.ownerDocument);
  if (!view) return false;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  return x >= 0 && y >= 0 && x <= view.innerWidth && y <= view.innerHeight;
}

function ensureReady(el: FormControl): boolean {
  if (!el.isConnected || !isUsable(el)) return false;
  let { visible, box } = isVisible(el);
  if (!visible || !centreInWindow(el, box)) {
    // Center the field so a sticky header or footer never covers it right at
    // the viewport edge. Fields already visible in view are not scrolled.
    el.scrollIntoView?.({ block: 'center', inline: 'center' });
    ({ visible, box } = isVisible(el));
    if (!visible || !centreInWindow(el, box)) return false;
  }
  return true;
}

function recheck(el: FormControl, type: string, value: string, guard?: DestinationGuard): WriteResult | null {
  if (!ensureReady(el)) return 'readonly';
  if (guard && !guard(el)) return 'refused';
  if (el.type !== type) return 'refused';
  if ('maxLength' in el && el.maxLength >= 0 && el.maxLength < value.length) return 'tooLong';
  return null;
}

export type FieldMatchMode = boolean | 'formatted' | 'phone' | 'password';

/**
 * Write `value` into `el`. A password is never cut to fit, a field a person
 * cannot see or type into is never written, and a field already holding the
 * value is left alone. A username and a password stand in the field letter
 * for letter; a `code` or formatted identity field may keep the page's grouping.
 */
export function writeField(el: HTMLInputElement, value: string, mode: FieldMatchMode = false, guard?: DestinationGuard): Promise<WriteResult> {
  return writeText(el, value, mode, guard);
}

async function writeText(
  el: HTMLInputElement | HTMLTextAreaElement, value: string, mode: FieldMatchMode, guard?: DestinationGuard,
): Promise<WriteResult> {
  const input = el.localName === 'input' ? el as HTMLInputElement : null;
  const holds = (): boolean =>
    el.value === value ||
    ((mode === true || mode === 'formatted') && sameCode(el.value, value)) ||
    (mode === 'phone' && (sameCode(el.value, value) || samePhone(el.value, value)));
  if (!ensureReady(el)) return 'readonly';
  if (guard && !guard(el)) return 'refused';
  if (holds()) {
    if (input) recordTrustedInputValue(input, mode === 'password');
    return 'same';
  }
  const type = el.type;
  if (el.maxLength >= 0 && el.maxLength < value.length) return 'tooLong';
  if (input && el.type === 'number' && !/^\d+$/.test(value)) return 'refused';

  el.click?.();
  focusField(el);
  // One empty turn: a page built on promises settles its focus handlers.
  await Promise.resolve();
  const problem = typed(el, value, type, guard);
  if (problem) return problem;
  if (!holds()) {
    // A field that formats what it gets on a timer.
    await turn();
    if (!holds()) {
      const retryProblem = recheck(el, type, value, guard);
      if (retryProblem) return retryProblem;
      (input ? inputSetter : textareaSetter)?.call(el, value);
      send(el, new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
      send(el, new Event('change', { bubbles: true, composed: true }));
    }
    if (!holds()) return 'refused';
  }
  mark(el);
  if (input) recordTrustedInputValue(input, mode === 'password');
  return 'written';
}

/**
 * A code in one box for each digit. Most such fields take a paste of the
 * whole code on the first box and spread it themselves; a box that then holds
 * the wrong digit is written on its own.
 */
export async function writeBoxes(boxes: readonly HTMLInputElement[], code: string, guard?: DestinationGuard): Promise<WriteResult> {
  const first = boxes[0];
  if (!first || boxes.length !== code.length) return 'refused';
  if (boxes.some((b) => !b.isConnected || !isUsable(b))) return 'readonly';
  const boxInView = (b: HTMLInputElement): boolean => {
    const { visible, box } = isVisible(b);
    return visible && centreInWindow(b, box);
  };
  if (boxes.some((b) => !boxInView(b))) {
    first.scrollIntoView?.({ block: 'center', inline: 'center' });
    if (boxes.some((b) => !boxInView(b))) return 'readonly';
  }
  if (boxes.every((b, i) => b.value === code[i])) return 'same';

  const types = boxes.map((box) => box.type);
  focusField(first);
  await Promise.resolve();
  if (boxes.some((box, i) => recheck(box, types[i]!, code[i]!, guard) !== null)) return 'readonly';
  if (typeof ClipboardEvent === 'function' && typeof DataTransfer === 'function') {
    try {
      const data = new DataTransfer();
      data.setData('text/plain', code);
      send(first, new ClipboardEvent('paste', { ...bubbles, clipboardData: data }));
      await turn();
    } catch {
      // A browser that cannot build the event: every box is written below.
    }
  }
  for (const [i, box] of boxes.entries()) {
    const digit = code[i] ?? '';
    if (box.value === digit) continue;
    box.click?.();
    focusField(box);
    await Promise.resolve();
    const problem = typed(box, digit, types[i]!, guard);
    if (problem) return problem;
    await turn();
  }
  if (!boxes.every((b, i) => b.value === code[i])) return 'refused';
  for (const box of boxes) mark(box);
  return 'written';
}

/** Write `value` into a `<textarea>` using the browser's native setter and input events. */
export function writeTextarea(el: HTMLTextAreaElement, value: string, guard?: DestinationGuard): Promise<WriteResult> {
  return writeText(el, value, false, guard);
}

const cleanOption = (text: string): string =>
  fold(text)
    .replace(/[^\p{L}\p{N}+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const hasWholePhrase = (haystack: string, needle: string): boolean => {
  if (!needle) return false;
  const padded = ` ${haystack} `;
  return padded.includes(` ${needle} `);
};

function matchSelectOption(el: HTMLSelectElement, value: string, aliases: readonly string[]): HTMLOptionElement | null {
  const options = Array.from(el.options).filter((o) => !o.disabled);
  const hasNonEmpty = options.some((o) => o.value.trim() !== '');
  const usable = hasNonEmpty ? options.filter((o) => o.value.trim() !== '') : options;
  if (!usable.length) return null;

  const candidates = [value, ...aliases].map((s) => s.trim()).filter(Boolean);
  const exactRaw = new Set(candidates.map((s) => fold(s)));
  const exactClean = new Set(candidates.map(cleanOption).filter(Boolean));

  // Pass 1: exact match on option value or label.
  for (const opt of usable) {
    const vRaw = fold(opt.value.trim());
    const tRaw = fold((opt.textContent ?? '').trim());
    if (exactRaw.has(vRaw) || exactRaw.has(tRaw)) return opt;
    const vClean = cleanOption(opt.value);
    const tClean = cleanOption(opt.textContent ?? '');
    if ((vClean && exactClean.has(vClean)) || (tClean && exactClean.has(tClean))) return opt;
  }

  // Pass 2: numeric equality for zero-padded numbers ("05" vs "5") or dial codes ("+1" vs "1").
  const numericTargets = new Set<string>();
  for (const c of candidates) {
    const m = /^\+?0*(\d+)$/.exec(c);
    if (m) numericTargets.add(m[1]!);
  }
  if (numericTargets.size) {
    for (const opt of usable) {
      const mv = /^\+?0*(\d+)$/.exec(opt.value.trim());
      if (mv && numericTargets.has(mv[1]!)) return opt;
      const mt = /^\+?0*(\d+)$/.exec((opt.textContent ?? '').trim());
      if (mt && numericTargets.has(mt[1]!)) return opt;
    }
  }

  // Pass 3: whole-word phrase match on option text (targets length >= 3 only so
  // 2-letter codes like "IN" never collide with words inside unrelated labels).
  const phrases = [...exactClean].filter((p) => p.length >= 3);
  if (phrases.length) {
    for (const opt of usable) {
      const tClean = cleanOption(opt.textContent ?? '');
      if (!tClean) continue;
      if (phrases.some((p) => hasWholePhrase(tClean, p))) return opt;
    }
  }
  return null;
}

/** Pick the matching `<option>` of a `<select>` and notify frameworks with `input` + `change`. */
export async function writeSelect(el: HTMLSelectElement, value: string, aliases: readonly string[] = [], guard?: DestinationGuard): Promise<WriteResult> {
  if (!ensureReady(el)) return 'readonly';
  if (guard && !guard(el)) return 'refused';
  const type = el.type;
  let match = matchSelectOption(el, value, aliases);
  if (!match) return 'refused';
  if (el.value === match.value && el.selectedIndex === match.index) return 'same';

  focusField(el);
  await Promise.resolve();
  const problem = recheck(el, type, match.value, guard);
  if (problem) return problem;
  match = matchSelectOption(el, value, aliases);
  if (!match) return 'refused';
  selectSetter?.call(el, match.value);
  if (el.value !== match.value) match.selected = true;
  send(el, new Event('input', { bubbles: true, composed: true }));
  send(el, new Event('change', { bubbles: true, composed: true }));
  if (el.value !== match.value) {
    await turn();
    if (el.value !== match.value) {
      const retryProblem = recheck(el, type, match.value, guard);
      if (retryProblem) return retryProblem;
      match = matchSelectOption(el, value, aliases);
      if (!match) return 'refused';
      selectSetter?.call(el, match.value);
      send(el, new Event('input', { bubbles: true, composed: true }));
      send(el, new Event('change', { bubbles: true, composed: true }));
    }
    if (el.value !== match.value) return 'refused';
  }
  mark(el);
  return 'written';
}

/** Format an ISO day `YYYY-MM-DD` for a text date input based on its placeholder hint. */
function formatDateForHint(isoDay: string, hint: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay.trim());
  if (!m) return isoDay;
  const [, yyyy, mm, dd] = m;
  const h = hint.toLowerCase();
  if (/dd\s*\.\s*mm\s*\.\s*yyyy|tt\s*\.\s*mm\s*\.\s*jjjj/.test(h)) return `${dd}.${mm}.${yyyy}`;
  if (/dd\s*\/\s*mm\s*\/\s*yyyy|jj\s*\/\s*mm\s*\/\s*aaaa/.test(h)) return `${dd}/${mm}/${yyyy}`;
  if (/dd\s*-\s*mm\s*-\s*yyyy/.test(h)) return `${dd}-${mm}-${yyyy}`;
  if (/mm\s*\/\s*dd\s*\/\s*yyyy/.test(h)) return `${mm}/${dd}/${yyyy}`;
  if (/mm\s*-\s*dd\s*-\s*yyyy/.test(h)) return `${mm}-${dd}-${yyyy}`;
  if (/yyyy\s*\/\s*mm\s*\/\s*dd/.test(h)) return `${yyyy}/${mm}/${dd}`;
  return isoDay;
}

/** Write an ISO date (`YYYY-MM-DD`) into `<input type="date">` or a text date input. */
export async function writeDate(el: HTMLInputElement, isoDay: string, hint = '', guard?: DestinationGuard): Promise<WriteResult> {
  const clean = isoDay.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'refused';
  if (el.type !== 'date') return writeField(el, formatDateForHint(clean, hint), 'formatted', guard);

  if (!ensureReady(el)) return 'readonly';
  if (guard && !guard(el)) return 'refused';
  if (el.value === clean) return 'same';

  el.click?.();
  focusField(el);
  await Promise.resolve();
  const problem = recheck(el, 'date', clean, guard);
  if (problem) return problem;
  inputSetter?.call(el, clean);
  send(el, new Event('input', { bubbles: true, composed: true }));
  send(el, new Event('change', { bubbles: true, composed: true }));
  if (el.value !== clean) {
    await turn();
    if (el.value !== clean) {
      const retryProblem = recheck(el, 'date', clean, guard);
      if (retryProblem) return retryProblem;
      inputSetter?.call(el, clean);
      send(el, new Event('input', { bubbles: true, composed: true }));
      send(el, new Event('change', { bubbles: true, composed: true }));
    }
    if (el.value !== clean) return 'refused';
  }
  mark(el);
  return 'written';
}
