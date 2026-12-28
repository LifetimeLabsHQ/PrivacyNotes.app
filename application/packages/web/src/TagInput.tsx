import {
  createPortal,
  flushSync,
} from 'react-dom';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeTag, sortTags, TAG_COMMA, TAG_MAX_LENGTH, TAG_SEPARATOR_RUN } from './notesRepo';
import { textMatcher } from './textMatch';
import { isImeComposing } from './imeComposing';
import { useIsMobile } from './useIsMobile';
import { NO_TEXT_ASSIST } from './formFields';
import { TagMark } from './looks/LookGlyph';
import { TagSuggestionMenu } from './TagSuggestionMenu';

type Props = {
  tags: string[];
  onChange: (tags: string[]) => void;
  /** All existing tags with note counts, for auto-suggest. */
  allTags?: [string, number][];
  /**
   * Called when the user presses Tab (forward) from the tag input, after any
   * draft is committed. Parent uses this to move focus into the editor body
   * so title → tags → body flows naturally. It returns whether it moved
   * focus: when it did not (no body to focus), the browser's own Tab runs,
   * so the key can never leave the caret stuck in the tag field.
   */
  onTabOut?: () => boolean;
  /**
   * Optional element rendered at the right end of the tag row. Used to host
   * the formatting-toolbar Hide/Show toggle so it sits inline with the tags
   * instead of overlapping the note body.
   */
  trailing?: ReactNode;
  /**
   * Optional element rendered at the left end of the tag row, as the first
   * item INSIDE the horizontal scroll region. Hosts the folder chip (Pro
   * folders), which therefore scrolls away with the tags instead of
   * covering them.
   */
  leading?: ReactNode;
  /** Faint chips after the tags that a tap applies (the tag and folder suggestions of Smart connections). */
  offers?: ReactNode;
  /** A click on a tag's name filters the list by that tag, as the sidebar
   *  does. The remove button beside it keeps its own job. Spec: issue #333. */
  onSelectTag?: (tag: string) => void;
  /** Shows the tags without the remove buttons or the field: a read-only
   *  note keeps its tags as they are (GitHub #706). A click on a name still
   *  filters the list. With nothing to show, the row is not drawn. */
  readOnly?: boolean;
};

export type TagInputHandle = {
  focus: () => void;
};

const MAX_SUGGESTIONS = 5;

/**
 * Filter and rank tag autocomplete candidates for `draft`, excluding tags
 * already on the note. Matches tags whose full name starts with the query
 * (`rank === 3`) first, then tags where a nested `/` segment or word boundary
 * starts with the query (`rank === 2`, e.g. typing "katie" finds
 * `people/katie`), ordered by usage count within each rank.
 */
