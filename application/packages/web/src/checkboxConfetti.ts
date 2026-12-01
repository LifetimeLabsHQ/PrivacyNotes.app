import {
  DEFAULT_TASK_CHECKBOX_EFFECTS,
  pickCheckboxEffect,
  type CheckboxEffectId,
  type TaskCheckboxEffectChoice,
} from './checkboxEffectsCatalog';

/**
 * Plays a special effect from a task checkbox when it is ticked, in the editor
 * and in the Tasks list alike (both use `.pn-task-checkbox`). An untick plays
 * nothing, and neither does a tick with Settings > Tasks
 * "Special effects when checked" off (`taskConfetti` and `taskCheckboxEffects`
 * in the synced settings, handed over from `NotesView`). The Canvas renderer
 * (`checkboxEffects.ts`) loads lazily on the first tick, keeping the boot path
 * free of effect code.
 *
 * One `click` listener on the document, in the capture phase. A checkbox
 * already holds its new state when its click is dispatched, and the document
 * hears it before anything else: before React, which puts a controlled box
 * (the Tasks list) back to its old state during the click, so a later `change`
 * reads a tick as an untick; and before the editor moves a ticked task to the
 * bottom of its list. A keyboard toggle is a click too. A read-only editor
 * puts the box back, so it plays nothing. Checkboxes inside Settings carry
 * `data-pn-effect-preview` so they play their own specific effect directly.
 */

/** On until the settings say otherwise, so a tick before they load plays. */
let enabled = true;
let activeEffects: readonly TaskCheckboxEffectChoice[] = DEFAULT_TASK_CHECKBOX_EFFECTS;
let lastPlayed: CheckboxEffectId | null = null;
/** Count of checkbox effects currently loading or playing. */
let runningEffects = 0;
const idleListeners = new Set<() => void>();
const EFFECT_SETTLE_TIMEOUT_MS = 4500;

function notifyEffectIdle(): void {
  if (runningEffects > 0 || idleListeners.size === 0) return;
  const listeners = [...idleListeners];
  idleListeners.clear();
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // Ignore listener errors so other listeners still run
    }
  }
}

function beginEffectRun(): () => void {
  runningEffects++;
  let settled = false;
  let timer: number | null = null;
  const settle = () => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    runningEffects = Math.max(0, runningEffects - 1);
    if (runningEffects === 0) notifyEffectIdle();
  };
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    timer = window.setTimeout(settle, EFFECT_SETTLE_TIMEOUT_MS);
  }
  return settle;
}

/** True while at least one checkbox special effect is loading or playing. */
export function hasRunningCheckboxEffects(): boolean {
  return runningEffects > 0;
}

/**
 * Run `cb` once all currently playing checkbox effects have finished.
 * Fires immediately when no effect is running. Returns an unsubscribe handle.
 */
export function whenCheckboxEffectsIdle(cb: () => void): () => void {
  if (runningEffects === 0) {
    cb();
    return () => {};
  }
  idleListeners.add(cb);
  return () => {
    idleListeners.delete(cb);
  };
}

/** Read at each tick, so the switch applies at once. */
export function setTaskConfetti(on: boolean): void {
  enabled = on;
}

/** Read at each tick, so effect picks apply at once. */
export function setTaskCheckboxEffects(effects: readonly TaskCheckboxEffectChoice[]): void {
  activeEffects = effects;
}

/**
 * Detect whether a task row (or the active document) reads right-to-left (Arabic,
 * Hebrew, Persian). Checks the row first so an individual Arabic task inside an
 * English note still sweeps leftward across its own text.
 */
export function isRowRtl(rowEl: HTMLElement | null, boxEl?: Element | null): boolean {
  const el = rowEl ?? boxEl ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return false;
  if (typeof getComputedStyle === 'function') {
    const dir = getComputedStyle(el).direction;
    if (dir === 'rtl' || dir === 'ltr') return dir === 'rtl';
  }
  return el.getAttribute?.('dir') === 'rtl' || document.documentElement?.dir === 'rtl';
}

