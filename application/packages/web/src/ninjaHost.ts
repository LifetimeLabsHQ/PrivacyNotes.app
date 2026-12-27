/**
 * Main window's half of Ninja from any app: it sends its dialog to the box as
 * markup (`pn-ninja-frame`); the box holds no note and no key. Only keys Ninja
 * reads are applied, so no app shortcut runs in a window nobody sees.
 */

import { wipeGeneration } from './lockWipe';
import { nodeAt } from './ninjaMorph';
import type { QuickNoteAnswer, QuickNoteInput } from './quickNoteQueue';
import { APP_KEYS, KEY_OS, matchesKey, type KeyPress } from './shortcutMatch';

export interface NinjaFrame {
  /** No Ninja here to show: the lock screen, sign-in, or a start not done. */
  locked?: boolean;
  /** Locked, and a quick note can still be sealed for the next unlock: the
   *  box opens in note mode. */
  queue?: boolean;
  /** A duress wipe drops a hidden quick-note draft. */
  wipe?: boolean;
  html?: string;
  value?: string;
  start?: number;
  end?: number;
  /** The last input the box sent that this frame has seen. */
  ack?: number;
}
export interface NinjaInput { value: string; start: number; end: number; seq: number }
export interface NinjaKey { key: string; code: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; start: number; end: number; up?: boolean }
export interface NinjaPointer { kind: 'click' | 'move'; path: number[]; x: number; y: number; altKey: boolean; shiftKey: boolean }
/** A note from the box's note mode, and the answer: never a note back. */
export interface NinjaNote extends QuickNoteInput { seq: number }
export interface NinjaNoteResult { seq: number; status: QuickNoteAnswer }

/**
 * Whether a press here moves Ninja: anything that is not a control. One rule
 * for the switcher in the app (QuickSwitcher.tsx) and the box above other apps
 * (NinjaWindow.tsx); neither keeps the place for the next open.
 */
export function isNinjaDragHandle(target: EventTarget | null): boolean {
  return target instanceof Element && !target.closest('input, button, a, [role="option"]');
}

// Both windows have a single-line query. Convert pasted checklist rows
// before the browser discards the line breaks needed by the >> parser.
export function pastedNinjaList(text: string): string | null {
  const lines = text.split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '').trim()).filter(Boolean);
  return lines.length > 1 ? lines.join(', ') : null;
}

/** The keys the box sends. */
const NINJA_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Tab', 'Escape', 'Backspace']);

/** The key that, held, shows the pick keys: Cmd on Apple, Ctrl elsewhere. */
export const NINJA_PICK_MOD = KEY_OS === 'mac' ? 'Meta' : 'Control';

/**
 * Mod+1 to 9 opens the nth row: its index, or -1. The sidebar's section keys
 * wait while Ninja is open, so they work in the desktop app only (a browser
 * keeps them for its tabs). The box sends them and the Mod key too.
 */
export function ninjaPickIndex(e: KeyPress, apple?: boolean, desktop?: boolean): number {
  return APP_KEYS.goToSection.findIndex((b) => matchesKey(e, [b], true, apple, desktop));
}

/** Whether the box sends this key to the app (NINJA_KEYS, the pick keys and their Mod, the key that opens the next space). */
export function isNinjaKey(e: KeyPress): boolean {
  return NINJA_KEYS.has(e.key) || e.key === NINJA_PICK_MOD || ninjaPickIndex(e) >= 0 || matchesKey(e, APP_KEYS.switchSpace, true);
}

interface Host {
  /** Open Ninja in remote mode. */
  open: () => void;
  /** Close it with no action: the box is gone already. */
  close: () => void;
  /** Save a note from the box's note mode at once (the app is unlocked). */
  saveNote: (input: QuickNoteInput) => Promise<QuickNoteAnswer>;
}

let host: Host | null = null;
let dialog: HTMLElement | null = null;
let observer: MutationObserver | null = null;
let ack = 0;
/** Set while an Escape or a click in the box's header runs: a close then is a dismiss. */
let dismissing = false;
/** Set when "Write a note" hands the box over to its note mode: the close that follows keeps the box. */
let handingOff = false;
let queued = false;
/** Set while the box holds a frame of the list: from the first frame sent until the box hides or changes to its note mode. */
let boxDrawn = false;