export function suggestTags(
  allTags: readonly [string, number][] | undefined,
  currentTags: readonly string[],
  draft: string,
  limit = MAX_SUGGESTIONS,
): [string, number][] {
  if (!allTags || draft.length === 0) return [];
  const match = textMatcher(draft.replace(/^#/, ''));
  const currentLower = new Set(currentTags.map((t) => t.toLowerCase()));
  const hits: { entry: [string, number]; rank: 2 | 3 }[] = [];
  for (const entry of allTags) {
    if (currentLower.has(entry[0].toLowerCase())) continue;
    const hit = match(entry[0]);
    if (hit && hit.rank >= 2) hits.push({ entry, rank: hit.rank as 2 | 3 });
  }
  return hits
    .sort((a, b) => (b.rank - a.rank) || (b.entry[1] - a.entry[1]))
    .slice(0, limit)
    .map((h) => h.entry);
}

export const TagInput = forwardRef<TagInputHandle, Props>(function TagInput(
  { tags, onChange, allTags, onTabOut, trailing, leading, offers, onSelectTag, readOnly = false },
  ref
) {
  const { t } = useTranslation('common');
  const [draft, setDraft] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const blurTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMobile = useIsMobile();

  // The chip strip scrolls horizontally instead of wrapping. Keep the
  // input (always the right-most element) in view when a tag is ADDED,
  // so typing several tags in a row never pushes the caret off-screen.
  // The caret is what this follows, not the new chip: the chips sort
  // alphabetically, so a fresh tag lands wherever its name puts it.
  // Only a growing count scrolls: on a phone the trailing toolbar leaves
  // the strip narrow, so scrolling to the end when a note opens hid every
  // tag the note already had, and the folder chip with them. A count
  // comparison rather than a mounted flag, because StrictMode invokes the
  // effect twice on mount and a flag would let the second run scroll.
  const prevTagCount = useRef(tags.length);
  useEffect(() => {
    const grew = tags.length > prevTagCount.current;
    prevTagCount.current = tags.length;
    if (!grew) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollLeft = getComputedStyle(el).direction === 'rtl' ? -el.scrollWidth : el.scrollWidth;
    }
  }, [tags.length]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus(),
    }),
    []
  );

  // The row draws the tags alphabetically, whatever order they were typed
  // in. Every position-based thing below reads THIS array rather than the
  // `tags` prop, so the chip a user sees last is the chip Backspace takes.
  const shown = useMemo(() => sortTags(tags), [tags]);

  // Suggestions whose full name or a nested `/` segment starts with the draft
  // (rank 3 before rank 2, so "sec" suggests "Sécurité" and "katie" finds
  // "people/katie"), excluding tags already on this note.
  const suggestions = useMemo(
    () => suggestTags(allTags, tags, draft),
    [allTags, draft, tags]
  );

  // Whether the "Create" row should appear.
  const normalizedDraft = normalizeTag(draft);
  const normalizedLower = normalizedDraft.toLowerCase();
  const showCreate = normalizedDraft
    && !tags.some((t) => t.toLowerCase() === normalizedLower)
    && !suggestions.some(([t]) => t.toLowerCase() === normalizedLower);

  // Total rows in dropdown (suggestions + optional create).
  const totalRows = suggestions.length + (showCreate ? 1 : 0);
  const hasDropdown = showSuggestions && totalRows > 0;

  // Update dropdown position from the input element's bounding rect.
  const updatePosition = useCallback(() => {
    if (!inputRef.current) return;
    const rect = inputRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const maxW = Math.min(260, vw - 16);
    const rtl = document.documentElement.dir === 'rtl';
    const rawLeft = rtl ? rect.right - maxW : rect.left;
    setDropdownPos({
      top: rect.bottom + 4,
      left: Math.max(8, Math.min(rawLeft, vw - maxW - 8)),
      width: vw < 640 ? vw - 16 : 0,
    });
  }, []);

  // Reposition on scroll/resize while open.
  useEffect(() => {
    if (!hasDropdown) return;
    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [hasDropdown, updatePosition]);

  function openSuggestions() {
    setShowSuggestions(true);
    setHighlightIndex(-1);
    updatePosition();
  }

  function closeSuggestions() {
    setShowSuggestions(false);
    setHighlightIndex(-1);
  }

  /** Case-insensitive check: does this note already have a tag matching `t`? */
  function hasTag(t: string): boolean {
    const lower = t.toLowerCase();
    return tags.some((x) => x.toLowerCase() === lower);
  }

  function selectTag(tag: string) {
    if (hasTag(tag)) return;
    onChange([...tags, tag]);
    setDraft('');
    closeSuggestions();
    inputRef.current?.focus();
  }

  function commit() {
    const t = normalizeTag(draft);
    setDraft('');
    closeSuggestions();
    if (!t) return;
    if (hasTag(t)) return;
    onChange([...tags, t]);
  }

  function handleKey(e: KeyboardEvent<HTMLInputElement>) {
    // Space, comma and Enter commit a tag, and each one is also a key the
    // input method uses to convert a reading.
    if (isImeComposing(e)) return;
    // Arrow nav (desktop only).
    if (!isMobile && hasDropdown) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIndex((i) => (i + 1) % totalRows);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIndex((i) => (i - 1 + totalRows) % totalRows);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSuggestions();
        return;
      }
    }

    if (e.key === 'Enter' || (e.key.length === 1 && TAG_COMMA.test(e.key))) {
      e.preventDefault();
      // If a suggestion is highlighted, select it.
      if (hasDropdown && highlightIndex >= 0) {
        const hit = suggestions[highlightIndex];
        if (hit) {
          selectTag(hit[0]);
        } else {
          // "Create" row
          commit();
        }
      } else {
        commit();
      }
    } else if (e.key === ' ') {
      // Only treat space as a tag-commit if there's actually draft text.
      // Empty space shouldn't do anything (was eating shift-space etc).
      if (draft.trim() !== '') {
        e.preventDefault();
        commit();
      }
    } else if (e.key === 'Tab' && !e.shiftKey) {
      // Tab → body of the note. Commit any pending draft first so a
      // half-typed tag doesn't get lost.
      commit();
      if (onTabOut?.()) e.preventDefault();
    } else if (e.key === 'Backspace' && draft === '') {
      const last = shown[shown.length - 1];
      if (!last) return;
      e.preventDefault();
      remove(last);
    }
  }

  function remove(tag: string) {
    onChange(tags.filter((t) => t !== tag));
  }

  function handleInputChange(value: string) {
    // Mobile keyboards often insert comma/space directly without firing
    // keyDown, so detect delimiters in the incoming value and commit.
    // Also handles paste of "tag1, tag2, tag3".
    if (TAG_COMMA.test(value) || value.includes('#')) {
      const parts = value.split(TAG_SEPARATOR_RUN).map((s) => normalizeTag(s)).filter(Boolean);
      const existing = new Set(tags.map((t) => t.toLowerCase()));
      const toAdd: string[] = [];
      for (const p of parts) {
        if (!existing.has(p.toLowerCase())) {
          toAdd.push(p);
          existing.add(p.toLowerCase());
        }
      }
      if (toAdd.length > 0) onChange([...tags, ...toAdd]);
      flushSync(() => setDraft(''));
      closeSuggestions();
      return;
    }

    // Space commits the current draft on mobile too (desktop handles via
    // keyDown, but mobile keyboards skip it).
    if (isMobile && value.endsWith(' ') && value.trim() !== '') {
      const t = normalizeTag(value);
      flushSync(() => setDraft(''));
      closeSuggestions();
      if (t && !hasTag(t)) {
        onChange([...tags, t]);
      }
      return;
    }

    flushSync(() => setDraft(value));
    if (value.length > 0) {
      openSuggestions();
    } else {
      closeSuggestions();
    }
  }

  function handleFocus() {
    if (blurTimeoutRef.current) {
      clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = null;
    }
    if (draft.length > 0) openSuggestions();
  }

  // A chip can change the tags before the blur timer fires.
  const commitRef = useRef(commit);
  useLayoutEffect(() => { commitRef.current = commit; });

  function handleBlur() {
    // Delay so click on dropdown suggestion fires before we close.
    const delay = isMobile ? 200 : 150;
    blurTimeoutRef.current = setTimeout(() => {
      commitRef.current();
    }, delay);
  }

  // Clean up timeout on unmount.
  useEffect(() => {
    return () => {
      if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    };
  }, []);

  // Render the dropdown via portal using the shared TagSuggestionMenu.
  const dropdown = hasDropdown && dropdownPos
    ? createPortal(
        <TagSuggestionMenu
          suggestions={suggestions}
          query={normalizedDraft || draft}
          showCreate={Boolean(showCreate)}
          highlightIndex={highlightIndex}
          onSelect={selectTag}
          onCreate={commit}
          isMobile={isMobile}
          className="fixed"
          style={{
            top: dropdownPos.top,
            left: dropdownPos.width ? 8 : dropdownPos.left,
            width: dropdownPos.width || undefined,
            maxWidth: dropdownPos.width ? 'none' : 'calc(100vw - 16px)',
            zIndex: 50,
          }}
        />,
        document.body
      )
    : null;

  if (readOnly && shown.length === 0 && !leading && !trailing) return null;

  return (
    <div
      className="pn-tag-row flex items-center gap-1.5 px-4 sm:px-6 py-2 [@media(hover:none)]:py-0 border-b border-divider shrink-0 min-w-0 select-none"
    >
      {/* Single-line chip strip - scrolls horizontally, never wraps. The
          folder chip scrolls WITH the tags rather than staying pinned at
          the left: pinned, it sat over the scroller's left edge, so a tag
          scrolled underneath it and read as cut in half - worst on a phone,
          where the chip and the trailing toolbar leave the strip about
          110px wide. One strip, one scroll position. */}
      <div
        ref={scrollRef}
        className="flex-1 min-w-0 flex flex-nowrap items-center gap-1.5 overflow-x-auto pn-scrollbar-none [@media(hover:none)]:min-h-11"
      >
        {leading}
        {/* Hairline between the folder chip and the tags. The folder is the
            one place a note LIVES and the tags are however many labels it
            carries, so the row reads as two zones rather than one strip of
            chips. Only drawn when a leading slot exists. */}
        {leading && <span aria-hidden="true" className="shrink-0 w-px h-4 bg-divider" />}
        {shown.map((tag) => (
          <span
            key={tag}
            /* Accent tint, never raw neutrals: a neutral-200 chip is a COOL
               grey, so on the warm-cream and slate themes it sank into the
               row and the tags read as disabled chrome. The accent token
               follows every theme. Round pills here and a square-cornered
               folder chip in the leading slot are the same split as list vs
               container: many labels vs one location. */
            data-tag-chip={tag}
            className="group inline-flex shrink-0 items-center gap-1 text-small px-2.5 py-0.5 [@media(hover:none)]:min-h-[30px] rounded-full bg-accent/10 text-accent-strong hover:bg-accent/20 transition whitespace-nowrap"
          >
            <span
              onClick={onSelectTag ? () => onSelectTag(tag) : undefined}
              className={`relative inline-flex items-center${onSelectTag ? " cursor-pointer [@media(hover:none)]:after:content-[''] [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-y-[7px] [@media(hover:none)]:after:inset-x-0" : ''}`}
            >
              <TagMark tag={tag} size={14} />
              <span dir="auto">{tag}</span>
            </span>
            {!readOnly && <button
              type="button"
              onClick={() => remove(tag)}
              className="relative inline-flex items-center justify-center text-accent/60 hover:text-danger transition text-meta leading-none [@media(hover:none)]:min-w-6 [@media(hover:none)]:min-h-6 [@media(hover:none)]:-my-1 [@media(hover:none)]:-me-1 [@media(hover:none)]:after:content-[''] [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-y-[7px] [@media(hover:none)]:after:inset-x-0"
              aria-label={t('tagInput.removeTag', { tag })}
              tabIndex={-1}
            >
              ×
            </button>}
          </span>
        ))}
        {!readOnly && offers}
        {!readOnly && <input
          dir="auto"
          ref={inputRef}
          tabIndex={isMobile ? -1 : undefined}
          value={draft}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKey}
          onFocus={handleFocus}
          onBlur={handleBlur}
          maxLength={TAG_MAX_LENGTH + 5}
          aria-label={t('tagInput.placeholder')}
          placeholder={
            tags.length === 0 ? t('tagInput.placeholder') : ''
          }
          enterKeyHint="done"
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className="flex-1 min-w-[80px] shrink-0 bg-transparent text-small focus:outline-none placeholder:text-pn-muted py-0.5"
        />}
      </div>
      {trailing}
      {dropdown}
    </div>
  );
});
