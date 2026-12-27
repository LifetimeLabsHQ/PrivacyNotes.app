/**
 * Home Quick capture widget: append a thought or task into today's journal,
 * Quick Tasks, or a new note, or record an encrypted voice note in one tap.
 * Reuses the AudioRecorder format strategy and Ninja's safe append path.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton, StatusLine, TextField } from '../ui';
import { Microphone, Record } from '../icons';
import { HomeTaskInput } from './HomeTaskInput';
import { useVoiceRecorder } from '../useVoiceRecorder';
import { formatDuration } from '../formatDuration';
import { SETTINGS_SELECT } from '../settingsUI';
import { useElementHeight } from '../useElementSize';
import { useDashboardEnv, type QuickCaptureMode } from './env';

/** From this body height the card holds a writing box in place of the one
 *  line: a card made taller gives the room to the text, not to air. */
const TALL_MIN_PX = 104;

type CaptureStatus = 'idle' | 'saving' | 'recording' | 'uploading';

export function QuickCaptureWidget({ mode }: { mode: QuickCaptureMode }) {
  const { t } = useTranslation(['shell', 'notes', 'common', 'editor']);
  const env = useDashboardEnv();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<CaptureStatus>('idle');
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const tall = useElementHeight(root) >= TALL_MIN_PX;

  const { start, stop } = useVoiceRecorder();
  const modeRef = useRef<QuickCaptureMode>(mode);
  modeRef.current = mode;

  // Fade the brief saved link out after a few seconds.
  useEffect(() => {
    if (!saved) return;
    const id = window.setTimeout(() => setSaved(null), 6000);
    return () => window.clearTimeout(id);
  }, [saved]);

  const submitText = useCallback(async () => {
    const clean = text.trim();
    if (!clean || status !== 'idle') return;
    setError(null);
    setStatus('saving');
    try {
      const res = await env.quickCapture(clean, mode);
      if (res) {
        setText('');
        setSaved(res);
      } else {
        setError(t('shell:dashboard.quickCapture.failed'));
      }
    } finally {
      setStatus('idle');
    }
  }, [env, mode, status, t, text]);

  const stopRecording = useCallback((discard: boolean) => {
    stop(discard);
    if (discard) {
      setStatus('idle');
      setDuration(0);
    }
  }, [stop]);

  const startVoice = useCallback(async () => {
    if (status !== 'idle') return;
    setError(null);
    setSaved(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError(t('shell:dashboard.quickCapture.micUnavailable'));
      return;
    }
    const idle = () => {
      setStatus('idle');
      setDuration(0);
    };
    await start(
      (seconds) => {
        setDuration(seconds);
        setStatus('recording');
      },
      (file) => {
        if (!file) return idle();
        setStatus('uploading');
        void env.quickVoiceCapture(file, modeRef.current).then((res) => {
          if (res) setSaved(res);
          else setError(t('shell:dashboard.quickCapture.failed'));
        }).finally(idle);
      },
      () => {
        idle();
        setError(t('shell:dashboard.quickCapture.micDenied'));
      },
      'audio/mp4',
    );
  }, [env, status, start, t]);

  const placeholder = mode === 'task'
    ? t('shell:dashboard.quickCapture.placeholderTask')
    : mode === 'note'
      ? t('shell:dashboard.quickCapture.placeholderNote')
      : t('shell:dashboard.quickCapture.placeholderJournal');

  const savedLink = saved && (
    <button
      type="button"
      onClick={() => env.open(saved.id)}
      className="min-w-0 max-w-full self-start truncate text-meta font-medium text-accent hover:underline"
    >
      {t('shell:dashboard.quickCapture.savedTo', { title: saved.title })}
    </button>
  );
  const errorLine = error && <StatusLine tone="danger">{error}</StatusLine>;
  const voice = (
      <IconButton
        label={t('shell:dashboard.quickCapture.voice')}
        tone="accent"
        disabled={status === 'saving'}
        onClick={() => void startVoice()}
      >
        <Microphone aria-hidden="true" />
      </IconButton>
  );
  const taskPort = mode === 'task' && env.taskPort;
  const actions = (
    <div className="ms-auto flex shrink-0 items-center gap-1.5">
      {voice}
      <Button
        type="submit"
        action="add"
        disabled={!text.trim() || status === 'saving'}
      />
    </div>
  );

  return (
    <div ref={setRoot} className={`flex h-full min-h-0 flex-col gap-1.5 ${tall && status === 'idle' ? '' : 'justify-center'}`}>
      {taskPort && <div className={status === 'idle' ? 'min-h-0 overflow-y-auto' : 'hidden'}>
        <HomeTaskInput port={taskPort} voice={voice} saved={setSaved} />
      </div>}
      {status === 'recording' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/30 bg-danger/5 px-3 py-1.5">
          <Record weight="fill" aria-hidden="true" className="shrink-0 animate-pulse text-danger" />
          <span className="min-w-0 flex-1 truncate text-compact font-medium tabular-nums text-pn">
            {t('shell:dashboard.quickCapture.recording', { duration: formatDuration(duration) })}
          </span>
          <Button action="cancel" onClick={() => stopRecording(true)} />
          <Button action="save" onClick={() => stopRecording(false)} />
        </div>
      ) : status === 'uploading' ? (
        <div className="flex items-center py-1">
          <StatusLine busy>{t('shell:dashboard.quickCapture.savingVoice')}</StatusLine>
        </div>
      ) : taskPort ? savedLink : tall ? (
        // A taller card is a writing box: Enter saves, Shift+Enter starts a
        // new line (a task stays one line).
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitText();
          }}
          className="flex min-h-0 flex-1 flex-col gap-1.5"
        >
          <textarea
            value={text}
            onChange={(e) => {
              setText(mode === 'task' ? e.target.value.replace(/[\r\n]+/g, ' ') : e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void submitText();
            }}
            placeholder={placeholder}
            aria-label={t('shell:dashboard.w.quickCapture.name')}
            disabled={status === 'saving'}
            dir="auto"
            className={`${SETTINGS_SELECT} min-h-0 w-full flex-1 resize-none`}
          />
          <div className="flex min-w-0 shrink-0 items-center gap-1.5">
            {savedLink}
            {errorLine}
            {actions}
          </div>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitText();
          }}
          className="flex flex-wrap items-center gap-1.5"
        >
          <TextField
            size="sm"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            placeholder={placeholder}
            aria-label={t('shell:dashboard.w.quickCapture.name')}
            disabled={status === 'saving'}
            className="min-w-[9rem] flex-1"
          />
          {actions}
        </form>
      )}

      {!taskPort && !(tall && status === 'idle') && savedLink}
      {(taskPort || !tall || status !== 'idle') && errorLine}
    </div>
  );
}
