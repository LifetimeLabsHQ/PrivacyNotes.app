import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { TaskPort } from '../notesView/useStandalone';
import type { NoteVersion } from '../noteVersions';
import { TaskReadout } from './TaskReadout';
import { readStandalone } from './standaloneFormat';
import { isStandaloneType } from './standaloneType';
import { previewContent } from './taskHistory';

type Context = { row: LocalNote; port: TaskPort };

export function versionState(type: LocalNote['type'], version: NoteVersion | null, context?: Context) {
  if (!isStandaloneType(type) && !isStandaloneType(version?.type)) return null;
  if (!version || !context || type !== context.row.type) return { blocked: true };
  const { row, port } = context;
  const decoded = readStandalone({ ...version, id: row.id });
  const blocked = !port.writable || !!(row.locked || row.trashed || row.archived || row.deleted || port.gated(row));
  try {
    if (previewContent(row, version)) return { decoded, blocked, compatible: true };
  } catch {
    // Different step identities may be viewed, but never applied by position.
  }
  return { decoded, blocked: true };
}

// A version is inert. In particular, never mount an editor or an alarm for a
// past occurrence, or expose an inaccessible list name through its old member.
export function TaskVersionPreview({ state, context }: {
  state: NonNullable<ReturnType<typeof versionState>>; context?: Context;
}) {
  const { t } = useTranslation('shell');
  const d = state.decoded;
  if (!context || (d?.kind !== 'task' && d?.kind !== 'group')) return <p>{t('standalone.versionConflict')}</p>;
  const { port } = context;
  const space = port.spaceName(d.value.spaceId);
  const item = d.kind === 'task' ? d.value : undefined;
  const group = item?.groupId && port.notes.find(n => n.type === 'taskGroup' && n.id === item.groupId &&
    !n.trashed && !n.deleted && n.trackers?.taskSpace === item.spaceId && !port.gated(n));
  const list = !item?.groupId ? t('standalone.inbox') : group ? group.title : t('standalone.versionUnavailable');
  return (
    <div className="space-y-3 break-words" data-tasks-version="">
      <p className="text-compact text-pn-muted" dir="auto">{item ? t('standalone.versionLocation', { space, list }) : space}</p>
      {item && <TaskReadout item={item} />}
      <p className="text-small text-pn-muted">
        {!state.compatible ? t('standalone.versionConflict') :
          state.blocked ? t('standalone.readonly') : item ? t('standalone.versionPreview') : t('standalone.versionList')}
      </p>
    </div>
  );
}