async function toBox(event: string, payload: unknown): Promise<void> {
  try {
    const generation = wipeGeneration();
    const { invoke } = await import('@tauri-apps/api/core');
    if (generation === wipeGeneration()) await invoke('ninja_message', { event, payload });
  } catch {
    /* No box window: nothing to tell. */
  }
}

/** What the box shows when no Ninja runs here: note mode when a quick note can wait for the unlock. */
async function lockedFrame(): Promise<NinjaFrame> {
  const queue = await import('./quickNoteQueue').then((q) => q.canQueue(), () => false);
  return { locked: true, queue };
}

function field(): HTMLInputElement | null {
  return dialog?.querySelector('input') ?? null;
}

function sendFrame(): void {
  queued = false;
  if (!dialog) return;
  const input = field();
  const frame: NinjaFrame = {
    html: dialog.outerHTML,
    value: input?.value ?? '',
    start: input?.selectionStart ?? 0,
    end: input?.selectionEnd ?? 0,
    ack,
  };
  boxDrawn = true;
  void toBox('pn-ninja-frame', frame);
}

/** One frame per batch of changes: a MutationObserver runs as a microtask, and timers are slow in a hidden window. */
function queueFrame(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(sendFrame);
}

/** NotesView, while it is mounted: the lock screen and sign-in have no Ninja to show. */
export function registerNinjaHost(next: Host): () => void {
  host = next;
  return () => {
    if (host !== next) return;
    host = null;
    // The lock screen takes the place of NotesView in one commit, and React
    // detaches the dialog's ref before it runs this cleanup. So the dialog is
    // no measure of what the box shows: the frame it was last sent is.
    if (dialog || boxDrawn) void lockedFrame().then((frame) => toBox('pn-ninja-frame', frame));
    boxDrawn = false;
  };
}

/** The `remote` ref of QuickSwitcher: its dialog, or null when it closes. */
export function attachRemoteNinja(el: HTMLElement | null): void {
  observer?.disconnect();
  observer = null;
  dialog = el;
  if (!el) return;
  observer = new MutationObserver(queueFrame);
  observer.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  queueFrame();
}

/** NotesView's onClose for a remote Ninja: a row ran, or the person dismissed it. */
export function remoteNinjaClosed(): void {
  if (handingOff) {
    handingOff = false;
    return;
  }
  const reveal = !dismissing;
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('ninja_dismiss', { reveal }))
    .catch(() => {});
}

/**
 * "Write a note" ran in the hidden Ninja: the box changes to its note mode
 * with the text typed, and stays on screen.
 */
export function openBoxNoteMode(title: string): void {
  handingOff = true;
  boxDrawn = false;
  void toBox('pn-ninja-note-mode', { title });
}

/** A note from the box: saved at once while unlocked, sealed and kept while locked. */
async function saveFromBox(input: unknown): Promise<NinjaNoteResult | null> {
  const n = input as Partial<NinjaNote> | null;
  if (!n || typeof n.seq !== 'number' || !Number.isSafeInteger(n.seq) || n.seq < 0 || typeof n.title !== 'string' || typeof n.markdown !== 'string') return null;
  const note = { title: n.title, markdown: n.markdown };
  try {
    const status = host ? await host.saveNote(note) : await import('./quickNoteQueue').then((q) => q.queueQuickNote(note));
    return { seq: n.seq, status };
  } catch (err) {
    console.warn('[ninja] quick note failed:', err instanceof Error ? err.message : 'unknown');
    return { seq: n.seq, status: 'failed' };
  }
}

const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

function validSelection(start: number, end: number, value: string): boolean {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && end <= value.length;
}

