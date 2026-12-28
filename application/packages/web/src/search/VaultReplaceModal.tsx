import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../editorTypes';
import { folderSearchPaths, type FolderDef } from '../folders';
import { ConfirmModal } from '../ConfirmModal';
import { intlLocale } from '../languages';
import { ensureSearchIntelLoaded } from '../searchIntelCatalogs';
import { CaretDown, CheckCircle, Circle, Swap } from '../icons';
import { ToggleChip } from '../settingsUI';
import { Button, Callout, Checkbox, FeedbackButton, Modal, ModalFooter, StatusLine, TextField } from '../ui';
import {
  REPLACE_MATCH_MAX,
  REPLACE_PATTERN_MAX,
  applyReplace,
  editsFor,
  flushReplaceEditors,
  matchKey,
  planReplace,
  planReplaceAsync,
  replaceUndoBatch,
  replaceWipeCount,
  stopReplacePreview,
  subscribeReplaceUndo,
  terminateReplaceWorker,
  undoReplaceBatch,
  type PlannedNote,
  type ReplaceHost,
  type ReplaceMatch,
  type ReplacePlan,
} from './vaultReplace';

/** What the notes view hands the window (useVaultReplace.tsx), under the names it has them by. */
export interface ReplaceWiring {
  /** The open space's live notes. */
  activeNotes: readonly LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  folders: FolderDef[];
  editorRef: { readonly current: EditorHandle | null };
  sideEditorRef: { readonly current: EditorHandle | null };
  flushEditingBody: () => void;
  latestSelectedIdRef: { readonly current: string | null };
  sideNoteId: string | null;
  /** The focused side, and each side's remount. */
  focusAt: 'left' | 'right';
  bumpLeft: () => void;
  bumpRight: () => void;
  isEditorStale: (id: string) => boolean;
  resetEditorBody: (id: string, body: string) => void;
  editingBodyRef: { readonly current: Map<string, string> };
  setEditorRevision: Dispatch<SetStateAction<number>>;
  refresh: () => Promise<unknown>;
  scheduleSync: () => void;
}

/** The host the engine writes through, reading the wiring of the latest render. */
function hostOf(live: { readonly current: ReplaceWiring }): ReplaceHost {
  const w = () => live.current;
  return {
    isGated: (n) => w().isNoteLocked(n),
    editorRef: { get current() { return w().editorRef.current; } },
    sideEditorRef: { get current() { return w().sideEditorRef.current; } },
    flushEditingBody: () => w().flushEditingBody(),
    selectedId: () => w().latestSelectedIdRef.current,
    sideNoteId: () => w().sideNoteId,
    isEditorStale: (id) => w().isEditorStale(id),
    resetEditorBody: (id, body) => w().resetEditorBody(id, body),
    editingBodyRef: { get current() { return w().editingBodyRef.current; } },
    remountMain: () => w().setEditorRevision((r) => r + 1),
    // The side beside the focused one keeps its own revision (useSideBySide).
    remountSide: () => (w().focusAt === 'left' ? w().bumpRight() : w().bumpLeft()),
    refresh: () => w().refresh(),
    scheduleSync: () => w().scheduleSync(),
  };
}

const CONTEXT = 40;
const EMPTY_PLAN: ReplacePlan = { notes: [], skipped: { locked: 0, gated: 0, nonMarkdown: 0, trashed: 0 }, total: 0, capped: false };
const MATCH_PAGE = 50;

function Option({ label, on, toggle }: { label: string; on: boolean; toggle: () => void }) {
  return (
    <ToggleChip
      on={on}
      label={label}
      check={false}
      icon={on ? <CheckCircle weight="fill" className="text-success" /> : <Circle className="text-pn-muted" />}
      onToggle={toggle}
    />
  );
}

/** One match in its line: the words around it, the text it takes out and what it puts in. */
function MatchLine({ body, m }: { body: string; m: ReplaceMatch }) {
  const lineStart = body.lastIndexOf('\n', m.start - 1) + 1;
  const lineEnd = body.indexOf('\n', m.end);
  const from = Math.max(lineStart, m.start - CONTEXT);
  const to = Math.min(lineEnd === -1 ? body.length : lineEnd, m.end + CONTEXT);
  return (
    <span dir="auto" className="block min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-small leading-relaxed text-pn-soft">
      {from > lineStart && '…'}
      {body.slice(from, m.start)}
      <del className="rounded-sm bg-danger/15 px-0.5 text-danger">{m.text}</del>
      {m.replacement && <span aria-hidden="true" className="inline-block mx-1 rtl:-scale-x-100">→</span>}
      <ins className="rounded-sm bg-success/15 px-0.5 text-success no-underline">{m.replacement}</ins>
      {body.slice(m.end, to)}
      {to < (lineEnd === -1 ? body.length : lineEnd) && '…'}
    </span>
  );
}

