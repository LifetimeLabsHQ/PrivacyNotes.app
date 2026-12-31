import { taskFailure } from './taskError';
import { TOUCH_TARGET } from '../touchTarget';
import { lazyModal } from '../chunkLoad';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { Archive, ArrowCounterClockwise, ClockCounterClockwise, iconOpenInTab, Kanban, ListChecks, Lock, LockOpen, NotePencil, PencilSimpleSlash,
  PILLAR_GLYPHS, Shield, Trash, Tray, WarningCircle } from '../icons';
import { Button, ButtonRow, CloseButton, Modal, ModalFooter, Select, SETTINGS_EYEBROW, TaskCheckbox, TextField } from '../ui';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { startPinKeepAlive } from '../pinKeepAlive';
import { useIsPhoneLayout } from '../useIsMobile';
import { ReminderPermissionControl, useReminderPermission } from '../notesView/useReminders';
import { IconUpgrade } from '../proMark';
import { taskAlertPassed } from '../taskReminderSyntax';
import { taskDoneFullLabel } from '../taskReminderText';
import type { TaskPort } from '../notesView/useStandalone';
import type { TaskAction, TaskFields as Changes } from './taskChanges';
import { listSections, type TaskRow } from './taskViews';
import { useTaskForm } from './useTaskForm';
import { setVaultLeaveGuard } from '../editorMergeGuard';
import { TaskFields, type FieldChange } from './TaskFields';
import { TaskNotes, TaskSteps, TaskTags } from './TaskEditor';
import { sameTaskRevision, standaloneOf } from './standaloneProjection';
import { canOpenTaskTab, useSourceName } from './TaskRows';

const TaskMove = lazyModal(() => import('./TaskMove').then(m => m.default));

type Props = {
  port: TaskPort;
  owner: LocalNote;
  today: string;
  groups: ReadonlyMap<string, LocalNote>;
  row?: TaskRow;
  steps?: boolean;
  embedded?: boolean;
  newTabButton?: ReactNode;
  onClose: () => void;
  onSaved: (operation?: string) => void;
  onCompleted?: () => void;
  onOpenSource?: (source: TaskRow) => void;
  onOpenTab?: (row: TaskRow) => void;
  onChange?: (field: FieldChange) => void;
};

function Container({ children, close, busy, embedded, newTabButton, title }: {
  children: ReactNode; close: () => void; busy?: boolean; embedded?: boolean; newTabButton?: ReactNode; title: string;
}) {
  const phone = useIsPhoneLayout();
  return (
    <Modal placement="end" embedded={embedded} embeddedClassName="flex min-h-0 min-w-0 flex-1 flex-col"
      data-tasks-detail={embedded ? 'pane' : phone ? 'phone' : 'side'} header="bar" icon={<PILLAR_GLYPHS.tasks />}
      title={title} onClose={close} escape={!busy} closeOnBackdrop={!busy}
      className="flex min-h-0 flex-col overflow-hidden md:max-w-md">
      {embedded && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-divider px-4 py-2">
          <h2 className="min-w-0 flex-1 truncate text-heading font-semibold text-pn">{title}</h2>
          {newTabButton}
          <CloseButton onClick={close} disabled={busy} />
        </div>
      )}
      {children}
    </Modal>
  );
}

export default function TaskDetail(props: Props) {
  const { port, owner, embedded, onClose } = props;
  const { t } = useTranslation('shell');
  const shielded = !port.open || port.gated(owner);
  const protect = port.protected(owner);
  const ids = port.openTasks;
  useLayoutEffect(() => {
    ids.add(owner.id);
    return () => { ids.delete(owner.id); };
  }, [ids, owner.id]);
  useEffect(() => {
    if (!shielded && protect) return startPinKeepAlive(port.pinTimeout);
  }, [shielded, protect, port.pinTimeout]);
  if (shielded) return (
    <Container close={onClose} embedded={embedded} newTabButton={props.newTabButton} title={t('standalone.detail')}>
      <div className="my-auto px-5 text-center">
        <Button icon={<LockOpen />} onClick={() => port.unlock(owner)}>{t('standalone.unlock')}</Button>
      </div>
    </Container>
  );
  return <Contents {...props} />;
}

