/**
 * Lazy-loaded TipTap NodeView for ABC music notation blocks (` ```abc `, #541).
 * Renders theme-adaptive SVG sheet music via `abcjs`, supports optional guitar
 * tablature (` ```abc tab `), offline Web Audio playback with live note
 * highlighting, transpose, tempo speed, loop, MIDI export, and inline
 * click-to-edit source with live preview.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import type { TuneObject } from 'abcjs';
import { EditRow, SettingsSegmented } from '../ui';
import { NO_TEXT_ASSIST } from '../formFields';
import { ToolbarBtn } from '../editorToolbarParts';
import { useCopyToClipboard } from '../clipboard';
import { isImeComposing } from '../imeComposing';
import { saveBlob, saveFailureText } from '../saveFile';
import {
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  Check,
  Copy,
  DownloadSimple,
  Guitar,
  MusicNotes,
  PencilSimple,
  Play,
  Repeat,
  SlidersHorizontal,
  Stop,
  Warning,
} from '../icons';
import { extractAbcTitle, offsetForLineCol, parseAbcWarningLocation } from './abcFence';
import { buildAbcMidiBytes, renderAbcInto } from './abcRender';
import { createAbcPlayer, supportsAbcAudio, type AbcPlayer } from './abcAudio';
import { consumeAbcAutoEdit } from './insertAbc';

export type AbcAttrs = {
  code: string;
  tab: boolean;
};

const PLAY_CLASS = 'pn-abc-playing';

type TempoChoice = '0.5' | '0.75' | '1' | '1.25' | '1.5';
const TEMPO_OPTIONS: readonly { value: TempoChoice; label: string }[] = [
  { value: '0.5', label: '0.5×' },
  { value: '0.75', label: '0.75×' },
  { value: '1', label: '1×' },
  { value: '1.25', label: '1.25×' },
  { value: '1.5', label: '1.5×' },
];

export function AbcView({ node, editor, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const { t } = useTranslation('editor');
  const attrs = node.attrs as AbcAttrs;
  const savedCode = attrs.code ?? '';
  const savedTab = Boolean(attrs.tab);

  const [editable, setEditable] = useState(editor.isEditable);
  useEffect(() => {
    const sync = () => setEditable(editor.isEditable);
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor]);

  const [preview, setPreview] = useState(false);
  useEffect(() => {
    setPreview(!editor.view.dom.closest('.pn-editor-topgapped'));
  }, [editor]);

  const canEdit = editable && !preview;

  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (canEdit && consumeAbcAutoEdit(savedCode)) {
      setEditing(true);
    }
  }, [canEdit, savedCode]);

  const [draft, setDraft] = useState(savedCode);
  const [localTab, setLocalTab] = useState(savedTab);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [playing, setPlaying] = useState(false);
  const [canPlay, setCanPlay] = useState(false);
  const [hasTune, setHasTune] = useState(false);

  const [controlsOpen, setControlsOpen] = useState(false);
  const [transpose, setTranspose] = useState(0);
  const [tempo, setTempo] = useState<TempoChoice>('1');
  const [loop, setLoop] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const tab = canEdit ? savedTab : localTab;
  const shownCode = editing ? draft : savedCode;
  const tempoScale = Number(tempo);
  const hasPracticeOverrides = transpose !== 0 || tempo !== '1' || loop;
  const showControls = controlsOpen || playing || hasPracticeOverrides;

  // Keep draft and local tab synced when the document updates externally (undo/redo/sync).
  useEffect(() => {
    if (!editing) setDraft(savedCode);
  }, [savedCode, editing]);

  useEffect(() => {
    setLocalTab(savedTab);
  }, [savedTab]);

  // Close edit mode if the editor switches to read-only.
  useEffect(() => {
    if (!canEdit && editing) setEditing(false);
  }, [canEdit, editing]);

  const scoreRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const tuneRef = useRef<TuneObject | null>(null);
  const playerRef = useRef<AbcPlayer | null>(null);
  const highlightedRef = useRef<Element[]>([]);

  const clearHighlights = useCallback(() => {
    for (const el of highlightedRef.current) {
      el.classList.remove(PLAY_CLASS);
    }
    highlightedRef.current = [];
  }, []);

  const stopPlayback = useCallback(() => {
    playerRef.current?.dispose();
    playerRef.current = null;
    clearHighlights();
    setPlaying(false);
  }, [clearHighlights]);

  // Dispose Web Audio cleanly on unmount.
  useEffect(() => stopPlayback, [stopPlayback]);

  // Keep live loop flag synced with an active player without interrupting playback.
  useEffect(() => {
    playerRef.current?.setLoop(loop);
  }, [loop]);

  // Debounce live preview while typing; render immediately in view mode or on tab/transpose change.
  useEffect(() => {
    const container = scoreRef.current;
    if (!container) return;

    const paint = () => {
      stopPlayback();
      const result = renderAbcInto(container, shownCode, { tab, transpose });
      const firstTune = result.tunes[0] ?? null;
      tuneRef.current = firstTune;
      setWarnings(result.warnings);
      setHasTune(Boolean(firstTune && shownCode.trim().length > 0));
      setCanPlay(Boolean(firstTune && supportsAbcAudio() && shownCode.trim().length > 0));
    };

    if (!editing) {
      paint();
      return;
    }

    const timer = window.setTimeout(paint, 120);
    return () => window.clearTimeout(timer);
  }, [shownCode, tab, transpose, editing, stopPlayback]);

  // Focus textarea when entering edit mode.
  useEffect(() => {
    if (!editing) return;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [editing]);

  const startPlayback = useCallback((nextTempoScale = tempoScale) => {
    const tune = tuneRef.current;
    if (!tune) return;
    stopPlayback();
    const player = createAbcPlayer(
      tune,
      {
        onPlayChange: setPlaying,
        onHighlight: (els) => {
          clearHighlights();
          for (const el of els) el.classList.add(PLAY_CLASS);
          highlightedRef.current = els;
        },
      },
      { transpose, tempoScale: nextTempoScale, loop },
    );
    playerRef.current = player;
    player.start();
  }, [stopPlayback, clearHighlights, transpose, tempoScale, loop]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      stopPlayback();
      return;
    }
    startPlayback();
  }, [playing, stopPlayback, startPlayback]);

  const handleTempoChange = useCallback((next: TempoChoice) => {
    setTempo(next);
    if (playing) {
      startPlayback(Number(next));
    }
  }, [playing, startPlayback]);

  const handleToggleTab = useCallback(() => {
    const next = !tab;
    if (canEdit) {
      updateAttributes({ tab: next });
    } else {
      setLocalTab(next);
    }
  }, [tab, canEdit, updateAttributes]);

  const handleDownloadMidi = useCallback(async () => {
    const tune = tuneRef.current;
    if (!tune) return;
    setExportError(null);
    const bytes = buildAbcMidiBytes(tune, { transpose, tempoScale });
    if (!bytes) {
      setExportError(t('media:attachment.downloadFailed'));
      return;
    }
    const baseName = extractAbcTitle(shownCode) ?? 'music';
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' });
    const res = await saveBlob(blob, `${baseName}.mid`);
    if (!res.ok && res.reason === 'failed') {
      setExportError(saveFailureText(res, t('media:attachment.downloadFailed')));
    }
  }, [shownCode, transpose, tempoScale, t]);

  const openEdit = useCallback(() => {
    if (!canEdit) return;
    setDraft(savedCode);
    setEditing(true);
  }, [canEdit, savedCode]);

  const handleSave = useCallback(() => {
    const trimmed = draft.trim();
    setEditing(false);
    if (!trimmed) {
      deleteNode();
      editor.commands.focus();
      return;
    }
    if (trimmed !== savedCode) {
      updateAttributes({ code: trimmed });
    }
    editor.commands.focus();
  }, [draft, savedCode, updateAttributes, deleteNode, editor]);

  const handleCancel = useCallback(() => {
    setDraft(savedCode);
    setEditing(false);
    editor.commands.focus();
  }, [savedCode, editor]);

  const handleTextareaKeyDown = useCallback((e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // Keep keys inside the source field out of global editor/app shortcuts.
    e.stopPropagation();
    if (isImeComposing(e.nativeEvent)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      handleCancel();
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSave();
    }
  }, [handleCancel, handleSave]);

  const { copy, copied } = useCopyToClipboard();
  const title = useMemo(() => extractAbcTitle(shownCode) ?? t('abc.title'), [shownCode, t]);
  const draftLines = useMemo(() => draft.split('\n'), [draft]);
  const warningLocations = useMemo(
    () => warnings.map((w) => ({ text: w, loc: parseAbcWarningLocation(w) })),
    [warnings],
  );
  const warningLineSet = useMemo(() => {
    const set = new Set<number>();
    for (const w of warningLocations) {
      if (w.loc) set.add(w.loc.line);
    }
    return set;
  }, [warningLocations]);
  const firstWarning = warningLocations[0] ?? null;

  const jumpToWarning = useCallback((line: number, col: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const offset = offsetForLineCol(draft, line, col);
    ta.focus();
    ta.setSelectionRange(offset, offset);
    const lineRow = editorScrollRef.current?.querySelector(`[data-abc-line="${line}"]`);
    if (lineRow instanceof HTMLElement) {
      lineRow.scrollIntoView({ block: 'nearest' });
    }
  }, [draft]);

  const transposeLabel = transpose > 0 ? `+${transpose}` : String(transpose);

  return (
    <NodeViewWrapper
      className={`pn-abc my-6 rounded-lg ${selected ? 'outline outline-2 outline-accent' : ''}`}
      contentEditable={false}
    >
      <div className="overflow-hidden rounded-lg border border-divider bg-surface-2/40">
        <div
          className="flex items-center justify-between gap-2 border-b border-divider px-2.5 py-1"
        >
          <div className="flex min-w-0 items-center gap-1.5 text-meta text-pn-muted">
            <MusicNotes aria-hidden="true" className="shrink-0" />
            <span className="truncate">{title}</span>
          </div>
          <div data-abc-interactive="" className="flex shrink-0 items-center gap-0.5">
            {canPlay && (
              <ToolbarBtn
                label={playing ? t('audio.stop') : t('media:attachment.play')}
                active={playing}
                onClick={handleTogglePlay}
              >
                {playing ? <Stop /> : <Play />}
              </ToolbarBtn>
            )}
            {hasTune && (
              <ToolbarBtn
                label={t('abc.controls')}
                active={showControls}
                onClick={() => setControlsOpen((prev) => !prev)}
              >
                <SlidersHorizontal />
              </ToolbarBtn>
            )}
            <ToolbarBtn
              label={t('abc.guitarTab')}
              active={tab}
              onClick={handleToggleTab}
            >
              <Guitar />
            </ToolbarBtn>
            {hasTune && (
              <ToolbarBtn
                label={t('abc.downloadMidi')}
                onClick={() => { void handleDownloadMidi(); }}
              >
                <DownloadSimple />
              </ToolbarBtn>
            )}
            <ToolbarBtn
              label={t('common:actions.copy')}
              onClick={() => copy(shownCode, 'abc')}
            >
              {copied ? <Check className="text-success" /> : <Copy />}
            </ToolbarBtn>
            {canEdit && !editing && (
              <ToolbarBtn
                label={t('common:actions.edit')}
                onClick={openEdit}
              >
                <PencilSimple />
              </ToolbarBtn>
            )}
          </div>
        </div>

        {showControls && hasTune && (
          <div
            data-abc-interactive=""
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-divider bg-surface-1/40 px-2.5 py-1.5"
          >
            <div className="flex items-center gap-1">
              <span className="me-1 text-meta text-pn-muted">{t('abc.transpose')}</span>
              <ToolbarBtn
                label={t('abc.transposeDown')}
                disabled={transpose <= -12}
                onClick={() => setTranspose((n) => Math.max(-12, n - 1))}
              >
                <CaretDown />
              </ToolbarBtn>
              <span className="min-w-7 text-center font-mono text-small text-pn">{transposeLabel}</span>
              <ToolbarBtn
                label={t('abc.transposeUp')}
                disabled={transpose >= 12}
                onClick={() => setTranspose((n) => Math.min(12, n + 1))}
              >
                <CaretUp />
              </ToolbarBtn>
              {transpose !== 0 && (
                <ToolbarBtn
                  label={t('abc.transposeReset')}
                  onClick={() => setTranspose(0)}
                >
                  <ArrowCounterClockwise />
                </ToolbarBtn>
              )}
            </div>

            {canPlay && (
              <div className="flex flex-wrap items-center gap-2">
                <SettingsSegmented
                  value={tempo}
                  options={TEMPO_OPTIONS}
                  onChange={handleTempoChange}
                  label={t('abc.tempo')}
                />
                <ToolbarBtn
                  label={t('abc.loop')}
                  active={loop}
                  onClick={() => setLoop((prev) => !prev)}
                >
                  <Repeat />
                </ToolbarBtn>
              </div>
            )}
          </div>
        )}

        {exportError && (
          <p role="alert" className="border-b border-divider px-3 py-1.5 text-small text-danger">
            {exportError}
          </p>
        )}

        <div
          data-abc-interactive=""
          className={`pn-abc-score px-3 py-2 overflow-x-auto${canEdit && !editing ? ' cursor-pointer' : ''}`}
          title={canEdit && !editing ? t('abc.editHint') : undefined}
          onClick={canEdit && !editing ? openEdit : undefined}
        >
          <div ref={scoreRef} />
          {!shownCode.trim() && (
            <p className="py-3 text-center text-small text-pn-muted">{t('abc.empty')}</p>
          )}
        </div>

        {editing && (
          <div
            data-abc-interactive=""
            onMouseDown={(e) => e.stopPropagation()}
            className="border-t border-divider px-3 py-2.5 space-y-2"
          >
            <div
              ref={editorScrollRef}
              dir="ltr"
              className="max-h-72 min-h-28 overflow-y-auto overscroll-contain rounded-md border border-divider bg-surface-1 focus-within:ring-1 focus-within:ring-accent"
            >
              <div className="grid ps-11 pe-3 py-2">
                <div
                  aria-hidden="true"
                  className="pn-abc-lines pointer-events-none select-none whitespace-pre-wrap break-words font-mono text-body leading-relaxed text-transparent [grid-area:1/1]"
                >
                  {draftLines.map((line, idx) => {
                    const lineNo = idx + 1;
                    return (
                      <div
                        key={lineNo}
                        data-abc-line={lineNo}
                        {...(warningLineSet.has(lineNo) ? { 'data-warn': '' } : {})}
                      >
                        {line}
                        {'\u200b'}
                      </div>
                    );
                  })}
                </div>
                <textarea
                  ref={textareaRef}
                  dir="ltr"
                  rows={Math.max(4, draftLines.length)}
                  value={draft}
                  aria-label={t('abc.sourceLabel')}
                  {...NO_TEXT_ASSIST}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleTextareaKeyDown}
                  className="w-full resize-none overflow-hidden bg-transparent p-0 font-mono text-body leading-relaxed text-pn caret-pn focus:outline-none [grid-area:1/1]"
                />
              </div>
            </div>
            {firstWarning && (
              firstWarning.loc ? (
                <button
                  type="button"
                  onClick={() => jumpToWarning(firstWarning.loc!.line, firstWarning.loc!.col)}
                  className="flex items-start gap-1.5 text-start text-meta text-warning hover:underline"
                >
                  <Warning aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="break-words">{firstWarning.text}</span>
                </button>
              ) : (
                <p className="flex items-start gap-1.5 text-meta text-warning">
                  <Warning aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="break-words">{firstWarning.text}</span>
                </p>
              )
            )}
            <EditRow onSave={handleSave} onCancel={handleCancel} />
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}
