/**
 * The Clip tab: the page card and its Save as note and Bookmark buttons. The
 * page is read and turned into a clip here, once, when the tab opens; the
 * background seals, queues and sends it, so the popup may close at once.
 */
import { Activity, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import type { Clip } from '@notes/clipper';
import type { BookmarkCopyEntry, InboxNewFolder } from '@notes/shared/extension';
import { BookmarkSimple, Browsers, Camera, CaretRight, Eye, FileText, Image, NotePencil, Scissors, TextAlignLeft } from '@web/icons';
import { Button, ButtonRow } from '@web/ui/Button';
import { Badge, Callout, EmptyState, StatusLine } from '@web/ui/feedback';
import { Switch } from '@web/Switch';
import { SETTINGS_HELP, SETTINGS_TRACK, settingsSegClass } from '@web/settingsUI';
import { HoverLabel } from '@web/HoverLabel';
import { countWords } from '@web/wordCountUtils';
import { capturePage, type CapturedPage } from '../../src/capture';
import { buildClip, clippable, type Built, type ClipMode } from '../../src/clipping';
import { closePopupSurface, isPopoutWindow } from '../../src/popout';
import { readPrefs, writePrefs } from '../../src/prefs';
import { savedOn, type SaveRequest, type SaveResult } from '../../src/save';
import type { Connection } from '../../src/connection';
import { displayHost } from '../../src/favicon';
import { CLIP_FOLDER_SESSION_KEY, shortcutUrl } from '../../src/logins';
import { organizeRequest } from './ItemSheet';
import { OrganizeFields, type OrganizeFieldsProps } from './OrganizeFields';
import { ClipText, currentCapture, useClipStudioResults, type ClipEdit, type ClipTarget } from './ClipCapture';
import { SaveButton } from './SaveButton';
import { Tile } from './VaultView';

export type OrganizeContext = Pick<OrganizeFieldsProps, 'canFolder' | 'unlocked' | 'pro' | 'folders' | 'knownTags' | 'open' | 'onOpenChange' | 'onUnlock'> & {
  /** False while Vault unlock/copy state is still hydrating; avoids clearing a saved folder prematurely. */
  hydrated?: boolean;
};

type Phase =
  | { at: 'reading' }
  | { at: 'cannot' }
  | { at: 'changed' }
  | ({ at: 'ready'; savedAt: string | null } & ClipTarget);

type Which = 'note' | 'bookmark';
/** What the last press did: busy, saved (with the result), or refused. */
type Act =
  | { which: Which; state: 'busy' }
  | { which: Which; state: 'done'; result: Extract<SaveResult, { state: 'sent' | 'queued' }> }
  | { which: Which; state: 'refused'; result: SaveResult };

interface Counts {
  words: number;
  pictures: number;
}

/** What a clip would keep: its words and pictures. */
function countsOf(built: Built | undefined): Counts | null {
  if (!built || built.kind === 'tooLong') return null;
  const clip = built.kind === 'clip' ? built.clip : built.page;
  return clip ? { words: countWords(clip.markdown), pictures: clip.images.length } : null;
}

interface ClipProps {
  tabId: number | null;
  pageUrl: string;
  connection: Connection;
  bookmark: BookmarkCopyEntry | null;
  bookmarkKeys?: string;
  noteKeys?: string;
  saveTabsKeys?: string;
  organize?: OrganizeContext;
  openTabCount?: number;
  onOpenSaveTabs?: () => void;
}

interface ClipOptions {
  pictures: boolean;
  setPictures: (on: boolean) => void;
  refusal?: SaveResult;
}

export function ClipView({ organize, ...props }: ClipProps) {
  const { t } = useTranslation('extension');
  const [options, setOptions] = useState<ClipOptions | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<InboxNewFolder | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const hydrated = organize?.hydrated ?? true;
  const canUseFolder = !!organize?.canFolder && organize.unlocked && organize.pro;

  // Restore the session-remembered folder while unlocked + Pro; clear once hydrated and locked/non-Pro.
  useEffect(() => {
    if (!canUseFolder) {
      if (hydrated) {
        setFolderId(null);
        setNewFolder(null);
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

  const pickFolder = (next: string | null) => {
    setFolderId(next);
    if (next) void browser.storage.session.set({ [CLIP_FOLDER_SESSION_KEY]: next });
    else void browser.storage.session.remove(CLIP_FOLDER_SESSION_KEY);
  };

  // Folder and tag edits belong to the form. Only the capture and save follow the page.
  const fields = organize && {
    ...organize, folderId, onFolderChange: pickFolder, newFolder, onNewFolderChange: setNewFolder,
    tags, onTagsChange: setTags, tagDraft, onTagDraftChange: setTagDraft,
  };
  const organizeClip = () => fields ? organizeRequest(organize, fields) : {};
  return (
    <>
      <ClipPage key={`${props.connection.tokenId}:${props.tabId}:${props.pageUrl}:${organize?.unlocked}`} {...props} organizeClip={organizeClip} onOptions={setOptions} />
      <Activity mode={options ? 'visible' : 'hidden'}>
        <div className="mt-3 space-y-2.5">
          <div className="rounded-lg border border-divider bg-surface-2 px-3 py-2 shadow-xs">
            <Switch
              label={t('clip.includePictures')}
              description={t('clip.includePicturesHelp')}
              checked={options?.pictures ?? false}
              onChange={(on) => {
                options?.setPictures(on);
                void writePrefs({ pictures: on });
              }}
            />
          </div>
          {fields && <OrganizeFields {...fields} />}
        </div>
      </Activity>
      {options?.refusal && <div className="mt-3"><Refused result={options.refusal} /></div>}
    </>
  );
}

function ClipPage({ tabId, pageUrl, connection, bookmark, bookmarkKeys, noteKeys, saveTabsKeys, organizeClip, onOptions, openTabCount = 0, onOpenSaveTabs }: ClipProps & { organizeClip: () => ReturnType<typeof organizeRequest>; onOptions: (options: ClipOptions | null) => void }) {
  const { t } = useTranslation('extension');
  const [phase, setPhase] = useState<Phase>({ at: 'reading' });
  const [pictures, setPictures] = useState(true);
  const [mode, setMode] = useState<ClipMode>('note');
  const [preview, setPreview] = useState(false);
  const [tool, setTool] = useState<'edit' | null>(null);
  const [pickFailed, setPickFailed] = useState(false);
  const [cropFailed, setCropFailed] = useState(false);
  const [cropped, setCropped] = useState(false);
  const [edits, setEdits] = useState<Partial<Record<ClipMode, ClipEdit>>>({});
  const [picked, setPicked] = useState<ClipEdit | null>(null);
  const editAttempt = useRef(0);
  const alive = useRef(false);
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Very little main text: Save as note becomes Save anyway, and a callout says why.
  const [short, setShort] = useState(false);
  const [outcomes, setOutcomes] = useState<Partial<Record<Which, Act>> & { latest?: Which }>({});
  const act = outcomes.latest && outcomes[outcomes.latest];
  const editing = connection.clips && phase.at === 'ready' && act?.state !== 'done';
  const refusal = act?.state === 'refused' ? act.result : undefined;
  useLayoutEffect(() => {
    onOptions(editing ? { pictures, setPictures, refusal } : null);
  }, [editing, pictures, refusal, onOptions]);

  // The clip of each mode, built once: the counts read it, and Save sends it.
  const built = useRef(new Map<ClipMode, Built>());
  const [counts, setCounts] = useState<Partial<Record<ClipMode, Counts | null>>>({});

  useEffect(() => {
    if (!connection.clips || tabId == null || !clippable(pageUrl)) return setPhase({ at: 'cannot' });
    let stopped = false;
    let windowId: number | undefined;
    const changed = () => {
      stopped = true;
      alive.current = false;
      setPhase({ at: 'changed' });
      setEdits({});
      setPicked(null);
      built.current.clear();
    };
    const updated = (id: number, change: { status?: string; url?: string }) => {
      if (id === tabId && (change.status === 'loading' || (change.url && change.url !== pageUrl))) changed();
    };
    const activated = (info: { tabId: number; windowId: number }) => {
      if (info.windowId === windowId && info.tabId !== tabId) changed();
    };
    const removed = (id: number) => { if (id === tabId) changed(); };
    browser.tabs.onUpdated?.addListener(updated);
    browser.tabs.onActivated?.addListener(activated);
    browser.tabs.onRemoved?.addListener(removed);
    void readPrefs().then((p) => setPictures(p.pictures));
    void (async () => {
      try {
        const tab = await browser.tabs.get(tabId);
        windowId = tab.windowId;
        const { incognito } = tab;
        if (stopped) return;
        if (tab.active === false) return changed();
        const [res] = await browser.scripting.executeScript({ target: { tabId }, func: capturePage });
        const page = res?.result as CapturedPage | undefined;
        if (stopped) return;
        if (!page || page.url !== pageUrl) return setPhase({ at: 'cannot' });
        const savedAt = incognito ? null : await savedOn(page.url);
        if (stopped) return;
        if (page.selectionHtml) setMode('selection');
        setPhase({ at: 'ready', page, incognito, savedAt, tabId, windowId, documentId: res?.documentId });
      } catch {
        if (!stopped) setPhase({ at: 'cannot' });
      }
    })();
    return () => {
      stopped = true;
      browser.tabs.onUpdated?.removeListener(updated);
      browser.tabs.onActivated?.removeListener(activated);
      browser.tabs.onRemoved?.removeListener(removed);
    };
  }, [tabId, pageUrl, connection.clips]);

  // The counts come after the card has painted: the whole-page clip is the
  // slow part, and the Save that follows uses it instead of building again.
  const page = phase.at === 'ready' ? phase.page : null;
  useEffect(() => {
    if (!page) return;
    const timer = window.setTimeout(() => {
      const modes: ClipMode[] = page.selectionHtml ? ['selection', 'note'] : ['note'];
      for (const m of modes) {
        const b = buildClip(page, m);
        built.current.set(m, b);
        setCounts((c) => ({ ...c, [m]: countsOf(b) }));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [page]);

  useClipStudioResults(
    phase.at === 'ready' ? phase : null,
    (edit) => {
      setPicked(edit);
      setShort(false);
      setPickFailed(false);
      setPreview(true);
      setTool(null);
    },
    (state) => {
      setCropped(true);
      setCropFailed(false);
      setTool(null);
      setOutcomes({ latest: 'note', note: { which: 'note', state: 'done', result: { state, failedPictures: 0 } } });
    },
  );

  const saving = useRef(new Map<Which, SaveRequest>());
  const explainBookmark = useRef(false);
  const showOutcome = (action: Act, clear?: Which) => {
    setOutcomes((previous) => {
      const next = { ...previous, latest: action.which };
      if (clear && clear !== action.which) delete next[clear];
      next[action.which] = action;
      return next;
    });
  };
  const send = async (which: Which, request: SaveRequest, tooLong = false) => {
    const prior = outcomes[which];
    if (prior?.state === 'done') {
      // An oversized note can use the bookmark already saved for this page.
      if (tooLong) showOutcome({ ...prior, result: { ...prior.result, tooLong: true } });
      return;
    }
    if (which === 'bookmark' && tooLong) explainBookmark.current = true;
    if (saving.current.has(which)) return;
    saving.current.set(which, request);
    let result: SaveResult;
    try {
      showOutcome({ which, state: 'busy' });
      if (which === 'note' && (picked || edits[mode])) {
        const now = phase.at === 'ready' && await currentCapture(phase);
        if (!alive.current) return;
        if (!now) {
          setPhase({ at: 'changed' });
          return;
        }
      }
      result = ((await browser.runtime.sendMessage({ type: 'save', request, incognito: phase.at === 'ready' && phase.incognito }).catch(() => null)) as SaveResult | null) ?? { state: 'failed' };
    } finally {
      if (saving.current.get(which) === request) saving.current.delete(which);
    }
    const fallback = which === 'bookmark' && explainBookmark.current;
    if (which === 'bookmark') explainBookmark.current = false;
    if (result.state === 'sent' || result.state === 'queued') {
      const long = fallback || result.tooLong === true;
      // A page too long for one note was saved as its bookmark instead.
      const savedAs = long ? 'bookmark' : which;
      showOutcome({ which: savedAs, state: 'done', result: { ...result, tooLong: long } }, which);
    } else showOutcome({ which, state: 'refused', result });
  };

  const saveBookmark = (p: CapturedPage, tooLong = false) => {
    const organized = organizeClip();
    return send('bookmark', { mode: 'bookmark', url: p.url, title: p.title, ...organized }, tooLong);
  };

  const edited = picked ?? edits[mode];
  const custom = edited?.clip;
  const note = (p: CapturedPage, anyway: boolean) => {
    if (custom) return saveNote(p, custom);
    const b = (!anyway ? built.current.get(mode) : undefined) ?? buildClip(p, mode, anyway);
    if (b.kind === 'short') return setShort(true);
    if (b.kind === 'tooLong') return void saveBookmark(p, true);
    saveNote(p, b.clip);
  };
  const saveNote = (p: CapturedPage, clip: Clip) => {
    setCropped(false);
    const organized = organizeClip();
    void send('note', { mode: picked ? 'selection' : mode, url: p.url, title: p.title || clip.title,
      clip, pictures, ...organized }, false);
  };

  if (!connection.clips) return <p className={SETTINGS_HELP}>{t('clip.off')}</p>;

  if (phase.at === 'changed') return <Callout tone="warning" look="card">{t('clip.pageChanged')}</Callout>;
  if (phase.at === 'reading') return <StatusLine busy>{t('clip.reading')}</StatusLine>;
  const saveTabsButton = onOpenSaveTabs && (
    <HoverLabel label={t('menu.saveOpenTabs')} keys={saveTabsKeys} position="below" disabled={!saveTabsKeys}>
      <button
        type="button"
        onClick={onOpenSaveTabs}
        className="flex w-full items-center gap-2 rounded-lg border border-divider bg-surface-2 px-3 py-2 text-start text-small font-medium text-pn shadow-xs hover:border-accent/50 transition-colors"
      >
        <Browsers aria-hidden="true" className="shrink-0 text-accent" />
        <span className="flex-1 truncate">{t('menu.saveOpenTabs')}</span>
        {openTabCount > 0 && <Badge tone="info">{openTabCount}</Badge>}
        <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
      </button>
    </HoverLabel>
  );

  // All the tab has: the page itself is closed to extensions (still allow Save open tabs).
  if (phase.at === 'cannot') {
    return (
      <div className="space-y-3">
        <EmptyState icon={<Scissors weight="duotone" />} title={t('clip.cannotClip')}>{t('clip.cannotClipBody')}</EmptyState>
        {saveTabsButton}
      </div>
    );
  }

  const { savedAt } = phase;
  const p = phase.page;
  const saved = act?.state === 'done' ? act : null;
  const stateOf = (which: Which) => {
    const state = outcomes[which]?.state;
    return state === 'done' || state === 'busy' ? state : 'idle';
  };
  const current = built.current.get(mode);
  const clip = custom ?? (current?.kind === 'clip' && !short ? current.clip : null);
  const shown = custom ? { words: countWords(custom.markdown), pictures: custom.images.length } : counts[mode];
  const pictureCount = saved?.which === 'note' && (cropped || pictures) ? (cropped ? 1 : shown?.pictures ?? 0) - saved.result.failedPictures : 0;
  const apply = async (value: ClipEdit) => {
    const attempt = ++editAttempt.current;
    const same = await currentCapture(phase);
    if (!alive.current || attempt !== editAttempt.current) return;
    if (!same) return setPhase({ at: 'changed' });
    if (picked) setPicked(value);
    else setEdits({ ...edits, [mode]: value });
    setShort(false);
    setPreview(true);
    setTool(null);
  };

  const startOnPagePick = async () => {
    setPickFailed(false);
    setCropFailed(false);
    const ok = await browser.runtime.sendMessage({ type: 'pick:start', tabId: phase.tabId }).catch(() => false);
    if (ok === true) closePopupSurface();
    else setPickFailed(true);
  };

  const startOnPageShot = async () => {
    setPickFailed(false);
    setCropFailed(false);
    const organized = organizeClip();
    const ok = await browser.runtime.sendMessage({ type: 'shot:start', tabId: phase.tabId, ...organized }).catch(() => false);
    if (ok === true) closePopupSurface();
    else setCropFailed(true);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-divider bg-surface-2 p-3 shadow-xs space-y-2">
        <div className="flex items-start gap-2.5 min-w-0">
          {/* A letter, not the site's icon: opening the popup must tell no
              server the host of the page in front (beta #217 item 1). */}
          <Tile letter={p.title || displayHost(p.url)} />
          <div className="min-w-0">
            <div className="text-body font-semibold text-pn line-clamp-2" dir="auto">{p.title || displayHost(p.url)}</div>
            <div className="text-meta text-pn-muted truncate" dir="ltr">{displayHost(p.url)}</div>
            {shown && (
              <div className="pn-fade-in mt-0.5 flex flex-wrap gap-x-3 text-meta text-pn-muted">
                <span className="inline-flex items-center gap-1"><TextAlignLeft aria-hidden="true" />{t('editor:wordCount.words', { count: shown.words, formatted: shown.words.toLocaleString() })}</span>
                {shown.pictures > 0 && <span className="inline-flex items-center gap-1"><Image aria-hidden="true" />{t('importExport:missing.pictures', { count: shown.pictures })}</span>}
              </div>
            )}
          </div>
        </div>
        {bookmark ? (
          <p className={SETTINGS_HELP}>
            {bookmark.note
              ? t('vault.savedAsNote', { date: new Date(bookmark.savedAt).toLocaleDateString() })
              : t('vault.bookmarkedOn', { date: new Date(bookmark.savedAt).toLocaleDateString() })}
          </p>
        ) : savedAt && !saved ? (
          <p className={SETTINGS_HELP}>{t('clip.alreadySaved', { date: new Date(savedAt).toLocaleDateString() })}</p>
        ) : null}
      </div>
      {(p.selectionHtml || picked) && !saved && !tool && (
        <div role="group" aria-label={t('clip.whatToSave')} className={`${SETTINGS_TRACK} border border-divider/70`}>
          {(['note', 'selection'] as const).map((m) => (m === 'note' || p.selectionHtml) && (
            <button key={m} type="button" aria-pressed={!picked && mode === m} onClick={() => { setPicked(null); setMode(m); setShort(false); }} className={settingsSegClass(!picked && mode === m, true)}>
              {m === 'note' ? t('clip.wholePage') : t('clip.selection')}
              {m === 'selection' && counts.selection && <span className="ms-1.5 font-normal text-pn-muted">{t('editor:wordCount.words', { count: counts.selection.words, formatted: counts.selection.words.toLocaleString() })}</span>}
            </button>
          ))}
        </div>
      )}
      {pickFailed && !saved && !tool && <Callout tone="warning" look="card">{t('clip.pickUnavailable')}</Callout>}
      {cropFailed && !saved && !tool && <Callout tone="warning" look="card">{t('clip.cropUnavailable')}</Callout>}
      {!saved && act?.state !== 'busy' && (tool === 'edit' ? (
        <ClipText page={p} edit={edited?.source ?? clip ?? undefined} onApply={apply}
          onCancel={() => { editAttempt.current++; setTool(null); }} />
      ) : (
        <>
          <ButtonRow balanced gap="gap-1.5" className="[&>button]:px-1">
            {clip && (
              <>
                <Button icon={<Eye aria-hidden="true" />} aria-expanded={preview} onClick={() => setPreview(!preview)}>{t('importExport:preview.previewLabel')}</Button>
                <Button action="edit" onClick={() => setTool('edit')} />
              </>
            )}
            <Button icon={<Scissors aria-hidden="true" />} onClick={() => void startOnPagePick()}>{t('clip.pick')}</Button>
            <Button icon={<Camera aria-hidden="true" />} onClick={() => void startOnPageShot()}>{t('clip.capture')}</Button>
          </ButtonRow>
          {preview && clip && <pre dir="auto" className={`${isPopoutWindow() ? 'max-h-[50vh]' : 'max-h-52'} overflow-auto whitespace-pre-wrap wrap-anywhere select-text rounded-lg border border-divider bg-surface-2 p-3 text-small`}>{clip.markdown}</pre>}
        </>
      ))}
      {short && !saved && !tool && <Callout look="card" tone="warning" title={t('clip.shortText')}>{t('clip.shortTextBody')}</Callout>}
      <div className="grid grid-cols-[3fr_2fr] gap-2">
        {/* The tooltips name the keys that do the same from any page. */}
        <HoverLabel label={t('menu.savePageNote')} keys={noteKeys} position="below">
          <SaveButton
            disabled={!!tool}
            state={stateOf('note')}
            variant="primary"
            icon={<FileText aria-hidden="true" />}
            label={short ? t('shell:clipper.saveAnyway') : t('shell:contextMenu.saveAsNote')}
            busyLabel={t('common:state.saving')}
            doneLabel={t('shell:clipper.saved')}
            onClick={() => note(p, short)}
            className="w-full"
          />
        </HoverLabel>
        <HoverLabel label={t('menu.savePageBookmark')} keys={bookmarkKeys} position="below">
          <SaveButton
            disabled={!!tool}
            state={stateOf('bookmark')}
            icon={<BookmarkSimple aria-hidden="true" />}
            label={bookmark ? t('saveTabs.bookmarkAgain') : t('notes:newMenu.bookmark')}
            busyLabel={t('common:state.saving')}
            doneLabel={t('vault.bookmarked')}
            onClick={() => void saveBookmark(p)}
            className="w-full bg-surface-2 shadow-xs"
          />
        </HoverLabel>
      </div>
      {!saved && saveTabsButton}
      {bookmark?.note && (
        <Button icon={<NotePencil aria-hidden="true" />} onClick={() => void browser.tabs.create({ url: shortcutUrl(bookmark.note!) })} className="w-full bg-surface-2 shadow-xs">
          {t('editor:noteLink.open')}
        </Button>
      )}
      {saved && <Saved result={saved.result} pictureCount={pictureCount} />}
    </div>
  );
}

/** Under the done button: what came of the save, and that the popup may close. */
function Saved({ result, pictureCount }: { result: Extract<SaveResult, { state: 'sent' | 'queued' }>; pictureCount: number }) {
  const { t } = useTranslation('extension');
  return (
    <div className="pn-fade-in space-y-2">
      {result.tooLong ? (
        <Callout look="card" title={t('clip.tooLong')}>{t('clip.tooLongBody')}</Callout>
      ) : result.state === 'queued' ? (
        <Callout look="card" title={t('clip.queued')}>{t('clip.queuedBody')}</Callout>
      ) : result.failedPictures > 0 ? (
        <Callout look="card" tone="warning" title={t('clip.picturesFailed', { count: result.failedPictures })}>{t('clip.picturesFailedBody')}</Callout>
      ) : (
        <p className={SETTINGS_HELP}>
          {pictureCount > 0 && `${t('clip.picturesKept', { count: pictureCount })} `}
          {t('clip.savedBody')}
        </p>
      )}
      {!isPopoutWindow() && <p className={SETTINGS_HELP}>{t('clip.closeHint')}</p>}
    </div>
  );
}

/** A save that did not go: the buttons are ready again. */
function Refused({ result }: { result: SaveResult }) {
  const { t } = useTranslation('extension');
  if (result.state === 'revoked' || result.state === 'notConnected') {
    return <Callout look="card" tone="warning" title={t('account.revoked')}>{t('account.revokedBody')}</Callout>;
  }
  if (result.state === 'full') return <Callout look="card" tone="danger">{t('clip.queueFull')}</Callout>;
  if (result.state === 'notAllowed') return <p className={SETTINGS_HELP}>{t('clip.off')}</p>;
  return <Callout look="card" tone="danger">{t('clip.failed')}</Callout>;
}