function AlertStatus({ port, past }: { port: TaskPort; past: boolean }) {
  const { t } = useTranslation(['shell', 'settings']);
  const permission = useReminderPermission();
  const needsPro = port.writable && !port.scope.access()?.paid;
  if (!past && !needsPro && permission === 'granted') return null;
  const message = past ? t('standalone.reminderPast') : needsPro ? t('standalone.alertsPro')
    : permission === 'denied' ? t('settings:calendar.permissionDenied')
      : permission === 'unsupported' ? t('standalone.noNotifications') : '';
  return (
    <div data-tasks-alert-status={past ? 'past' : needsPro ? 'pro' : permission} className="space-y-2">
      {message && <p role="status" className="flex gap-1 text-small text-pn-muted"><WarningCircle className="shrink-0" aria-hidden="true" />{message}</p>}
      {!past && (needsPro
        ? <Button variant="upgrade" icon={<IconUpgrade aria-hidden="true" />} onClick={port.upgrade}>{t('settings:plan.upgradeToPro')}</Button>
        : <ReminderPermissionControl />)}
    </div>
  );
}

function Contents({ port, owner, row, today, groups, steps: finish, embedded, newTabButton, onClose, onSaved, onCompleted, onOpenSource, onOpenTab, onChange }: Props) {
  const { t } = useTranslation(['shell', 'notes', 'editor', 'common']);
  const sourceName = useSourceName();
  const [opened, setOpened] = useState(owner);
  const form = useTaskForm('detail', opened);
  const start = form.original ?? opened;
  const { patch = {}, step: newStep = '' } = form.values;
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<'discard' | 'steps' | 'move' | 'trash' | 'history' | null>(finish ? 'steps' : null);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const source = row && !row.task.standalone ? row : null;
  const decoded = source ? null : standaloneOf(start);
  const value = decoded?.kind === 'task' ? decoded.value : null;
  const past = row?.task.standalone?.history ? value?.history?.find(h => h.occurrence === row.task.lineIdx) : undefined;
  // The notes query can still be showing the pre-write revision when change resolves.
  const [savingFrom, setSavingFrom] = useState<LocalNote>();
  const revisionChanged = !sameTaskRevision(owner, start) && !(savingFrom && sameTaskRevision(owner, savingFrom));
  const sections = listSections(value?.groupId ? groups.get(value.groupId) : undefined);
  const sectionId = patch.sectionId === undefined ? value?.sectionId : patch.sectionId;
  const available = !busy && !revisionChanged && !owner.locked;
  const edit = available && port.writable && !past && !owner.trashed && !owner.archived && !!value;
  const dirty = !!Object.keys(patch).length || !!newStep;
  const pendingLeave = useRef<(() => void) | null>(null);
  const releaseGuard = useRef<(() => void) | null>(null);
  const guardId = embedded ? owner.id : '';
  useLayoutEffect(() => {
    if (!dirty) return;
    const ask = (proceed: () => void) => {
      if (!busy && !submitting.current) {
        pendingLeave.current = proceed;
        setPrompt('discard');
      }
      return true;
    };
    setVaultLeaveGuard(ask, undefined, guardId, form.reset);
    const release = () => {
      setVaultLeaveGuard(null, ask, guardId);
      releaseGuard.current = null;
    };
    releaseGuard.current = release;
    return release;
  }, [dirty, busy, guardId, form.reset]);
  useLayoutEffect(() => {
    if (!dirty && !busy && !prompt && !form.original && revisionChanged) setOpened(owner);
  }, [dirty, busy, prompt, form.original, revisionChanged, owner]);
  const update = (fields: Changes) => { form.change({ patch: { ...patch, ...fields } }); setError(''); };
  const fields = past ?? value ?? source?.task;
  const steps = patch.steps ?? (past ?? value)?.steps ?? [];
  const notes = patch.notes ?? value?.notes ?? '';
  const checked = !!(past || value?.checked || source?.task.checked);
  const title = patch.title ?? past?.title ?? source?.title ?? start.title;
  const reminder = patch.reminder === undefined ? fields?.reminder : patch.reminder ?? undefined;
  const priority = patch.priority === undefined ? fields?.priority : patch.priority ?? undefined;
  const dismissPrompt = () => {
    pendingLeave.current = null;
    setPrompt(null);
  };
  function discard() {
    const proceed = pendingLeave.current;
    dismissPrompt();
    if (proceed) proceed();
    else {
      releaseGuard.current?.();
      form.discard(onClose);
    }
  }
  const close = () => {
    if (busy) return;
    if (dirty) setPrompt('discard');
    else onClose();
  };
  async function apply(action: TaskAction, options?: { keepOpen?: boolean; pending?: Changes }) {
    if (submitting.current || busy || revisionChanged) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      let current = start;
      if (options?.pending) {
        const edited = await port.change([start], { kind: 'edit', ...options.pending });
        current = edited.rows[0]!;
        // If completion fails, retry against the saved edit without appending the draft step again.
        form.reset();
        setSavingFrom(owner);
        setOpened(current);
      }
      const result = await port.change([current], action);
      if (options?.keepOpen) {
        setSavingFrom(owner);
        setOpened(result.rows[0]!);
      } else {
        // The shell checks drafts synchronously inside onSaved, before the next render.
        releaseGuard.current?.();
        form.reset();
        if (action.kind === 'complete') onCompleted?.();
        onSaved(result.operation);
      }
    } catch (err) {
      setError(taskFailure(err, t, 'draft'));
    } finally {
      setPrompt(null);
      setBusy(false);
      submitting.current = false;
    }
  }
  function pendingEdit() {
    if (!title.trim()) { setError(t('standalone.titleBlank')); return; }
    if (steps.some(s => !s.title.trim())) { setError(t('standalone.stepBlank')); return; }
    const draft = newStep.trim();
    return draft ? { ...patch, steps: [...steps, { id: crypto.randomUUID(), title: draft, checked: false }] } : patch;
  }
  function save() {
    if (!edit || !dirty) return;
    const pending = pendingEdit();
    if (pending) void apply({ kind: 'edit', ...pending });
  }
  function toggle(finishSteps = false) {
    if (!edit) return;
    const pending = dirty ? pendingEdit() : undefined;
    if (dirty && !pending) return;
    if (!checked && !finishSteps && (pending?.steps ?? steps).some(s => !s.checked)) setPrompt('steps');
    else void apply(checked ? { kind: 'reopen' } : { kind: 'complete', finishSteps }, { pending });
  }
  function toggleStep(stepId: string, checked: boolean) {
    const next = steps.map(step => step.id === stepId ? { ...step, checked } : step);
    void apply({ kind: 'edit', steps: next }, { keepOpen: true });
  }
  const sourceLabel = row ? sourceName(row) : value?.groupId && groups.get(value.groupId)?.title || t('standalone.inbox');
  const SourceIcon = row?.category === 'inbox' || (!row && !value?.groupId) ? Tray :
    row?.task.board ? Kanban : (row?.task.standalone ?? !!value) ? ListChecks : NotePencil;
  const editable = edit ? update : undefined;
  const detailTitle = decoded?.kind === 'group' ? t('standalone.list') : t('standalone.detail');
  const openTab = onOpenTab && row && canOpenTaskTab(row) && !dirty && !busy && !revisionChanged && (
    <Button icon={iconOpenInTab()} onClick={() => onOpenTab(row)}>{t('contextMenu.openInTab')}</Button>
  );
  return (
    <Container title={detailTitle} embedded={embedded} newTabButton={!dirty && !busy && newTabButton} close={close} busy={busy}>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-5 text-pn"
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
        }}>
        {!!owner.pinProtected && (
          <Button icon={<Lock />} className="self-start" onClick={() => port.lock(owner.id)}>
            {t('notes:editor.lockNow')}
          </Button>
        )}
        <div className="space-y-3">
          <div className="flex items-start gap-2.5">
            {value && <TaskCheckbox className={'justify-center [@media(hover:hover)]:mt-2 [@media(hover:none)]:-ms-2 ' + TOUCH_TARGET} checked={checked} disabled={!edit}
              aria-label={[t(checked ? 'tasksList.markIncomplete' : 'tasksList.markComplete'), title].join(', ')} onChange={() => toggle()} />}
            {edit ? (
              <TextField value={title} data-tasks-edit-title="" className="flex-1 font-semibold" maxLength={TITLE_MAX_LENGTH}
                aria-label={t('standalone.taskTitle')} onChange={e => update({ title: e.target.value })} />
            ) : <h3 className="min-w-0 break-words text-heading font-semibold" dir="auto">{title}</h3>}
          </div>
          {fields && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-small text-pn-muted">
                <SourceIcon className="shrink-0" aria-hidden="true" /><span className="truncate" dir="auto">{sourceLabel}</span>
              </span>
              {edit && sections.length > 0 && (
                <Select size="sm" className="max-w-full" aria-label={t('contacts.sectionName')} data-tasks-section-select=""
                  value={sections.some(s => s.id === sectionId) ? sectionId! : ''}
                  onChange={e => update({ sectionId: e.target.value || null })}>
                  <option value="">{t('standalone.noSection')}</option>
                  {sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                </Select>
              )}
              <TaskFields always={!!(edit || source)} port={port} today={today} checked={checked} priority={priority}
                reminder={reminder} onChange={source && available ? onChange : editable} />
            </div>
          )}
          {checked && fields?.done && <p className="text-small text-pn-muted">{t('taskDone.label', { when: taskDoneFullLabel(fields.done) })}</p>}
          {value && !checked && !owner.trashed && !owner.archived && reminder?.time && (
            <AlertStatus port={port} past={(patch.reminder === undefined && !!value.suppression) || taskAlertPassed(reminder)} />
          )}
          {!!owner.locked && <p className="text-small text-pn-muted">{t('dashboard.taskReadOnly')}</p>}
          {source ? (
            <>
              <p className="text-small text-pn-muted">{t('standalone.sourceChange')}</p>
              <ButtonRow>
                <Button action="open" onClick={() => onOpenSource?.(source)}>{t('tasksList.openSourceNote')}</Button>
                {openTab}
              </ButtonRow>
            </>
          ) : !port.writable ? openTab : null}
          {decoded && decoded.kind !== 'group' && !value && <p role="alert">{t('standalone.invalid')}</p>}
        </div>
        {value && (
          <>
            <TaskSteps steps={steps} change={editable} onToggleStep={edit && !dirty ? toggleStep : undefined}
              draft={newStep} setDraft={step => form.change({ step })} />
            {past && notes && (
              <details>
                <summary className="cursor-pointer text-body text-accent-strong">{t('standalone.currentNotes')}</summary>
                <TaskNotes owner={owner} port={port} notes={notes} uploading={setBusy} />
              </details>
            )}
            {!past && (
              <>
                {(notes || edit) && <TaskNotes owner={owner} port={port} notes={notes} change={editable} busy={busy} uploading={setBusy} />}
                <TaskTags tags={patch.tags ?? owner.tags} change={editable} />
              </>
            )}
          </>
        )}
        {port.writable && !past && !source && !dirty && !revisionChanged && (
          <section className="space-y-2.5 border-t border-divider pt-4">
            <h3 className={SETTINGS_EYEBROW}>{t('standalone.moreOptions')}</h3>
            <ButtonRow>
              {openTab}
              {owner.trashed ? (
                <Button action="restore" disabled={busy} onClick={() => void apply({ kind: 'restore' })}>{t('contextMenu.restore')}</Button>
              ) : owner.archived ? (
                <Button icon={<ArrowCounterClockwise />} onClick={() => void apply({ kind: 'unarchive' })}>{t('contextMenu.unarchive')}</Button>
              ) : (
                <>
                  {edit && (
                    <>
                      <Button icon={<ListChecks />} onClick={() => setPrompt('move')}>{t('standalone.moveList')}</Button>
                      <Button icon={<Archive />} onClick={() => void apply({ kind: 'archive' })}>{t('standalone.archive')}</Button>
                    </>
                  )}
                  <Button icon={<ClockCounterClockwise />} onClick={() => port.history(owner)}>{t('noteOptionsMenu.noteHistory')}</Button>
                  {edit && !!value?.history?.length && (
                    <Button data-tasks-manage-history="" icon={<Trash />} onClick={() => setPrompt('history')}>
                      {t('standalone.seriesHistory')}
                    </Button>
                  )}
                  {(owner.locked || port.scope.access()?.paid) && (
                    <Button icon={<PencilSimpleSlash />} disabled={busy} onClick={() => void apply({ kind: 'lock', on: !owner.locked })}>
                      {t(owner.locked ? 'contextMenu.makeEditable' : 'contextMenu.makeReadOnly')}
                    </Button>
                  )}
                  {available && (owner.pinProtected || port.scope.access()?.paid) && (
                    <Button icon={owner.pinProtected ? <Lock /> : <Shield />}
                      onClick={() => port.unlock(owner, () => apply({ kind: 'protect', on: !owner.pinProtected }),
                        owner.pinProtected ? 'unprotect' : 'protect')}>
                      {t(owner.pinProtected ? 'contextMenu.removeProtection' : 'standalone.protection')}
                    </Button>
                  )}
                </>
              )}
              {!owner.trashed && available && value && (
                <Button variant="danger" icon={<Trash />} onClick={() => setPrompt('trash')}>{t('standalone.trash')}</Button>
              )}
            </ButtonRow>
          </section>
        )}
        {(revisionChanged || error) && <p role="alert" className="text-small text-danger">{error || t('standalone.changed')}</p>}
      </div>
      {dirty && (
        <ModalFooter bar>
          <Button action="cancel" disabled={busy} onClick={close} />
          <Button action="save" data-tasks-save="detail" disabled={!edit || !title.trim()} onClick={save} />
        </ModalFooter>
      )}
      {prompt === 'move' && value && (
        <TaskMove port={port} owner={owner} value={value} busy={busy} onClose={() => setPrompt(null)} apply={apply} />
      )}
      {prompt && prompt !== 'move' && (
        <Modal title={t(prompt === 'steps' ? 'standalone.openSteps' : prompt === 'trash' ? 'standalone.trash' : prompt === 'history' ? 'standalone.seriesHistory' : 'standalone.discard')}
          data-tasks-confirm={prompt} layer="z-[60]" className="max-w-sm p-5 space-y-4" onClose={dismissPrompt} escape={!busy}>
          <p className="text-body text-pn" dir="auto">
            {prompt === 'history' ? t('standalone.seriesConfirm', { count: value?.history?.length ?? 0 }) : title}
          </p>
          <ModalFooter>
            <Button action="cancel" disabled={busy} onClick={dismissPrompt}>
              {prompt === 'steps' ? t('standalone.reviewSteps') : prompt === 'discard' ? t('standalone.keepEditing') : t('common:actions.cancel')}
            </Button>
            {prompt === 'discard' ? (
              <Button action="delete" disabled={busy} onClick={discard}>{t('standalone.discardConfirm')}</Button>
            ) : prompt === 'steps' ? (
              <Button action="done" disabled={!edit} onClick={() => toggle(true)}>{t('standalone.finishAll')}</Button>
            ) : prompt === 'history' ? (
              <Button action="delete" disabled={busy || !edit} onClick={() => void apply({ kind: 'clearHistory' })}>{t('standalone.seriesHistory')}</Button>
            ) : <Button action="delete" disabled={busy} onClick={() => void apply({ kind: 'trash' })}>{t('notes:bulkTrash.confirm')}</Button>}
          </ModalFooter>
        </Modal>
      )}
    </Container>
  );
}