function applyInput(message: NinjaInput): void {
  if (!message || typeof message.value !== 'string') return;
  const { value, start, end, seq } = message;
  if (!validSelection(start, end, value) || !Number.isSafeInteger(seq) || seq < 0) return;
  const input = field();
  if (!input) return;
  ack = seq;
  if (input.value !== value) {
    valueSetter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.setSelectionRange(start, end);
  queueFrame();
}

const NUMPAD_CODES = new Map([
  ['ArrowLeft', 'Numpad4'], ['ArrowRight', 'Numpad6'], ['ArrowUp', 'Numpad8'], ['ArrowDown', 'Numpad2'], ['Enter', 'NumpadEnter'],
]);

function validKey(k: NinjaKey): boolean {
  if (!k || typeof k !== 'object' || 'getModifierState' in k || typeof k.key !== 'string' || typeof k.code !== 'string') return false;
  if (![k.shiftKey, k.altKey, k.ctrlKey, k.metaKey].every((v) => typeof v === 'boolean')) return false;
  if (k.up !== undefined && typeof k.up !== 'boolean') return false;
  if (k.key === NINJA_PICK_MOD) {
    const mod = KEY_OS === 'mac' ? k.metaKey && !k.ctrlKey : k.ctrlKey && !k.metaKey;
    return !k.altKey && !k.shiftKey && (k.up ? !k.metaKey && !k.ctrlKey : mod);
  }
  if (k.up) return false;
  if (ninjaPickIndex(k) >= 0 || matchesKey(k, APP_KEYS.switchSpace, true)) return true;
  if (!NINJA_KEYS.has(k.key) || (k.code && k.code !== k.key && k.code !== NUMPAD_CODES.get(k.key))) return false;
  if (k.key === 'Enter') return (!k.ctrlKey && !k.metaKey) || (!k.shiftKey && !k.altKey && (KEY_OS === 'mac' ? !k.ctrlKey : !k.metaKey));
  return !k.ctrlKey && !k.altKey && !k.metaKey && (!k.shiftKey || k.key === 'Tab');
}

function applyKey(k: NinjaKey): void {
  const input = field();
  if (!input || !validKey(k) || !validSelection(k.start, k.end, input.value)) return;
  input.setSelectionRange(k.start, k.end);
  dismissing = k.key === 'Escape';
  try {
    input.dispatchEvent(new KeyboardEvent(k.up ? 'keyup' : 'keydown', { key: k.key, code: k.code, shiftKey: k.shiftKey, altKey: k.altKey, ctrlKey: k.ctrlKey, metaKey: k.metaKey, bubbles: true, cancelable: true }));
  } finally {
    dismissing = false;
  }
  queueFrame();
}

function applyPointer(p: NinjaPointer): void {
  if (!dialog || !p || (p.kind !== 'click' && p.kind !== 'move')) return;
  if (!Array.isArray(p.path) || !p.path.every((n) => Number.isSafeInteger(n) && n >= 0)) return;
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || typeof p.altKey !== 'boolean' || typeof p.shiftKey !== 'boolean') return;
  const target = nodeAt(dialog, p.path);
  if (!target) return;
  const init = { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, altKey: p.altKey, shiftKey: p.shiftKey };
  if (p.kind === 'move') {
    target.dispatchEvent(new MouseEvent('mouseover', init));
    target.dispatchEvent(new MouseEvent('mousemove', init));
    return;
  }
  // Only the header's close button dismisses without revealing the main window;
  // clicking the Ninja icon opens the learning hub and brings the app forward.
  dismissing = target instanceof Element && !!target.closest('[data-ninja-close]');
  try {
    target.dispatchEvent(new MouseEvent('click', init));
  } finally {
    dismissing = false;
  }
}

let started = false;

/** At start, in the main window of a desktop app. */
export function startNinjaHost(): void {
  if (started) return;
  started = true;
  void import('@tauri-apps/api/event')
    .then(({ listen }) => Promise.all([
      listen('pn-ninja-open', () => {
        if (host) host.open();
        else void lockedFrame().then((frame) => toBox('pn-ninja-frame', frame));
      }),
      // The box hid, and cleared itself as it did (NinjaWindow.tsx).
      listen('pn-ninja-close', () => {
        boxDrawn = false;
        if (dialog) host?.close();
      }),
      // The box asks when it loads or shows: an open before it loaded went nowhere.
      listen('pn-ninja-sync', () => {
        if (dialog) queueFrame();
        else if (!host) void lockedFrame().then((frame) => toBox('pn-ninja-frame', frame));
      }),
      listen('pn-ninja-note', (e) => {
        void saveFromBox(e.payload).then((result) => (result ? toBox('pn-ninja-note-result', result) : undefined));
      }),
      listen<NinjaInput>('pn-ninja-input', (e) => applyInput(e.payload)),
      listen<NinjaKey>('pn-ninja-key', (e) => applyKey(e.payload)),
      listen<NinjaPointer>('pn-ninja-pointer', (e) => applyPointer(e.payload)),
    ]))
    .catch(() => {});
}
