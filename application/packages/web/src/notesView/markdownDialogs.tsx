import type { TFunction } from 'i18next';
import { ConfirmModal } from '../ConfirmModal';
import type { useMarkdownPillar } from './useMarkdownPillar';

type Pillar = ReturnType<typeof useMarkdownPillar>;
type DialogText = { t: TFunction<'notes'> };

export function renderMarkdownCopyPrompt(args: DialogText & Pick<Pillar, 'markdownCopyPrompt'>) {
  const { markdownCopyPrompt, t } = args;
  return markdownCopyPrompt && (
    <ConfirmModal
      title={t('shell:markdown.partialTitle')}
      confirmLabel={t('shell:markdown.saveToNotes')}
      variant="info"
      onConfirm={() => markdownCopyPrompt.answer(true)}
      onClose={() => markdownCopyPrompt.answer(false)}
    >
      {markdownCopyPrompt.many ? t('shell:markdown.partialMany') : t('shell:markdown.partialOne')}
    </ConfirmModal>
  );
}

export function renderMarkdownDelete(args: DialogText & Pick<Pillar, 'markdownDelete' | 'handleMarkdownDelete' | 'setMarkdownDelete'>) {
  const { markdownDelete, t, handleMarkdownDelete, setMarkdownDelete } = args;
  return markdownDelete && (
    <ConfirmModal
      title={t('shell:markdown.deleteTitle')}
      confirmLabel={t('common:actions.delete')}
      onConfirm={() => void handleMarkdownDelete(markdownDelete)}
      onClose={() => setMarkdownDelete(null)}
    >
      {t('shell:markdown.deleteBody', { name: markdownDelete.adapted.title })}
    </ConfirmModal>
  );
}

export function renderMarkdownDeleteMany(args: DialogText & Pick<Pillar,
  'markdownDeleteMany' | 'handleMarkdownDeleteMany' | 'setMarkdownDeleteMany'
>) {
  const { markdownDeleteMany, t, handleMarkdownDeleteMany, setMarkdownDeleteMany } = args;
  return markdownDeleteMany && (
    <ConfirmModal
      title={t('shell:markdown.deleteManyTitle', { count: markdownDeleteMany.length })}
      confirmLabel={t('common:actions.delete')}
      onConfirm={() => void handleMarkdownDeleteMany(markdownDeleteMany)}
      onClose={() => setMarkdownDeleteMany(null)}
    >
      {t('shell:markdown.deleteManyBody')}
    </ConfirmModal>
  );
}
