import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ArrowsClockwise, ClockCounterClockwise } from './icons';
import { formatInstant } from './intlFormat';
import { deriveTitleFromContent } from './notesViewUtils';
import { Badge, Button, Disclosure, Modal, ModalFooter } from './ui';
import type { NoteConflict } from './sync';
import { isStandaloneType } from './tasks/standaloneType';

const taskLabels: Record<string, string> = {
  tags: 'shell:tagsRail.tags', trashed: 'shell:pillars.trash', starred: 'shell:tagsRail.pinned',
  locked: 'notes:noteRow.readOnly', pinProtected: 'shell:tagsRail.sectionProtected',
  type: 'shell:quickAdd.syntax.type.label', folderId: 'shell:folders.chipUnfiled', archived: 'notes:noteRow.archived',
  spaceId: 'shell:spaces.label', groupId: 'settings:appearance.viewList', priority: 'shell:quickAdd.syntax.priority.label',
  checked: 'editor:completedTasks.title', done: 'editor:completedTasks.title', notes: 'shell:tagsRail.notes',
  steps: 'editor:callout.types.steps', history: 'shell:noteOptionsMenu.noteHistory', occurrence: 'shell:noteOptionsMenu.noteHistory',
  reminder: 'shell:noteOptionsMenu.schedule', suppression: 'shell:noteOptionsMenu.schedule',
};

type Props = {
  conflict: NoteConflict;
  onResolve: (resolution: 'local' | 'server' | 'both') => void;
};

/** A window that must be answered: no Escape, no X, no click outside. A
 *  dismiss used to count as "Use the other version", so one stray key threw
 *  this device's text away with no copy and no History entry. */
export function ConflictModal({ conflict, onResolve }: Props) {
  const { t } = useTranslation(['settings', 'shell', 'notes', 'editor']);
  const [showLocal, setShowLocal] = useState(false);
  const task = isStandaloneType(conflict.localNote.type) || isStandaloneType(conflict.serverType);
  const name = conflict.localNote.type === 'taskGroup' ? 'shell:standalone.listName' : 'shell:standalone.taskTitle';
  const changed = task && new Set(conflict.fieldConflicts?.map(key =>
    key === 'title' ? name : taskLabels[key] ?? 'shell:noteOptionsMenu.details'));

  // The body falls back through the same rule the notes list names a row by.
  // A raw slice printed the markdown and HTML of the first line at the user,
  // which is the one place it must not: this row is how they choose a
  // version. A form's body (a login, a drawing's scene) is JSON and names
  // nothing, so such a version is named by its title or as untitled.
  const preview = (title: string, body: string) =>
    deriveTitleFromContent({ ...conflict.localNote, title, body }) || t('common:state.untitled');
  const serverPreview = preview(conflict.serverTitle, conflict.serverBody);
  const localPreview = preview(conflict.localNote.title, conflict.localNote.body);

  const localDate = formatInstant(conflict.localNote.updatedAt, 'dateTime');
  const serverDate = formatInstant(conflict.serverUpdatedAt, 'dateTime');

  return (
    <Modal title={t('conflict.title')} icon={<ArrowsClockwise />} className="max-w-md p-6 space-y-4">

        {/* Explanation */}
        <p className="text-body text-pn-muted leading-relaxed">
          {changed ? (
            <>
              {t('conflict.taskChoice', { defaultValue: 'Choose one version or keep both.' })}
              {changed.size > 0 && <span className="mt-2 flex flex-wrap gap-1">
                {[...changed].map(key => <Badge key={key}>{t(key)}</Badge>)}
              </span>}
            </>
          ) : conflict.fieldConflicts ? (
            conflict.fieldConflicts.length
              ? t('conflict.fields', { labels: conflict.fieldConflicts.join(', ') })
              : t('conflict.fieldList')
          ) : <Trans
            i18nKey="settings:conflict.explanation"
            values={{ date: serverDate }}
            components={{ em: <span className="font-medium text-pn" /> }}
          />}
        </p>

        {/* Newer version card (will be kept) */}
        <div className="rounded-md border border-accent/30 bg-accent/10 p-3 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <Badge tone="info">{t('conflict.willBeKept')}</Badge>
            <span className="text-small text-pn-muted">{serverDate}</span>
          </div>
          <p className="text-pn truncate text-body">{serverPreview}</p>
        </div>

        {/* Expandable local version */}
        <Disclosure
          label={t('conflict.showLocal', { date: localDate })}
          open={showLocal}
          onOpenChange={setShowLocal}
        >
          <div className="rounded-md border border-divider p-3 space-y-1">
            <p className="text-pn truncate text-body">{localPreview}</p>
          </div>
        </Disclosure>

        {/* Actions */}
        <ModalFooter>
          <Button
            variant="secondary"
            icon={<ClockCounterClockwise aria-hidden="true" />}
            onClick={() => onResolve('local')}
          >
            {t('conflict.useMine')}
          </Button>
          <Button
            variant="primary"
            action="confirm"
            onClick={() => onResolve('server')}
          >
            {t('conflict.useNewer')}
          </Button>
          <Button
            variant="secondary"
            action="copy"
            onClick={() => onResolve('both')}
          >
            {t('conflict.keepBoth')}
          </Button>
        </ModalFooter>
    </Modal>
  );
}
