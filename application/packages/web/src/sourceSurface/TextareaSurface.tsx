import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isLinuxNative } from '../devices/platform';
import { isImeComposing } from '../imeComposing';
import { APP_KEYS, matchesKey } from '../shortcutMatch';
import { textDirection } from '../textDirection';
import { applySourceEdit } from '../markdownSourceFormat';
import { shouldFocusEditorOnAction, suppressSoftKeyboard } from '../softKeyboard';
import { lineTops } from '../viewSwitchAnchor';
import { diffMiddle } from './diffMiddle';
import { registerSourceSurface } from './registry';
import type { SourceFindHit, SourceRange, SourceSurface } from './types';

type TextareaSurfaceProps = {
  /** Only read on mount: the field is uncontrolled. */
  initialValue: string;
  readOnly: boolean;
  spellcheck: boolean;
  /** Draws each line as its own row, for the line numbers. */
  numbered: boolean;
  /** Every change the reader makes, not an `applyExternal`. */
  onChange: (text: string) => void;
  /** The surface once mounted, and null as it goes (while it still answers),
   *  so a late caller finds nothing rather than a field that is not there. */
  onReady: (s: SourceSurface | null) => void;
};

/**
 * Markdown view text as an uncontrolled plain textarea behind `SourceSurface`.
 * Edits run through `applySourceEdit` so the field's own undo takes them back
 * in one step. Renders the sizing/marks copy and field into the shell grid.
 */
