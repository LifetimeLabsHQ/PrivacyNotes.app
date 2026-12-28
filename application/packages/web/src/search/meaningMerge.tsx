import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { isDemoMode } from '../demo';
import i18n, { activeLocale } from '../i18n';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { onLockWipe } from '../lockWipe';
import { badgedSnippet } from '../searchSnippets';
import { useMeaningIndexReady, useMeaningState } from '../onDeviceAi';
import { MagnifyingGlass, Sparkle } from '../icons';
import { Badge, HoverLabel, OverflowTip, SettingsSegmented } from '../ui';
import { retainPassages, meaningHits, mergeHybrid, wipeSemanticIndex, type PassageHit } from './hybridSearch';

export { meaningHits } from './hybridSearch';

/**
 * Search by meaning in the list, off the boot path: it loads with the model
 * (onDeviceAiModel.ts). The smart or exact choice, the latest request and its
 * reply, the rows' passage lines and the editor's jump all live here; the
 * boot side (`searchMode.ts`) only asks and reads.
 */

export type SearchMode = 'smart' | 'exact';
const MODE_KEY = 'privacynotes.search.mode';
// This session's choice, which holds where storage refuses it (a private window).
let chosen: SearchMode | null = null;

/** Whether this device can search by meaning: Smart connections on and its index ready, never in the demo. */
export function useMeaningSearchReady(): boolean {
  const on = useMeaningState().status === 'on';
  return useMeaningIndexReady() && on && !isDemoMode();
}

/** This device's choice; smart unless set to exact. Always exact in the demo, which stores nothing. */
export function readSearchMode(): SearchMode {
  if (isDemoMode()) return 'exact';
  if (chosen) return chosen;
  try {
    return localStorage.getItem(MODE_KEY) === 'exact' ? 'exact' : 'smart';
  } catch {
    return 'smart';
  }
}

/** Stores the choice and asks again for the list as it stands, so the list follows at once. */
export function setSearchMode(mode: SearchMode): void {
  if (isDemoMode()) return;
  chosen = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // A private window: `chosen` keeps it for this session.
  }
  if (mode === 'exact') {
    clearReply();
    wipeSemanticIndex();
  }
  refresh?.();
}

type Reply = { day: string; query: string; pool: readonly LocalNote[]; gated: string; hits: PassageHit[] };
const NONE: ReadonlyMap<string, PassageHit> = new Map();
let seq = 0;
let refresh: (() => void) | null = null;
let reply: Reply | null = null;
let memo: { key: unknown[]; notes: LocalNote[] } | null = null;
let shown = NONE;
let lines: ReadonlyMap<string, ReactNode> | undefined;

function clearReply(): void {
  seq += 1;
  reply = memo = null;
  shown = NONE;
  lines = undefined;
}

function reset(): void {
  chosen = refresh = null;
  clearReply();
}
onLockWipe(reset);
onLocalDataKeyCleared(reset);
onLocalDataKeyReplaced(reset);

/**
 * One request per change of the list's query, pool, sources or gate (`on`
 * is false in a list that keeps its own order). A note the gate adds leaves
 * the worker at once; exact search, or meaning off, ends the worker. A reply
 * lands only while no newer request came, then `landed` runs.
 */
export function askMeaning(
  query: string,
  pool: readonly LocalNote[],
  sources: readonly LocalNote[],
  gatedIdsKey: string,
  folderPaths: ReadonlyMap<string, string>,
  on: boolean,
  ready: boolean,
  landed: () => void,
  day = '',
): void {
  clearReply();
  refresh = landed;
  const own = seq;
  if (!ready || readSearchMode() !== 'smart') return wipeSemanticIndex();
  retainPassages(sources, gatedIdsKey);
  if (!on || !query.trim() || pool.length === 0) return;
  const shut = new Set(gatedIdsKey.split(' '));
  void meaningHits({ query, pool, sources, isGated: (n) => shut.has(n.id), folderPaths }).then((hits) => {
    if (seq !== own) return;
    reply = { day, query, pool, gated: gatedIdsKey, hits };
    landed();
  }, () => undefined);
}

/**
 * The word matches with the meaning reply merged in (`mergeHybrid`), while
 * that reply still answers this query, pool and gate; the same array until
 * one of them (or the language of the rows' lines) moves.
 */
export function mergedFor(lexical: LocalNote[], query: string, pool: readonly LocalNote[], gatedIdsKey: string, active: boolean, day = ''): LocalNote[] {
  const r = reply;
  const live = active && readSearchMode() === 'smart' && r?.day === day && r.query === query && r.pool === pool && r.gated === gatedIdsKey && r.hits.length > 0 ? r : null;
  if (!live) {
    memo = null;
    shown = NONE;
    lines = undefined;
    return lexical;
  }
  const key = [lexical, live, pool, activeLocale()];
  if (memo?.key.every((k, i) => k === key[i])) return memo.notes;
  const merged = mergeHybrid(lexical, live.hits, pool);
  shown = merged.passages;
  const badge = i18n.t('notes:search.matchedByMeaning');
  lines = new Map([...shown].map(([id, p]) => [id, badgedSnippet(<Badge><bdi className="pn-preview-badge-text">{badge}</bdi></Badge>, p.previewText)]));
  memo = { key, notes: merged.notes };
  return memo.notes;
}

/** The passage a row of the list shows for a note found by meaning alone. */
export const shownPassage = (noteId: string): PassageHit | undefined => shown.get(noteId);

/** A row's preview line: the passage, marked as matched by meaning. */
export const lineOf = (noteId: string): ReactNode => lines?.get(noteId);

type JumpTarget = { scrollToHeading: (heading: string, onMissing?: () => void) => void; highlightSearch: (terms: string[]) => void };

/** How the editor opens a note found by meaning alone: on its passage's first words, or at its heading when it has none. */
export function jumpOf(noteId: string): ((to: JumpTarget) => void) | undefined {
  const p = shown.get(noteId);
  if (p?.anchorText) {
    const words = [p.anchorText];
    return (to) => to.highlightSearch(words);
  }
  const heading = p?.heading;
  return heading ? (to) => to.scrollToHeading(heading) : undefined;
}

/** The smart or exact choice in the list search toolbar. */
export const modeToggle = (search: string) => <SearchModeToggle search={search} />;

/** Smart or exact list search, shown over a search only while this device can search by meaning. */
function SearchModeToggle({ search }: { search: string }) {
  const { t } = useTranslation('notes');
  const [mode, setMode] = useState(readSearchMode);
  const ready = useMeaningSearchReady();
  if (!ready || !search.trim()) return null;
  const options = [
    { value: 'smart', label: t('search.modeSmart'), Icon: Sparkle },
    { value: 'exact', label: t('search.modeExact'), Icon: MagnifyingGlass },
  ] as const;
  return (
    <div data-search-mode="" className="@container/mode min-w-0 flex-1">
      <SettingsSegmented
        compact
        fill
        className="[&>button]:basis-0 [&>button]:overflow-visible [&>button]:px-1"
        value={mode}
        label={t('search.modeLabel')}
        options={options.map(({ value, label, Icon }) => ({
          value,
          label: <>
            <OverflowTip text={label} portal className="min-w-0 @max-[6.25rem]/mode:sr-only">
              <span className="block truncate">{label}</span>
            </OverflowTip>
            <span aria-hidden="true" className="hidden @max-[6.25rem]/mode:block">
              <HoverLabel inline label={label} position="above-start">
                <Icon />
              </HoverLabel>
            </span>
          </>,
        }))}
        onChange={(next: SearchMode) => {
          setMode(next);
          setSearchMode(next);
        }}
      />
    </div>
  );
}