interface LeftOut {
  key: string;
  notes: Set<string>;
  matches: Set<string>;
}

function NoteGroup({ p, left, toggle, untitled }: {
  p: PlannedNote;
  left: LeftOut;
  toggle: (kind: 'notes' | 'matches', key: string) => void;
  untitled: string;
}) {
  const { t } = useTranslation('searchIntel');
  const off = left.notes.has(p.id);
  const [limit, setLimit] = useState(MATCH_PAGE);
  const shown = p.matches.slice(0, limit);
  const selected = off ? 0 : p.matches.filter((m) => !left.matches.has(matchKey(p.id, m.index))).length;
  const partial = selected > 0 && selected < p.matches.length;
  return (
    <li data-replace-note={p.id} className="flex flex-col gap-1 border-b border-divider py-2 last:border-b-0">
      <Checkbox
        label={<span className="flex flex-wrap items-baseline gap-x-2">
          <span dir="auto" className="font-semibold [overflow-wrap:anywhere]">{p.title.trim() || untitled}</span>
          <span className="text-meta text-pn-muted tabular-nums">{t('replace.matches', { n: p.matches.length.toLocaleString(intlLocale()) })}</span>
        </span>}
        checked={selected > 0}
        ref={(el) => { if (el) el.indeterminate = partial; }}
        onChange={() => toggle('notes', p.id)}
      />
      {!off && (
        <ul className="flex flex-col gap-1 ps-3 sm:ps-6">
          {shown.map((m) => (
            <li key={m.index} data-replace-match={matchKey(p.id, m.index)}>
              <Checkbox
                align="start"
                label={<MatchLine body={p.beforeBody} m={m} />}
                checked={!left.matches.has(matchKey(p.id, m.index))}
                onChange={() => toggle('matches', matchKey(p.id, m.index))}
              />
            </li>
          ))}
          {p.matches.length > shown.length && (
            <li>
              <Button icon={<CaretDown aria-hidden="true" />} onClick={() => setLimit(limit + MATCH_PAGE)}>
                {t('notes:graph.showMoreRows', { count: Math.min(MATCH_PAGE, p.matches.length - limit) })}
              </Button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/**
 * Replace across notes: find, replace and an optional list query that
 * narrows the notes, with a preview grouped by note where each note and each
 * match can be left out, what is left alone and why, and an undo of the last
 * replace. Loaded in its own chunk, with the engine and the `searchIntel` words.
 */
export default function VaultReplaceModal({ wiring, find: seed, scope: seedScope = '', resultIds, onClose }: { wiring: ReplaceWiring; find: string; scope?: string; resultIds?: ReadonlySet<string>; onClose: () => void }) {
  ensureSearchIntelLoaded();
  const { t } = useTranslation(['searchIntel', 'notes', 'editor', 'common']);
  const live = useRef(wiring);
  live.current = wiring;
  const host = useMemo(() => hostOf(live), []);
  const scrollBody = useRef<HTMLDivElement>(null);
  const [find, setFind] = useState(seed);
  const [replace, setReplace] = useState('');
  const [scope, setScope] = useState(seedScope);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [confirmedPlan, confirmPlan] = useState<ReplacePlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ done: number; left: number; undone: boolean } | null>(null);
  // Once notes changed here, closing ends a finished flow: the footer says Done, not Cancel.
  const [changed, setChanged] = useState(false);
  const undo = useSyncExternalStore(subscribeReplaceUndo, replaceUndoBatch);
  const wipes = useSyncExternalStore(subscribeReplaceUndo, replaceWipeCount);
  const openedAt = useRef(wipes);
  // A lock, a sign-out or the notes view closing shuts the window with what it shows.
  useEffect(() => {
    if (wipes !== openedAt.current) onClose();
  }, [wipes, onClose]);
  // The preview reads the notes as the editors hold them. The undo outlives the
  // window (useVaultReplace.tsx drops it once a note it holds is gated).
  useEffect(() => {
    flushReplaceEditors(host);
  }, [host]);
  // Closing the window ends the replace worker, with the note bodies it holds.
  useEffect(() => () => terminateReplaceWorker(), []);

  const typed = useMemo(() => ({ find, replace, scope, caseSensitive, wholeWord, regex }), [find, replace, scope, caseSensitive, wholeWord, regex]);
  useEffect(() => {
    setResult(null);
    setFailed(false);
    confirmPlan(null);
  }, [typed]);
  const opts = useDeferredValue(typed);
  const { activeNotes, gatedIdsKey, folders } = wiring;
  const notes = useMemo(() => resultIds ? activeNotes.filter((n) => resultIds.has(n.id)) : activeNotes, [activeNotes, resultIds]);
  const folderPaths = useMemo(() => folderSearchPaths(folders), [folders]);
  // One request per change of the notes, the gate or the options: a regular expression's answer counts only for its own.
  const request = useMemo(() => {
    return { scope: { notes, isGated: host.isGated, scopeQuery: opts.scope, folderPaths }, opts, gate: gatedIdsKey };
  }, [notes, host, gatedIdsKey, folderPaths, opts]);
  // Plain text matches in linear time, on the page, with no frame between typing and the preview.
  const textPlan = useMemo(() => (request.opts.regex ? null : planReplace(request.scope, request.opts)), [request]);
  // A regular expression runs in the replace worker, ended at its time budget.
  // Plain text on the page supersedes a regular expression still running: its worker ends with the bodies it holds.
  const [worked, setWorked] = useState<{ request: typeof request; plan: ReplacePlan } | null>(null);
  useEffect(() => {
    if (!request.opts.regex) {
      stopReplacePreview();
      return;
    }
    let current = true;
    planReplaceAsync(request.scope, request.opts).then(
      (p) => current && setWorked({ request, plan: p }),
      (e: unknown) => current && !(e instanceof DOMException && e.name === 'AbortError') && setWorked({ request, plan: { ...EMPTY_PLAN, error: 'slow' } }),
    );
    return () => {
      current = false;
    };
  }, [request]);
  const pending = request.opts.regex === true && worked?.request !== request;
  // An answer read before a note went behind the PIN is never shown again: its lines may come from that note.
  const fresh = worked?.request === request ? worked : null;
  const plan = textPlan ?? fresh?.plan ?? EMPTY_PLAN;
  const armed = confirmedPlan === plan && typed === opts && !pending;
  // Changing only the replacement must never check a match the user excluded.
  const optsKey = JSON.stringify([opts.find, opts.caseSensitive, opts.wholeWord, opts.regex]);
  const [leftState, setLeft] = useState<LeftOut>({ key: optsKey, notes: new Set(), matches: new Set() });
  const left = useMemo(() => leftState.key === optsKey ? leftState : { key: optsKey, notes: new Set<string>(), matches: new Set<string>() }, [leftState, optsKey]);
  const toggle = (kind: 'notes' | 'matches', key: string) => {
    const next = { ...left, [kind]: new Set(left[kind]) };
    if (kind === 'notes') {
      const group = plan.notes.find((p) => p.id === key);
      const keys = group?.matches.map((m) => matchKey(key, m.index)) ?? [];
      const allExcluded = keys.every((k) => left.matches.has(k));
      if (left.notes.has(key) || allExcluded) {
        next.notes.delete(key);
        next.matches = new Set(left.matches);
        for (const k of keys) next.matches.delete(k);
      } else next.notes.add(key);
    } else if (!next.matches.delete(key)) next.matches.add(key);
    setLeft(next);
    confirmPlan(null);
  };
  const edits = useMemo(() => editsFor(plan, left), [plan, left]);
  const writes = edits.length;
  const omitted = plan.notes.filter((p) => !left.notes.has(p.id) && p.matches.some((m) => !left.matches.has(matchKey(p.id, m.index)))).length - writes;
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const skippedParts = (
    [
      ['locked', 'replace.skipLocked'],
      ['gated', 'replace.skipGated'],
      ['nonMarkdown', 'replace.skipOther'],
      ['trashed', 'replace.skipTrashed'],
    ] as const
  ).flatMap(([k, key]) => (plan.skipped[k] > 0 ? [t(key, { count: plan.skipped[k], n: fmt(plan.skipped[k]) })] : []));
  const error =
    plan.error === 'tooLong' ? t('replace.errorTooLong', { max: REPLACE_PATTERN_MAX })
    : plan.error === 'invalid' ? t('replace.errorInvalid')
    : plan.error === 'unsafe' ? t('replace.errorUnsafe')
    : plan.error === 'worker' ? t('replace.errorWorker')
    : plan.error === 'slow' ? t('replace.errorSlow')
    : null;

  const run = async (job: () => Promise<{ done: number; left: number; undone: boolean }>) => {
    setBusy(true);
    setFailed(false);
    setResult(null);
    try {
      const outcome = await job();
      setResult(outcome);
      if (outcome.done) {
        setLeft({ key: optsKey, notes: new Set(), matches: new Set() });
        setChanged(true);
      }
    } catch {
      setFailed(true);
    } finally {
      if (scrollBody.current) scrollBody.current.scrollTop = 0;
      setBusy(false);
      confirmPlan(null);
    }
  };
  const apply = () => {
    if (!armed || busy) return;
    void run(async () => {
      const r = await applyReplace(edits, host);
      return { done: r.written, left: r.skippedModified, undone: false };
    });
  };
  const undoLast = () => void run(async () => {
    const r = await undoReplaceBatch(host);
    return { done: r.restored, left: r.skippedModified, undone: true };
  });

  return (
    <>
      <Modal title={t('notes:search.replaceAcross')} onClose={onClose} escape={!busy} closeOnBackdrop={!busy} header="bar" className="max-w-2xl flex flex-col">
        <div ref={scrollBody} data-vault-replace="" className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-4 sm:px-6">
          {failed && <Callout tone="danger">{t('replace.errorWrite')}</Callout>}
          {busy && <StatusLine busy>{t('common:state.saving')}</StatusLine>}
          {!busy && (result || undo) && (
            <Callout
              tone={result?.left ? 'warning' : result ? 'success' : 'info'}
              title={result && <span role="status" data-replace-result="">{t(result.undone ? 'replace.restored' : 'replace.replaced', { n: fmt(result.done) })}</span>}
              action={undo && <FeedbackButton action="restore" data-replace-undo-run="" onClick={undoLast}>{t('notes:editor.undo')}</FeedbackButton>}
            >
              {result && result.left > 0 && <p>{t('replace.changedSince', { n: fmt(result.left) })}</p>}
              {/* Under its own count the hint drops the number; a window opened later still needs it. */}
              {undo && <p data-replace-undo="">{result ? t('replace.undoUntilLock') : t('replace.undoHint', { count: undo.length, formatted: fmt(undo.length) })}</p>}
            </Callout>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField data-replace-find="" label={t('replace.find')} error={error ?? undefined} value={find} maxLength={REPLACE_PATTERN_MAX} onChange={(e) => setFind(e.target.value)} dir="auto" autoFocus={!seed} />
            <TextField data-replace-with="" label={t('editor:find.replaceLabel')} value={replace} onChange={(e) => setReplace(e.target.value)} dir="auto" autoFocus={!!seed} />
          </div>
          <TextField data-replace-scope="" label={t('replace.scope')} hint={t(resultIds ? 'replace.resultsHint' : 'replace.scopeHint')} value={scope} onChange={(e) => setScope(e.target.value)} dir="auto" />
          <div className="flex flex-wrap gap-1.5">
            <Option label={t('editor:find.caseSensitive')} on={caseSensitive} toggle={() => setCaseSensitive(!caseSensitive)} />
            <Option label={t('replace.wholeWord')} on={wholeWord} toggle={() => setWholeWord(!wholeWord)} />
            <Option label={t('replace.regex')} on={regex} toggle={() => setRegex(!regex)} />
          </div>
          {omitted > 0 && <Callout tone="warning">{t('replace.omitted', { n: fmt(omitted) })}</Callout>}
          {pending && <StatusLine busy>{t('common:state.loading')}</StatusLine>}
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            {find && !error && (textPlan || fresh) && (
              <p role="status" aria-live="polite" data-replace-count={plan.total} className="text-meta text-pn-muted tabular-nums">
                {plan.total === 0 ? t('notes:empty.noMatches') : `${t('replace.matches', { n: fmt(plan.total) })} · ${t('replace.notes', { n: fmt(plan.notes.length) })}`}
                {plan.capped && ` · ${t('replace.capped', { max: fmt(REPLACE_MATCH_MAX) })}`}
              </p>
            )}
            {find && !error && skippedParts.length > 0 && (
              <p data-replace-skipped="" className="text-meta text-pn-muted">
                {t('replace.leftAlone', { list: new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(skippedParts) })}
              </p>
            )}
          </div>
          {plan.notes.length > 0 && (
            <ul data-replace-preview="" className="flex flex-col border-t border-divider">
              {plan.notes.map((p) => <NoteGroup key={p.id} p={p} left={left} toggle={toggle} untitled={t('common:state.untitled')} />)}
            </ul>
          )}
        </div>
        <ModalFooter bar>
          <Button action={changed ? 'done' : 'cancel'} data-replace-close="" disabled={busy} onClick={onClose} />
          <Button icon={<Swap aria-hidden="true" />} variant="primary" data-replace-apply="" disabled={busy || pending || writes === 0 || typed !== opts || plan.capped} onClick={() => confirmPlan(plan)}>
            {t('editor:find.replace')}
          </Button>
        </ModalFooter>
      </Modal>
      {armed && writes > 0 && (
        <ConfirmModal
          title={t('notes:search.replaceAcross')}
          confirmLabel={t('editor:find.replace')}
          layer="z-[60]"
          variant="warning"
          focusCancel
          onConfirm={apply}
          onClose={() => confirmPlan(null)}
        >
          {t(replace ? 'replace.confirm' : 'replace.confirmRemoval', { count: writes, formatted: fmt(writes) })}
        </ConfirmModal>
      )}
    </>
  );
}
