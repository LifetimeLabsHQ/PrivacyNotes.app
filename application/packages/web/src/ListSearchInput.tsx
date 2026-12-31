import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MagnifyingGlass, Terminal, X } from './icons';
import { HoverLabel } from './HoverLabel';
import { keyText } from './shortcutMatch';
import { isImeComposing } from './imeComposing';
import { hasOpenOverlay } from './useEscapeToClose';
import { COMMAND_PREFIX, CommandPaletteContext } from './commandPalette';
import { NO_TEXT_ASSIST } from './formFields';

/**
 * The search input shared by the three pillar lists. It echoes keystrokes from
 * local state and hands the value to the parent after a short pause: binding
 * it to view-level state re-rendered the whole list tree per key (~270 ms at a
 * few thousand notes). Clearing prevents the default mousedown (no forced keyboard).
 */

const SEARCH_EMIT_DEBOUNCE_MS = 150;
const CMD_MIN_WIDTH = 185;

/**
 * Search field placeholder key (under `notes:search.*`) for every view that
 * renders through `NotesList`. Home (`dashboard`) and All (`home`) search
 * across all item types, so neither should say "Search notes…". GitHub #1157.
 */
export function notesListSearchPlaceholderKey(view: string):
  | 'search.placeholderAll'
  | 'search.placeholderPinned'
  | 'search.placeholderJournal'
  | 'search.placeholderArchive'
  | 'search.placeholderTrash'
  | 'search.placeholderVault'
  | 'search.placeholderEvents'
  | 'search.placeholderDrawings'
  | 'search.placeholderNotes' {
  switch (view) {
    case 'dashboard':
    case 'home':
      return 'search.placeholderAll';
    case 'starred':
      return 'search.placeholderPinned';
    case 'journal':
      return 'search.placeholderJournal';
    case 'archive':
      return 'search.placeholderArchive';
    case 'trash':
      return 'search.placeholderTrash';
    case 'vault':
      return 'search.placeholderVault';
    case 'calendar':
      return 'search.placeholderEvents';
    case 'drawings':
      return 'search.placeholderDrawings';
    default:
      return 'search.placeholderNotes';
  }
}

export function ListSearchInput({
  value,
  onChange,
  placeholder,
  inputRef,
  tabIndex,
  onKeyDown,
  ariaLabel,
  compact = false,
  immediate = false,
  autoFocus = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  inputRef?: React.RefObject<HTMLInputElement | null> | undefined;
  tabIndex?: number | undefined;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  ariaLabel?: string;
  /** Tighter height and `text-body` size for popover pickers (e.g. OAuth provider search). */
  compact?: boolean;
  /** Keyboard pickers must update the highlighted result before the next Enter. */
  immediate?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation('common');
  const [draft, setDraft] = useState(value);
  const palette = useContext(CommandPaletteContext);
  const commandsHere = !!palette && !!inputRef && inputRef === palette.searchInputRef;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [showCmdBtn, setShowCmdBtn] = useState(true);
  const lastEmittedRef = useRef(value);
  const debounceRef = useRef<number | null>(null);

  // Adopt external changes (clear button elsewhere, Escape handler,
  // restored state) - but never our own echoes bouncing back.
  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      lastEmittedRef.current = value;
      setDraft(value);
    }
  }, [value]);

  useEffect(
    () => () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    },
    []
  );

  // Hide the inline command trigger when the field is too narrow for both placeholder and button.
  useEffect(() => {
    if (!commandsHere) return;
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth;
      setShowCmdBtn(w === 0 || w >= CMD_MIN_WIDTH);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [commandsHere]);

  const emit = (v: string) => {
    lastEmittedRef.current = v;
    onChange(v);
  };

  const openCommands = () => {
    inputRef?.current?.blur();
    palette!.openCommands();
  };

  const handleChange = (v: string) => {
    if (commandsHere && !draft && v === COMMAND_PREFIX) return openCommands();
    setDraft(v);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (immediate) return emit(v);
    debounceRef.current = window.setTimeout(() => emit(v), SEARCH_EMIT_DEBOUNCE_MS);
  };

  const clear = () => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setDraft('');
    emit('');
  };

  return (
    <div ref={wrapRef} className={`pn-search-wrap relative flex-1 min-w-0 ${compact ? 'min-h-8 max-h-8' : 'min-h-10 max-h-10 [@media(hover:none)]:min-h-11 [@media(hover:none)]:max-h-11'}`}>
      <MagnifyingGlass
        aria-hidden="true"
        className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-pn-muted"
      />
      <input
        dir={draft ? 'auto' : undefined}
        ref={inputRef}
        autoFocus={autoFocus}
        data-search-field=""
        tabIndex={tabIndex}
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onBlur={() => {
          // Commit before a sidebar click so pending typing cannot overwrite a saved search.
          if (!commandsHere || draft === lastEmittedRef.current) return;
          if (debounceRef.current) window.clearTimeout(debounceRef.current);
          emit(draft);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          // In an overlay, Escape clears the text first; the Escape stack lets
          // it through while the field has text (useEscapeToClose.ts). On the
          // page, the app's Escape command clears and leaves the field.
          if (e.key === 'Escape' && draft && hasOpenOverlay() && !e.defaultPrevented && !isImeComposing(e)) {
            e.preventDefault();
            clear();
          }
        }}
        enterKeyHint="search"
        autoComplete="off"
        {...NO_TEXT_ASSIST}
        className={`pn-search-well w-full ${compact ? 'pn-search-compact h-8 text-body' : 'h-10 [@media(hover:none)]:h-11 text-row'} rounded-md bg-surface-2 border border-divider ${
          draft ? 'px-10' : commandsHere && showCmdBtn ? 'pn-list-search-input pn-list-search-cmd' : 'pn-list-search-input'
        } focus:outline-none focus:border-accent placeholder:text-pn-muted`}
      />
      {/* The way into command mode without the ">" key. It shows only on an
          empty field when wide enough: once there is text, the clear button takes its place.
          The position sits on a wrapper because HoverLabel's own wrapper is
          `relative`, which would win over an `absolute` passed to it. The
          wrapper centres with inset and flex, never a transform: a transform
          makes a stacking context, and the list rows below then paint over
          the tip. */}
      {!draft && commandsHere && showCmdBtn && (
        <span className="absolute end-1 inset-y-0 flex items-center">
          <HoverLabel label={t('common:palette.label')} keys={keyText('commandMode')} position="below-end" className="flex">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={openCommands}
              aria-label={t('common:palette.label')}
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-pn-muted hover:text-accent hover:bg-pn/5 transition"
            >
              <Terminal aria-hidden="true" />
            </button>
          </HoverLabel>
        </span>
      )}
      {draft && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
          aria-label={t('actions.clearSearch')}
          className="absolute end-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-pn-muted hover:text-pn hover:bg-pn/5 transition"
        >
          <X />
        </button>
      )}
    </div>
  );
}
