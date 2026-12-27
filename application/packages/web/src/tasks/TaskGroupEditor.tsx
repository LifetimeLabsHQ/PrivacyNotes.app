import { taskFailure } from './taskError';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { ListChecks, Trash } from '../icons';
import { Button, Modal, ModalFooter, TextField } from '../ui';
import type { TaskPort } from '../notesView/useStandalone';
import { useTaskForm } from './useTaskForm';
import { countMembers } from './taskCommands';

export default function TaskGroupEditor({ group, port, onClose, onSaved }: {
  group: LocalNote | null;
  port: TaskPort;
  onClose: () => void;
  onSaved: (next: LocalNote, operation?: string) => void;
}) {
  const { t } = useTranslation('shell');
  const form = useTaskForm('group', group ?? undefined);
  const title = form.values.text ?? group?.title ?? '';
  const [members, setMembers] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const disabled = busy || !port.writable || !!group?.locked;
  async function run(write: () => Promise<void>) {
    if (disabled) return;
    setBusy(true);
    setError('');
    try { await write(); }
    catch (err) {
      setError(taskFailure(err, t, 'list'));
      setMembers(null);
    }
    finally { setBusy(false); }
  }
  async function save() {
    if (!title.trim()) return;
    if (group) {
      const result = await port.change([form.original ?? group], members === null ? { kind: 'edit', title } : { kind: 'trash', memberCount: members });
      onSaved(result.rows[0]!, result.operation);
    } else {
      const target = { kind: 'new' as const, id: form.id, title: title.trim(), spaceId: port.context().current };
      const [next] = await port.capture({ target, entries: [] }, false);
      onSaved(next!);
    }
  }
  const removing = members !== null;
  const cancel = () => removing ? setMembers(null) : onClose();
  return (
    <Modal title={t(removing ? 'standalone.removeList' : group ? 'standalone.list' : 'standalone.newList')}
      icon={<ListChecks />} className="max-w-sm p-5" escape={!busy} onClose={cancel} data-tasks-list-editor="">
      <form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); void run(save); }}>
        {removing ? (
          <p className="text-body text-pn">{t('standalone.removeMembers', { count: members })}</p>
        ) : (
          <>
            <TextField label={t('standalone.listName')} autoFocus value={title} maxLength={TITLE_MAX_LENGTH}
              onChange={e => form.change({ text: e.target.value })} disabled={disabled} />
            {group && (
              <Button icon={<Trash />} disabled={disabled} onClick={() => void run(async () => setMembers(await countMembers(group)))}>
                {t('noteOptionsMenu.trash')}
              </Button>
            )}
          </>
        )}
        {error && <p role="alert" className="text-small text-danger">{error}</p>}
        <ModalFooter>
          <Button action="cancel" disabled={busy} onClick={cancel} />
          <Button type="submit" action={removing ? 'delete' : group ? 'save' : 'create'}
            disabled={disabled || !title.trim()} data-tasks-list-confirm="" />
        </ModalFooter>
      </form>
    </Modal>
  );
}
