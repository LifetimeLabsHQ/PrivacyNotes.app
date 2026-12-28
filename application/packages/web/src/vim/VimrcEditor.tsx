import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { FieldLabel, SETTINGS_HELP } from '../ui';
import type { VimSettings } from './loadVimChunk';

/** How long typing in the vimrc box pauses before the text is checked: the
 *  check reads the whole text (about 220 ms on 64 KB of bad lines), so it
 *  never runs on a keystroke. */
const VIMRC_PAUSE_MS = 300;

/** The vimrc's cap in UTF-8 bytes, the same as `VIMRC_MAX_BYTES` in
 *  vimPrefs.ts, which this lazy module must not import (see `VimSettings`). */
const VIMRC_MAX_BYTES = 65536;

/** Ghost example shown when the box is empty so newcomers see valid vimrc
 *  syntax at a glance without altering Vim 9.2 defaults. */
const VIMRC_PLACEHOLDER = [
  'let mapleader = " "',
  'set number relativenumber',
  'set ignorecase smartcase',
  'inoremap jk <Esc>',
  'nnoremap <leader>w :w<CR>',
].join('\n');
const PLACEHOLDER_LINES = VIMRC_PLACEHOLDER.split('\n').length;

/** Text over the cap is never saved: storing it would cut it at the cap and
 *  apply the part kept. The check lists the reader's one error for it. */
function underCap(text: string): boolean {
  return new TextEncoder().encode(text).length <= VIMRC_MAX_BYTES;
}

/** Saves the box's unsaved typing, if any and under the cap. */
function saveTyped(vim: VimSettings, unsaved: { current: string | null }): void {
  if (unsaved.current === null || !underCap(unsaved.current)) return;
  const next = unsaved.current;
  unsaved.current = null;
  vim.setVimrc(next);
}

/** A line wider than the vimrc box brings a sideways scrollbar inside it,
 *  over the bottom row's room: the numbers stop where its text area stops.
 *  The box has no border, so the gap between its two heights is the bar. */
function fitGutter(box: HTMLTextAreaElement | null, gutter: HTMLDivElement | null): void {
  if (box && gutter) gutter.style.bottom = `calc(0.5rem + ${box.offsetHeight - box.clientHeight}px)`;
}

/**
 * Shared vimrc editor for Settings > Hotkeys > Vim: validates after a pause
 * via the lazy vim chunk and saves on blur, close, or pagehide. Text over
 * 64 KB stays unsaved.
 */
export function VimrcBox({
  vim,
  locked = false,
  onLockedInteract,
}: {
  vim: VimSettings;
  /** Preview-only for free accounts: shows the full editor while opening upgrade on interaction. */
  locked?: boolean;
  onLockedInteract?: () => void;
}) {
  const { t } = useTranslation();
  const stored = useSyncExternalStore(vim.subscribe, vim.vimrc);
  const [text, setText] = useState(locked ? '' : stored);
  const [problems, setProblems] = useState<{ line: number; message: string; error?: boolean }[]>([]);
  const unsaved = useRef<string | null>(null);
  const numbers = useRef<HTMLDivElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const empty = text.length === 0;
  const lines = empty ? PLACEHOLDER_LINES : text.split('\n').length;
  const digits = String(lines).length;
  const id = useId();
  useEffect(() => {
    if (locked) {
      setText('');
      return;
    }
    if (unsaved.current === null) setText(stored);
  }, [locked, stored]);
  useLayoutEffect(() => fitGutter(field.current, gutter.current), [text]);
  useEffect(() => {
    const box = field.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => fitGutter(box, gutter.current));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (locked) return;
    let live = true;
    const timer = setTimeout(() => {
      void vim.load().then((m) => {
        if (!live || !m) return;
        const { errors, noEffect, keys } = m.checkVimrc(text);
        const found = [
          ...errors.map((e) => ({ ...e, error: true })),
          ...noEffect.map((n) => ({ line: n.line, message: t('vim:set.noEffect', { input: n.option }) })),
          ...keys.map((k) => ({ line: k.line, message: t('vim:map.noKey', { input: k.key }) })),
        ];
        setProblems(found.sort((a, b) => a.line - b.line));
      });
    }, VIMRC_PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [locked, text, t, vim]);
  useEffect(() => {
    if (locked) return;
    const save = () => saveTyped(vim, unsaved);
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [locked, vim]);
  const useExample = () => {
    if (locked) {
      onLockedInteract?.();
      return;
    }
    unsaved.current = null;
    setText(VIMRC_PLACEHOLDER);
    vim.setVimrc(VIMRC_PLACEHOLDER);
    field.current?.focus();
  };
  const exampleAction = empty ? (
    <button
      type="button"
      onClick={useExample}
      className="text-small text-accent hover:underline"
    >
      {t('editor:vim.settings.useExample')}
    </button>
  ) : undefined;
  return (
    <div className="space-y-2">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <FieldLabel htmlFor={id}>{t('editor:vim.settings.vimrc')}</FieldLabel>
          {exampleAction}
        </div>
        {/* Numbers overlay start padding on the field's background so sideways
            scroll slides under them; wrapper padding clips text and numbers to
            whole rows. */}
        <div
          dir="ltr"
          className={`relative rounded-md border border-divider bg-surface-1 py-2 focus-within:ring-1 focus-within:ring-accent${locked ? ' opacity-75' : ''}`}
          onClick={locked ? () => onLockedInteract?.() : undefined}
        >
          <div
            ref={gutter}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-2 start-0 overflow-hidden bg-surface-1 px-3 font-mono text-body text-pn-muted${empty ? ' opacity-50' : ''}`}
            style={{ width: `calc(${digits}ch + 1.5rem)` }}
          >
            <div ref={numbers} className="whitespace-pre text-end">
              {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
            </div>
          </div>
          <textarea
            ref={field}
            id={id}
            aria-describedby={`${id}-problems ${id}-help`}
            value={text}
            readOnly={locked}
            placeholder={VIMRC_PLACEHOLDER}
            onChange={(e) => {
              if (locked) return;
              unsaved.current = e.target.value;
              setText(e.target.value);
            }}
            onScroll={(e) => {
              if (numbers.current) numbers.current.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
            }}
            onBlur={() => { if (!locked) saveTyped(vim, unsaved); }}
            rows={8}
            wrap="off"
            spellCheck={false}
            className={`block w-full bg-transparent pe-3 font-mono text-body placeholder:text-pn-muted/55 focus:outline-none${locked ? ' cursor-pointer' : ''}`}
            style={{ paddingInlineStart: `calc(${digits}ch + 1.5rem)` }}
          />
        </div>
      </div>
      <ul id={`${id}-problems`} aria-live="polite" className={`${SETTINGS_HELP} space-y-0.5`}>
        {problems.map((p, i) => (
          <li key={i} className={p.error ? 'text-danger' : undefined}>
            {p.line ? t('editor:vim.settings.line', { line: p.line, message: p.message }) : p.message}
          </li>
        ))}
      </ul>
      <p id={`${id}-help`} className={SETTINGS_HELP}>{t('editor:vim.settings.more')}</p>
    </div>
  );
}
