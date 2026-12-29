import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { isImeComposing } from '../imeComposing';
import { taskFailure } from '../tasks/taskError';
import { Button, Callout, TextField } from '../ui';
import { checkboxFromReading, missedAlert, type TaskReading } from '../quickTaskLine';
import type { CaptureRequest } from '../tasks/taskCapture';
import { notePick } from '../ninjaFeatures';
import type { QuickSwitcherProps, Row, ShellT } from './types';

type Target = Extract<Row, { kind: 'create' | 'append' | 'appendNew' }>;
type Tasks = NonNullable<NonNullable<QuickSwitcherProps['quickAdd']>['tasks']>;

type Labels = Pick<QuickSwitcherProps, 'titleOf' | 'sectionOf'>;

export function appendLabel(n: Extract<Row, { kind: 'append' }>['n'], labels: Labels, quick: QuickSwitcherProps['quickAdd'], t: ShellT) {
  const kind = n.type === 'taskGroup' ? t('standalone.list') :
    n.type === 'task' ? t('standalone.document') : labels.sectionOf(n)?.label;
  const title = labels.titleOf(n);
  return quick?.tasks ? [title, kind, quick.tasks.name(n)].filter(Boolean).join(' · ') : title;
}

function requestFor(row: Target, readings: TaskReading[], tasks: Tasks): CaptureRequest {
  const spaceId = tasks.spaceId;
  const entries = readings.map(reading => ({ reading, id: crypto.randomUUID(),
    literal: reading.lossy || !reading.parsed.title.trim() }));
  const target: CaptureRequest['target'] = row.kind === 'appendNew'
    ? { kind: 'new', id: crypto.randomUUID(), title: row.title, spaceId }
    : row.kind === 'append' ? { kind: 'list', group: row.n } : { kind: 'inbox', spaceId };
  return { entries, target };
}

