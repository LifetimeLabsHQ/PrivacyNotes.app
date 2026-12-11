/**
 * Reference modal for the plaintext Markdown folder, opened from the `?` button on the
 * folder toolbar. Other surfaces stay quiet: the folder path and icon carry the reminder.
 * Local disk security belongs to the device, so the copy states where the files live.
 */
import { useTranslation } from 'react-i18next';
import { FileMd, Robot, Book, GitBranch, Sparkle, Eye, ListChecks, Tag, Table, Laptop, CloudSlash, Brain } from '../icons';
import { MarkdownDefaultAppRow } from './MarkdownDefaultApp';
import { Button, FeaturePitch, Modal, PitchBadge } from '../ui';

/**
 * The pitch itself, without modal chrome, shared by `MarkdownExplainer` and
 * `MarkdownEmptyState` so both render one set of strings and one layout. `actions` sits
 * beside the tagline in the modal; the empty state omits it and places its pickers below.
 */
export function MarkdownPitch({ actions }: { actions?: React.ReactNode }) {
  const { t } = useTranslation('shell');
  return (
    <FeaturePitch
      banner={{
        tone: 'amber',
        icon: <Sparkle />,
        title: t('markdown.bannerTitle'),
        sub: t('markdown.bannerSub'),
        badge: <PitchBadge>{t('markdown.bannerFree')}</PitchBadge>,
      }}
      intro={t('markdown.explainIntro')}
      chips={[
        { icon: <Eye />, label: t('markdown.chipPreview') },
        { icon: <ListChecks />, label: t('markdown.chipTasks') },
        { icon: <Tag />, label: t('shell:tagsRail.tags') },
        { icon: <Table />, label: t('markdown.chipTables') },
      ]}
      uses={[
        { icon: <Robot />, label: t('markdown.useAgent') },
        { icon: <Book />, label: t('markdown.useObsidian') },
        { icon: <GitBranch />, label: t('markdown.useGit') },
      ]}
      // Storage boundary as a paired strip: local disk ownership beside
      // separation from the encrypted vault.
      facts={[
        { icon: <Laptop className="text-success" />, title: t('markdown.localTitle'), sub: t('markdown.localSub') },
        { icon: <CloudSlash className="text-danger" />, title: t('markdown.cloudTitle'), sub: t('markdown.cloudSub') },
      ]}
      tagline={{ icon: <Brain />, label: t('markdown.secondBrain') }}
      actions={actions}
      // OS default-app control for .md files. Renders nothing outside the
      // desktop app, appearing in both the explainer modal and the empty state
      // below the tagline.
      footer={<MarkdownDefaultAppRow />}
    />
  );
}

export function MarkdownExplainer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('shell');
  return (
    <Modal
      onClose={onClose}
      title={t('markdown.explainTitle')}
      icon={<FileMd />}
      className="max-w-md p-5 space-y-3 max-h-full overflow-y-auto"
    >
      {/* Reference card with a single dismiss action; the empty state renders
          the same pitch inline before a folder is picked. */}
      <MarkdownPitch
        actions={
          <Button action="done" variant="secondary" onClick={onClose} className="shrink-0">
            {t('markdown.explainDone')}
          </Button>
        }
      />
    </Modal>
  );
}
