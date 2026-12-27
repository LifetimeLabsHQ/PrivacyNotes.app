import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, ModalFooter, Select } from '../ui';
import { ListChecks } from '../icons';
import type { LocalNote } from '../db';
import type { SpaceId } from '../spaceIds';
import type { TaskPort } from '../notesView/useStandalone';
import type { TaskBody } from './standaloneFormat';
import { standaloneOf } from './standaloneProjection';
import type { TaskAction } from './taskChanges';

// The same picker works with Spaces hidden. A named list retains its own
// stored assignment and moving across spaces requires an explicit choice.
export default function TaskMove({ port, owner, value, busy, onClose, apply }: {
  port: TaskPort;
  owner: LocalNote;
  value: TaskBody;
  busy: boolean;
  onClose: () => void;
  apply: (action: TaskAction) => Promise<void>;
}) {
  const { t } = useTranslation('shell');
  const [target, setTarget] = useState('');
  const spaces = new Set([value.spaceId, ...(port.context().spaces ?? []).map(s => s.id)]);
  type Choice = { name: string; spaceId: SpaceId; groupId: string | null };
  const choices = new Map<string, Choice>();
  for (const spaceId of spaces) {
    choices.set('inbox/' + spaceId, { name: t('standalone.inbox'), spaceId, groupId: null });
  }
  for (const group of port.notes) {
    if (group.type !== 'taskGroup' || group.trashed || group.deleted || group.archived ||
        group.locked || port.gated(group)) continue;
    const d = standaloneOf(group);
    if (d.kind === 'group') choices.set(group.id, { name: group.title, spaceId: d.value.spaceId, groupId: group.id });
  }
  const choice = choices.get(target);
  const crossing = choice && choice.spaceId !== value.spaceId;
  const move = async () => {
    if (!choice) return;
    await apply({ kind: 'move', spaceId: choice.spaceId, groupId: choice.groupId, confirmed: !!crossing,
      folderId: crossing ? null : owner.folderId ?? null });
    onClose();
  };
  return (
    <Modal title={t('standalone.moveList')} icon={<ListChecks />} layer="z-[60]" className="max-w-sm p-5 space-y-4"
      onClose={onClose} escape={!busy} data-tasks-picker="list">
      <Select className="w-full" value={target} onChange={e => setTarget(e.target.value)} aria-label={t('standalone.chooseList')}>
        <option value="" disabled>{t('standalone.chooseList')}</option>
        {[...choices].map(([key, c]) => (
          <option key={key} value={key} disabled={c.groupId === value.groupId && c.spaceId === value.spaceId}>
            {c.name} · {port.spaceName(c.spaceId)}
          </option>
        ))}
      </Select>
      {choice && (
        <div className="text-body">
          <p>{t('standalone.changeList', { list: choice.name, space: port.spaceName(choice.spaceId) })}</p>
          {crossing && owner.folderId && <p>{t('standalone.removeFolder')}</p>}
        </div>
      )}
      <ModalFooter>
        <Button action="cancel" disabled={busy} onClick={onClose} />
        <Button action="confirm" disabled={busy || !choice} onClick={() => void move()}>{t('standalone.moveTo')}</Button>
      </ModalFooter>
    </Modal>
  );
}
