import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import { formatFileSize } from './attachmentValidation';
import { NEW_GLYPHS, Image as ImageIcon } from './icons';
import { TagInput } from './TagInput';
import { Button, FIELD_CLASS, ProMark, ROW_TITLE, Select, SettingsSegmented, Switch, TextField } from './ui';
import { shareKey, splitTaskShare, type ShareTaskOption } from './tasks/shareTask';
import { readClipPictures } from './clipMessages';
import {
  isSharedImage,
  isShareNotice,
  loneWebUrl,
  readLastShareTaskList,
  type ShareApproval,
  type SharedItem,
  type ShareTarget,
} from './useShareInbox';

/**
 * The question the Android app asks before it saves what other apps shared
 * into it: any installed app can send an explicit share intent with no step by
 * the user, so nothing is saved until the user confirms. Unified share sheet
 * covering web links, text snippets, photos, and files, with smart defaults and
 * organization (Task list, Folder, Tags). Mixed multi-kind batches keep the
 * full item list for review.
 */
/** Text from another app, with the direction controls that could make it
 *  show something other than what it holds taken out. */
function stripBidiControls(text: string | undefined): string {
  return (text ?? '').replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, '');
}

export type ShareTaskListOption = ShareTaskOption;

export interface ShareFolderOption {
  spaceId?: string;
  id: string;
  name: string;
}

type BatchKind = 'url' | 'text' | 'photos' | 'files' | 'mixed';

function classifyBatch(items: SharedItem[]): BatchKind {
  if (items.length === 0) return 'mixed';
  if (items.length === 1) {
    const only = items[0]!;
    if (only.kind === 'url' && only.url) return 'url';
    if (only.kind === 'text' && (only.text || only.target === 'note')) {
      return loneWebUrl(only.text ?? '') ? 'url' : 'text';
    }
  }
  if (items.every(isSharedImage)) return 'photos';
  if (items.every((it) => it.kind === 'file')) return 'files';
  return 'mixed';
}

function targetsFor(kind: BatchKind): ShareTarget[] {
  switch (kind) {
    case 'url': return ['bookmark', 'clip', 'task'];
    case 'text': return ['note', 'task', 'journal'];
    case 'photos': return ['note', 'files', 'journal'];
    case 'files': return ['files', 'note'];
    case 'mixed': return [];
  }
}

