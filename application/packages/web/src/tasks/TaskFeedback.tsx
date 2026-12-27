import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowCounterClockwise } from '../icons';
import { Button, Modal, ModalFooter, Snackbar } from '../ui';
import type { TaskPort } from '../notesView/useStandalone';
import { undoDates, type BatchMove } from './taskReschedule';
import { standaloneOf } from './standaloneProjection';
import { formatDay } from '../intlFormat';
import { undoCapture } from './taskCommands';

export default function TaskFeedback({ port }: { port: TaskPort }) {
  const { t } = useTranslation(['shell', 'notes', 'common']);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [reversed, setReversed] = useState(new Set<string>());
  const [failed, setFailed] = useState('');
  const { feedback, dismiss } = port;
  useEffect(() => {
    if (busy || review) return;
    const timer = window.setTimeout(dismiss, 12_000);
    return () => window.clearTimeout(timer);
  }, [busy, review, dismiss]);
  if (!feedback) return null;
  const entries = feedback.rows;
  const ids = new Set(entries.map(n => n.id));
  const visible = port.notes.filter(n => ids.has(n.id) && !n.deleted && !port.gated(n));
  const finished = feedback.kind === 'complete' && entries.length === 1 ? standaloneOf(entries[0]!) : undefined;
  const nextDue = finished?.kind === 'task' && finished.value.reminder?.repeat ? finished.value.reminder.day : undefined;
  const message = feedback.moves
    ? [t('standalone.dueMoved', { count: feedback.moves.reduce((sum, m) => sum + m.count, 0) }),
      feedback.skipped ? t('standalone.dueSkipped', { count: feedback.skipped }) : ''].filter(Boolean).join(' ')
    : feedback.operation
    ? t(feedback.kind === 'complete' ? 'standalone.completed' : feedback.kind === 'reopen' ? 'standalone.reopened' : 'standalone.saved')
    : t('quickAdd.added', { title: feedback.list || t('standalone.inbox') });
  async function reverseMove(move: BatchMove) {
    setBusy(true);
    try {
      const result = await undoDates(port.scope, move);
      await port.committed(result.rows, result.before);
      const next = new Set(reversed).add(move.operation);
      if (next.size === feedback?.moves?.length) dismiss();
      setReversed(next);
    } catch {
      setReview(true);
      setFailed(move.operation);
    } finally { setBusy(false); }
  }
  async function reverse() {
    if (busy || !feedback) return;
    if (feedback.moves) return feedback.moves.length > 1 ? setReview(true) : reverseMove(feedback.moves[0]!);
    setBusy(true);
    try {
      if (feedback.operation) await port.undo(feedback.operation);
      else {
        const result = await undoCapture(port.scope, entries);
        await port.committed(result.rows, result.before);
      }
      dismiss();
    } catch {
      setReview(true);
    } finally {
      setBusy(false);
    }
  }
  if (review && feedback.moves) return (
    <Modal title={t('standalone.dueUndo')} onClose={busy ? undefined : dismiss} className="max-w-md p-5">
      <div className="my-3 max-h-[50vh] space-y-1 overflow-auto">
        {feedback.moves.map(move => reversed.has(move.operation) ? null : (
          <div key={move.operation} className="flex flex-wrap items-center gap-2 text-small">
            <span className="min-w-0 flex-1 truncate" dir="auto">{move.after.title || t('common:state.untitled')}</span>
            {failed === move.operation ? <p role="alert">{t('standalone.changedSource')}</p> :
              <Button icon={<ArrowCounterClockwise />} disabled={busy} onClick={() => void reverseMove(move)}>{t('notes:editor.undo')}</Button>}
          </div>
        ))}
      </div>
      <ModalFooter><Button action="cancel" onClick={dismiss}>{t('common:actions.close')}</Button></ModalFooter>
    </Modal>
  );
  if (review) return (
    <Modal title={t('standalone.review')} onClose={dismiss} className="max-w-sm p-5" data-tasks-undo-review="">
      <p className="text-body text-pn-muted">{t('standalone.undoStale')}</p>
      <div className="mt-3 flex flex-col items-start gap-2">
        {visible.map(n => <Button key={n.id} action="open" onClick={() => { dismiss(); port.reveal(n); }}>{n.title}</Button>)}
      </div>
      <ModalFooter><Button action="cancel" onClick={dismiss}>{t('common:actions.close')}</Button></ModalFooter>
    </Modal>
  );
  return (
    <div className="contents [body:has([aria-modal=true])_&]:hidden">
      <Snackbar actionLabel={busy ? undefined : t('notes:editor.undo')} onAction={() => void reverse()}>
        <span data-tasks-undo="">{message}{nextDue && <> · {t('standalone.nextOn', { date: formatDay(nextDue, 'weekdayDate') })}</>}</span>
      </Snackbar>
    </div>
  );
}
