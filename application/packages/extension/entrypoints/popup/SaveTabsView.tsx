/**
 * Save open tabs sheet: reads every clippable web tab in the current window
 * (existing http/https host access, no extra `tabs` permission), collapses
 * duplicates, marks already-bookmarked URLs with a "Saved" pill, and closes
 * non-pinned saved tabs only after the sealed `tabs` batch is safely stored.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_TABS_LIMITS, type BookmarkCopyEntry, type InboxNewFolder } from '@notes/shared/extension';
import { BookmarkSimple, Browsers, Folder, LockSimple } from '@web/icons';
import { Button } from '@web/ui/Button';
import { HoverLabel } from '@web/HoverLabel';
import { Checkbox } from '@web/ui/Checkbox';
import { Badge, Callout, EmptyState, StatusLine } from '@web/ui/feedback';
import { ProMark } from '@web/proMark';
import { bindingKeyText } from '@web/shortcutMatch';
import { toLocalIso } from '@web/localDate';
import { APP_URL } from '../../src/config';
import { displayHost } from '../../src/favicon';
import { CLIP_FOLDER_SESSION_KEY } from '../../src/logins';
import { mergeTags } from '../../src/organize';
import { savedUrls, type SaveResult, type TabsRequest } from '../../src/save';
import { closeSavedTabs, listWindowTabs, tabDedupeKey, type WindowTabsSnapshot } from '../../src/tabs';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { OrganizeFields } from './OrganizeFields';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { SheetFooter, SheetHeader } from './Sheet';
import { Tile } from './VaultView';

export function SaveTabsView({ bookmarks, organize, onlyHighlighted = false, onDone }: {
  bookmarks: readonly BookmarkCopyEntry[];
  organize: OrganizeContext;
  onlyHighlighted?: boolean;
  onDone: (notice: Notice | null) => void;
}) {
  const { t } = useTranslation('extension');
  const [snapshot, setSnapshot] = useState<(WindowTabsSnapshot & { omitted: number }) | null>(null);
  const [localSavedKeys, setLocalSavedKeys] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [folderId, setFolderId] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<InboxNewFolder | null>(null);
  const [groupFolders, setGroupFolders] = useState(false);
  const [tags, setTags] = useState<string[]>(() => [toLocalIso(new Date())]);
  const [tagDraft, setTagDraft] = useState('');
  const [closeTabs, setCloseTabs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hydrated = organize.hydrated ?? true;
  const canUseFolder = organize.canFolder && organize.unlocked && organize.pro;

  useEffect(() => {
    let cancelled = false;
    void listWindowTabs(onlyHighlighted).then(async (snap) => {
      if (cancelled) return;
      const capped = snap.tabs.slice(0, INBOX_TABS_LIMITS.tabs);
      setSnapshot({ ...snap, tabs: capped, omitted: snap.tabs.length - capped.length });
      // Non-pinned tabs start checked; pinned tabs start unchecked (or checked if every tab is pinned).
      const initial = new Set(capped.filter((tab) => !tab.pinned).map((tab) => tab.key));
      if (initial.size === 0 && capped.length > 0) {
        for (const tab of capped) initial.add(tab.key);
      }
      setSelected(initial);
      setLocalSavedKeys(new Set());
      if (snap.incognito) return;
      const recent = await savedUrls(capped.map((tab) => tab.url));
      if (cancelled || recent.size === 0) return;
      setLocalSavedKeys(new Set(capped.filter((tab) => recent.has(tab.url)).map((tab) => tab.key)));
    });
    return () => {
      cancelled = true;
    };
  }, [onlyHighlighted]);

  // Restore session-remembered folder while unlocked + Pro.
  useEffect(() => {
    if (!canUseFolder) {
      if (hydrated) {
        setFolderId(null);
        setNewFolder(null);
        setGroupFolders(false);
      }
      return;
    }
    let cancelled = false;
    void browser.storage.session.get(CLIP_FOLDER_SESSION_KEY).then((got) => {
      if (cancelled) return;
      const kept = got[CLIP_FOLDER_SESSION_KEY];
      if (typeof kept === 'string' && kept) setFolderId(kept);
    });
    return () => {
      cancelled = true;
    };
  }, [canUseFolder, hydrated]);

  const savedKeys = useMemo(() => {
    const out = new Set<string>(localSavedKeys);
    for (const b of bookmarks) {
      const k = tabDedupeKey(b.url);
      if (k) out.add(k);
    }
    return out;
  }, [bookmarks, localSavedKeys]);

  const tabs = snapshot?.tabs ?? [];
  const checkedTabs = useMemo(() => tabs.filter((tab) => selected.has(tab.key)), [tabs, selected]);
  const hasPinned = useMemo(() => tabs.some((tab) => tab.pinned), [tabs]);
  const checkedGroups = useMemo(() => {
    const seen = new Set<string>();
    for (const tab of checkedTabs) {
      if (tab.groupTitle) seen.add(tab.groupTitle);
    }
    return [...seen];
  }, [checkedTabs]);

  const pickFolder = (next: string | null) => {
    setFolderId(next);
    if (next) void browser.storage.session.set({ [CLIP_FOLDER_SESSION_KEY]: next });
    else void browser.storage.session.remove(CLIP_FOLDER_SESSION_KEY);
  };

  const toggleTab = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allChecked = tabs.length > 0 && selected.size === tabs.length;
  const toggleAll = () => {
    setSelected(allChecked ? new Set() : new Set(tabs.map((tab) => tab.key)));
  };

  const ready = !busy && doneCount === null && checkedTabs.length > 0;

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const nextTags = mergeTags(tags, tagDraft);
    const folder = canUseFolder && !newFolder && folderId && organize.folders.some((f) => f.id === folderId)
      ? folderId
      : undefined;
    const pendingNewFolder = canUseFolder && newFolder ? newFolder : undefined;
    const useGroups = canUseFolder && groupFolders && checkedGroups.length > 0;
    const request: TabsRequest = {
      tabs: checkedTabs.map((tab) => ({
        url: tab.url,
        title: tab.title || displayHost(tab.url),
        ...(useGroups && tab.groupTitle ? { group: tab.groupTitle } : {}),
      })),
      ...(nextTags.length ? { tags: nextTags } : {}),
      ...(folder ? { folder } : {}),
      ...(pendingNewFolder ? { newFolder: pendingNewFolder } : {}),
      ...(useGroups ? { groupFolders: true } : {}),
    };
    const result = ((await browser.runtime.sendMessage({ type: 'saveTabs', request, incognito: snapshot?.incognito }).catch(() => null)) as SaveResult | null) ?? { state: 'failed' as const };
    setBusy(false);
    if (result.state === 'sent' || result.state === 'queued') {
      const count = checkedTabs.length;
      if (closeTabs) {
        await closeSavedTabs(checkedTabs, snapshot?.windowId ?? null);
      }
      setDoneCount(count);
      const sent = result.state === 'sent';
      window.setTimeout(() => onDone(sent
        ? { title: t('saveTabs.noticeSaved', { count }), detail: t('saveTabs.bookmarksNextSync') }
        : { tone: 'info', title: t('notice.savedHere'), detail: t('notice.goesOutOnline') }), DONE_HOLD_MS);
      return;
    }
    setError(result.state === 'full' ? t('clip.queueFull') : t('saveTabs.failed'));
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const headerEnd = tabs.length > 0 ? (
    <>
      <Badge tone="info">{t('media:viewer.position', { index: checkedTabs.length, count: tabs.length })}</Badge>
      <button
        type="button"
        onClick={toggleAll}
        className="ms-1 text-meta font-semibold text-accent hover:underline"
      >
        {allChecked ? t('notes:selection.deselectAll') : t('notes:selection.selectAll')}
      </button>
    </>
  ) : undefined;

  return (
    <div className="flex flex-1 flex-col">
      <SheetHeader title={t('saveTabs.title')} onBack={() => onDone(null)} end={headerEnd} />
      <div className="flex-1 p-3 pb-0 space-y-3">
        {snapshot === null ? (
          <StatusLine busy>{t('clip.reading')}</StatusLine>
        ) : tabs.length === 0 ? (
          <EmptyState icon={<Browsers weight="duotone" />} title={t('saveTabs.emptyTitle')}>
            {t('saveTabs.emptyBody')}
          </EmptyState>
        ) : (
          <>
            <div className="rounded-lg border border-divider bg-surface-2 shadow-xs overflow-hidden">
              <div className="max-h-56 overflow-y-auto divide-y divide-divider">
                {tabs.map((tab) => {
                  const isChecked = selected.has(tab.key);
                  const alreadySaved = savedKeys.has(tab.key);
                  const host = displayHost(tab.url);
                  const label = tab.title || host;
                  return (
                    <label
                      key={tab.key}
                      className={`flex items-center gap-2 px-2.5 py-2 cursor-pointer transition-colors hover:bg-surface-1 ${isChecked ? '' : 'opacity-55'}`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleTab(tab.key)}
                        className="h-4 w-4 shrink-0 rounded accent-accent cursor-pointer"
                      />
                      <Tile letter={label} />
                      <div className="min-w-0 flex-1">
                        <div className="text-small font-medium text-pn truncate" dir="auto">{label}</div>
                        <div className="text-meta text-pn-muted truncate" dir="ltr">
                          {host}
                          {tab.groupTitle ? ` · ${tab.groupTitle}` : ''}
                        </div>
                      </div>
                      {alreadySaved && <Badge tone="warning">{t('shell:checkIn.saved')}</Badge>}
                      {tab.pinned && <Badge tone="neutral">{t('shell:tagsRail.pinned')}</Badge>}
                    </label>
                  );
                })}
              </div>
              {(snapshot.collapsedCount > 0 || hasPinned) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider bg-surface-1 px-2.5 py-1.5 text-meta text-pn-muted">
                  {snapshot.collapsedCount > 0 && (
                    <span>{t('saveTabs.collapsed', { count: snapshot.collapsedCount })}</span>
                  )}
                  {hasPinned && <span>{t('saveTabs.pinnedUnchecked')}</span>}
                </div>
              )}
            </div>

            {snapshot.omitted > 0 && (
              <p className="text-meta text-pn-muted">{t('saveTabs.omitted', { count: snapshot.omitted, limit: INBOX_TABS_LIMITS.tabs })}</p>
            )}
            <OrganizeFields
              {...organize}
              alwaysOpen
              folderId={folderId}
              onFolderChange={pickFolder}
              newFolder={newFolder}
              onNewFolderChange={setNewFolder}
              tags={tags}
              onTagsChange={setTags}
              tagDraft={tagDraft}
              onTagDraftChange={setTagDraft}
            />

            {checkedGroups.length > 0 && organize.canFolder && (
              !organize.pro ? (
                <HoverLabel label={t('saveTabs.groupFoldersPro')} position="above" multiline className="w-full">
                  <button
                    type="button"
                    aria-label={t('saveTabs.groupFoldersPro')}
                    onClick={() => void browser.tabs.create({ url: APP_URL })}
                    className="flex w-full items-center gap-2 rounded-lg border border-divider bg-surface-2 px-3 py-2 text-start text-small text-pn-muted shadow-xs hover:border-accent/50 transition-colors"
                  >
                    <Folder aria-hidden="true" className="shrink-0 text-label" />
                    <span className="flex-1 truncate">{t('saveTabs.groupFolders')}</span>
                    <ProMark />
                  </button>
                </HoverLabel>
              ) : !organize.unlocked ? (
                <button
                  type="button"
                  onClick={() => organize.onUnlock?.()}
                  className="flex w-full items-center gap-2 rounded-lg border border-dashed border-divider bg-surface-0 px-3 py-2 text-start text-small text-pn-muted hover:border-accent/50 transition-colors"
                >
                  <LockSimple aria-hidden="true" className="shrink-0" />
                  <span className="flex-1 truncate">{t('saveTabs.groupFoldersUnlock')}</span>
                  <span className="shrink-0 rounded-md bg-accent/15 px-2 py-0.5 text-meta font-semibold text-accent">
                    {t('security:lockScreen.unlock')}
                  </span>
                </button>
              ) : (
                <Checkbox
                  card
                  checked={groupFolders}
                  onChange={(e) => setGroupFolders(e.target.checked)}
                  label={t('saveTabs.groupFolders')}
                  description={t('saveTabs.groupFoldersHelp', { groups: checkedGroups.slice(0, 4).join(', ') })}
                />
              )
            )}

            <Checkbox
              card
              checked={closeTabs}
              onChange={(e) => setCloseTabs(e.target.checked)}
              label={t('saveTabs.closeTabs')}
              description={t('saveTabs.closeTabsHelp')}
            />

            {error && <Callout look="card" tone="danger">{error}</Callout>}

            <SheetFooter>
              <div className="grid grid-cols-[1fr_2fr] gap-2">
                <Button action="cancel" onClick={() => onDone(null)} disabled={busy || doneCount !== null} className="bg-surface-2 shadow-xs" />
                <HoverLabel label={t('saveTabs.saveButton', { count: checkedTabs.length })} keys={bindingKeyText({ mod: true, key: 'Enter' })} position="above" className="w-full">
                  <SaveButton
                    variant="primary"
                    state={doneCount !== null ? 'done' : busy ? 'busy' : 'idle'}
                    disabled={!ready}
                    icon={<BookmarkSimple aria-hidden="true" />}
                    label={t('saveTabs.saveButton', { count: checkedTabs.length })}
                    busyLabel={t('common:state.saving')}
                    doneLabel={t('saveTabs.savedButton', { count: doneCount ?? checkedTabs.length })}
                    onClick={() => void save()}
                    className="w-full"
                  />
                </HoverLabel>
              </div>
            </SheetFooter>
          </>
        )}
      </div>
    </div>
  );
}
