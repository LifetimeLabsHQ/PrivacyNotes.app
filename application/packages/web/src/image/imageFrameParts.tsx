import type { PointerEvent as ReactPointerEvent } from 'react';
import type { TFunction } from 'i18next';
import { HoverLabel } from '../HoverLabel';
import { isMac } from '../devices';
import { openLinkHref } from '../editorLinks';
import { LinkSimple, Notches } from '../icons';
import { intlLocale } from '../languages';
import { Callout, FeedbackButton } from '../ui/feedback';
import { keepEditorFocus } from './ImageToolbar';

export function renderImageLoadStatus({
  t,
  loading,
  damaged,
  error,
  ownMiss,
  handleRetry,
}: {
  t: TFunction<'media'>;
  loading: boolean;
  damaged: boolean;
  error: string | null;
  ownMiss: 'unreachable' | 'notUploaded' | null;
  handleRetry: () => Promise<void>;
}) {
  return (
    <>
        {loading && (
          <div className="flex items-center justify-center bg-track rounded-md p-8 text-pn-muted text-body">
            {t('image.loading')}
          </div>
        )}
        {damaged && (
          <Callout
            tone="danger"
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {t('attachment.damaged')}
          </Callout>
        )}
        {error && ownMiss === 'unreachable' ? (
          // Fig 9: the storage the account's files are in did not answer. A
          // retry, no alarm: the picture is waiting, not lost.
          <Callout
            tone="warning"
            title={t('ownStorage:app.pictureUnreachable')}
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {t('ownStorage:app.pictureNotHere')}
          </Callout>
        ) : error && ownMiss === 'notUploaded' ? (
          // Fig 9: not in the storage yet; the device it was added on sends it. A full plan is not the reason here.
          <Callout title={t('attachment.notUploaded')}>{t('ownStorage:app.pictureNotUploaded')}</Callout>
        ) : error && (
          <Callout
            tone="danger"
            action={
              <FeedbackButton
                action="retry"
                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); void handleRetry(); }}
              >
                {t('auth:signIn.tryAgain')}
              </FeedbackButton>
            }
          >
            {error}
          </Callout>
        )}
    </>
  );
}

export function renderImageFrameOverlays({
  t,
  editor,
  safeHref,
  textAlign,
  selected,
  tapped,
  dragWidth,
  handleResizeStart,
  handleResizeMove,
  handleResizeEnd,
}: {
  t: TFunction<'media'>;
  editor: { isEditable: boolean; storage: unknown };
  safeHref: string | null;
  textAlign: string | null | undefined;
  selected: boolean;
  tapped: boolean;
  dragWidth: number | null;
  handleResizeStart: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  handleResizeMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  handleResizeEnd: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const isRtl = document.documentElement.dir === 'rtl';
  // .pn-image-link-badge-wrap sits at inline-start (left in LTR, right in RTL),
  // while .pn-image-link-badge-right pins physical right in both directions.
  const linkOnPhysicalRight = textAlign === 'right' || isRtl;
  // .pn-image-resize sits at inline-end (right in LTR, left in RTL), while
  // .pn-image-resize-left pins physical left in both directions.
  const resizeOnPhysicalLeft = textAlign === 'right' || isRtl;
  return (
    <>
            {safeHref && (
              <div
                className={`pn-image-link-badge-wrap${textAlign === 'right' ? ' pn-image-link-badge-right' : ''}`}
                contentEditable={false}
                suppressContentEditableWarning
              >
                <HoverLabel
                  label={t('editor:link.menuOpen')}
                  keys={isMac() ? '⌘-click' : 'Ctrl-click'}
                  position={linkOnPhysicalRight !== isRtl ? 'start' : 'end'}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t('editor:link.menuOpen')}
                    className="pn-image-link-badge"
                    onPointerDown={keepEditorFocus}
                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openLinkHref(editor, safeHref);
                    }}
                  >
                    <LinkSimple size={13} aria-hidden="true" />
                  </button>
                </HoverLabel>
              </div>
            )}
            {(selected || tapped) && editor.isEditable && (
              <>
                {/* A button so ProseMirror leaves its events alone (TipTap's
                    NodeView.stopEvent); out of the Tab order, since the percent
                    field does the same job from the keyboard. */}
                <div className={`pn-image-resize${textAlign === 'right' ? ' pn-image-resize-left' : ''}`}>
                  {/* The tip sits beside the handle on the picture's side, so it
                      stays inside the picture's box; hidden while it drags. */}
                  <HoverLabel
                    label={t('image.resizeHint')}
                    position={resizeOnPhysicalLeft !== isRtl ? 'end' : 'start'}
                    disabled={dragWidth !== null}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={t('image.resizeHint')}
                      className="pn-resize-plate pn-image-resize-button"
                      onPointerDown={handleResizeStart}
                      onPointerMove={handleResizeMove}
                      onPointerUp={handleResizeEnd}
                      onPointerCancel={handleResizeEnd}
                      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      onDragStart={(e) => e.preventDefault()}
                    >
                      <Notches />
                    </button>
                  </HoverLabel>
                </div>
                {dragWidth !== null && (
                  <span className={`pn-image-resize-value${textAlign === 'right' ? ' pn-image-resize-left' : ''}`}>
                    {(dragWidth / 100).toLocaleString(intlLocale(), { style: 'percent' })}
                  </span>
                )}
              </>
            )}
    </>
  );
}
