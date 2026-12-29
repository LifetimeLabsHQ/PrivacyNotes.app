import { taskFailure } from './taskError';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { CalendarBlank, Plus, Tray } from '../icons';
import { Button, Checkbox, IconButton, TextField } from '../ui';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import type { TaskPort } from '../notesView/useStandalone';
import { useTaskForm } from './useTaskForm';
import { appendToNote } from './noteWrites';
import { checkboxFromReading, missedAlert, parseTaskInput } from '../quickTaskLine';
import { taskContext, type CaptureRequest } from './taskCapture';
import { standaloneOf } from './standaloneProjection';
import { TaskFields } from './TaskFields';
import { KANBAN_BODY } from './kanbanSync';

export function TaskComposer(props: React.ComponentProps<typeof Composer>) {
  const target = props.group?.id ?? props.document?.id ?? '';
  return <Composer key={[props.port.scope.owner, props.port.context().current, target].join('/')} {...props} />;
}

function Composer({ port, today, group, document, inToday, input, onCreated, compact, trailing }: {
  compact?: string;
  trailing?: ReactNode;
  port: TaskPort;
  today: string;
  group?: LocalNote;
  document?: LocalNote;
  inToday: boolean;
  input: RefObject<HTMLInputElement | null>;
  onCreated: (row: LocalNote, label: string) => void;
}) {
  const { t } = useTranslation('shell');
  const form = useTaskForm('capture', group ?? document);
  const { text: draft = '', short = '', literal = false, today: chosenDay } = form.values;
  const useToday = !!chosenDay;
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [past, setPast] = useState(false);
  const [failed, setFailed] = useState('');
  const ctx = port.context();
  const { folders, spaces } = ctx;
  const paid = !!port.scope.access()?.paid;
  const append = document?.type === 'task' && !KANBAN_BODY.test(document.body) ? document : undefined;
  const d = group && standaloneOf(group);
  const target = group ?? append;
  const space = d?.kind === 'group' ? d.value.spaceId : ctx.current;
  const name = target?.title || t('standalone.inbox');
  const clean = draft.trim();
  const read = useMemo(() => {
    if (!clean) return;
    const reading = parseTaskInput(clean, taskContext({ current: space, folders, spaces, tags: [] }), paid, append ? 'line' : 'item');
    if (chosenDay && !reading.reminder) reading.reminder = { day: chosenDay };
    return { reading, id: form.id };
  }, [clean, append, space, paid, chosenDay, folders, spaces, form.id]);
  const q = literal ? undefined : read?.reading.parsed;
  const title = (literal ? clean : q?.title ?? '').trim();
  const long = !append && title.length > TITLE_MAX_LENGTH;
  const clarify = !literal && !!read && (read.reading.lossy || !title);
  const blocked = busy || !read || !title || clarify || !!target?.locked || (long && !short.trim());
  const where = [name, q?.space && port.spaceName(q.space), q?.folderId && ctx.folders?.find(f => f.id === q.folderId)?.name,
    ...(q?.tags ?? []).map(tag => '#' + tag)].filter(Boolean);

  useEffect(() => {
    if (!compact && port.intent === 'add') {
      input.current?.focus();
      port.clear();
    }
  }, [port, input, compact]);

  function update(value: string) {
    form.change(value ? { text: value, literal: false, short: '' } : null);
    setFailed('');
    setPast(false);
  }
  async function submit(skip = false) {
    if (!read || blocked || saving.current) return;
    if (!skip && !literal && missedAlert(read.reading)) { setPast(true); return; }
    setPast(false);
    saving.current = true;
    setBusy(true);
    setFailed('');
    try {
      if (append) {
        const line = literal ? clean : checkboxFromReading(read.reading);
        const next = await appendToNote(append.id, append.body, [line], true, port.gated, {
          rawMarkdown: !literal, expected: append,
          current: () => port.scope.access()?.paid === paid,
        });
        if (next === null) throw new Error();
        const row = { ...append, body: next };
        await port.committed([row], [append]);
        onCreated(row, name);
      } else {
        const request: CaptureRequest = { target: group ? { kind: 'list', group } : { kind: 'inbox', spaceId: space },
          entries: [{ ...read, shortTitle: long ? short.trim() : undefined }], literal };
        const [row] = await port.capture(request, false);
        onCreated(row!, where.join(' · '));
      }
      form.reset();
    } catch (error) {
      setFailed(taskFailure(error, t, 'draft'));
    } finally {
      saving.current = false;
      setBusy(false);
      if (input.current?.form?.contains(input.current.ownerDocument.activeElement)) input.current.focus();
    }
  }

  return (
    <form data-tasks-composer="" className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="group/add relative min-w-0 flex-1">
          <Plus aria-hidden="true" className={'pointer-events-none absolute top-1/2 -translate-y-1/2 text-pn-muted transition group-focus-within/add:text-accent ' + (compact ? 'start-2.5' : 'start-3')} />
          <TextField ref={input} data-tasks-add="" size={compact ? 'sm' : undefined}
            aria-label={compact ?? t('standalone.add')} placeholder={compact ?? t('standalone.add')}
            value={draft} readOnly={busy} aria-busy={busy} className={compact ? 'w-full pn-input-pad-start-sm' : 'w-full pn-input-pad-start'}
            onChange={e => update(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
            }} />
        </div>
        {trailing}
        {(compact || read) && <IconButton type="submit" tone="accent" disabled={blocked} label={t('common:actions.add')}><Plus /></IconButton>}
      </div>
      {read && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border border-divider/60 bg-track px-2.5 py-1.5 text-small text-pn-muted" data-tasks-preview="">
          <span className="inline-flex min-w-0 items-center gap-1">
            <Tray className="shrink-0" aria-hidden="true" />
            {where.map((label, i) => (
              <Fragment key={i}>
                {i > 0 && ' · '}
                <span dir="auto" className="min-w-0 truncate">{label}</span>
              </Fragment>
            ))}
          </span>
          {title && <span className="min-w-0 truncate font-medium text-pn" dir="auto">{title}</span>}
          {!literal && !clarify && (
            <TaskFields port={port} today={today} priority={q?.priority} reminder={read.reading.reminder ?? undefined} />
          )}
          {inToday && !literal && !clarify && !q?.day && (
            <button type="button" data-tasks-chip="today" aria-pressed={useToday} disabled={busy}
              onClick={() => form.change({ today: useToday ? undefined : today })}
              className={(useToday ? 'pn-task-reminder-chip' : 'pn-task-date-chip') + ' text-meta'}>
              <CalendarBlank className="shrink-0" aria-hidden="true" />
              <span>{t('backfillPopover.today')}</span>
            </button>
          )}
        </div>
      )}
      {clarify && <p className="text-small text-pn-muted">{t(read?.reading.lossy ? 'standalone.lossy' : 'standalone.unnamed')}</p>}
      {(clarify || literal) && <Checkbox checked={literal} disabled={busy} onChange={e => form.change({ literal: e.target.checked })} label={t('standalone.literal')} />}
      {long && <TextField value={short} disabled={busy} onChange={e => form.change({ short: e.target.value })} maxLength={TITLE_MAX_LENGTH}
        label={t('standalone.taskTitle')} hint={t('standalone.tooLong')} />}
      {target?.locked === 1 && <p className="text-small text-pn-muted">{t('dashboard.taskReadOnly')}</p>}
      {past && read && !literal && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-small text-pn-muted">{t('standalone.reminderPast')}</p>
          <Button action="save" disabled={blocked} onClick={() => void submit(true)}>{t('standalone.skipAlert')}</Button>
        </div>
      )}
      {failed && <p role="alert" className="text-small text-danger">{failed}</p>}
      {failed && <Button action="save" type="submit" disabled={blocked} />}
    </form>
  );
}
