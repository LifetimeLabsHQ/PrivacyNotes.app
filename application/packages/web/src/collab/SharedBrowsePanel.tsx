/**
 * Isolated Tags/Folders browse panel for Shared Spaces (`TagsRail` / `CollapsedSidebar`).
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { canCreateChild, folderSiblingSorter, folderTotals, type FolderDef } from '../folders';
import { flattenFolderRows, INDENT_PX, MAX_INDENT_LEVEL, useFolderExpansion } from '../folderTreeState';
import { CaretRight, DotsThree, Folder, FolderPlus, Hash, PencilSimple, Prohibit, Trash } from '../icons';
import { SIDEBAR_ACTIVE, SIDEBAR_ICON_PX, SIDEBAR_ROW_MENU_BUTTON } from '../sidebarUI';
import { TOUCH_ROW } from '../touchTarget';
import { Button, DashedAddButton, DeleteButton, InlineRenameField, TextField } from '../ui';

export function SharedBrowsePanel({
  mode,
  folders,
  folderCounts,
  unfiledCount,
  selectedFolder,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  tagCounts,
  selectedTag,
  onSelectTag,
  onRenameTag,
  onDeleteTag,
  readOnly,
  onPick,
}: {
  mode: 'tags' | 'folders';
  folders: FolderDef[];
  folderCounts: Map<string, number>;
  unfiledCount: number;
  selectedFolder: string | null;
  onSelectFolder: (id: string | null) => void;
  onCreateFolder: (name: string, parentId?: string | null) => void;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  tagCounts: { tags: [string, number][]; untagged: number };
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  onRenameTag: (oldTag: string, nextTag: string) => void;
  onDeleteTag: (tag: string) => void;
  readOnly: boolean;
  onPick?: () => void;
}) {
  const { t } = useTranslation(['shell', 'collab', 'common']);
  const [addingParentId, setAddingParentId] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameTagDraft, setRenameTagDraft] = useState('');
  const expansion = useFolderExpansion();
  const rowMenu = useContextMenu();

  const submitFolder = () => {
    const clean = draft.trim();
    if (!clean) return;
    const parentId = addingParentId ?? null;
    onCreateFolder(clean, parentId);
    if (parentId) expansion.expand(folders, parentId);
    setDraft('');
    setAddingParentId(undefined);
  };

  const totals = useMemo(() => folderTotals(folders, folderCounts), [folders, folderCounts]);
  const rows = useMemo(
    () =>
      flattenFolderRows(folders, {
        isExpanded: expansion.isExpanded,
        sortSiblings: folderSiblingSorter('name', 'asc', totals),
      }),
    [folders, expansion.isExpanded, totals],
  );

  const openFolderMenu = (e: React.MouseEvent, folder: FolderDef) => {
    if (readOnly) return;
    const items: ContextMenuItem[] = [];
    if (canCreateChild(folders, folder.id)) {
      items.push({
        label: t('shell:folders.newSubfolder'),
        icon: <FolderPlus aria-hidden="true" />,
        onSelect: () => {
          expansion.expand(folders, folder.id);
          setDraft('');
          setAddingParentId(folder.id);
        },
      });
    }
    items.push({
      label: t('common:actions.rename'),
      icon: <PencilSimple aria-hidden="true" />,
      onSelect: () => {
        setRenamingFolderId(folder.id);
        setRenameFolderDraft(folder.name);
      },
    });
    rowMenu.open(e, items);
  };

  const openTagMenu = (e: React.MouseEvent, tag: string) => {
    if (readOnly) return;
    rowMenu.open(e, [
      {
        label: t('common:actions.rename'),
        icon: <PencilSimple aria-hidden="true" />,
        onSelect: () => {
          setRenamingTag(tag);
          setRenameTagDraft(tag);
        },
      },
      {
        label: t('shell:tagsRail.deleteTag', { defaultValue: 'Remove tag' }),
        icon: <Trash aria-hidden="true" />,
        destructive: true,
        onSelect: () => onDeleteTag(tag),
      },
    ]);
  };

  if (mode === 'tags') {
    return (
      <div className="space-y-0.5 py-1">
        {tagCounts.tags.length === 0 ? (
          <p className="px-2 py-3 text-help text-pn-muted">{t('shell:tagsRail.noTagsYet')}</p>
        ) : (
          <>
            {tagCounts.tags.map(([tag, count]) => {
              const active = selectedTag === tag;
              const editing = renamingTag === tag;
              return (
                <div
                  key={tag}
                  className="group flex items-center gap-0.5"
                  onContextMenu={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    e.stopPropagation();
                    openTagMenu(e, tag);
                  }}
                >
                  {editing ? (
                    <div className="flex-1 px-1 py-0.5">
                      <InlineRenameField
                        value={renameTagDraft}
                        aria-label={tag}
                        onFocus={(e) => e.currentTarget.select()}
                        onValueChange={setRenameTagDraft}
                        onCommit={() => {
                          const clean = renameTagDraft.trim().replace(/^#/, '');
                          if (clean && clean !== tag) onRenameTag(tag, clean);
                          setRenamingTag(null);
                        }}
                        onCancel={() => setRenamingTag(null)}
                        className="w-full rounded-md bg-track border border-accent px-2 py-0.5 text-row text-pn focus:outline-none"
                      />
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        data-row-name={tag}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          onSelectTag(active ? null : tag);
                          onPick?.();
                        }}
                        className={`min-w-0 flex-1 flex items-center justify-between gap-2 rounded px-2 py-1.5 text-row transition ${TOUCH_ROW} ${
                          active ? SIDEBAR_ACTIVE : 'text-pn hover:bg-pn/5'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Hash size={SIDEBAR_ICON_PX} className={active ? 'text-accent shrink-0' : 'text-pn-muted shrink-0'} aria-hidden="true" />
                          <span dir="auto" className="truncate">{tag}</span>
                        </span>
                        <span className="text-small tabular-nums text-pn-muted">{count}</span>
                      </button>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label={t('common:actions.more', { defaultValue: 'More' })}
                          onClick={(e) => openTagMenu(e, tag)}
                          className={SIDEBAR_ROW_MENU_BUTTON}
                        >
                          <DotsThree size={16} aria-hidden="true" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {tagCounts.untagged > 0 && (
              <button
                type="button"
                onClick={() => {
                  onSelectTag(selectedTag === '__untagged__' ? null : '__untagged__');
                  onPick?.();
                }}
                className={`w-full flex items-center justify-between gap-2 rounded px-2 py-1.5 text-row transition ${TOUCH_ROW} ${
                  selectedTag === '__untagged__' ? SIDEBAR_ACTIVE : 'text-pn-muted hover:bg-pn/5'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Prohibit size={SIDEBAR_ICON_PX} className="shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('shell:tagsRail.untagged')}</span>
                </span>
                <span className="text-small tabular-nums">{tagCounts.untagged}</span>
              </button>
            )}
          </>
        )}
        <ContextMenu state={rowMenu.state} onClose={rowMenu.close} />
      </div>
    );
  }

  const renderAddInput = (indentPx = 0) => (
    <div className="flex items-center gap-1 px-1 pb-1" style={indentPx ? { paddingInlineStart: `${indentPx}px` } : undefined}>
      <div className="min-w-0 flex-1">
        <TextField
          autoFocus
          aria-label={t('collab:sidebar.newFolderAria')}
          placeholder={t('shell:folders.namePlaceholder')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitFolder();
            if (e.key === 'Escape') {
              setAddingParentId(undefined);
              setDraft('');
            }
          }}
        />
      </div>
      <Button action="add" onClick={submitFolder} />
    </div>
  );

  return (
    <div className="space-y-0.5 py-1">
      {!readOnly && (
        addingParentId === null ? (
          renderAddInput(0)
        ) : (
          <DashedAddButton
            fullWidth
            icon={<FolderPlus className="shrink-0 text-pn-muted" aria-hidden="true" />}
            onClick={() => {
              setDraft('');
              setAddingParentId(null);
            }}
          >
            {t('shell:folders.new')}
          </DashedAddButton>
        )
      )}

      {rows.map(({ folder: f, level, hasKids, expanded }) => {
        const active = selectedFolder === f.id;
        const editing = renamingFolderId === f.id;
        const padPx = Math.min(level, MAX_INDENT_LEVEL) * INDENT_PX;
        const count = totals.get(f.id) ?? 0;
        return (
          <div key={f.id}>
            <div
              className="group flex items-center gap-0.5"
              style={padPx ? { paddingInlineStart: `${padPx}px` } : undefined}
              onContextMenu={(e) => {
                if (readOnly) return;
                e.preventDefault();
                e.stopPropagation();
                openFolderMenu(e, f);
              }}
            >
              {hasKids ? (
                <button
                  type="button"
                  aria-label={expanded ? t('shell:folders.collapse') : t('shell:folders.expand', { defaultValue: 'Expand' })}
                  aria-expanded={expanded}
                  onClick={() => expansion.toggle(f.id)}
                  className="inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-pn-muted hover:text-pn transition"
                >
                  <CaretRight size={12} className={`transition-transform ${expanded ? 'rotate-90 rtl:-rotate-90' : ''}`} aria-hidden="true" />
                </button>
              ) : (
                <span className="w-5 shrink-0" aria-hidden="true" />
              )}

              {editing ? (
                <div className="flex-1 py-0.5">
                  <InlineRenameField
                    value={renameFolderDraft}
                    aria-label={f.name}
                    onFocus={(e) => e.currentTarget.select()}
                    onValueChange={setRenameFolderDraft}
                    onCommit={() => {
                      const clean = renameFolderDraft.trim();
                      if (clean && clean !== f.name) onRenameFolder(f.id, clean);
                      setRenamingFolderId(null);
                    }}
                    onCancel={() => setRenamingFolderId(null)}
                    className="w-full rounded-md bg-track border border-accent px-2 py-0.5 text-row text-pn focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    data-row-name={f.name}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      onSelectFolder(active ? null : f.id);
                      onPick?.();
                    }}
                    className={`min-w-0 flex-1 flex items-center justify-between gap-2 rounded px-1.5 py-1.5 text-row transition ${TOUCH_ROW} ${
                      active ? SIDEBAR_ACTIVE : 'text-pn hover:bg-pn/5'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder size={SIDEBAR_ICON_PX} weight={active ? 'fill' : undefined} className={active ? 'text-accent shrink-0' : 'text-pn-muted shrink-0'} aria-hidden="true" />
                      <span dir="auto" className="truncate">{f.name}</span>
                    </span>
                    <span className="text-small tabular-nums text-pn-muted">{count}</span>
                  </button>
                  {!readOnly && (
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        aria-label={t('common:actions.more', { defaultValue: 'More' })}
                        onClick={(e) => openFolderMenu(e, f)}
                        className={SIDEBAR_ROW_MENU_BUTTON}
                      >
                        <DotsThree size={16} aria-hidden="true" />
                      </button>
                      <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
                        <DeleteButton
                          label={t('shell:folders.delete')}
                          confirmLabel={t('common:actions.deleteConfirm')}
                          onConfirm={() => onDeleteFolder(f.id)}
                        />
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
            {!readOnly && addingParentId === f.id && renderAddInput(padPx + INDENT_PX + 20)}
          </div>
        );
      })}

      {unfiledCount > 0 && folders.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onSelectFolder(selectedFolder === '__unfiled__' ? null : '__unfiled__');
            onPick?.();
          }}
          className={`w-full flex items-center justify-between gap-2 rounded px-2 py-1.5 text-row transition ${TOUCH_ROW} ${
            selectedFolder === '__unfiled__' ? SIDEBAR_ACTIVE : 'text-pn-muted hover:bg-pn/5'
          }`}
        >
          <span className="truncate">{t('shell:folders.unfiled')}</span>
          <span className="text-small tabular-nums">{unfiledCount}</span>
        </button>
      )}
      <ContextMenu state={rowMenu.state} onClose={rowMenu.close} />
    </div>
  );
}
