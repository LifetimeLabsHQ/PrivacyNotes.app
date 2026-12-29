import { taskFailure } from './taskError';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { ArrowDown, ArrowUp, ListChecks, Trash } from '../icons';
import { Button, DeleteButton, IconButton, Modal, ModalFooter, SETTINGS_EYEBROW, TextField } from '../ui';
import type { TaskPort } from '../notesView/useStandalone';
import { useTaskForm } from './useTaskForm';
import { listSections } from './taskViews';
import { countMembers } from './taskCommands';

export default function TaskGroupEditor({ group, port, onClose, onSaved, focusSection }: {
  focusSection?: string;
  group: LocalNote | null;
  port: TaskPort;
  onClose: () => void;
  onSaved: (next: LocalNote, operation?: string) => void;
}) {
  const { t } = useTranslation('shell');
  const form = useTaskForm('group', group ?? undefined);
  const title = form.values.text ?? group?.title ?? '';
  const [sections, setSections] = useState(() => {
    const existing = listSections(group ?? undefined);
    return focusSection === 'new' ? [...existing, { id: crypto.randomUUID(), title: '' }] : existing;
  });
  const invalid = !title.trim() || sections.some(s => !s.title.trim());
  function move(index: number, by: number) {
    const next = [...sections];
    next.splice(index + by, 0, ...next.splice(index, 1));
    setSections(next);
  }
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
    if (members === null && invalid) return;
    if (group) {
      const result = await port.change([form.original ?? group], members === null
        ? { kind: 'edit', title, sections: sections.map(s => ({ ...s, title: s.title.trim() })) }
        : { kind: 'trash', memberCount: members });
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
            <TextField label={t('standalone.listName')} autoFocus={!focusSection} value={title} maxLength={TITLE_MAX_LENGTH}
              onChange={e => form.change({ text: e.target.value })} disabled={disabled} />
            {group && (
              <section className="space-y-2">
                <h3 className={SETTINGS_EYEBROW}>{t('spaces.sectionsHeading')}</h3>
                {sections.map((section, i) => (
                  <div key={section.id} className="flex min-w-0 items-center gap-1">
                    <TextField size="sm" className="flex-1" data-tasks-section-name={section.id} value={section.title}
                      autoFocus={section.id === focusSection || !section.title} disabled={disabled} maxLength={TITLE_MAX_LENGTH}
                      aria-label={t('contacts.sectionName')} placeholder={t('contacts.sectionName')}
                      onChange={e => setSections(sections.map(s => s === section ? { ...s, title: e.target.value } : s))} />
                    {sections.length > 1 && (
                      <>
                        <IconButton label={t('editor:formatBar.moveUp')} disabled={disabled || !i} onClick={() => move(i, -1)}><ArrowUp /></IconButton>
                        <IconButton label={t('editor:formatBar.moveDown')} disabled={disabled || i === sections.length - 1} onClick={() => move(i, 1)}><ArrowDown /></IconButton>
                      </>
                    )}
                    {!disabled && <DeleteButton kind="remove" label={t('contacts.removeSectionNamed', { name: section.title })}
                      onConfirm={() => setSections(sections.filter(s => s !== section))} />}
                  </div>
                ))}
                <Button action="add" disabled={disabled} data-tasks-new-section=""
                  onClick={() => setSections([...sections, { id: crypto.randomUUID(), title: '' }])}>{t('contacts.addSection')}</Button>
              </section>
            )}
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
            disabled={disabled || (!removing && invalid)} data-tasks-list-confirm="" />
        </ModalFooter>
      </form>
    </Modal>
  );
}
