import { HoverLabel } from './HoverLabel';
import { useEffect, useMemo, useRef, useState } from 'react';
import i18n from './i18n';
import { useCharCountPref, useTaskProgressPref } from './editorPrefs';
import { stripMarkdown, countWords, countChars, countLines, type SelectionCounts } from './wordCountUtils';
import { intlLocale } from './languages';
import { countTasks } from './tasks';

/** The server rejects any note whose encrypted payload exceeds 1 MB
 *  (schema: notes_ciphertext_max_1mb) and the editor drags well before that
 *  (~100k words is ~850 KB stored). Heads-ups anchor to estimated stored size,
 *  not word count, so non-Latin notes warn accurately; ~8.5 stored bytes/word.
 *  Grey ~41%, amber ~62% and from 70% (with "Split note"), red over the limit.
 *  A failed sync is surfaced by the "failed to sync" banner, not here. */
const SYNC_LIMIT_BYTES = 1_048_576;
// From here the line says how much of the 1 MB sync limit the note uses and
// offers "Split note".
const SYNC_FRACTION = 0.7;
const SLOW_FRACTION = 0.62; // amber: ~75k words, editing drags
const INFO_FRACTION = 0.41; // grey: ~50k words, gentle heads-up

/** Debounce interval before re-computing word count. Keeps the
 *  expensive stripMarkdown regex off the hot path while typing. */
const WORD_COUNT_DEBOUNCE_MS = 600;

/** A single table past this many rows makes the editor sluggish: ProseMirror
 *  renders every cell and does not virtualize, so a ~560-row table is already
 *  ~5,800 live DOM nodes and a ~150 ms paste-parse. Past this we surface a
 *  heads-up suggesting the note be split, the editor-perf sibling of the
 *  sync-size warnings above. */
const BIG_TABLE_ROWS = 200;

export function WordCount({
  body,
  sizeOf,
  onSplit,
  onOverLimit,
  selection,
}: {
  body: string;
  /** The exact stored size of the note with this body (storedNoteBytes);
   *  without it the size is estimated from the body alone. */
  sizeOf?: (body: string) => number;
  /** Offered beside the sync-limit line; left out where a split cannot run. */
  onSplit?: () => void;
  /** Called when the measure finds the note over the sync limit. */
  onOverLimit?: () => void;
  /** Counts for the currently selected text range, or null when nothing is selected. */
  selection?: SelectionCounts | null;
}) {
  const showChars = useCharCountPref();
  const showTaskProgress = useTaskProgressPref();
  const sizeRef = useRef(sizeOf);
  sizeRef.current = sizeOf;
  const [display, setDisplay] = useState(() => compute(body, sizeOf));
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setDisplay(compute(body, sizeRef.current));
    }, WORD_COUNT_DEBOUNCE_MS);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [body]);

  // The task count skips the debounce: a tick should move the number at once,
  // and counting lines is cheap next to stripping the markdown.
  const tasks = useMemo(() => showTaskProgress ? countTasks(body) : null, [body, showTaskProgress]);

  const over = !!display?.overLimit;
  const overRef = useRef(onOverLimit);
  overRef.current = onOverLimit;
  useEffect(() => {
    if (over) overRef.current?.();
  }, [over]);

  const activeSelection = selection && (selection.words > 0 || selection.chars > 0) ? selection : null;
  if (!display && !activeSelection) return null;

  const locale = intlLocale();
  const fmt = (n: number) => n.toLocaleString(locale);
  let label: string | null = null;
  let charsLabel = '';
  let detail = '';
  if (activeSelection) {
    const totalWords = Math.max(display?.words ?? 0, activeSelection.words);
    const totalChars = Math.max(display?.chars ?? 0, activeSelection.chars);
    const totalLines = Math.max(display?.lines ?? 0, activeSelection.lines);
    label = i18n.t('editor:wordCount.selectedWords', {
      count: totalWords,
      selected: fmt(activeSelection.words),
      formatted: fmt(totalWords),
    });
    charsLabel = i18n.t('editor:wordCount.selectedCharacters', {
      count: totalChars,
      selected: fmt(activeSelection.chars),
      formatted: fmt(totalChars),
    });
    detail =
      charsLabel +
      ' · ' +
      i18n.t('editor:wordCount.selectedLines', {
        count: totalLines,
        selected: fmt(activeSelection.lines),
        formatted: fmt(totalLines),
      });
  } else if (display?.hasText) {
    label = i18n.t('editor:wordCount.words', { count: display.words, formatted: fmt(display.words) });
    charsLabel = i18n.t('editor:wordCount.characters', { count: display.chars, formatted: fmt(display.chars) });
    detail =
      charsLabel +
      ' · ' +
      i18n.t('editor:wordCount.lines', { count: display.lines, formatted: fmt(display.lines) });
  }

  const colorClass = display?.colorClass || 'text-pn-muted';
  const taskPart = tasks && tasks.total > 0
    ? ' · ' + i18n.t('editor:wordCount.tasksChecked', {
        count: tasks.total,
        done: fmt(tasks.done),
        formatted: fmt(tasks.total),
      })
    : '';

  // Spacing is owned by the footer row in NotesView (2-col: counts on the
  // left, editor-mode link on the right).
  return (
    <div className="select-none space-y-0.5 min-w-0">
      {label && (
        <div className={`text-small ${colorClass} flex flex-wrap items-baseline`}>
          {/* Words stay on one line; tasks show once the status bar has room,
              and characters and lines sit in the tip. */}
          <span className="whitespace-nowrap">
            <HoverLabel label={detail} position="above-start" className="inline-flex">
              <span>{showChars && charsLabel ? `${label} · ${charsLabel}` : label}</span>
            </HoverLabel>
            {taskPart && <span className="hidden @[34rem]/status:inline">{taskPart}</span>}
          </span>
          {(display?.warning || (display?.nearLimit && onSplit)) && (
            <span>
              {display.warning}
              {display.nearLimit && onSplit && (
                <>
                  {' '}
                  <button type="button" onClick={onSplit} className="underline text-accent hover:text-accent-strong">
                    {i18n.t('notes:split.action')}
                  </button>
                </>
              )}
            </span>
          )}
        </div>
      )}
      {display?.tableWarning && (
        <div className="text-small text-warning">
          {display.tableWarning}
        </div>
      )}
    </div>
  );
}

