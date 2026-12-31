import { TOUCH_ACTIVE_PILL, TOUCH_STRIP } from './touchTarget';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ChainedCommands, Editor as TipTapEditor } from '@tiptap/react';
import type {} from '@tiptap/extension-heading';
import type {} from '@tiptap/extension-text-style';
import { HoverLabel } from './HoverLabel';
import { PaintRoller } from './icons';
import { formatPainterMode, triggerFormatPainter } from './editor/formatPainter';
import { keyText } from './shortcutMatch';
import { fontSizeToCss, stepFontSize } from './editorColors';
import { shouldFocusEditorOnAction, suppressSoftKeyboard } from './softKeyboard';
import { createPortal } from 'react-dom';
import { swallowNextTouchClick, usePopoverPosition, type PopoverPos } from './usePopoverPosition';
import { useEscapeToClose } from './useEscapeToClose';
import { WORD_CHAR } from './textMatch';

// The editor toolbar's building blocks: its button system, the colour strip,
// the heading toggle and the popover hook. Toolbar (EditorToolbar.tsx)
// composes them.

/**
 * Compare two CSS colors as the swatch grid needs to: the DOM re-spells the
 * value we wrote into the mark (whitespace, case), so a raw === would show no
 * swatch selected on a note reopened from storage.
 */
export function normalizeCssColor(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, '').toLowerCase();
}

/**
 * The color strip of a split color button, positioned so the glyph stays
 * centered. `underline` lies over the bar of the `TextAUnderline` glyph (18px
 * in the 32px box), transparent with no color; `below` sits under a glyph
 * without a bar. `pn-hl-default` marks the highlight default, which CSS themes.
 */
export function ColorBar({ color, place, className = '' }: { color?: string | null; place: 'underline' | 'below'; className?: string }) {
  const at = place === 'underline' ? 'start-[9px] top-[20.5px] w-3.5' : 'start-2 bottom-[3px] w-4';
  return (
    <span
      aria-hidden="true"
      className={`absolute ${at} h-[3px] rounded-full pointer-events-none ${className}`}
      style={color ? { background: color } : undefined}
    />
  );
}

/**
 * Make the keyboard commit the word it is still composing. Gboard keeps the
 * last word open until the next space; a command that redraws that block (a
 * heading) removes the composition's node and the commit types the word
 * twice. A blur and refocus ends the composition while the node is there.
 */
export function endComposition(editor: TipTapEditor): void {
  const { view } = editor;
  if (!view.composing) return;
  view.dom.blur();
  view.focus();
}

/** A deferred toolbar action belongs to the document and selection that opened it. */
export function captureSelection(editor: TipTapEditor) {
  const { doc, selection } = editor.state;
  return () => !editor.isDestroyed && editor.isEditable && editor.state.doc === doc && editor.state.selection.eq(selection);
}

/**
 * Start a toolbar command chain that focuses the editor on desktop and while
 * the soft keyboard is already up, but leaves focus untouched when the soft
 * keyboard is closed so formatting buttons never raise it on iOS or Android.
 */
export function toolbarChain(editor: TipTapEditor): ChainedCommands {
  const chain = editor.chain();
  return shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain;
}

/**
 * Run a colour or highlight command the way a word processor does: a bare
 * caret inside a word colours that word and the caret stays where it was.
 * A caret between words, or at either edge of one, keeps the stored mark,
 * so the next typed text takes the colour.
 */
export function runOnCaretWord(
  editor: TipTapEditor,
  apply: (chain: ChainedCommands) => ChainedCommands,
  focus?: boolean,
): void {
  const { selection } = editor.state;
  const shouldFocus = focus ?? shouldFocusEditorOnAction(editor.view?.dom);
  let chain = shouldFocus ? editor.chain().focus() : editor.chain();
  if (!selection.empty) {
    apply(chain).run();
    return;
  }
  const { $from } = selection;
  const block = $from.parent;
  // One character per position: every inline leaf stands in as one char.
  const text = block.textBetween(0, block.content.size, undefined, '￼');
  const at = $from.parentOffset;
  if (!WORD_CHAR.test(text[at - 1] ?? '') || !WORD_CHAR.test(text[at] ?? '')) {
    apply(chain).run();
    return;
  }
  let start = at;
  while (start > 0 && WORD_CHAR.test(text[start - 1]!)) start--;
  let end = at;
  while (end < text.length && WORD_CHAR.test(text[end]!)) end++;
  const base = $from.start();
  chain = chain.setTextSelection({ from: base + start, to: base + end });
  apply(chain).setTextSelection(selection.from).run();
}

/** Apply a numeric font size (or unset it for the body default) to the selection or caret word. */
export function applyFontSize(editor: TipTapEditor, size: number, focus?: boolean): void {
  const css = fontSizeToCss(size);
  runOnCaretWord(editor, (chain) => (css ? chain.setFontSize(css) : chain.unsetFontSize()), focus);
}

