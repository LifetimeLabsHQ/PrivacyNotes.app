import { lazy, Suspense, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskPort } from '../notesView/useStandalone';
import { useToday } from '../ListGroupHeader';
import { isSpaceId, type SpaceId } from '../spaceIds';

const Composer = lazy(() => import('../tasks/TaskComposer').then(m => ({ default: m.TaskComposer })));

export function HomeTaskInput({ port, voice, saved }: {
  port: TaskPort;
  voice?: ReactNode;
  saved?: (item: { id: string; title: string; space?: SpaceId }) => void;
}) {
  const { t } = useTranslation('shell');
  const input = useRef<HTMLInputElement | null>(null);
  const today = useToday();
  if (!port.writable) return null;
  return (
    <div data-home-task-add={saved ? 'quick' : 'open'} className="min-h-0 overflow-y-auto overscroll-contain">
      <Suspense fallback={null}>
        <Composer port={port} today={today} input={input} inToday={false} compact={t('dashboard.quickCapture.placeholderTask')}
          trailing={voice} onCreated={(row, title) => {
            const space = row.trackers?.taskSpace;
            saved?.({ id: row.id, title, space: isSpaceId(space) ? space : undefined });
          }} />
      </Suspense>
    </div>
  );
}
