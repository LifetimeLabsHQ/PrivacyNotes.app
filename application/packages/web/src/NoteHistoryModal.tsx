import { TaskVersionPreview, versionState } from './tasks/TaskVersionPreview';
import type { TaskPort } from './notesView/useStandalone';
import { isStandaloneType } from './tasks/standaloneType';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyPart } from './chunkLoad';
import { Trans, useTranslation } from 'react-i18next';
import type { Editor as TipTapEditor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { DecorationSet } from '@tiptap/pm/view';
import type { NoteType, SupabaseClient } from '@notes/shared';
import type { LocalNote } from './db';
import { Columns } from './icons';
import { Button, Callout, DeleteButton, Modal, ModalFooter, Select, SettingsSegmented } from './ui';
import { useIsSmallScreen } from './useIsMobile';
import { formatInstant } from './intlFormat';
import { deleteNoteHistory, deleteNoteVersion, listNoteVersions, type NoteVersion } from './noteVersions';
import { Editor } from './Editor';
import { getNote } from './notesRepo';
import { computeNoteDiff, type NoteDiff } from './noteDiff';
import { vaultContent, vaultToMarkdown } from './vaultFields';
import { linkDomain, linkExportMarkdown, parseLinkBody } from './linkBody';
import { trackerHeading, trackerRows } from './trackerExport';
import { trackerContent } from './editStamp';
import { useSpaces } from './SpacesContext';
import { loadLocalSettings } from './userSettings';
import { deleteReplacedCopies, deleteReplacedCopy, listReplacedCopies, REPLACED_COPY_DAYS } from './replacedCopies';
import { vaultVersionChanges } from './vaultVersionDiff';
import { ConfirmModal } from './ConfirmModal';
import { isDemoMode } from './demo';
import type { ReplacedCopy } from './db';
import { computeSnapshotTotalSize } from './notesViewUtils';
import { useLocalTruthOnly } from './localOnly';
import { LocalOnlyNotice } from './LocalOnlyNotice';

// Its own chunk: the vault rows pull in the vault forms and the detail
// rows, which the plain note preview never needs.
const VaultVersionPreview = lazyPart(() => import('./VaultVersionPreview').then((m) => m.VaultVersionPreview));
/**
 * Pro: browse + restore note versions.
 *
 * Versions are fetched and decrypted in a single round trip. The
 * user picks one from the list; the right pane previews the full
 * contents. Clicking Restore calls `onRestore` with the version; the
 * parent saves the current state as a version first and refuses to
 * restore when that save fails.
 *
 * The list also holds the text a sync pull replaced on this device
 * (replacedCopies.ts), on every plan: without the server history unlocked it
 * holds only those copies.
 *
 * A login, card, SSH key or contact previews as labelled rows, never as
 * its raw JSON body: a secret value stays out of the DOM until its row is
 * revealed. A vault item has no word comparison, since a word list of its
 * body would show what the rows hide: its rows say what changed against the
 * version before (vaultVersionDiff.ts).
 *
 * Each entry has a trash button, and the list head deletes them all: the
 * server versions (every device) and the copies this device kept.
 */
const VAULT_TYPES: ReadonlySet<NoteType> = new Set(['login', 'card', 'ssh-key', 'identity', 'wifi', 'persona', 'custom']);
const ROW_TYPES: ReadonlySet<NoteType> = new Set([...VAULT_TYPES, 'contact']);

/** A body as a person reads it: a contact as its fields in markdown, a
 *  bookmark as its link, a journal entry with its tracker values under the
 *  text, as an export prints them, anything else as written. */
function readableBody(type: NoteType, body: string, trackers?: Record<string, unknown>, showTrackers = true): string {
  if (type === 'contact') {
    const content = vaultContent({ type, body });
    return content ? vaultToMarkdown(content) : body;
  }
  if (showTrackers && type === 'journal' && trackers) {
    const settings = loadLocalSettings();
    const rows = trackerRows(trackers, settings.trackerSettings, settings.trackerSettings.customTrackers, settings.factors);
    if (rows.length === 0) return body;
    // A custom tracker's name is user input: keep it literal.
    const esc = (s: string) => s.replace(/[\\`*_[\]<>#|~]/g, '\\$&');
    const list = rows.map((r) => `- ${esc(r.label)}: ${esc(r.value)}`).join('\n');
    return `${body.trimEnd()}\n\n**${esc(trackerHeading())}**\n\n${list}`;
  }
  return linkExportMarkdown({ type, body }) ?? body;
}

/** The name a version goes by: its title, or for an unnamed bookmark its
 *  domain, the name the list gives it. */
function versionName(type: NoteType, v: NoteVersion): string {
  return v.title.trim() || (type === 'link' ? linkDomain(parseLinkBody(v.body).url) : '');
}

/** The id prefix that tells a kept copy from a server version in one list. */
const COPY_PREFIX = 'replaced:';

function isReplacedCopyVersion(v: { id: string }): boolean {
  return v.id.startsWith(COPY_PREFIX);
}

/** A copy a sync replaced, in the shape the list shows and Restore takes: a
 *  login's extras and a journal entry's values as a version records them. */
function copyAsVersion(c: ReplacedCopy, type: NoteType): NoteVersion {
  return {
    id: COPY_PREFIX + c.id,
    noteId: c.noteId,
    type: c.type,
    createdAt: c.at,
    title: c.title,
    body: c.body,
    tags: c.tags,
    ...(type === 'login' ? { login: c.trackers?.login ?? null } : {}),
    ...(type === 'card' ? { card: c.trackers?.card ?? null } : {}),
    ...(type === 'ssh-key' ? { ssh: c.trackers?.ssh ?? null } : {}),
    ...(type === 'identity' ? { identity: c.trackers?.identity ?? null } : {}),
    ...(type === 'wifi' ? { wifi: c.trackers?.wifi ?? null } : {}),
    ...(type === 'persona' ? { persona: c.trackers?.persona ?? null } : {}),
    ...(type === 'custom'
      ? {
          custom: c.trackers?.custom ?? null,
          vaultExpiry: c.trackers?.vaultExpiry ?? null,
          vaultExpiryAlerts: c.trackers?.vaultExpiryAlerts ?? null,
        }
      : {}),
    ...(type === 'journal' && c.trackers ? { trackers: trackerContent(c.trackers) } : {}),
    ...(c.by === 'totp' ? { localReason: 'totp' as const } : {}),
    bodyBytes: computeSnapshotTotalSize(c.title, c.body, c.tags),
  };
}

const DIFF_KEY = new PluginKey('pnHistoryDiff');

function showDiff(editor: TipTapEditor, set: DecorationSet) {
  editor.unregisterPlugin(DIFF_KEY);
  editor.registerPlugin(new Plugin({ key: DIFF_KEY, props: { decorations: () => set } }));
}

const noop = () => {
  /* readOnly - never fires */
};

type Props = {
  noteId: string;
  /** Older snapshots may omit their type. */
  taskContext?: { row: LocalNote; port: TaskPort };
  noteType: NoteType;
  supabase: SupabaseClient;
  encryptionKey: Uint8Array;
  /** The server history is unlocked (Pro, or the demo's local path). */
  serverHistory: boolean;
  onClose: () => void;
  /** Apply the selected version's content to the live note. */
  onRestore: (v: NoteVersion) => Promise<void> | void;
  /** A drawing's version, drawn by the canvas (DrawingVersion in
   *  drawing/DrawingItem.tsx). Handed down: this lazy chunk imports none of
   *  the drawing code. */
  drawingVersion?: (body: string) => React.ReactNode;
  /** Read-only Canvas and Doodle versions handed down from NotesView. */
  canvasVersion?: (body: string) => React.ReactNode;
  doodleVersion?: (body: string) => React.ReactNode;
  /** Opens Settings > ID & Sync from the local-only notice. */
  onOpenSync?: () => void;
  /** After Delete all: the next edit starts a new version session, so the
   *  state it replaces is kept even when a deleted version held the same. */
  onHistoryCleared?: () => void;
  /** Whether tracker values are shown in journal history previews. */
  showTrackers?: boolean;
};

export function NoteHistoryModal({
  noteId,
  noteType,
  taskContext,
  supabase,
  encryptionKey,
  serverHistory,
  onClose,
  onRestore,
  drawingVersion,
  canvasVersion,
  doodleVersion,
  onOpenSync,
  onHistoryCleared,
  showTrackers,
}: Props) {
  const { t } = useTranslation('billing');
  const { trackersVisible } = useSpaces();
  const trackersShown = showTrackers ?? trackersVisible;
  const isPhone = useIsSmallScreen();
  const localTruth = useLocalTruthOnly();
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  // A read that failed, kept apart from an empty history: listNoteVersions
  // throws on failure, and the panel says so in the reader's language
  // instead of showing either the error text or "No history yet".
  const [loadFailed, setLoadFailed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Drawings, Canvases, and Doodles have no prose diff: their versions are visual previews.
  const textFormat = !isStandaloneType(noteType) && !VAULT_TYPES.has(noteType) && noteType !== 'drawing' && noteType !== 'canvas' && noteType !== 'doodle';
  // On by default where the two sides fit next to each other (the lg width
  // the layout below switches at); a narrow screen opens on the preview.
  const [compare, setCompare] = useState(() => window.matchMedia?.('(min-width: 1024px)').matches ?? false);
  // The note as it is saved now, which is what Restore replaces.
  const [current, setCurrent] = useState<LocalNote | null>(null);
  // On a narrow screen one side shows at a time.
  const [side, setSide] = useState<'older' | 'current'>('current');
  const [olderEditor, setOlderEditor] = useState<TipTapEditor | null>(null);
  const [currentEditor, setCurrentEditor] = useState<TipTapEditor | null>(null);
  // undefined while it is computed, null when the note is too long.
  const [diff, setDiff] = useState<NoteDiff | null | undefined>(undefined);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  // Bumped to read the list again after a delete that may have half run.
  const [reload, setReload] = useState(0);
  // The server versions are listed (and so deleted by Delete all).
  const serverListed = !localTruth && serverHistory;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The copies are local, so a server read that fails (or local-only mode) still shows them.
      let failed = false;
      const [kept, server] = await Promise.all([
        listReplacedCopies(noteId).catch(() => []),
        serverListed
          ? listNoteVersions(supabase, encryptionKey, noteId).catch(() => {
              failed = true;
              return [] as NoteVersion[];
            })
          : Promise.resolve([] as NoteVersion[]),
      ]);
      if (cancelled) return;
      const copies = kept.map((c) => copyAsVersion(c, noteType));
      const list = [...server, ...copies].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setLoadFailed(failed);
      setVersions(list);
      setSelectedId(list[0]?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [noteId, noteType, supabase, encryptionKey, serverListed, reload]);

  useEffect(() => {
    if (!compare || current || !textFormat) return;
    let cancelled = false;
    void getNote(noteId).then((n) => {
      if (!cancelled && n) setCurrent(n);
    });
    return () => {
      cancelled = true;
    };
  }, [compare, current, noteId, textFormat]);

  useEffect(() => {
    if (!compare || !olderEditor || !currentEditor || olderEditor.isDestroyed || currentEditor.isDestroyed) return;
    const result = computeNoteDiff(olderEditor.state.doc, currentEditor.state.doc, t('history.formatChanged'));
    setDiff(result);
    if (!result) return;
    showDiff(olderEditor, result.older);
    showDiff(currentEditor, result.current);
    return () => {
      for (const ed of [olderEditor, currentEditor]) if (!ed.isDestroyed) ed.unregisterPlugin(DIFF_KEY);
    };
  }, [compare, olderEditor, currentEditor, t]);

  // A vault entry's list row names the fields it changed against the entry
  // below it, the version before.
  const changedLabels = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!versions || !ROW_TYPES.has(noteType)) return out;
    versions.forEach((v, i) => out.set(v.id, vaultVersionChanges(noteType, v, versions[i + 1] ?? null).changed));
    return out;
  }, [versions, noteType]);

  if (localTruth && (versions === null || versions.length === 0)) {
    return (
      <Modal
        onClose={onClose}
        title={t('shell:noteOptionsMenu.noteHistory')}
        header="bar"
        className="max-w-md flex flex-col overflow-hidden"
      >
        <div className="p-6">
          <LocalOnlyNotice feature="noteHistory" onOpenSync={onOpenSync} />
        </div>
      </Modal>
    );
  }

  const selectedIndex = versions?.findIndex((v) => v.id === selectedId) ?? -1;
  const selected = versions?.[selectedIndex] ?? null;
  const preview = versionState(noteType, selected, taskContext);
  const canCompare = textFormat && !preview && !isStandaloneType(current?.type);
  const comparing = compare && canCompare && !!selected && !!current;
  const titleChanged = comparing && selected.title.trim() !== current.title.trim();
  const tagsChanged = comparing && [...selected.tags].sort().join('\n') !== [...current.tags].sort().join('\n');

  /** Delete one entry: a server version, or a copy this device kept. The
   *  selection moves to the entry that takes its place. */
  async function deleteOne(v: NoteVersion) {
    if (busy || !versions) return;
    setBusy(true);
    setDeleteFailed(false);
    try {
      if (isReplacedCopyVersion(v)) await deleteReplacedCopy(v.id.slice(COPY_PREFIX.length));
      else await deleteNoteVersion(supabase, noteId, v.id);
      const at = versions.findIndex((x) => x.id === v.id);
      const next = versions.filter((x) => x.id !== v.id);
      setVersions(next);
      if (selectedId === v.id) {
        setSelectedId(next[Math.min(at, next.length - 1)]?.id ?? null);
        setDiff(undefined);
      }
    } catch {
      setDeleteFailed(true);
    } finally {
      setBusy(false);
    }
  }

  /** Delete every entry the window lists. On a failure the list is read
   *  again, so it shows what is left. */
  async function deleteAll() {
    if (busy) return;
    setBusy(true);
    setDeleteFailed(false);
    try {
      if (serverListed && !loadFailed) await deleteNoteHistory(supabase, noteId);
      await deleteReplacedCopies(noteId);
      onHistoryCleared?.();
      setVersions([]);
      setSelectedId(null);
      setDiff(undefined);
    } catch {
      setDeleteFailed(true);
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  // The list head: how many entries, and Delete all. A failed delete says so under it.
  const listHead = versions && versions.length > 0 ? (
    <>
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-divider shrink-0">
        <span className="text-small text-pn-muted tabular-nums">{t('history.versionCount', { count: versions.length })}</span>
        <Button action="delete" onClick={() => setConfirmAll(true)} disabled={busy} className="shrink-0 !px-2.5 !py-1 !text-small">
          {t('history.deleteAll')}
        </Button>
      </div>
      {deleteFailed && (
        <div className="px-4 py-2 border-b border-divider shrink-0">
          <Callout tone="danger">{t('history.deleteFailed')}</Callout>
        </div>
      )}
    </>
  ) : null;

  async function handleRestore() {
    if (!selected || busy || preview?.blocked) return;
    setBusy(true);
    try {
      await onRestore(selected);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      title={t('shell:noteOptionsMenu.noteHistory')}
      subtitle={!localTruth && serverHistory ? t('history.subtitle') : t('history.replacedSubtitle', { days: REPLACED_COPY_DAYS })}
      header="bar"
      className={`max-w-3xl h-[90vh] sm:h-[80vh] flex flex-col overflow-hidden${compare && canCompare ? ' lg:max-w-6xl' : ''}`}
    >
        {versions && versions.length === 0 && !loadFailed && !err ? (
          <div className="flex-1 flex items-center justify-center p-6 text-center text-compact text-pn-muted leading-relaxed">
            {t('history.empty')}
          </div>
        ) : (
        <div className="flex flex-col sm:flex-row flex-1 min-h-0">
          {/* Version picker: compact <Select> on phone so the preview pane gets
              the whole modal height with one scroller; split pane on sm+. */}
          {isPhone && versions && versions.length > 0 && !loadFailed && !err ? (
            <div className="border-b border-divider shrink-0">
              {listHead}
              <div className="px-4 py-2.5 flex items-center gap-2">
              <div className="flex-1 min-w-0">
              <Select
                aria-label={t('shell:noteOptionsMenu.noteHistory')}
                value={selectedId ?? ''}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === selectedId) return;
                  setSelectedId(id);
                  setDiff(undefined);
                }}
                className="w-full"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {`${formatInstant(v.createdAt, 'dateTime')} · ${formatBytes(v.bodyBytes)}`}
                  </option>
                ))}
              </Select>
              </div>
              {selected && (
                <DeleteButton key={selected.id} label={t('history.deleteVersion')} onConfirm={() => void deleteOne(selected)} position="below-end" />
              )}
              </div>
            </div>
          ) : (
          <div className="max-h-52 sm:max-h-none sm:w-64 shrink-0 border-b sm:border-b-0 sm:border-e border-divider flex flex-col min-h-0">
            {listHead}
            <div className="flex-1 min-h-0 overflow-y-auto">
            {versions === null && !err && (
              <div className="p-4 text-compact text-pn-muted">{t('common:state.loading')}</div>
            )}
            {loadFailed && (
              <div className="p-4 text-compact text-danger">{t('history.loadFailed')}</div>
            )}
            {err && (
              <div className="p-4 text-compact text-danger">{err}</div>
            )}
            <ul>
              {versions?.map((v) => (
                <li
                  key={v.id}
                  className={`flex items-start border-b border-divider/50 transition ${
                    selectedId === v.id
                      ? 'pn-row-accent bg-accent/10 dark:bg-accent/15'
                      : 'hover:bg-surface-1/60'
                  }`}
                >
                  <button
                    type="button"
                    aria-current={selectedId === v.id ? 'true' : undefined}
                    onClick={() => {
                      if (v.id === selectedId) return;
                      setSelectedId(v.id);
                      setDiff(undefined);
                    }}
                    className="flex-1 min-w-0 text-start ps-4 pe-1 py-3"
                  >
                    <div className="text-compact font-medium tabular-nums">
                      {formatInstant(v.createdAt, 'dateTime')}
                    </div>
                    <div dir="auto" className="text-meta text-pn-muted mt-0.5 truncate [text-align:-webkit-match-parent] [text-align:match-parent]">
                      {versionName(noteType, v) || t('common:state.untitled')}
                    </div>
                    {isReplacedCopyVersion(v) && (
                      <div className="text-meta text-pn-muted mt-0.5">
                        {v.localReason === 'totp' ? t('history.replacedTotp') : t('history.replacedBySync')}
                      </div>
                    )}
                    {(changedLabels.get(v.id)?.length ?? 0) > 0 && (
                      <div className="text-meta text-accent mt-0.5 truncate" dir="auto">
                        {changedLabels.get(v.id)!.join(', ')}
                      </div>
                    )}
                    <div className="text-meta text-pn-muted tabular-nums mt-0.5">
                      {formatBytes(v.bodyBytes)}
                    </div>
                  </button>
                  <div className="shrink-0 pt-2 pe-2">
                    <DeleteButton label={t('history.deleteVersion')} onConfirm={() => void deleteOne(v)} position="below-end" />
                  </div>
                </li>
              ))}
            </ul>
            </div>
          </div>
          )}

          {/* Right pane: preview.
              min-h-0 as well as min-w-0, because the parent above stacks
              this pane on a phone and lays it beside the list only from
              sm up. A flex item defaults to min-height:auto and so refuses
              to shrink under its own content: without this the pane grows
              past the modal, the modal clips it, and the scroller below
              never gets a bounded height to scroll inside. */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {selected ? (
              <>
                <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-divider shrink-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-body text-pn-muted">
                      {formatInstant(selected.createdAt, 'dateTime')}
                      {isReplacedCopyVersion(selected) && <> &middot; {selected.localReason === 'totp' ? t('history.replacedTotp') : t('history.replacedBySync')}</>}
                    </div>
                    {canCompare && (
                      <Button
                        icon={<Columns aria-hidden="true" />}
                        variant={compare ? 'primary' : 'secondary'}
                        aria-pressed={compare}
                        onClick={() => {
                          setCompare(!compare);
                          setDiff(undefined);
                        }}
                        className="shrink-0 !px-2.5 !py-1 !text-small"
                      >
                        {t('history.compare')}
                      </Button>
                    )}
                  </div>
                  <h3 dir="auto" className="text-title sm:text-heading font-semibold line-clamp-2 break-words mt-0.5 [text-align:-webkit-match-parent] [text-align:match-parent]">
                    {versionName(noteType, selected) || t('common:state.untitled')}
                  </h3>
                  {selected.tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {selected.tags.map((t) => (
                        <span
                          key={t}
                          dir="auto"
                          className="text-meta px-1.5 py-0.5 rounded bg-pn/10 text-pn-soft"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* Render with the same TipTap instance the live editor
                    uses - extensions, prose classes, task-list glyphs,
                    everything. Read-only guards every interactive path
                    inside Editor. `key` forces a remount on version
                    switch so TipTap re-parses the new markdown body
                    cleanly instead of trying to diff it. */}
                {comparing ? (
                  <>
                    <div className="px-4 sm:px-6 py-2 border-b border-divider shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-small">
                      <SettingsSegmented
                        label={t('history.compare')}
                        value={side}
                        onChange={setSide}
                        className="lg:hidden"
                        options={[
                          { value: 'older', label: t('history.thisVersion') },
                          { value: 'current', label: t('history.currentNote') },
                        ]}
                      />
                      <span role="status" className="text-pn-muted">
                        {diff === null
                          ? t('history.tooLong')
                          : diff === undefined
                            ? ''
                            : diff.changes === 0
                              ? t('history.noChanges')
                              : t('history.changeCount', { count: diff.changes })}
                      </span>
                      {titleChanged && <span className="rounded bg-pn/10 px-1.5 py-0.5 text-pn-soft">{t('history.titleChanged')}</span>}
                      {tagsChanged && <span className="rounded bg-pn/10 px-1.5 py-0.5 text-pn-soft">{t('history.tagsChanged')}</span>}
                      {trackersShown && noteType === 'journal' && selected.trackers === undefined && <span className="text-pn-muted">{t('history.trackersNotRecorded')}</span>}
                      <span className="ms-auto inline-flex flex-wrap gap-x-3 gap-y-1 text-pn-muted">
                        <span><del className="pn-diff-del">{t('history.onlyInVersion')}</del></span>
                        <span><ins className="pn-diff-ins">{t('history.onlyInCurrent')}</ins></span>
                      </span>
                    </div>
                    <div className="flex-1 min-h-0 flex">
                      <section
                        aria-label={t('history.thisVersion')}
                        className={`${side === 'older' ? 'flex' : 'hidden'} lg:flex flex-col flex-1 min-w-0 lg:border-e border-divider`}
                      >
                        <div className="hidden lg:block px-6 pt-3 text-small font-medium text-pn-muted">
                          {t('history.thisVersion')}
                        </div>
                        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
                          <Editor key={selected.id} value={readableBody(noteType, selected.body, selected.trackers, trackersShown)} onChange={noop} readOnly preview onReady={setOlderEditor} />
                        </div>
                      </section>
                      <section
                        aria-label={t('history.currentNote')}
                        className={`${side === 'current' ? 'flex' : 'hidden'} lg:flex flex-col flex-1 min-w-0`}
                      >
                        <div className="hidden lg:block px-6 pt-3 text-small font-medium text-pn-muted">
                          {t('history.currentNote')}
                        </div>
                        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
                          <Editor key="current" value={readableBody(noteType, current.body, selected.trackers && trackerContent(current.trackers), trackersShown)} onChange={noop} readOnly preview onReady={setCurrentEditor} />
                        </div>
                      </section>
                    </div>
                  </>
                ) : (
                <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
                  {preview ? (
                    <TaskVersionPreview state={preview} context={taskContext} />
                  ) : ROW_TYPES.has(noteType) ? (
                    <Suspense fallback={null}>
                      <VaultVersionPreview key={selected.id} version={selected} type={noteType} before={versions?.[selectedIndex + 1] ?? null} />
                    </Suspense>
                  ) : noteType === 'drawing' && drawingVersion ? (
                    <div key={selected.id} className="contents">{drawingVersion(selected.body)}</div>
                  ) : noteType === 'canvas' && canvasVersion ? (
                    <div key={selected.id} className="contents">{canvasVersion(selected.body)}</div>
                  ) : noteType === 'doodle' && doodleVersion ? (
                    <div key={selected.id} className="contents">{doodleVersion(selected.body)}</div>
                  ) : readableBody(noteType, selected.body, selected.trackers, trackersShown).trim() ? (
                    <Editor key={selected.id} value={readableBody(noteType, selected.body, selected.trackers, trackersShown)} onChange={noop} readOnly preview />
                  ) : (
                    <div className="text-pn-muted italic">{t('history.emptyBody')}</div>
                  )}
                  {trackersShown && noteType === 'journal' && selected.trackers === undefined && (
                    <p className="mt-3 text-small text-pn-muted">{t('history.trackersNotRecorded')}</p>
                  )}
                </div>
                )}
                <ModalFooter bar>
                  <Button action="cancel" onClick={onClose} />
                  <Button
                    action="restore"
                    onClick={() => void handleRestore()}
                    disabled={busy || preview?.blocked}
                    className="whitespace-nowrap"
                  >
                    {busy ? t('history.restoring') : t('shell:contextMenu.restore')}
                  </Button>
                </ModalFooter>
              </>
            ) : versions && versions.length > 0 ? (
              <div className="flex-1 flex items-center justify-center text-compact text-pn-muted">
                {t('history.selectPrompt')}
              </div>
            ) : null}
          </div>
        </div>
        )}
        {confirmAll && versions && versions.length > 0 && (
          <ConfirmModal
            title={t('history.deleteAllTitle')}
            confirmLabel={t('shell:contextMenu.deleteForever')}
            variant="danger"
            layer="z-[60]"
            onConfirm={() => void deleteAll()}
            onClose={() => setConfirmAll(false)}
          >
            <Trans
              i18nKey="billing:history.deleteAllBody"
              count={versions.length}
              values={{ count: versions.length }}
              components={{ highlight: <span className="font-medium text-pn" /> }}
            />
            {!isDemoMode() && <p className="mt-2">{t('history.deleteAllOtherDevices', { days: REPLACED_COPY_DAYS })}</p>}
          </ConfirmModal>
        )}
    </Modal>
  );
}

import { formatBytes } from './formatBytes';