// The query stays mounted until the durable write completes. Both the
// keyboard and the floating desktop box may send Enter more than once.
export function useNinjaTasks(quick: QuickSwitcherProps['quickAdd'], query: string, onClose: () => void, labels: Labels, isolated = false) {
  const { t } = useTranslation('shell');
  const busy = useRef(false);
  const prompt = useRef<HTMLDivElement>(null);
  const focusAfterReveal = useRef(false);
  const close = useRef<typeof onClose | null>(onClose);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ query: string; message: string; confirm?: (titles: Record<string, string>) => void; literal?: boolean; past?: number; long?: CaptureRequest['entries'] }>();
  const last = useRef<{ key: string; request: CaptureRequest } | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const tasks = quick?.tasks;
  const current = notice?.query === query ? notice : undefined;
  const firstControl = () => prompt.current?.querySelector<HTMLElement>('input, button:enabled');
  useLayoutEffect(() => {
    // The submit callback can outlive the floating box after a handoff.
    close.current = onClose;
    if (focusAfterReveal.current && !tasks?.resumeHere) {
      focusAfterReveal.current = false;
      firstControl()?.focus();
    }
    return () => { close.current = null; };
  }, [current, tasks, onClose]);

  function focusConfirmation() {
    if (!current?.confirm) return false;
    if (tasks?.resumeHere) {
      focusAfterReveal.current = true;
      tasks.resumeHere();
    } else firstControl()?.focus();
    return true;
  }

  function take(row: Row | undefined): boolean {
    if (busy.current) return true;
    if (!row || !tasks || !(row.kind === 'appendNew' || row.kind === 'append' || (row.kind === 'create' && row.type === 'task'))) return false;
    const readings = row.kind === 'create' ? (row.reading ? [row.reading] : []) : row.readings ?? [];
    if (!tasks.enabled && !(row.kind === 'append' && !row.asTasks)) {
      setNotice({ query, message: t('standalone.keepDraft') });
      return true;
    }
    if (row.kind === 'create' && !row.reading?.raw) { tasks.begin(); onClose(); return true; }
    const key = JSON.stringify([query, row.kind, row.kind === 'append' && [row.n.id, row.n.updatedAt], tasks.spaceId, readings]);
    if (last.current?.key !== key) last.current = { key, request: requestFor(row, readings, tasks) };
    const request = last.current.request;
    const lossy = readings.some(p => p.lossy);
    const literal = lossy || readings.some(p => !p.parsed.title.trim());
    const long = row.kind === 'append' && row.n.type !== 'taskGroup' ? [] : request.entries
      .filter(e => (e.literal ? e.reading.raw : e.reading.parsed.title).length > TITLE_MAX_LENGTH);
    const target = row.kind === 'append' && row.clarify ? appendLabel(row.n, labels, quick, t) : null;
    async function submit(names: Record<string, string>) {
      if (busy.current || !tasks || !row || last.current?.key !== key) return;
      busy.current = true;
      setPending(true);
      setNotice(undefined);
      try {
        if (row.kind === 'append' && row.n.type !== 'taskGroup') {
          const prepared = row.asTasks ? readings.map(checkboxFromReading) : undefined;
          if (!await tasks.append(row.n, row.lines, row.asTasks, prepared)) throw new Error('Target unavailable');
        } else {
          const entries = request.entries.map(entry => ({ ...entry, shortTitle: names[entry.id]?.trim() }));
          await tasks.add({ ...request, entries }, false);
          if (!isolated && row.kind === 'create' && row.learn) notePick('+task');
        }
        last.current = null;
        close.current?.();
      } catch (error) {
        setNotice({ query, message: taskFailure(error, t, 'draft') });
      } finally {
        busy.current = false;
        setPending(false);
      }
    }
    const past = readings.filter(missedAlert).length;
    if (past || literal || target || long.length || row.kind === 'appendNew') {
      const message = [row.kind === 'appendNew' && t('standalone.confirmNew', { title: row.title }),
        target && t('standalone.pickTarget', { title: target }), long.length > 0 && t('standalone.tooLong'),
        past > 0 && t('standalone.reminderPast'),
        literal && t(lossy ? 'standalone.lossy' : 'standalone.unnamed')].filter(Boolean).join(' ');
      if (long.length) {
        focusAfterReveal.current = true;
        tasks.resumeHere?.();
      }
      setNotice({ query, message, literal, past, long, confirm: names => void submit(names) });
    } else void submit({});
    return true;
  }

  return { take, pending, focusConfirmation, clear: () => { if (!busy.current) { last.current = null; setTitles({}); setNotice(undefined); } },
    feedback: current && (
      <div ref={prompt} data-ninja-task-confirm="" className="max-h-[40dvh] overflow-y-auto px-3 py-2 flex flex-wrap items-center gap-2"
        onKeyDown={e => {
          if (isImeComposing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
          const enter = e.key === 'Enter' && e.target instanceof HTMLInputElement;
          if (!enter && e.key !== 'Tab') return;
          // WebKit can skip buttons during keyboard navigation.
          const fields = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button:enabled')];
          const next = fields[fields.indexOf(e.target as HTMLElement) + (e.shiftKey ? -1 : 1)];
          e.preventDefault();
          if (enter && next instanceof HTMLButtonElement) next.click();
          else if (next) next.focus();
          else if (!enter) e.currentTarget.closest('[role="dialog"]')?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus();
        }}>
        <Callout tone={current.confirm ? 'info' : 'warning'}>{current.message}</Callout>
        {current.long?.map(({ id, reading }, i, all) => (
          <div key={id} className="min-w-0 w-full">
            <TextField label={all.length > 1 ? t('standalone.taskTitleNumber', { number: i + 1 }) : t('standalone.taskTitle')}
              hint={<span dir="auto" className="line-clamp-2 break-words">{reading.raw}</span>}
              maxLength={TITLE_MAX_LENGTH} readOnly={pending}
              value={titles[id] ?? ''} onChange={e => setTitles({ ...titles, [id]: e.target.value })} />
          </div>
        ))}
        {current.confirm && <Button action="create" disabled={pending || current.long?.some(({ id }) => !titles[id]?.trim())}
          onClick={() => current.confirm?.(titles)}>
          {current.past ? t(current.past > 1 ? 'standalone.skipAlerts' : 'standalone.skipAlert')
            : current.literal ? t('standalone.literal') : undefined}
        </Button>}
      </div>
    ) };
}
