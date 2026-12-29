import { TOUCH_TARGET } from '../touchTarget';
import { lazyPart } from '../chunkLoad';
import { Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { attachmentLine } from '../fileNames';
import { formatFileSize, validateAttachment } from '../attachmentValidation';
import { uploadFailure } from '../uploadFailure';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { ArrowDown, ArrowUp, Eye, Paperclip, Plus } from '../icons';
import { DeleteButton, FIELD_CLASS, IconButton, SETTINGS_EYEBROW, TaskCheckbox, TextField } from '../ui';
import { TagInput } from '../TagInput';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import type { LocalNote } from '../db';
import type { TaskPort } from '../notesView/useStandalone';
import type { TaskFields as Changes } from './taskChanges';
import type { TaskStep } from './standaloneFormat';
import { isStandaloneType } from './standaloneType';

const Preview = lazyPart(() => import('../dashboard/NotePreview').then(m => m.default));

export function TaskNotes({ owner, port, notes, change, uploading, busy }: {
  owner: LocalNote;
  port: TaskPort;
  notes: string;
  change?: (patch: Changes) => void;
  busy?: boolean;
  uploading: (active: boolean) => void;
}) {
  const { t } = useTranslation(['shell', 'editor']);
  const [preview, setPreview] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState('');
  async function attach(file: File) {
    const store = port.attachments.current;
    const gate = port.scope.access();
    if (!change || !store || !gate?.canRead(owner)) return;
    const valid = validateAttachment(file, gate.paid, (gate.quota?.maxTotalBytes ?? 0) > PRO_BASE_STORAGE_BYTES);
    if (!valid.ok) { setError(valid.error); return; }
    uploading(true);
    setError('');
    try {
      const { uuid, meta, uploaded } = await store.uploadAttachment(file);
      void uploaded.catch(() => {});
      if (store !== port.attachments.current || !port.scope.access()?.canRead(owner)) return;
      const line = attachmentLine(meta.name, formatFileSize(meta.size), meta.mime, uuid);
      change({ notes: notes ? notes + '\n\n' + line : line });
    } catch (error) {
      if (store === port.attachments.current) setError(uploadFailure(error, store.inOwnStorageNow()).error);
    } finally { uploading(false); }
  }
  const show = preview || (!change && !busy);
  return (
    <section data-tasks-notes="">
      <div className="mb-1 flex items-center gap-1">
        <h3 className={'flex-1 ' + SETTINGS_EYEBROW}>{t('tagsRail.notes')}</h3>
        {notes && change && (
          <IconButton active={preview} label={t('standalone.filePreview')} onClick={() => setPreview(!preview)}><Eye /></IconButton>
        )}
        {change && (
          <>
            <IconButton label={t('editor:toolbar.attachFile')} onClick={() => input.current?.click()}><Paperclip /></IconButton>
            <input type="file" hidden ref={input} onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void attach(file);
            }} />
          </>
        )}
      </div>
      {show ? (
        <Suspense fallback={<div className="min-h-12" aria-busy />}>
          <Preview note={{ ...owner, type: 'note', body: notes }} everywhere={port.notes.filter(n => !isStandaloneType(n.type) && !n.trashed)}
            isNoteLocked={port.gated} onOpen={id => {
              const target = port.notes.find(n => n.id === id);
              if (target && !isStandaloneType(target.type)) port.reveal(target);
            }} />
        </Suspense>
      ) : (
        <textarea dir="auto" disabled={busy} rows={4} value={notes} onChange={e => change?.({ notes: e.target.value })}
          className={FIELD_CLASS + ' w-full resize-y'} aria-label={t('standalone.detailNotes')} />
      )}
      {error && <p role="alert" className="text-small text-danger">{error}</p>}
    </section>
  );
}

export function TaskSteps({ steps, change, draft, setDraft, onToggleStep }: {
  onToggleStep?: (stepId: string, checked: boolean) => void;
  steps: TaskStep[]; change?: (patch: Changes) => void; draft: string; setDraft: (next: string) => void;
}) {
  const { t } = useTranslation(['shell', 'editor']);
  const add = () => {
    if (!draft.trim()) return;
    change?.({ steps: [...steps, { id: crypto.randomUUID(), title: draft.trim(), checked: false }] });
    setDraft('');
  };
  function move(at: number, by: number) {
    const next = [...steps];
    next.splice(at + by, 0, ...next.splice(at, 1));
    change?.({ steps: next });
  }
  if (!change && !steps.length) return null;
  return (
    <section data-tasks-steps="" className="space-y-2">
      <h3 className={SETTINGS_EYEBROW}>{t('editor:callout.types.steps')} {steps.length > 0 && (
        <span className="tabular-nums">{steps.filter(s => s.checked).length}/{steps.length}</span>
      )}</h3>
      {steps.map((step, i) => {
        const patch = (fields: Partial<TaskStep>) => change?.({ steps: steps.map(s => s.id === step.id ? { ...s, ...fields } : s) });
        return (
          <div key={step.id} data-tasks-step={step.id} className="flex min-w-0 items-center gap-1">
            <TaskCheckbox className={'justify-center [@media(hover:none)]:-ms-2 ' + TOUCH_TARGET} checked={step.checked} disabled={!change} aria-label={step.title || t('standalone.stepTitle', { number: i + 1 })}
              onChange={e => onToggleStep ? onToggleStep(step.id, e.target.checked) : patch({ checked: e.target.checked })} />
            {change ? (
              <>
                <TextField size="sm" value={step.title} onChange={e => patch({ title: e.target.value })}
                  aria-label={t('standalone.stepTitle', { number: i + 1 })} maxLength={TITLE_MAX_LENGTH} className="flex-1" />
                {steps.length > 1 && (
                  <>
                    <IconButton label={t('standalone.stepUp')} disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></IconButton>
                    <IconButton label={t('standalone.stepDown')} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></IconButton>
                  </>
                )}
                <DeleteButton label={t('standalone.removeStep')} kind="remove" onConfirm={() => change({ steps: steps.filter(s => s.id !== step.id) })} />
              </>
            ) : <span className="break-words text-body" dir="auto">{step.title}</span>}
          </div>
        );
      })}
      {change && (
        <div className="flex items-center gap-2">
          <TextField className="flex-1" size="sm" value={draft} data-tasks-new-step="" placeholder={t('standalone.newStep')}
            aria-label={t('standalone.newStep')} maxLength={TITLE_MAX_LENGTH} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
          <IconButton label={t('standalone.newStep')} onClick={add} disabled={!draft.trim()}><Plus /></IconButton>
        </div>
      )}
    </section>
  );
}

export function TaskTags({ tags, change }: { tags: string[]; change?: (patch: Changes) => void }) {
  const { t } = useTranslation('shell');
  if (!change && !tags.length) return null;
  return (
    <section className="space-y-1.5">
      <h3 className={SETTINGS_EYEBROW}>{t('tagsRail.tags')}</h3>
      <div className="overflow-hidden rounded-md border border-divider bg-track [&_.pn-tag-row]:border-b-0 [&_.pn-tag-row]:px-3">
        <TagInput tags={tags} readOnly={!change} onChange={tags => change?.({ tags })} />
      </div>
    </section>
  );
}
