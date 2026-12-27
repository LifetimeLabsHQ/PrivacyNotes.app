import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TFunction } from 'i18next';
import { LinkSimple } from '../../icons';
import { EmptyState, PickerModal, Snackbar } from '../../ui';
import type { LocalNote } from '../../db';
import { PathGlyph, useItemLook } from '../../looks/LookGlyph';
import { typeGlyph } from '../../NoteRow';
import { deriveDisplayTitle } from '../../notesViewUtils';
import type { GraphModalProps, GraphToast } from './types';

export function NoteGlyph({ note }: { note: LocalNote }) {
  const { iconPaths: paths, icon } = useItemLook(note.id, note.tags, note.folderId);
  const { Icon, color } = typeGlyph(note.type);
  const cls = `shrink-0 ${icon ? '' : color}`;
  if (paths) return <PathGlyph paths={paths} size={16} className={cls} style={icon} />;
  return <Icon aria-hidden="true" className={cls} style={icon} />;
}

export function renderGraphLinkPicker(args: {
  linkPickerSource: LocalNote | null;
  linkPickerQuery: string;
  setLinkPickerQuery: (q: string) => void;
  linkPickerCandidates: readonly LocalNote[];
  onClose: () => void;
  onPickCandidate: (srcId: string, candId: string) => void;
  t: TFunction;
}): ReactNode {
  const {
    linkPickerSource,
    linkPickerQuery,
    setLinkPickerQuery,
    linkPickerCandidates,
    onClose,
    onPickCandidate,
    t,
  } = args;
  if (!linkPickerSource) return null;
  return (
    <PickerModal
      title={t('notes:graph.linkTo')}
      icon={<LinkSimple size={16} />}
      layer="z-[60]"
      maxHeight="max-h-[70vh]"
      onClose={onClose}
      search={{
        value: linkPickerQuery,
        onChange: setLinkPickerQuery,
        placeholder: t('notes:graph.linkToPlaceholder'),
        ariaLabel: t('notes:graph.linkToPlaceholder'),
      }}
    >
      {linkPickerCandidates.length === 0 ? (
        <EmptyState compact>{t('notes:graph.emptyGraphTitle')}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {linkPickerCandidates.map((cand) => (
            <li key={cand.id}>
              <button
                type="button"
                onClick={() => {
                  const srcId = linkPickerSource.id;
                  onClose();
                  onPickCandidate(srcId, cand.id);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-start text-body text-pn transition hover:bg-pn/5"
              >
                <NoteGlyph note={cand} />
                <span className="min-w-0 flex-1 truncate" dir="auto">
                  {deriveDisplayTitle(cand, false)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </PickerModal>
  );
}

export function renderGraphToastPortal(args: {
  toast: GraphToast | null;
  onUnlinkNotes: GraphModalProps['onUnlinkNotes'];
  setToast: (toast: GraphToast | null) => void;
  t: TFunction;
}): ReactNode {
  const { toast, setToast, t } = args;
  if (!toast) return null;
  return createPortal(
    <div className="fixed inset-x-0 bottom-0 z-[70] pointer-events-none">
      <div className="pointer-events-auto">
        <Snackbar
          actionLabel={toast.undo ? t('notes:editor.undo') : undefined}
          onAction={
            toast.undo
              ? () => {
                  const fn = toast.undo;
                  setToast(null);
                  fn?.(args.onUnlinkNotes);
                }
              : undefined
          }
        >
          {toast.message}
        </Snackbar>
      </div>
    </div>,
    document.body,
  );
}