/**
 * Largest table in the body, measured in rows. Pipe tables: the longest run of
 * consecutive lines that look like table rows (start with `|`). Non-pipe tables
 * serialize to HTML, so also count `<tr>` tags. Used only to size the editor
 * heads-up, so an approximate count (header + separator rows included) is fine.
 */
function largestTableRows(md: string): number {
  let max = 0;
  let run = 0;
  for (const line of md.split('\n')) {
    if (/^\s*\|.*\|/.test(line)) {
      run += 1;
      if (run > max) max = run;
    } else {
      run = 0;
    }
  }
  const htmlRows = (md.match(/<tr[\s>]/gi) ?? []).length;
  return Math.max(max, htmlRows);
}

/** Heads-up string when the body holds a table big enough to slow the editor. */
function tableSizeWarning(md: string): string | null {
  const rows = largestTableRows(md);
  if (rows <= BIG_TABLE_ROWS) return null;
  return i18n.t('editor:wordCount.largeTableWarning', { rows: rows.toLocaleString(intlLocale()) });
}

function compute(body: string, sizeOf?: (body: string) => number) {
  const tableWarning = tableSizeWarning(body);
  const text = stripMarkdown(body).trim();
  if (!text) {
    // No prose to count, but a giant (mostly empty) table still warrants the
    // editor-perf heads-up. Otherwise render nothing.
    return tableWarning
      ? { hasText: false, words: 0, chars: 0, lines: 0, warning: '', colorClass: '', tableWarning, nearLimit: false, overLimit: false }
      : null;
  }
  const words = countWords(body);
  const chars = countChars(body);
  const lines = countLines(body);

  // Estimate the note's stored size to predict the 1 MB sync ceiling.
  // The whole raw body is encrypted (markdown syntax included), so size
  // it by UTF-8 bytes - not characters - so the warning is accurate for
  // non-Latin scripts too. AEAD nonce/tag add ~28 bytes; base64 inflates
  // the stored ciphertext by 4/3.
  const estStoredBytes = sizeOf
    ? sizeOf(body)
    : Math.ceil(((new TextEncoder().encode(body).length + 28) * 4) / 3);

  let colorClass = 'text-pn-muted';

  // The size heads-up ends the line, after the task count the component adds.
  let warning = '';
  const nearLimit = estStoredBytes >= SYNC_LIMIT_BYTES * SYNC_FRACTION;
  if (estStoredBytes > SYNC_LIMIT_BYTES) {
    colorClass = 'text-danger';
    warning = i18n.t('editor:wordCount.overSyncLimit');
  } else if (nearLimit) {
    colorClass = 'text-warning';
    const share = Math.min(99, Math.floor((estStoredBytes / SYNC_LIMIT_BYTES) * 100));
    warning = i18n.t('editor:wordCount.syncLimit', {
      share: (share / 100).toLocaleString(intlLocale(), { style: 'percent' }),
    });
  } else if (estStoredBytes >= SYNC_LIMIT_BYTES * SLOW_FRACTION) {
    colorClass = 'text-warning';
    warning = i18n.t('editor:wordCount.veryLong');
  } else if (estStoredBytes >= SYNC_LIMIT_BYTES * INFO_FRACTION) {
    warning = i18n.t('editor:wordCount.gettingLong');
  }

  return { hasText: true, words, chars, lines, warning, colorClass, tableWarning, nearLimit, overLimit: estStoredBytes > SYNC_LIMIT_BYTES };
}