/**
 * Trailing task metadata chips (Done today, reminders, priority, tooltips)
 * rendered inside a task row that are NOT part of the user's task text.
 * Excluded from span measurement so end-to-start effects anchor right after
 * the actual task text instead of behind metadata badges.
 */
const TASK_META_SELECTOR = [
  '.pn-task-done-wrap',
  '.pn-task-done-stamp',
  '[data-pn-task-done]',
  '.pn-task-reminder-wrap',
  '.pn-task-reminder-chip',
  '[data-pn-task-reminder]',
  '.pn-task-priority-wrap',
  '.pn-task-priority-chip',
  '[data-pn-task-priority]',
  '.pn-tip',
].join(', ');

/**
 * Measure the horizontal distance (in CSS pixels) from the checkbox center to:
 * - `textOffset`: the exact visual start of the rendered text beside the box
 * - `rowWidth`: right after the end of the rendered task text on the checkbox's line
 * along the reading direction (rightward in LTR, leftward in RTL/Arabic).
 * Shared by live task rows (`checkboxConfetti.ts`) and Settings previews
 * (`CheckboxEffectsPicker.tsx`) so row sweeps stay aligned to the actual label
 * instead of shooting across empty row space or trailing metadata chips.
 */
export function measureCheckboxTextMetrics(
  rowEl: HTMLElement | null,
  boxRect: DOMRect,
  rtl = false,
): { rowWidth: number; textOffset: number } {
  const centerX = boxRect.left + boxRect.width / 2;
  const fallbackOffset = boxRect.width / 2 + 8;
  if (!rowEl || typeof document === 'undefined' || typeof document.createRange !== 'function') {
    return { rowWidth: 96, textOffset: fallbackOffset };
  }
  const rowRect = rowEl.getBoundingClientRect();
  const lineTop = boxRect.top - 6;
  const lineBottom = boxRect.bottom + 6;
  let minLeft = Infinity;
  let maxRight = 0;

  try {
    const walker = document.createTreeWalker(rowEl, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      if (node.parentElement?.closest(TASK_META_SELECTOR)) continue;
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      const parentRect = node.parentElement?.getBoundingClientRect();
      const clipLeft = parentRect ? Math.max(rowRect.left, parentRect.left) : rowRect.left;
      const clipRight = parentRect ? Math.min(rowRect.right, parentRect.right) : rowRect.right;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.bottom < lineTop || r.top > lineBottom) continue;
        if (rtl) {
          if (r.left >= boxRect.left) continue;
          const clampedLeft = Math.max(r.left, clipLeft);
          const clampedRight = Math.min(r.right, boxRect.left);
          if (clampedLeft >= boxRect.left) continue;
          if (clampedLeft < minLeft) minLeft = clampedLeft;
          if (clampedRight > maxRight) maxRight = clampedRight;
        } else {
          if (r.right <= boxRect.right) continue;
          const clampedRight = Math.min(r.right, clipRight);
          if (clampedRight <= boxRect.right) continue;
          if (r.left < minLeft) minLeft = r.left;
          if (clampedRight > maxRight) maxRight = clampedRight;
        }
      }
    }
  } catch {
    // Fallback below if Range inspection is unavailable
  }

  if (rtl) {
    if (minLeft < boxRect.left) {
      const textRight = Math.min(boxRect.left, maxRight > 0 ? maxRight : boxRect.left);
      const textWidth = Math.max(0, textRight - minLeft);
      const targetLeft = minLeft - Math.min(18, Math.max(4, textWidth * 0.12));
      const textOffset = Math.max(boxRect.width / 2 + 4, Math.min(48, centerX - textRight));
      return { rowWidth: Math.max(28, Math.min(480, centerX - targetLeft)), textOffset };
    }
    return { rowWidth: 96, textOffset: fallbackOffset };
  }

  if (maxRight > boxRect.right) {
    const textLeft = Math.max(boxRect.right, Number.isFinite(minLeft) ? minLeft : boxRect.right);
    const textWidth = Math.max(0, maxRight - textLeft);
    // Match the actual task text length plus a small clearance right behind it.
    const targetRight = maxRight + Math.min(18, Math.max(4, textWidth * 0.12));
    const textOffset = Math.max(boxRect.width / 2 + 4, Math.min(48, textLeft - centerX));
    return { rowWidth: Math.max(28, Math.min(480, targetRight - centerX)), textOffset };
  }
  return { rowWidth: 96, textOffset: fallbackOffset };
}

