import type { Editor as TipTapEditor } from '@tiptap/core';
import { NodeViewWrapper } from '@tiptap/react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { useTranslation } from 'react-i18next';
import { ContextMenu } from '../ContextMenu';
import type { useContextMenu } from '../ContextMenu';
import { FILE_NAME_MAX_LENGTH } from '../fileNames';
import { formatDuration } from '../formatDuration';
import { HoverLabel, ProTip } from '../HoverLabel';
import { activeLocale } from '../i18n';
import { Check, Copy, Download, Eye, MagicWand, Pause, PencilSimple, Play, SlidersHorizontal, TextT, Waveform, X } from '../icons';
import { InlineRenameField } from '../InlineRenameField';
import { cancelJob } from '../plugins/jobs';
import type { useJobs } from '../plugins/jobs';
import { cleanupSubjects } from '../plugins/pluginDoors';
import type { AudioAttrs } from '../plugins/pluginDoors';
import { timeLeft } from '../plugins/timeLeft';
import { IconUpgrade } from '../proMark';
import { suppressSoftKeyboard } from '../softKeyboard';
import { DeleteButton } from '../ui/DeleteButton';
import { Callout, FeedbackButton, Snackbar, Spinner } from '../ui/feedback';
import { RangeSlider } from '../ui/RangeSlider';
import { BUTTON_CONTENT, FilePreview, FileTypeIcon } from './FilePreview';
import { getAttachmentStore } from './store';
import type { PdfCoverImage } from './store';

// ------------------------------------------------------------------
// Action buttons
// ------------------------------------------------------------------

/** Icon-only, no border, hover background. The last one in a chip takes
 *  `tip="above-end"`, because the chip's end can be the screen's edge. */
function ActionButton({ onClick, label, disabled, tip = 'above', children }: {
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  label: string;
  disabled?: boolean;
  tip?: 'above' | 'above-end';
  children: React.ReactNode;
}) {
  return (
    <HoverLabel label={label} position={tip}>
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      disabled={disabled}
      aria-label={label}
      className={`shrink-0 w-[30px] h-[30px] rounded-md flex items-center justify-center transition cursor-pointer select-none text-pn-muted hover:text-accent hover:bg-pn/5 ${BUTTON_CONTENT} ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      }`}
    >
      {children}
    </button>
    </HoverLabel>
  );
}

/**
 * A labeled tool: what the file is for, or Download for a file nothing here
 * shows. Accent-tinted to read ahead of the quiet file icons. `compact` drops
 * the label when the phone row has no room (`useFitsRow`); `busy` is a running
 * job: a fill for how far it came, and a press cancels it.
 */