export function TextareaSurface({ initialValue, readOnly, spellcheck, numbered, onChange, onReady }: TextareaSurfaceProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const marksRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const [text, setText] = useState(initialValue);
  const [hits, setHits] = useState<{ matches: SourceFindHit[]; active: number }>({ matches: [], active: -1 });
  const [revealTick, setRevealTick] = useState(0);
  // The first and last line of the selection, whose numbers take the accent.
  const [caret, setCaret] = useState<{ from: number; to: number; known: boolean }>({ from: -1, to: -1, known: false });

  const [{ surface, register, emit }] = useState(() => {
    // The field while this surface is the live one: null once destroyed or
    // unmounted, when every call does nothing and reads a neutral value, so
    // a caller that held it (a `ready.then`) cannot throw.
    let alive = false;
    let last: HTMLTextAreaElement | null = null;
    const live = () => (alive ? ref.current : null);
    // Every change of the text drops the kept measurement, typed (a
    // keystroke, a paste, the browser's own Ctrl+Z) or not. A destroyed
    // surface emits nothing, even while its field is still mounted.
    const emit = (value: string) => {
      if (!alive) return;
      forget();
      setText(value);
      onChangeRef.current(value);
    };

    // The caret reader runs while anyone listens: the shell (split view), or
    // the line numbers here. It keeps this copy's row accent too.
    const listeners = new Set<(lines: SourceRange) => void>();
    const read = () => {
      const el = ref.current;
      if (el && document.activeElement === el) lines(el);
    };
    const lines = (el: HTMLTextAreaElement) => {
      const lineAt = (at: number) => {
        let n = 0;
        for (let i = el.value.indexOf('\n'); i !== -1 && i < at; i = el.value.indexOf('\n', i + 1)) n++;
        return n;
      };
      const from = lineAt(el.selectionStart);
      const to = el.selectionEnd === el.selectionStart ? from : lineAt(el.selectionEnd);
      setCaret((c) => (c.from === from && c.to === to && c.known ? c : { from, to, known: true }));
      listeners.forEach((cb) => cb({ from, to }));
    };
    let unwatch: (() => void) | null = null;
    let unregister = () => {};

    /** The top of each line from the viewport, measured on a copy of the
     *  field. The measurement is kept until the current task ends, so a
     *  caller that reads many lines at once (the split preview's pairs)
     *  builds one copy, not one per line. Any edit drops it at once. */
    let kept: { width: number; lines: string[]; tops: number[]; lineHeight: number } | null = null;
    const forget = () => {
      kept = null;
    };
    const measure = (el: HTMLTextAreaElement) => {
      if (!kept || kept.width !== el.clientWidth) {
        const lines = el.value.split('\n');
        kept = {
          width: el.clientWidth,
          lines,
          tops: lineTops(el, lines),
          lineHeight: parseFloat(getComputedStyle(el).lineHeight) || 0,
        };
        queueMicrotask(forget);
      }
      return { ...kept, top: el.getBoundingClientRect().top };
    };

    /** The field's own undo history, as the tag row's pair drives it
     *  (handleHistory in notesView/useEditorChrome.ts): a touch keyboard
     *  stays down. */
    const history = (action: 'undo' | 'redo') => {
      const el = live();
      if (!el) return false;
      forget();
      suppressSoftKeyboard(el);
      el.focus();
      return document.execCommand(action);
    };

    const surface: SourceSurface = {
      kind: 'textarea',
      get root() {
        return ref.current ?? last!;
      },
      ready: Promise.resolve(),
      getValue: () => live()?.value ?? '',
      /** The field does not hold the caret through a new value, so it is
       *  mapped through the changed middle by hand. */
      applyExternal(text) {
        const el = live();
        if (!el) return;
        // The field keeps LF only, so the caret maths runs on what it will hold.
        const next = text.replace(/\r\n?/g, '\n');
        const change = diffMiddle(el.value, next);
        if (!change) return;
        forget();
        const { selectionStart, selectionEnd } = el;
        // A place inside the replaced middle stays put, within the new text,
        // and steps back off the second half of an emoji, as diffMiddle does.
        const map = (at: number) => {
          const to = at <= change.from
            ? at
            : at >= change.to
              ? at + change.insert.length - (change.to - change.from)
              : Math.min(at, change.from + change.insert.length);
          return to > 0 && next.codePointAt(to - 1)! > 0xffff ? to - 1 : to;
        };
        el.value = next;
        setText(next);
        el.setSelectionRange(map(selectionStart), map(selectionEnd));
        // A new value fires no input event, so the caret line is told here.
        read();
      },
      getSelection: () => {
        const el = live();
        return el ? { from: el.selectionStart, to: el.selectionEnd } : { from: 0, to: 0 };
      },
      // The accent follows at once, focused or not: a new surface seeded
      // with the caret of the one before it shows the same line.
      setSelection(from, to = from) {
        const el = live();
        if (!el) return;
        el.setSelectionRange(from, to);
        lines(el);
      },
      focus: () => live()?.focus(),
      blur: () => live()?.blur(),
      hasFocus: () => {
        const el = live();
        return !!el && document.activeElement === el;
      },
      // A read-only field takes no edit of the reader's: the browser
      // refuses the typed change, and the fallback would write it anyway.
      replaceRange(from, to, insert, select) {
        const el = live();
        if (!el || el.readOnly) return;
        forget();
        const end = from + insert.length;
        const untyped = applySourceEdit(el, { from, to, insert, selFrom: select?.from ?? end, selTo: select?.to ?? end });
        if (untyped !== null) emit(untyped);
      },
      insertText(inserted, cursorOffset) {
        const el = live();
        if (!el || el.readOnly) return;
        if (shouldFocusEditorOnAction(el)) el.focus();
        const { selectionStart: from, selectionEnd: to } = el;
        const at = cursorOffset !== null && cursorOffset !== undefined
          ? Math.min(el.value.length - (to - from) + inserted.length, from + cursorOffset)
          : from + inserted.length;
        surface.replaceRange(from, to, inserted, { from: at, to: at });
      },
      undo: () => history('undo'),
      redo: () => history('redo'),
      onCaretLines(cb) {
        if (!live()) return () => {};
        listeners.add(cb);
        if (!unwatch) {
          const el = ref.current;
          document.addEventListener('selectionchange', read);
          el?.addEventListener('input', read);
          unwatch = () => {
            document.removeEventListener('selectionchange', read);
            el?.removeEventListener('input', read);
            unwatch = null;
          };
        }
        return () => {
          listeners.delete(cb);
          if (listeners.size === 0) unwatch?.();
        };
      },
      lineRect(line) {
        const el = live();
        if (!el) return null;
        const m = measure(el);
        const top = m.tops[line];
        if (top === undefined) return null;
        return { top: m.top + top, bottom: m.top + (m.tops[line + 1] ?? top + m.lineHeight) };
      },
      lineAtY(clientY) {
        const el = live();
        if (!el) return 0;
        const m = measure(el);
        const at = m.tops.findIndex((t, n) => m.top + (m.tops[n + 1] ?? t + m.lineHeight) > clientY);
        return at === -1 ? m.lines.length - 1 : at;
      },
      // No marks before and after keeps the copy from drawing again.
      setFindHits: (matches, active) => {
        if (!live()) return;
        setHits((h) => (
          h.matches.length === 0 && matches.length === 0 && h.active === active ? h : { matches, active }));
      },
      // Every hit is drawn, so the current one is always there to scroll to.
      revealHit: () => {
        if (live()) setRevealTick((n) => n + 1);
      },
      destroy() {
        alive = false;
        unregister();
        unregister = () => {};
        listeners.clear();
        unwatch?.();
      },
    };
    // Mounting again (StrictMode replays the effect) brings it back.
    const register = () => {
      alive = true;
      last = ref.current;
      unregister = registerSourceSurface(surface);
    };
    return { surface, register, emit };
  });

  // Ready before the shell's own effects run, which reach the text through it.
  // The shell hears of the leave while the field still answers, so the next
  // surface can start from its text and caret.
  useLayoutEffect(() => {
    register();
    onReadyRef.current(surface);
    return () => {
      onReadyRef.current(null);
      surface.destroy();
    };
  }, [surface, register]);

  // The line numbers' accent needs the caret reader on.
  useEffect(() => (numbered ? surface.onCaretLines(() => {}) : undefined), [numbered, surface]);

  useEffect(() => {
    if (revealTick > 0) marksRef.current?.querySelector('[data-pn-hit-current]')?.scrollIntoView({ block: 'center' });
  }, [revealTick]);

  const textarea = (
    <textarea
      ref={ref}
      // The root of the Markdown view's text surface. Code outside the view
      // finds the surface through the registry, by pane, never by this name.
      data-pn-source
      dir="auto"
      defaultValue={initialValue}
      readOnly={readOnly}
      // Only the off state is written (design-decisions, "Spell check is
      // the engine's, not ours").
      spellCheck={spellcheck ? undefined : false}
      onChange={(e) => emit(e.target.value)}
      // WebKitGTK records the edit but leaves the history shortcuts unbound.
      onKeyDown={(e) => {
        if (readOnly || e.defaultPrevented || !e.ctrlKey || isImeComposing(e) || !isLinuxNative()) return;
        const action = matchesKey(e, APP_KEYS.undo) ? 'undo' : matchesKey(e, APP_KEYS.redo) ? 'redo' : null;
        if (!action) return;
        e.preventDefault();
        surface[action]();
      }}
      // The copy below gives the height, so the field never needs to scroll.
      // A caret moved into view in the frame before the copy catches up can
      // still scroll a field with overflow hidden; that would slide the text
      // off its marks.
      onScroll={(e) => {
        e.currentTarget.scrollTop = 0;
      }}
      // Tracks the Text size setting like the rich editor does, from the
      // same --pn-text-scale knob. Its own 14px base is kept (monospace
      // runs visually larger than the prose face at the same size).
      style={{ fontSize: 'calc(14px * var(--pn-text-scale))' }}
      className="pn-source-field relative min-w-0 w-full resize-none overflow-hidden border-0 bg-transparent px-0 pt-0 pb-[clamp(6rem,25vh,14rem)] font-mono leading-relaxed text-pn outline-none [grid-area:1/1]"
    />
  );

  // Sizing and marks copy under the transparent textarea in the same grid cell:
  // keeps height stable so typing never loses scroll, paints find highlights
  // directly under their glyphs, and adds a zero-width space for trailing empty
  // lines. With line numbers, each line is its own row for the CSS counter.
  const segments: Array<{ s: string; hit?: boolean; current?: boolean }> = [];
  if (hits.matches.length > 0) {
    let at = 0;
    hits.matches.forEach((m, i) => {
      segments.push({ s: text.slice(at, m.from) });
      segments.push({ s: text.slice(m.from, m.to), hit: true, current: i === hits.active });
      at = m.to;
    });
    segments.push({ s: text.slice(at) });
  } else {
    segments.push({ s: text });
  }
  const drawSegment = (seg: { s: string; hit?: boolean; current?: boolean }, key: string) => (seg.hit ? (
    <mark
      key={key}
      className={seg.current ? 'pn-search-hit pn-search-hit-current' : 'pn-search-hit'}
      {...(seg.current ? { 'data-pn-hit-current': '' } : {})}
    >
      {seg.s}
    </mark>
  ) : seg.s);
  let copy: ReactNode;
  if (numbered) {
    const rows: ReactNode[][] = [[]];
    segments.forEach((seg, n) => {
      seg.s.split('\n').forEach((part, p) => {
        if (p > 0) rows.push([]);
        if (part) rows[rows.length - 1]!.push(drawSegment({ ...seg, s: part }, `${n}.${p}`));
      });
    });
    copy = rows.map((row, i) => (
      <div key={i} {...(i >= caret.from && i <= caret.to ? { 'data-active': '' } : {})}>
        {row}
        {'​'}
      </div>
    ));
  } else {
    copy = segments.map((seg, n) => drawSegment(seg, String(n)));
  }
  const marks = (
    <div
      ref={marksRef}
      dir={textDirection(text) ?? undefined}
      aria-hidden="true"
      inert
      style={{ fontSize: 'calc(14px * var(--pn-text-scale))' }}
      className={`pn-source-marks pointer-events-none min-w-0 whitespace-pre-wrap break-words pb-[clamp(6rem,25vh,14rem)] font-mono leading-relaxed text-transparent [grid-area:1/1]${numbered ? ' pn-source-lines' : ''}`}
    >
      {copy}
      {numbered ? null : '​'}
    </div>
  );

  return (
    <>
      {marks}
      {textarea}
    </>
  );
}