export function ShareApprovalModal({
  items: waiting,
  onChoice,
  taskLists = [],
  folders = [],
  allTags = [],
  foldersUnlocked = false,
  onOpenFoldersUpgrade,
}: {
  items: SharedItem[];
  onChoice: (choice: ShareApproval) => void;
  taskLists?: readonly ShareTaskListOption[];
  folders?: readonly ShareFolderOption[];
  allTags?: [string, number][];
  foldersUnlocked?: boolean;
  onOpenFoldersUpgrade?: () => void;
}) {
  const { t } = useTranslation(['importExport', 'common', 'notes', 'shell', 'editor']);
  const items = useMemo(() => waiting.filter((item) => !isShareNotice(item)), [waiting]);
  const skipped = waiting.filter((item) => isShareNotice(item) || item.skippedName);
  const batchKind = useMemo(() => classifyBatch(items), [items]);
  const targets = useMemo(() => targetsFor(batchKind), [batchKind]);
  const isUnified = batchKind !== 'mixed';

  const initialUrl = useMemo(() => {
    if (batchKind !== 'url') return '';
    const only = items[0]!;
    return only.kind === 'url' ? (only.url ?? '') : (loneWebUrl(only.text ?? '') ?? '');
  }, [batchKind, items]);

  const retry = items[0]?.target && targets.includes(items[0].target) ? items[0] : undefined;
  const initialTitle = useMemo(() => {
    if (retry) return stripBidiControls(retry.title);
    if (batchKind === 'url') {
      const raw = stripBidiControls(items[0]?.title).trim();
      if (raw) return raw;
      try {
        return new URL(initialUrl).hostname;
      } catch {
        return '';
      }
    }
    if (batchKind === 'text' && items[0]?.title) return stripBidiControls(items[0].title);
    if (batchKind === 'files' && items.length === 1) {
      return stripBidiControls(items[0]?.name).trim();
    }
    return '';
  }, [batchKind, items, initialUrl, retry]);

  const initialBody = useMemo(() => {
    if (retry && batchKind === 'url' && retry.kind === 'text') return stripBidiControls(retry.annotation);
    if (retry || batchKind === 'text' || items[0]?.kind === 'url') return stripBidiControls(items[0]?.text);
    return '';
  }, [batchKind, items, retry]);

  const [target, setTarget] = useState<ShareTarget>(() => retry?.target ?? targets[0] ?? 'note');
  const [title, setTitle] = useState(initialTitle);
  const [noteText, setNoteText] = useState(initialBody);
  const [taskListId, setTaskListId] = useState<string>(() => {
    if (retry?.target === 'task') {
      if (retry.taskDestination) return shareKey({ taskDestination: retry.taskDestination });
      const document = taskLists.find(o => o.taskDestination?.kind === 'document' && o.taskDestination.id === retry.taskListId);
      return document ? shareKey(document) : '';
    }
    const remembered = readLastShareTaskList();
    if (remembered && taskLists.some(o => shareKey(o) === remembered)) return remembered;
    const first = taskLists.find(o => o.taskDestination?.kind === 'inbox');
    return first ? shareKey(first) : '';
  });
  const [folderId, setFolderId] = useState<string>(() => retry?.target === 'task' ? retry.folderId ?? '' : folders.find((f) => f.id === retry?.folderId)?.id ?? '');
  const [unfiled, setUnfiled] = useState(retry?.folderId === '');
  const [tagsCleared, setTagsCleared] = useState(retry?.tags?.length === 0);
  const [tags, setTags] = useState<string[]>(retry?.tags ?? []);
  const [clipPictures, setClipPictures] = useState<boolean>(() => retry?.clipPictures ?? readClipPictures());
  const decidedRef = useRef(false);

  function decide(choice: ShareApproval) {
    if (decidedRef.current) return;
    decidedRef.current = true;
    onChoice(choice);
  }

  function targetLabel(option: ShareTarget): string {
    switch (option) {
      case 'bookmark': return t('notes:newMenu.bookmark');
      case 'clip': return t('notes:newMenu.clipPage');
      case 'note': return t('notes:newMenu.note');
      case 'task': return t('notes:newMenu.task');
      case 'journal': return t('notes:newMenu.journal');
      case 'files': return t('shell:tagsRail.files');
    }
  }

  function handleConfirm() {
    if (!items.length) return decide('discard');
    if (!isUnified) {
      decide('save');
      return;
    }
    if (isTask) {
      if (!destination || wrongFolder) return;
      decide({ action: 'save', choice: { target, taskDestination: destination,
        title: title.trim() || undefined, text: noteText,
        ...(isItem && folderId && { folderId }), ...(isItem && tags.length ? { tags } : {}) } });
      return;
    }
    const cleanTitle = title.trim();
    const cleanText = noteText.trim();
    decide({
      action: 'save',
      choice: {
        target,
        ...(showTitle && (cleanTitle || initialTitle) ? { title: cleanTitle } : {}),
        ...(showNoteArea && (cleanText || batchKind === 'text') ? { text: cleanText } : {}),
        ...(target === 'clip' ? { clipPictures } : {}),
        ...(target !== 'journal' && foldersUnlocked && folderId ? { folderId } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(isFiles && unfiled ? { folderId: null } : {}),
        ...(isFiles && tagsCleared ? { tags } : {}),
      },
    });
  }

  const isTask = target === 'task';
  const destination = isTask ? taskLists.find(o => shareKey(o) === taskListId)?.taskDestination : undefined;
  const isItem = destination && destination.kind !== 'document';
  const availableFolders = isItem ? folders.filter(f => f.spaceId === destination.spaceId) : folders;
  const wrongFolder = !!(isItem && folderId && !availableFolders.some(f => f.id === folderId));
  const preview = isItem && splitTaskShare({ title, text: noteText, url: initialUrl }, t('notes:newMenu.task'));
  const isJournal = target === 'journal';
  const isFiles = target === 'files';
  const isClip = batchKind === 'url' && target === 'clip';
  const showTitle =
    (batchKind === 'url') ||
    (batchKind === 'text' && (target === 'note' || isTask)) ||
    (batchKind === 'photos' && target === 'note') ||
    (batchKind === 'files' && target === 'note');
  const showNoteArea =
    (batchKind === 'url') ||
    (batchKind === 'text') ||
    (batchKind === 'photos' && !isFiles) ||
    (batchKind === 'files' && target === 'note');
  const showFolderControl = isUnified && (!isTask || isItem) && !isJournal && (foldersUnlocked ? availableFolders.length > 0 || wrongFolder : Boolean(onOpenFoldersUpgrade));
  const showTagsControl = isUnified && (!isTask || isItem);

  return (
    <ConfirmModal
      title={t('importExport:shareSheet.title', { count: waiting.length })}
      confirmDisabled={(isTask && (!destination || wrongFolder)) || batchKind === 'text' && !noteText.trim() && (target !== 'note' || !title.trim())}
      confirmLabel={!items.length ? t('common:actions.done') : isUnified ? t('common:actions.save') : t('importExport:shareSheet.saveAll')}
      variant="info"
      cancelLabel={items.length ? t('importExport:upload.discard') : null}
      onConfirm={handleConfirm}
      onCancel={() => decide('discard')}
      onClose={() => decide('later')}
    >
      {skipped.map((item) => (
        <p key={item.id} className="text-compact text-pn mb-3 break-words" dir="auto">
          {item.kind === 'unreadable' || item.skippedUnreadable
            ? t('shell:shareInbox.readFailed', { name: stripBidiControls(item.skippedName ?? item.name) })
            : t('shell:shareInbox.skippedFile', { name: stripBidiControls(item.skippedName ?? item.name) })}
        </p>
      ))}
      {skipped.some((item) => item.kind === 'oversize' || (item.skippedName && !item.skippedUnreadable)) && (
        <p className="text-compact text-pn mb-3">{t('shell:shareInbox.shareLimit')}</p>
      )}
      {items.length > 0 && <p className="text-compact text-pn-muted mb-3">{t('importExport:shareSheet.line')}</p>}
      {isUnified && (
        <div className="space-y-2.5 mb-3">
          <SettingsSegmented
            value={target}
            onChange={(next) => setTarget(next as ShareTarget)}
            label={t('importExport:shareSheet.saveAs')}
            className="w-full [&>button]:flex-1"
            options={targets.map((opt) => ({ value: opt, label: targetLabel(opt) }))}
          />
          {batchKind === 'url' && initialUrl && (
            <p className="text-small text-pn-muted truncate" dir="ltr">{stripBidiControls(initialUrl)}</p>
          )}
          {showTitle && (
            <TextField
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                batchKind === 'url' && isTask
                  ? t('shell:shareInbox.taskPlaceholder')
                  : t('shell:shareInbox.titlePlaceholder')
              }
              aria-label={
                batchKind === 'url' && isTask
                  ? t('shell:shareInbox.taskPlaceholder')
                  : t('shell:shareInbox.titlePlaceholder')
              }
              maxLength={1000}
              className="w-full"
            />
          )}
          {showNoteArea && (
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={
                isTask
                  ? t('shell:shareInbox.taskPlaceholder')
                  : t('shell:shareInbox.notePlaceholder')
              }
              aria-label={
                isTask
                  ? t('shell:shareInbox.taskPlaceholder')
                  : t('shell:shareInbox.notePlaceholder')
              }
              rows={batchKind === 'text' ? 3 : 2}
              className={`w-full resize-none ${FIELD_CLASS}`}
            />
          )}
          {isClip && (
            <div className="rounded-lg border border-divider bg-surface-2 px-3 py-2">
              <Switch
                id="pn-share-clip-pictures"
                label={t('shell:clipper.savePictures')}
                icon={<ImageIcon className="text-accent" />}
                labelClassName={`${ROW_TITLE} text-pn`}
                checked={clipPictures}
                onChange={setClipPictures}
              />
            </div>
          )}
          {isJournal && (
            <p className="text-help text-pn-muted">{t('shell:shareInbox.journalHint')}</p>
          )}
          {isTask && (
            <div className="space-y-1">
              <label htmlFor="pn-share-task-list" className="block text-small text-pn-muted">
                {t('editor:toolbar.taskList')}
              </label>
              <Select
                id="pn-share-task-list"
                value={!destination ? '' : taskListId}
                onChange={(e) => setTaskListId(e.target.value)}
                className="w-full"
              >
                {!destination && (
                  <option value="">{t('shell:standalone.chooseList')}</option>
                )}
                {taskLists.map((list) => (
                  <option key={shareKey(list)} value={shareKey(list)}>
                    {list.title}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {isTask && !destination && <p role="status" className="text-small text-pn-muted">{t('shell:standalone.chooseShare')}</p>}
          {preview && <p data-task-share-preview="" className="text-small text-pn-muted break-words" dir="auto">
            {preview.text ? t('shell:standalone.shareSplit', { title: preview.title }) : preview.title}
          </p>}
          {wrongFolder && <p role="status" className="text-small text-pn-muted">{t('shell:standalone.shareFolder')}</p>}
          {showFolderControl && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-small text-pn-muted">
                <label htmlFor="pn-share-folder">{t('shell:folders.chipUnfiled')}</label>
                {!foldersUnlocked && <ProMark />}
              </div>
              {foldersUnlocked ? (
                <Select
                  id="pn-share-folder"
                  value={isFiles && !folderId && !unfiled ? ':default' : folderId}
                  onChange={(e) => {
                    setFolderId(e.target.value === ':default' ? '' : e.target.value);
                    setUnfiled(e.target.value === '');
                  }}
                  className="w-full"
                >
                  {isFiles && <option value=":default">{t('shell:folders.colorUseDefault')}</option>}
                  <option value="">{t('shell:folders.unfiled')}</option>
                  {wrongFolder && <option value={folderId} disabled>{t('shell:standalone.shareFolder')}</option>}
                  {availableFolders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Button
                  variant="secondary"
                  icon={<ProMark />}
                  onClick={() => onOpenFoldersUpgrade?.()}
                  className="w-full justify-start"
                >
                  {t('shell:folders.unfiled')}
                </Button>
              )}
            </div>
          )}
          {showTagsControl && (
            <div className="rounded-lg border border-divider bg-surface-2 px-2 py-1">
              <TagInput
                tags={tags}
                onChange={(next) => { setTags(next); setTagsCleared(!next.length); }}
                allTags={allTags}
              />
            </div>
          )}
        </div>
      )}
      {(batchKind === 'mixed' || batchKind === 'photos' || batchKind === 'files') && (
        <ul className="max-h-60 overflow-y-auto divide-y divide-divider border-y border-divider">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-1.5 text-compact text-pn min-w-0">
              <span className="shrink-0 text-pn-muted" aria-hidden="true">
                {item.kind === 'url' ? <NEW_GLYPHS.bookmark /> : item.kind === 'file' ? <NEW_GLYPHS.file /> : <NEW_GLYPHS.note />}
              </span>
              <span className="truncate flex-1" dir="auto">
                {stripBidiControls(item.kind === 'url' ? item.url : item.kind === 'file' ? item.name : item.text)}
              </span>
              {item.kind === 'file' && item.size !== undefined && (
                <span className="shrink-0 text-small text-pn-muted tabular-nums">{formatFileSize(item.size)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </ConfirmModal>
  );
}