function ToolButton({ icon, label, onClick, compact, pro, disabled, busy }: {
  icon: React.ReactNode;
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  compact: boolean;
  pro?: boolean;
  disabled?: boolean;
  busy?: { fraction?: number; cancelLabel: string };
}) {
  const named = busy ? `${label} - ${busy.cancelLabel}` : label;
  const button = (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      disabled={disabled}
      aria-label={compact || busy ? named : undefined}
      className={`relative overflow-hidden shrink-0 inline-flex items-center justify-center gap-1.5 h-8 rounded-lg bg-accent/10 dark:bg-accent/20 text-accent-strong text-small font-medium whitespace-nowrap transition cursor-pointer select-none hover:bg-accent/15 dark:hover:bg-accent/30 ${
        compact ? 'w-8' : 'px-3'
      } ${BUTTON_CONTENT} ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
    >
      {busy?.fraction !== undefined && (
        <span aria-hidden="true" className="absolute inset-y-0 start-0 bg-accent/20 transition-[width]" style={{ width: `${Math.round(busy.fraction * 100)}%` }} />
      )}
      <span className="relative inline-flex">
        {icon}
        {pro && compact && (
          <span className="absolute -top-1.5 -end-2">
            <IconUpgrade size={11} />
          </span>
        )}
      </span>
      {!compact && <span className="relative">{label}</span>}
      {!compact && pro && <span className="relative inline-flex"><IconUpgrade size={12} /></span>}
      {!compact && busy && <X className="relative" />}
    </button>
  );
  if (compact || busy) {
    return <HoverLabel label={busy ? busy.cancelLabel : label} pro={!busy && !!pro} position="above">{button}</HoverLabel>;
  }
  return <ProTip pro={!!pro} position="above" className="inline-flex">{button}</ProTip>;
}

/**
 * How many labeled tools, counted from the end, show their icon only so the
 * tool row fits: the last drops its label first. The width each step needed
 * is kept, so a label returns only once it fits, with no flicker. Measured,
 * not a fixed breakpoint, because label length depends on the language.
 */
export function useFitsRow(ref: React.RefObject<HTMLDivElement | null>, signature: string, labels: number): number {
  const [dropped, setDropped] = useState(0);
  const needs = useRef<number[]>([]);
  useLayoutEffect(() => {
    needs.current = [];
    setDropped(0);
  }, [signature]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      if (el.clientWidth === 0) return;
      setDropped((d) => {
        if (el.scrollWidth > el.clientWidth + 1 && d < labels) {
          needs.current[d] = el.scrollWidth;
          return d + 1;
        }
        if (d > 0 && el.clientWidth >= (needs.current[d - 1] ?? Infinity)) return d - 1;
        return d;
      });
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, dropped, signature, labels]);
  return dropped;
}

type AttachmentChipRenderProps = {
  t: ReturnType<typeof useTranslation<'media'>>['t'];
  editor: TipTapEditor;
  deleteNode: () => void;
  selected: boolean;
  uuid: string | null;
  filename: string;
  mimetype: string;
  editable: boolean;
  canRename: boolean;
  downloading: boolean;
  downloadProgress?: number;
  error: string | null;
  localOnly: boolean;
  missingRemote: boolean;
  damaged: boolean;
  markDamaged: () => void;
  copied: boolean;
  playing: boolean;
  renaming: boolean;
  renameValue: string;
  setRenameValue: (value: string) => void;
  nameExt: string;
  startRename: () => void;
  commitRename: () => void;
  cancelRename: () => void;
  position: number;
  setPosition: (value: number) => void;
  duration: number;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  formatUnsupported: string | null;
  video: { open: boolean; toggle: () => void; mount: React.RefCallback<HTMLVideoElement>; reject: () => void } | null;
  thumbnailUrl: string | null;
  isImage: boolean;
  isPicture: boolean;
  isPdfFile: boolean;
  isMailFile: boolean;
  isTextFile: boolean;
  isRichDocFile: boolean;
  viewable: boolean;
  showPreview: boolean;
  tileOpens: boolean;
  playable: boolean;
  metaStr: string;
  pdfCover: PdfCoverImage | null;
  tileRef: React.RefObject<HTMLDivElement | null>;
  toolRowRef: React.RefObject<HTMLDivElement | null>;
  openViewer: () => void;
  handleDownload: () => Promise<void>;
  handleCopy: () => void;
  handleRetry: () => Promise<void>;
  handlePlayPause: () => Promise<void>;
  pdfEdit: (() => void) | null;
  pdfText: ((primary: 'copy' | 'add') => void) | null;
  hasTextTool: boolean;
  openTextMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
  audioText: (() => void) | null;
  audioClean: (() => void) | null;
  primaryDownload: boolean;
  proMark: boolean;
  cleaning: boolean;
  labelCount: number;
  dropped: number;
  cleanJob: ReturnType<typeof useJobs>[number] | undefined;
  cleanStarted: React.RefObject<{ at: number; done: number } | null>;
  cleanProgress: { done: number; total: number } | undefined;
  cleanLeft: number | null;
  cleanNotice: React.ReactNode;
  textNotice: string | null;
  cleanUndo: AudioAttrs | null;
  undoClean: () => void;
  pdfUndo: AudioAttrs | null;
  undoPdfEdit: () => void;
  menu: ReturnType<typeof useContextMenu>;
};

export function renderAttachmentChip({
  t,
  editor,
  deleteNode,
  selected,
  uuid,
  filename,
  mimetype,
  editable,
  canRename,
  downloading,
  downloadProgress,
  error,
  localOnly,
  missingRemote,
  damaged,
  markDamaged,
  copied,
  playing,
  renaming,
  renameValue,
  setRenameValue,
  nameExt,
  startRename,
  commitRename,
  cancelRename,
  position,
  setPosition,
  duration,
  audioRef,
  formatUnsupported,
  video,
  thumbnailUrl,
  isImage,
  isPicture,
  isPdfFile,
  isMailFile,
  isTextFile,
  isRichDocFile,
  viewable,
  showPreview,
  tileOpens,
  playable,
  metaStr,
  pdfCover,
  tileRef,
  toolRowRef,
  openViewer,
  handleDownload,
  handleCopy,
  handleRetry,
  handlePlayPause,
  pdfEdit,
  pdfText,
  hasTextTool,
  openTextMenu,
  audioText,
  audioClean,
  primaryDownload,
  proMark,
  cleaning,
  labelCount,
  dropped,
  cleanJob,
  cleanStarted,
  cleanProgress,
  cleanLeft,
  cleanNotice,
  textNotice,
  cleanUndo,
  undoClean,
  pdfUndo,
  undoPdfEdit,
  menu,
}: AttachmentChipRenderProps) {
  // On the file card the frame carries the border and the row becomes its
  // footer; everywhere else the row is the whole chip.
  const frameTone = selected
    ? 'border-accent'
    : error ? 'border-danger/40' : 'border-divider';
  const rowClass = showPreview
    ? `px-3.5 py-3 border-t transition ${
        selected ? 'border-accent bg-accent/10 dark:bg-accent/20' : 'border-divider'
      }`
    : `p-3 rounded-xl border transition ${
        selected
          ? 'border-accent bg-accent/10 dark:bg-accent/20'
          : 'border-divider bg-surface-2'
      } ${error ? 'border-danger/40' : ''}`;

  const tileContent = isImage && thumbnailUrl && !showPreview ? (
    <img
      src={thumbnailUrl}
      // The name stands beside it, so a picture that opens needs no alt of its own.
      alt={isPicture ? '' : filename || t('attachment.imageAlt')}
      draggable={false}
      className="block w-full h-full rounded-lg object-cover !m-0"
    />
  ) : pdfCover && !showPreview ? (
    <img
      src={pdfCover.url}
      alt=""
      draggable={false}
      className="block max-w-[40px] max-h-[40px] !m-0 bg-white border border-divider"
    />
  ) : (
    <FileTypeIcon
      mime={mimetype || (isPdfFile ? 'application/pdf' : 'application/octet-stream')}
      text={isTextFile || isRichDocFile}
      size={showPreview ? 18 : 20}
    />
  );
  const tileFace = 'w-full h-full rounded-lg bg-track flex items-center justify-center text-pn-muted';

  // ---- Tools ----
  // Two kinds. Labeled tools say what the file is for;
  // file tools (Download, Rename, Copy, Delete) are quiet icons, beside the
  // name on a wide chip and at the end of the tool row on a narrow one, so
  // nothing wraps and nothing hides in a menu. Spec: pattern 108.
  // The tool at `index` (0-based, in row order) shows its icon only.
  const iconOnly = (index: number) => index >= labelCount - dropped;
  const labeled: React.ReactNode[] = [];
  if (viewable) labeled.push(<ToolButton key="view" icon={<Eye />} label={t('attachment.view')} compact={iconOnly(labeled.length)} onClick={openViewer} />);
  if (pdfEdit) labeled.push(<ToolButton key="pdfEdit" icon={<SlidersHorizontal />} label={t('common:actions.edit')} pro={proMark} compact={iconOnly(labeled.length)} onClick={pdfEdit} />);
  if (hasTextTool) labeled.push(<ToolButton key="text" icon={<TextT />} label={t('text')} pro={Boolean(pdfText) && proMark} compact={iconOnly(labeled.length)} onClick={openTextMenu} />);
  if (video) labeled.push(
    <ToolButton key="video" icon={video.open ? <X /> : <Play weight="fill" />}
      label={video.open ? t('common:actions.close') : t('attachment.play')} compact={iconOnly(labeled.length)} onClick={video.toggle} />,
  );
  const busy = downloadProgress !== undefined && downloadProgress < 1
    ? { fraction: downloadProgress, cancelLabel: t('common:actions.cancel') } : undefined;
  if (primaryDownload) labeled.push(
    <ToolButton key="download" icon={busy ? <Spinner /> : <Download />} label={t('common:updateToast.download')}
      compact={iconOnly(labeled.length)} busy={busy} disabled={downloading && !busy} onClick={() => void handleDownload()} />,
  );
  if (audioText) labeled.push(<ToolButton key="voice" icon={<Waveform />} label={t('transcribe')} compact={iconOnly(labeled.length)} onClick={audioText} />);
  if (cleaning && cleanJob) {
    labeled.push(
      <ToolButton
        key="clean"
        icon={<Spinner />}
        label={cleanJob.status === 'waiting'
          ? t('importExport:upload.statusWaiting')
          : cleanLeft !== null
            ? `${t('removingNoise')} · ${t('timeLeft', { time: timeLeft(cleanLeft, activeLocale()) })}`
            : t('removingNoise')}
        compact={iconOnly(labeled.length)}
        busy={{ fraction: cleanProgress && cleanProgress.total > 0 ? cleanProgress.done / cleanProgress.total : undefined, cancelLabel: t('common:actions.cancel') }}
        onClick={() => {
          cancelJob(cleanJob.id);
          cleanupSubjects.delete(cleanJob.id);
          cleanStarted.current = null;
        }}
      />,
    );
  } else if (audioClean) {
    labeled.push(<ToolButton key="clean" icon={<MagicWand />} label={t('settings:plugins.cleanup.title')} pro={proMark} compact={iconOnly(labeled.length)} onClick={audioClean} />);
  }
  const fileTools = (
    <>
      {!primaryDownload && (
        <ActionButton onClick={() => void handleDownload()} disabled={downloading && !busy} label={busy?.cancelLabel ?? t('common:updateToast.download')}>
          {busy ? <X /> : <Download />}
        </ActionButton>
      )}
      {canRename && (
        <ActionButton onClick={startRename} label={t('common:actions.rename')}>
          <PencilSimple />
        </ActionButton>
      )}
      <ActionButton onClick={handleCopy} label={copied ? t('auth:createPhrase.copied') : t('common:actions.copy')} tip={editable ? 'above' : 'above-end'}>
        {copied ? <Check className="text-success" /> : <Copy />}
      </ActionButton>
      {editable && (
        <>
          <span aria-hidden="true" className="w-px h-4 mx-1 bg-divider" />
          <DeleteButton label={t('common:actions.delete')} confirmLabel={t('common:actions.deleteConfirm')} onConfirm={deleteNode} />
        </>
      )}
    </>
  );

  const row = (
    <div className={rowClass}>
      {/* ---- Header: tile, name, file tools (wide) ---- */}
      <div className="flex items-center gap-3">
        {/* A picture or a PDF opens from its tile, the way a thumbnail does
            everywhere; View is the same action for the keyboard and a
            screen reader, so that tile keeps out of the tab order. A
            recording's tile is its Play button. */}
        <div
          ref={tileRef}
          aria-hidden={tileOpens ? 'true' : undefined}
          className={`shrink-0 ${showPreview ? 'w-9 h-9' : 'w-12 h-12'}`}
        >
          {tileOpens ? (
            <HoverLabel label={t('attachment.view')} position="above" className="w-full h-full">
              <button
                type="button"
                tabIndex={-1}
                // A tap must not raise the keyboard on its way into the
                // viewer: the same suppression the picture node arms.
                onPointerDown={(e) => { if (e.pointerType !== 'mouse') suppressSoftKeyboard(editor.view.dom); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.stopPropagation(); openViewer(); }}
                className={`${tileFace} ${isMailFile || isTextFile || isRichDocFile ? 'cursor-pointer' : 'cursor-zoom-in'} transition hover:ring-2 hover:ring-accent/60 ${BUTTON_CONTENT}`}
              >
                {tileContent}
              </button>
            </HoverLabel>
          ) : playable ? (
            <HoverLabel label={playing ? t('attachment.pause') : t('attachment.play')} position="above" className="w-full h-full">
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.stopPropagation(); handlePlayPause(); }}
                aria-label={playing ? t('attachment.pause') : t('attachment.play')}
                className={`w-full h-full rounded-lg flex items-center justify-center bg-accent/10 dark:bg-accent/20 text-accent hover:bg-accent/15 dark:hover:bg-accent/30 transition cursor-pointer ${BUTTON_CONTENT}`}
              >
                {playing ? <Pause size={22} /> : <Play size={22} weight="fill" />}
              </button>
            </HoverLabel>
          ) : (
            <div className={tileFace}>{tileContent}</div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          {renaming ? (
            <div className="flex items-baseline gap-1">
              <InlineRenameField
                value={renameValue}
                onValueChange={setRenameValue}
                onCommit={commitRename}
                onCancel={cancelRename}
                onClick={(e) => e.stopPropagation()}
                // Stop the press reaching the chip WITHOUT preventing it: the
                // sibling buttons prevent their mousedown to keep the node
                // from being dragged, and doing that here would kill the
                // caret. The drag is refused at dragstart instead.
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                draggable={false}
                onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                maxLength={FILE_NAME_MAX_LENGTH}
                placeholder={t('attachment.renamePlaceholder')}
                aria-label={t('attachment.renamePlaceholder')}
                className="min-w-0 flex-1 bg-transparent border-b border-accent/50 focus:border-accent outline-none text-body font-medium text-pn"
              />
              {nameExt && (
                <span dir="ltr" className="shrink-0 text-body text-pn-muted">
                  .{nameExt}
                </span>
              )}
            </div>
          ) : (
            <div className="text-body font-medium text-pn truncate" dir="auto">
              {filename || t('attachment.fallbackName')}
            </div>
          )}
          <div className="text-small text-pn-muted truncate">
            {formatUnsupported && (
              <span className="text-warning">{formatUnsupported}</span>
            )}
            {!formatUnsupported && metaStr}
            {localOnly && (
              <span className="text-warning ms-1">
                {t('attachment.localOnly')}
              </span>
            )}
            {missingRemote && (
              <span className="text-warning ms-1">
                {t('attachment.notUploaded')}
              </span>
            )}
          </div>
          {downloading && (
            <div className="text-meta text-accent mt-0.5 leading-tight">
              {t('attachment.downloadingStatus')}{downloadProgress !== undefined && ' ' + Math.floor(downloadProgress * 100) + '%'}
            </div>
          )}
          {error && <div className="text-meta text-danger mt-0.5 leading-tight break-words">{error}</div>}
          {/* The WHY, always visible - a tooltip is unreachable on touch,
              and this sits outside the truncating meta line so it can wrap. */}
          {localOnly && (
            <div className="text-meta text-warning mt-0.5 leading-tight">
              {t('attachment.localOnlyTip')}
            </div>
          )}
          {/* Other-device counterpart of localOnlyTip: same always-visible
              amber line, same reasons (no hover on touch, truncation). */}
          {missingRemote && (
            <div className="text-meta text-warning mt-0.5 leading-tight">
              {/* Fig 9: for an account in its own storage a full plan is not the reason. */}
              {getAttachmentStore()?.inOwnStorageNow() ? t('ownStorage:app.fileNotUploadedTip') : t('attachment.notUploadedTip')}
            </div>
          )}

        </div>

        {renaming ? (
          <div className="shrink-0 flex items-center gap-0.5">
            <ActionButton onClick={commitRename} label={t('attachment.saveName')}>
              <Check className="text-accent" />
            </ActionButton>
            <ActionButton onClick={cancelRename} label={t('common:actions.cancel')} tip="above-end">
              <X />
            </ActionButton>
          </div>
        ) : (
          <div className="hidden @[30rem]/chip:flex shrink-0 items-center gap-0.5">{fileTools}</div>
        )}
      </div>

          {/* ---- Seek (audio only) ----
              Rendered at rest rather than on first play, so the note does
              not reflow under the reader. It is inert until the file is
              loaded, because filling it in advance would mean decrypting
              every recording in the note on open. */}
          {playable && (
            <div className="flex items-center gap-2 mt-2.5">
              <span className="shrink-0 text-meta text-pn-muted tabular-nums">
                {formatDuration(position)}
              </span>
              {/* Before the first play the length is unknown: a bare track,
                  not a disabled grey thumb parked at 0. */}
              {duration <= 0 ? (
                <div aria-hidden="true" className="flex-1 h-1 rounded-full bg-track" />
              ) : (
              <RangeSlider
                min={0}
                max={duration}
                step={0.1}
                value={Math.min(position, duration)}
                onChange={(e) => {
                  const next = parseFloat(e.target.value);
                  setPosition(next);
                  if (audioRef.current) audioRef.current.currentTime = next;
                }}
                onClick={(e) => e.stopPropagation()}
                // Same reasoning as the rename field: stop the press without
                // preventing it, or the thumb cannot be grabbed at all.
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                draggable={false}
                onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                aria-label={t('attachment.seek')}
                aria-valuetext={formatDuration(position)}
                className="flex-1"
              />
              )}
              <span className="shrink-0 text-meta text-pn-muted tabular-nums">
                {duration > 0 ? formatDuration(duration) : '--:--'}
              </span>
            </div>
          )}

      {video?.open && (
        // Captions come from the user's file. There is no separate text track to attach.
        // oxlint-disable-next-line jsx-a11y/media-has-caption
        <video
          ref={video.mount}
          controls playsInline disablePictureInPicture disableRemotePlayback controlsList="nodownload noremoteplayback"
          aria-label={filename || t('attachment.fallbackName')}
          className="block w-full max-h-[60vh] mt-2.5 rounded-lg bg-black"
          onError={video.reject}
          // A device can decode the audio track alone without reporting a media error.
          onLoadedData={(e) => { if (!e.currentTarget.videoWidth) video.reject(); }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        />
      )}

      {/* ---- Tool row: labeled tools, then the file tools on a narrow chip ---- */}
      {!renaming && (
        <div
          ref={toolRowRef}
          className={`flex items-center gap-1.5 mt-2.5 ${labeled.length ? '' : '@[30rem]/chip:hidden'}`}
        >
          {labeled}
          <span className="flex-1" />
          <div className="flex @[30rem]/chip:hidden shrink-0 items-center gap-0.5">{fileTools}</div>
        </div>
      )}
    </div>
  );

  const damagedNotice = (
    <Callout
      tone="danger"
      action={
        <FeedbackButton
          action="retry"
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onClick={(e) => { e.stopPropagation(); void handleRetry(); }}
          className={BUTTON_CONTENT}
        >
          {t('auth:signIn.tryAgain')}
        </FeedbackButton>
      }
    >
      {t('attachment.damaged')}
    </Callout>
  );

  return (
    <NodeViewWrapper
      // my-6 (24px) is one line of body copy (15px x 1.7). With the ghost
      // paragraph gone, this margin IS the gap between stacked chips - 12px
      // read as a solid block, and the old two-line crater was 75px.
      className="encrypted-attachment-wrapper @container/chip my-6 leading-none"
      // Same defect as EncryptedImage: the node spec sets draggable: true, but
      // a React node view also needs this attribute or TipTap never starts the
      // drag. Fixed together because the two are the media-block pair
      // everywhere else (MEDIA_NODE_NAMES, MediaGapCleaner), and an attachment
      // chip that cannot be reordered is the same bug.
      data-drag-handle
    >
      {showPreview && uuid ? (
        <div className={`rounded-xl border overflow-hidden bg-surface-2 transition ${frameTone}`}>
          {damaged
            ? <div className="p-3">{damagedNotice}</div>
            : <FilePreview uuid={uuid} pdf={isPdfFile} mail={isMailFile} text={isTextFile} richDoc={isRichDocFile} name={filename || ''} mime={mimetype || ''} onOpen={openViewer} onDamaged={markDamaged} />}
          {row}
        </div>
      ) : (
        <>
          {row}
          {damaged && <div className="mt-2">{damagedNotice}</div>}
        </>
      )}
      {cleanNotice && <div className="mt-2">{cleanNotice}</div>}
      {textNotice && <Snackbar>{textNotice}</Snackbar>}
      {cleanUndo && (
        <Snackbar actionLabel={t('notes:editor.undo')} onAction={undoClean}>
          {t('noiseRemoved')}
        </Snackbar>
      )}
      {pdfUndo && (
        <Snackbar actionLabel={t('notes:editor.undo')} onAction={undoPdfEdit}>
          {t('pdfEdit.updated')}
        </Snackbar>
      )}
      <ContextMenu state={menu.state} onClose={menu.close} />
    </NodeViewWrapper>
  );
}