/** Step the selection or caret word one rung up (+1) or down (-1) on the font-size ladder. */
export function stepEditorFontSize(editor: TipTapEditor, direction: 1 | -1, focus?: boolean): number {
  const current = (editor.getAttributes('textStyle').fontSize as string | undefined) || undefined;
  const next = stepFontSize(current, direction);
  applyFontSize(editor, next, focus);
  return next;
}

// ------------------------------------------------------------------
// Smart heading toggle - splits hard breaks into separate paragraphs
// before applying heading so only the cursor's line is affected, not the
// whole block (hard breaks come from paste, Shift+Enter or imports).
// ------------------------------------------------------------------

export function smartToggleHeading(editor: TipTapEditor, level: 1 | 2 | 3 | 4 | 5 | 6) {
  endComposition(editor);
  const { state } = editor;
  const { $from } = state.selection;
  const parent = $from.parent;

  // Collect hard-break offsets within the parent block
  const hbOffsets: number[] = [];
  parent.forEach((node, offset) => {
    if (node.type.name === 'hardBreak') hbOffsets.push(offset);
  });

  if (hbOffsets.length === 0) {
    // No hard breaks - standard toggle on the current block
    toolbarChain(editor).toggleHeading({ level }).run();
    return;
  }

  // Split hard breaks into separate paragraphs (end-to-start for stable positions)
  const blockContentStart = $from.start(); // position right after opening tag
  const tr = state.tr;
  for (let i = hbOffsets.length - 1; i >= 0; i--) {
    const mapped = tr.mapping.map(blockContentStart + hbOffsets[i]!);
    tr.delete(mapped, mapped + 1); // remove the hardBreak node
    tr.split(mapped);              // split into two blocks
  }
  editor.view.dispatch(tr);

  // Now the cursor is in one of the resulting paragraphs - toggle heading
  toolbarChain(editor).toggleHeading({ level }).run();
}

// ------------------------------------------------------------------
// Toolbar button & divider - module-level so React identity is stable
// across Toolbar re-renders (prevents CSS :hover flicker on keystrokes).
// ------------------------------------------------------------------

// Chip buttons: accent tint (not a solid fill) when on, so many active marks
// stay quiet. BASE carries LAYOUT ONLY; REST and ACTIVE each own their colors
// and are mutually exclusive. Do not move a color back into BASE: the two would
// collide at equal specificity and Tailwind's utility order, not this file,
// would pick the winner (the wash shows but the icon stays grey).
/** A button inside a toolbar popover (the align picker): its 32px, on any screen. */
export const TB_BTN_PLAIN =
  'flex items-center justify-center w-8 h-8 rounded-md active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed outline-none shrink-0';
/** A button of the bar itself: finger-size on a touch screen (section 219). */
export const TB_BTN_BASE = `${TB_BTN_PLAIN} ${TOUCH_STRIP}`;
export const TB_BTN_REST =
  'text-pn-soft [@media(hover:hover)]:hover:bg-pn/10';
export const TB_BTN_ACTIVE = 'bg-accent/15 text-accent-strong [@media(hover:hover)]:hover:bg-accent/25';
/** Active state for a 44px `TB_BTN_BASE` button: keeps the 44px tap box while
 *  painting a sleek 32px pill inside on touch instead of a 44px brick. */
export const TB_BTN_STRIP_ACTIVE = `${TB_BTN_ACTIVE} ${TOUCH_ACTIVE_PILL}`;
// The two halves of a color button. The wide half keeps the standard 32px box
// and glyph; only the outer corners round, and they are logical so the caret
// stays trailing under RTL. The caret is 20px under a mouse and 24px under a
// finger (measured on a Pixel 10): a 32px caret leaves a hole in the row, and
// at 24px the hairline does the grouping that
// spacing alone cannot.
export const TB_SPLIT_MAIN =
  'relative flex items-center justify-center w-8 h-8 rounded-s-md active:scale-95 transition outline-none shrink-0';
export const TB_SPLIT_CARET =
  "relative flex items-center justify-center w-5 [@media(hover:none)]:w-6 h-8 rounded-e-md active:scale-95 transition outline-none shrink-0 " +
  "before:content-[''] before:absolute before:start-0 before:top-2 before:bottom-2 before:w-px before:bg-divider";
// Matches HEADER_ICON in notesView/NoteEditorPane.tsx: the two header rows
// and this toolbar are one instrument, so they share a box and a glyph size.
// Weight comes from the IconDefaults provider.
export const TB_ICON = 18;
// The caret of a split button. Only a split button carries one: a button whose
// one press opens a list (heading, alignment, font, callout) shows no caret.
export const TB_CARET = 11;

