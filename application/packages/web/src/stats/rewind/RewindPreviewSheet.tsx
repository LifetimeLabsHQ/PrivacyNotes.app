import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../../db';
import { withoutDoodleData } from '../../doodle/doodleFence';
import { ArrowLeft, ArrowRight } from '../../icons';
import { formatDay } from '../../intlFormat';
import { stripToPlainText } from '../../notesViewUtils/previewText';
import { deriveDisplayTitle } from '../../notesViewUtils/titlesAndExcerpts';
import { Button, CloseButton } from '../../ui';
import { isVaultItemType } from '../../vaultExpiry';
import { PILLAR_LABEL_KEY } from './stage';
import type { PillarKey } from './types';

function pillarForType(type: LocalNote['type']): PillarKey {
  if (type === 'task' || type === 'taskItem' || type === 'taskGroup') return 'tasks';
  if (type === 'link') return 'bookmarks';
  if (type === 'journal') return 'journal';
  if (type === 'file') return 'files';
  if (type === 'drawing' || type === 'canvas' || type === 'doodle') return 'visuals';
  if (type === 'event') return 'calendar';
  if (type === 'contact') return 'contacts';
  return 'notes';
}

function previewLines(note: LocalNote): string[] {
  const raw = withoutDoodleData(note.body ?? '');
  const lines: string[] = [];
  let chars = 0;
  for (const part of raw.split(/\r?\n/)) {
    const clean = stripToPlainText(part).trim();
    if (!clean) continue;
    lines.push(clean);
    chars += clean.length;
    if (chars > 1400 || lines.length >= 18) break;
  }
  return lines;
}

export function RewindPreviewSheet({
  note, onClose, onOpenInEditor,
}: {
  note: LocalNote; onClose: () => void; onOpenInEditor: (id: string) => void;
}) {
  const { t } = useTranslation(['stats', 'shell', 'notes', 'settings']);
  if (note.deleted === 1 || note.trashed === 1 || note.archived === 1 || note.pinProtected === 1 || isVaultItemType(note.type)) {
    return null;
  }
  const title = deriveDisplayTitle(note);
  const created = note.createdAt ? formatDay(note.createdAt.slice(0, 10), 'date') : '';
  const pillar = pillarForType(note.type);
  const lines = previewLines(note);
  const rawLink = note.trackers?.link as { url?: unknown } | undefined;
  const url = typeof rawLink?.url === 'string' ? rawLink.url : '';
  const tags = (note.tags ?? []).filter(Boolean).slice(0, 6);

  return (
    <div
      className="rw-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="rw-preview-card">
        <div className="rw-preview-head">
          <div className="min-w-0">
            <div className="rw-preview-meta">
              <span>{t(PILLAR_LABEL_KEY[pillar])}</span>
              {created && <span>· {created}</span>}
            </div>
            <h3 className="rw-preview-title" dir="auto">{title}</h3>
          </div>
          <div className="rw-close-slot"><CloseButton onClick={onClose} /></div>
        </div>
        {url && <div className="rw-preview-url" dir="ltr">{url}</div>}
        <div className="rw-preview-body" dir="auto">
          {lines.length > 0
            ? lines.map((line, i) => <p key={i}>{line}</p>)
            : <p className="opacity-70">{t('stats:rewind.previewEmpty')}</p>}
        </div>
        {tags.length > 0 && (
          <div className="rw-chip-row">
            {tags.map((tag) => <span key={tag} className="rw-source-chip" dir="auto">#{tag}</span>)}
          </div>
        )}
        <div className="rw-preview-foot">
          <Button icon={<ArrowLeft />} className="rw-btn-ghost" onClick={onClose}>{t('stats:rewind.backToRewind')}</Button>
          <Button icon={<ArrowRight />} iconEnd onClick={() => onOpenInEditor(note.id)}>{t('stats:rewind.openInEditor')}</Button>
        </div>
      </div>
    </div>
  );
}