function measureRow(
  box: HTMLElement,
  rect: DOMRect,
): { rowWidth: number; textOffset: number; rowEl: HTMLElement | null; rtl: boolean } {
  const rowEl = box.closest<HTMLElement>('li, [data-task-row], .pn-callout');
  const rtl = isRowRtl(rowEl, box);
  const { rowWidth, textOffset } = measureCheckboxTextMetrics(rowEl, rect, rtl);
  return { rowWidth, textOffset, rowEl, rtl };
}

/**
 * Play the user's active checkbox effect anchored to `anchor` (or a lazy
 * resolver `() => HTMLElement | null` when the target DOM mounts or slides
 * into place after a document move). Called directly by `editorTasks.ts` so
 * "Move to bottom" and "Grouped" fire at the landed item or Completed fold
 * rather than being orphaned at the old row.
 */
export function triggerCheckboxEffectAt(
  resolveAnchor: HTMLElement | (() => HTMLElement | null),
  opts: { rowEl?: HTMLElement | null | (() => HTMLElement | null); delayMs?: number; waitFrames?: number } = {},
): void {
  if (!enabled) return;
  const chosen = pickCheckboxEffect(activeEffects, lastPlayed);
  if (!chosen) return;
  lastPlayed = chosen;
  const settle = beginEffectRun();

  const fire = (framesLeft: number) => {
    const el = typeof resolveAnchor === 'function' ? resolveAnchor() : resolveAnchor;
    if (!el || !el.isConnected) {
      if (framesLeft > 0) requestAnimationFrame(() => fire(framesLeft - 1));
      else settle();
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      if (framesLeft > 0) requestAnimationFrame(() => fire(framesLeft - 1));
      else settle();
      return;
    }
    const explicitRow = typeof opts.rowEl === 'function' ? opts.rowEl() : opts.rowEl;
    const measured = measureRow(el, rect);
    const rowEl = explicitRow ?? measured.rowEl;
    const rtl = explicitRow ? isRowRtl(explicitRow, el) : measured.rtl;
    const metrics = explicitRow ? measureCheckboxTextMetrics(explicitRow, rect, rtl) : measured;
    void import('./checkboxEffects')
      .then((m) =>
        m.playCheckboxEffect(chosen, rect, {
          rowWidth: metrics.rowWidth,
          textOffset: metrics.textOffset,
          rowEl,
          boxEl: el,
          rtl,
          onDone: settle,
        }),
      )
      .catch(() => settle());
  };

  const frames = opts.waitFrames ?? 0;
  if (opts.delayMs && opts.delayMs > 0) {
    window.setTimeout(() => fire(frames), opts.delayMs);
  } else if (frames > 0) {
    requestAnimationFrame(() => fire(frames - 1));
  } else {
    fire(0);
  }
}

function onClick(e: Event): void {
  const box = e.target;
  if (!(box instanceof HTMLInputElement) || !box.classList.contains('pn-task-checkbox') || !box.checked) return;
  // Editor checkboxes trigger their own effect after any move/group settles,
  // so effects follow the task instead of being orphaned at the old row.
  if (box.dataset.pnEffectPreview || box.dataset.pnEditorTask || box.dataset.pnReadOnlyTask || !enabled) return;
  if (box.disabled || box.closest('.ProseMirror[contenteditable="false"]')) return;
  triggerCheckboxEffectAt(box);
}

/** Called once from main.tsx, before React mounts. */
export function installCheckboxConfetti(target: Document = document): void {
  target.addEventListener('click', onClick, true);
}