/**
 * Which side of the bar its hover labels open on: below the bar at the top of
 * the note, above it when the person put the bar at the bottom, where a label
 * below would fall out of the view.
 */
export const TipSideContext = createContext<'below' | 'above'>('below');

/**
 * Getter for the active editable DOM node (`editor.view.dom` or Markdown
 * `<textarea>`) so every `ToolbarBtn` can arm `suppressSoftKeyboard` on a
 * touch/pen tap while the keyboard is closed.
 */
export const ToolbarSoftKeyboardContext = createContext<(() => HTMLElement | null | undefined) | null>(null);

export function ToolbarBtn({
  onClick,
  active,
  label,
  keys,
  tabIndex,
  btnRef,
  disabled,
  hideTip,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  /** Dimmed and inert, but it keeps its tip: `aria-disabled`, not `disabled`. */
  disabled?: boolean;
  /** Suppress the hover tooltip (e.g. while an anchored popover is open). */
  hideTip?: boolean;
  label: string;
  /** The shortcut of the same action, for the tip. */
  keys?: string;
  tabIndex?: number;
  /** Set on buttons a popover anchors to, so it can measure the real box. */
  btnRef?: RefObject<HTMLButtonElement | null>;
  children: React.ReactNode;
}) {
  const side = useContext(TipSideContext);
  const getEditable = useContext(ToolbarSoftKeyboardContext);
  return (
    <HoverLabel label={label} keys={keys} position={side} disabled={hideTip}>
      <button
        ref={btnRef}
        type="button"
        tabIndex={tabIndex}
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse') suppressSoftKeyboard(getEditable?.());
        }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={disabled ? undefined : onClick}
        aria-label={label}
        aria-disabled={disabled || undefined}
        // A dimmed button has no hover wash: nothing happens on a press.
        className={`${TB_BTN_BASE} ${disabled ? 'text-pn-soft opacity-40 cursor-not-allowed' : active ? TB_BTN_STRIP_ACTIVE : TB_BTN_REST} shrink-0`}
      >
        {children}
      </button>
    </HoverLabel>
  );
}


export function FormatPainterBtn({
  editor,
  label,
  lockedLabel,
  tabIndex,
}: {
  editor: TipTapEditor;
  label: string;
  lockedLabel: string;
  tabIndex?: number;
}) {
  const side = useContext(TipSideContext);
  const mode = formatPainterMode(editor.state);
  const locked = mode === 'locked';
  const text = locked ? lockedLabel : label;
  return (
    <HoverLabel label={text} keys={keyText('formatPainter')} position={side}>
      <button
        type="button"
        tabIndex={tabIndex}
        data-pn-format-painter-btn=""
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse') suppressSoftKeyboard(editor.view.dom);
        }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          endComposition(editor);
          triggerFormatPainter(editor, { lock: e.detail >= 2 });
        }}
        aria-label={text}
        aria-pressed={mode !== 'off'}
        className={`${TB_BTN_BASE} ${mode !== 'off' ? TB_BTN_STRIP_ACTIVE : TB_BTN_REST}${locked ? ' ring-1 ring-inset ring-accent/50' : ''} shrink-0`}
      >
        <PaintRoller size={TB_ICON} weight={locked ? 'fill' : undefined} />
      </button>
    </HoverLabel>
  );
}

/**
 * One of the toolbar's portaled popovers: its open flag, anchor, panel, and
 * the two ways it closes. A pointerdown outside both the wrapper and the panel
 * closes it (the panel is portaled to document.body, so the wrapper alone
 * cannot tell), and so does Escape, through the shared overlay stack.
 */
export function useToolbarPopover(anchor: 'wrap' | 'button', options?: { preferAbove?: boolean; shrink?: boolean }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const anchorRef: RefObject<HTMLElement | null> = anchor === 'wrap' ? wrapRef : btnRef;
  const pos = usePopoverPosition(open, anchorRef, popoverRef, options);
  useEffect(() => {
    if (!open) return;
    function handler(e: PointerEvent) {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      // The panel unmounts on pointerdown, before the browser can commit a field on blur.
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && popoverRef.current?.contains(field)) field.blur();
      if (wrapRef.current?.contains(target)) return;
      if (e.pointerType !== 'mouse') swallowNextTouchClick();
      setOpen(false);
    }
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [open]);
  useEscapeToClose(() => setOpen(false), open);
  return { open, setOpen, wrapRef, btnRef, popoverRef, pos };
}

export function ToolbarPanel({ popoverRef, pos, className, children, ...aria }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  className: string;
  children: ReactNode;
  role?: string;
  'aria-label'?: string;
}) {
  return createPortal(
    <div
      ref={popoverRef}
      {...aria}
      className={`fixed z-50 ${className}`}
      style={{
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        ...(pos?.maxHeight !== undefined ? { maxHeight: pos.maxHeight } : {}),
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
