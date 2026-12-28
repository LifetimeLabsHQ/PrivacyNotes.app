import type { LocalNote } from '../db';
import { useState, useRef, useEffect, useDeferredValue, useSyncExternalStore, useCallback, useMemo } from 'react';
import { type PersonaIndex, buildPersonaIndex } from '../personaLinks';
import { runAtRestSweep } from '../localSweep';
import { reopenNote, clearReopenNote, reopenScrollRatio } from '../appReLock';
import { useOpenItemsInTabs } from './useOpenTabs';
import type { GraphLens } from '../graph/GraphModal';
import { useTrackerFocus } from '../trackerFocusStore';
import { useCalendarTrackers, useCalendarWellness } from '../calendarLegend';
import type { UpgradeTrigger } from '../UpgradeModal';
import type { ExportProgress } from './useExports';
import { subscribeDmsWipe, getDmsWipe } from '../dms';
import { subscribeTombstoneHold, getTombstoneHold, getRefusedDelete } from '../massDelete';
import { hasBiometricCredential, unlockWithBiometric } from '../biometric';
import { markPinUnlocked, openFreshGates, relockNote, clearNoteRelock, gateUntilUnlock, syncPinCache } from '../pin';
import type { CalendarModalState } from '../CalendarEventModal';
import type { GeneratorTab } from '../passwordGen';
import type { ImporterId } from '../import/types';
import type { ParsedTotpUri } from '@notes/shared';
import { useSyncPaused } from '../syncPause';
import { registerDevShell } from '../devInspect';
import { useUnsyncedLocalVault } from '../localOnly';
import type { HealthMetricId } from '../healthSyncTypes';
import type { SizeToast, Authed } from './shellTypes';
import { usePushFailures } from '../pushFailures';
import type { LookColor } from '../itemStyles';
import type { NoteFontOverride } from '../noteFont';
import type { prepareBurnPayload } from '../burnShare';
import { noteAnchor, readLastList, rememberNoteAnchor, writeLastList } from './listPlace';
import { loadLocalSettings, type UserSettings, settingsKeyEpoch } from '../userSettings';
import { reopenView, resolveStartView, setViewOrder } from '../viewRows';
import type { View, VaultFilter, CanvasFilter } from '../views';
import type { FileType } from '../FilesList';
import type { NewMilestone } from '../milestones';
import { isDemoMode } from '../demo';
import { syncPinWrap } from '../pinRecovery';
import { protectedSections, inSection } from '../sectionLock';
import { useVimProtectWipe, wipeVim } from '../vim/vimWipe';
import { useShutViews } from '../useShutViews';
import { viewToPillar, prefsScopeOf, scopedPrefs, type ListPrefs, resolvePrefs, type ListPrefsStore, type ScopedListPrefsStore, pruneScopedPrefs } from '../listPrefs';
import { UNFILED_ID } from '../folders';
import { noteHasTag } from '../inlineTags';
import type { EditorHandle } from '../Editor';
import type { TFunction } from 'i18next';

/**
 * Core shell state, overlays, PIN gate lifecycle, toasts, and view/pillar filters.
 * Moved from AuthenticatedView with hook, effect, and render-write order unchanged.
 */
export function useShellState(args: {
  editorRef: { readonly current: EditorHandle | null };
  flushEditingBodyRef: { readonly current: () => void };
  t: TFunction<"notes", undefined>;
  handleSetPinProtected: (id: string, pinProtected: boolean) => Promise<void>;
  auth: Authed;
  latestNotesForToast: { readonly current: LocalNote[] };
}) {
  const { editorRef, flushEditingBodyRef, t, handleSetPinProtected, auth, latestNotesForToast } = args;
  // Every item in the store. Readers take `notes` below, the same list with
  // the items of a shut section left out; only writers and whole-store
  // paths (backups, exports, import duplicates) read this one.
  const [allNotes, setNotes] = useState<LocalNote[]>([]);
  // The persona index, for handlers declared before it is built below.
  const personaIndexRef = useRef<PersonaIndex>(buildPersonaIndex([], () => false));
  // The at-rest sweep: one idle-delayed pass per session converts any
  // plaintext backlog. Module-scoped and deliberately not cancelled on
  // unmount - a re-lock keeps keys in memory and the sweep continues.
  useEffect(() => {
    const timer = window.setTimeout(() => void runAtRestSweep(), 4000);
    return () => window.clearTimeout(timer);
  }, []);
  // True when the local IndexedDB read failed even after a reopen+retry.
  // Drives a fallback UI so a dead DB never leaves a silent blank screen
  // (iOS standalone resume bug, #112).
  const [loadError, setLoadError] = useState(false);
  // An app-lock re-lock unmounts this view, and a lock's reload ends the page,
  // so the note that was open comes back through appReLock rather than
  // through any state React kept. Null on every other mount, including a cold
  // start. Forgotten once mounted: a render React throws away (a suspend)
  // reads it again.
  // After a lock's reload the note's scroll share comes too, and seeds the
  // keep-my-place line the editor restores once its text has drawn (#1225).
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const id = reopenNote();
    const ratio = reopenScrollRatio();
    if (id && ratio !== null && !noteAnchor(id)) rememberNoteAnchor(id, { words: '', offset: 0, ratio });
    return id;
  });
  useEffect(() => clearReopenNote(), []);
  /** The open note as of the latest render, for callbacks that run later. */
  const latestSelectedIdRef = useRef(selectedId);
  latestSelectedIdRef.current = selectedId;
  /** The note a `[[note-link]]` click just jumped to, held until the list
   *  catches up. `navigateToNoteByTitle` drops the filters that hide its
   *  target, but the list does not always widen in the same render: the
   *  search runs through `useDeferredValue`, so `displayNotes` still holds
   *  the old, narrow result set when the auto-select effect fires. Without
   *  this the effect read a fresh jump as a stale selection and replaced it,
   *  which is what made a note-link look dead under a filter.
   *
   *  A note restored after a re-lock needs the identical protection for the
   *  identical reason, one render earlier: the list is still empty while it
   *  loads from IndexedDB, and the auto-select effect would read the restored
   *  note as a stale selection and clear it before it ever appeared. */
  const linkTargetRef = useRef<string | null>(selectedId);
  // Items open as tabs above the editor (md+) or in the phone tab switcher (< md).
  const [openItemsInTabs] = useOpenItemsInTabs();
  const [mobileTabsOpen, setMobileTabsOpen] = useState(false);
  const [quickSwitcherInTab, setQuickSwitcherInTab] = useState(false);
  /** Set once when an RLS-rejected snapshot insert is detected (Pro
   *  lapsed mid-edit). Banner is dismissible; the flag persists for
   *  the rest of the session so we don't re-prompt on every edit.
   *  See gap #6. */
  const [snapshotForbidden, setSnapshotForbidden] = useState(false);
  const [snapshotBannerDismissed, setSnapshotBannerDismissed] = useState(false);
  /** Set when `refreshProStatus` exhausts its 18 s poll without seeing
   *  Pro flip on. The user paid but nothing visibly changed - surface
   *  a friendly banner so they know to wait or contact support, not
   *  double-purchase. See gap #23. */
  const [proActivationPending, setProActivationPending] = useState(false);
  // `search` updates once per typing pause, not per keystroke - the
  // input itself echoes from local state inside ListSearchInput (#130).
  // The deferred wrapper lets the input's last echo paint before the
  // expensive query render (MiniSearch + re-sort, ~400 ms at 5k items)
  // commits.
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showRewind, setShowRewind] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [showGraph, setShowGraph] = useState<null | { lens?: GraphLens; focusId?: string | null; tick: number }>(null);
  /** The tracker page Statistics opens on, from a door in Journals or the
   *  Calendar; cleared when the window closes. */
  const [statsTracker, setStatsTracker] = useState<string | null>(null);
  /** The tracker in focus in Journals, and the trackers the Calendar shows
   *  on its days; both kept on this device. */
  const trackerFocus = useTrackerFocus();
  const calendarTrackers = useCalendarTrackers();
  const calendarWellness = useCalendarWellness();
  const [showAbout, setShowAbout] = useState<false | { tab?: 'about' | 'rating' }>(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showRate, setShowRate] = useState(false);
  const [showSyncOptions, setShowSyncOptions] = useState(false);
  const [syncOptionsSection, setSyncOptionsSection] = useState<'overview' | 'keyCustody'>('overview');
  useEffect(() => { if (!showSyncOptions) setSyncOptionsSection('overview'); }, [showSyncOptions]);
  const [showAppearance, setShowAppearance] = useState(false);
  // SecurityModal replaces the old Phrase+PinPrompt pair. `null` =
  // closed; the object tells the modal which tab to open on.
  const [showSecurity, setShowSecurity] = useState<
    null | { tab: 'pin' | 'phrase' | 'biometric'; reason?: 'protect' }
  >(null);
  // UpgradeModal opens from Settings and from any Pro-gated action.
  // The optional trigger biases the intro copy so the user knows
  // what they just tried to do.
  const [showUpgrade, setShowUpgrade] = useState<null | { trigger: UpgradeTrigger }>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  // A dead man's switch wipe this device has not answered yet (dms.ts).
  const dmsWipe = useSyncExternalStore(subscribeDmsWipe, getDmsWipe, () => null);
  // Notes a pull held back because too many were deleted at once (massDelete.ts).
  const tombstoneHold = useSyncExternalStore(subscribeTombstoneHold, getTombstoneHold, () => null);
  // A delete with a bad seal that the pull refused, not yet told (massDelete.ts).
  const refusedDelete = useSyncExternalStore(subscribeTombstoneHold, getRefusedDelete, () => null);
  // Note-options "..." menu state. `null` = closed.
  const [showNoteOptions, setShowNoteOptions] = useState(false);
  const noteOptionsButtonRef = useRef<HTMLButtonElement | null>(null);
  // PIN verification overlay - stores a callback to run on success.
  // The note whose gate is open only so its protection can come off. Both
  // menus set it; the gate clears it once the user removes or backs out.
  const [removeProtectionFor, setRemoveProtectionFor] = useState<string | null>(null);
  /**
    * Take the protection off a note, behind the same check that opens it.
    *
    * The fingerprint is asked for HERE, inside the click, because a browser
    * raises the OS prompt only under a user gesture - a prompt fired from an
    * effect one tick later can be refused, and refused silently. A pass takes
    * the lock off with no screen change at all. Anything else falls through to
    * the note's gate, which offers the finger again and the PIN beside it.
    */
  async function requestRemoveProtection(id: string) {
    // The gate stands in for an open editor, and the editor that comes back
    // mounts from the notes array: write the typing still in its save delay
    // and move the buffer into the array first, or it mounts on the body from
    // before that typing and its first save drops it.
    editorRef.current?.flushPendingSave();
    flushEditingBodyRef.current();
    setSelectedId(id);
    // The screen changes FIRST. The OS sheet is drawn over whatever is already
    // there, so prompting before this left the user confirming a disable while
    // looking at the unlock screen, and a pass then took the lock off with
    // nothing on screen having acknowledged the request.
    setRemoveProtectionFor(id);
    if (!hasBiometricCredential()) return;
    // Still inside the click, ahead of the first await, which is what lets the
    // browser raise the prompt at all.
    const phrase = await unlockWithBiometric(
      t('security:lockScreen.unlockWithBiometrics'),
      t('common:actions.cancel'),
    );
    // A refusal leaves the disable screen standing, where the same finger and
    // the PIN are both one press away.
    if (!phrase) return;
    setRemoveProtectionFor(null);
    void handleSetPinProtected(id, false);
  }
  // Note history modal - open for a specific note id. Pro only.
  const [historyForNoteId, setHistoryForNoteId] = useState<string | null>(null);
  // Bump this to force re-evaluation of shouldPromptForPin - React
  // doesn't know sessionStorage has changed otherwise. We bump on
  // successful unlock and on a slow poll so expired timeouts re-lock
  // any currently-open protected note.
  const [pinUnlockVersion, setPinUnlockVersion] = useState(0);
  // Protecting a note gates it at once instead of at the end of the unlock
  // window, so the switch has a visible effect: the pane shows the gate and
  // the row drops its preview. The gate is kept in sessionStorage beside the
  // window (`gateUntilUnlock` in pin.ts), so a reload keeps it (RFS #215);
  // markUnlocked opens it, after which the shared timer governs again.

  /** Everything an unlock does: refresh the shared timer, tell React the
   *  timer moved, and drop the instant gate a fresh protect put on. */
  function markUnlocked() {
    // The editor mounts again behind the gate, from the notes array: move the
    // text typed before the gate closed into it first, or the editor shows
    // the body from before that typing.
    flushEditingBodyRef.current();
    markPinUnlocked();
    openFreshGates();
    setPinUnlockVersion((v) => v + 1);
  }
  /** Lock (#723): shut this one protected note now. The PIN window stays
   *  open for the others. Typed text goes into the notes array first, as on
   *  an unlock, because the editor unmounts behind the gate. */
  function lockNote(id: string) {
    flushEditingBodyRef.current();
    relockNote(id);
    wipeVim();
    setPinUnlockVersion((v) => v + 1);
  }
  /** The PIN on a note's own gate: that note follows the window again, and
   *  the window opens as on every unlock. A note another Lock shut stays shut. */
  function unlockNote(id: string) {
    clearNoteRelock(id);
    markUnlocked();
  }
  /** Gate a copy of a note the PIN guards right now until the next unlock.
   *  The copy carries the protection, and this keeps a note protected in
   *  this unlock window from being read through its copy. */
  function gateCopy(id: string) {
    gateUntilUnlock(id);
    setPinUnlockVersion((v) => v + 1);
  }
  // The subscribed calendar's event open read-only, and the calendar's
  // Subscribe window (#619).
  const [feedEvent, setFeedEvent] = useState<{ id: string; occurrence?: string } | null>(null);
  const [calendarModal, setCalendarModal] = useState<CalendarModalState | null>(null);
  const [importExportModal, setImportExportModal] = useState<
    | { open: false }
    | { open: true; tab: 'import' | 'export' | 'restore'; file?: File; initialImport?: { importerId: ImporterId; file: File } }
  >({ open: false });
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // The password generator on its own, from the Vault's New menu and Ninja:
  // it copies, it fills no field. `'default'` uses the remembered mode; a tab
  // name lands straight on that tab.
  const [generatorMode, setGeneratorMode] = useState<GeneratorTab | 'default' | null>(null);
  const [scanningTotp, setScanningTotp] = useState(false);
  const [pendingTotpAttach, setPendingTotpAttach] = useState<ParsedTotpUri | null>(null);
  const totpQrFileInputRef = useRef<HTMLInputElement | null>(null);
  const syncPaused = useSyncPaused();
  const unsyncedLocalStore = useUnsyncedLocalVault();
  const unsyncedLocal = Boolean(auth.localOnly) || unsyncedLocalStore;
  // Settings opened on one pane without the category rail (SettingsShell `solo`).
  const [settingsSolo, setSettingsSolo] = useState(false);
  // Every way Settings closes ends solo, so the next door opens it whole.
  useEffect(() => {
    if (!showSettings) {
      setSettingsSolo(false);
    }
  }, [showSettings]);
  // Deep-link target for SettingsShell (e.g. the storage banner opens it
  // straight to the Storage pane). Undefined = land on the default category.
  const [settingsCategory, setSettingsCategory] = useState<string | undefined>(undefined);
  // A row inside that pane to land on (the quick switcher opens a setting).
  const [settingsRow, setSettingsRow] = useState<{ id: string; tab?: string; flash?: boolean } | undefined>(undefined);
  // Bumped by a door that can be used while Settings is open: the window
  // reads its target once, so it starts again on the new one.
  const [settingsLanding, setSettingsLanding] = useState(0);
  // Clear the deep-link target whenever Settings closes, so a later open
  // from the gear / shortcut lands on the default category. Closing can
  // happen from many embedded panes, so reset here rather than per-site.
  // Set when the user arrived by clicking the sync status, so the
  // ID & Sync pane runs the verification without a second click. Cleared
  // with the deep-link target below.
  const [settingsAutoVerify, setSettingsAutoVerify] = useState(false);
  // Set when Protect needs a PIN first: the PIN tab says why. Cleared with
  // the deep-link target below.
  const [settingsSecurityReason, setSettingsSecurityReason] = useState<'protect' | undefined>(undefined);
  const [preselectHealthMetric, setPreselectHealthMetric] = useState<HealthMetricId | undefined>(undefined);
  useEffect(() => {
    if (!showSettings) {
      setStatsTracker(null);
      setSettingsCategory(undefined);
      setSettingsRow(undefined);
      setSettingsAutoVerify(false);
      setSettingsSecurityReason(undefined);
      setPreselectHealthMetric(undefined);
    }
  }, [showSettings]);
  /** "Synced" is a claim; this is how the user gets it checked. */
  const openSyncVerify = useCallback(() => {
    setSettingsCategory('me');
    setSettingsAutoVerify(true);
    setShowSettings(true);
  }, []);
  const [importToast, setImportToast] = useState<string | null>(null);
  /** Show a transient toast and clear it again. The Markdown pillar reports
   *  every one of its disk failures this way, and hand-rolling the pair at each
   *  call site is how one of them ends up without the clear. */
  // The size toast: once per note when it passes the 1 MB sync limit, and
  // after a split, with its Undo.
  const [sizeToast, setSizeToast] = useState<SizeToast | null>(null);
  const sizeToastTimer = useRef(0);
  const sizeToastShown = useRef(new Set<string>());
  function showSizeToast(next: SizeToast) {
    window.clearTimeout(sizeToastTimer.current);
    setSizeToast(next);
    sizeToastTimer.current = window.setTimeout(() => setSizeToast(null), 8000);
  }
  /** The first time a note is over the sync limit, by the editor's measure
   *  or by a push that refused it, one toast says so and offers the split. */
  const noteOverLimit = (id: string) => {
    if (sizeToastShown.current.has(id)) return;
    sizeToastShown.current.add(id);
    const n = latestNotesForToast.current.find((x) => x.id === id);
    if (!n || n.trashed === 1) return;
    showSizeToast({ kind: 'over', noteId: id, title: n.title });
  };
  const pushFailures = usePushFailures();
  useEffect(() => {
    for (const f of pushFailures.values()) if (f.reason === 'too_large') noteOverLimit(f.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- noteOverLimit only reads refs and sets state
  }, [pushFailures]);
  const flashTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);
  const flashToast = useCallback((message: string) => {
    window.clearTimeout(flashTimer.current);
    setImportToast(message);
    flashTimer.current = window.setTimeout(() => setImportToast(null), 3000);
  }, []);
  // A part of the app that never loaded is asked for while offline or blocked:
  // the page does not reload into an error page, so say why nothing opened.
  useEffect(() => {
    const offline = () => flashToast(t('shell:offline.notLoaded'));
    const failed = () => flashToast(t('shell:offline.chunkBlocked'));
    window.addEventListener('pn:chunk-offline', offline);
    window.addEventListener('pn:chunk-failed', failed);
    return () => {
      window.removeEventListener('pn:chunk-offline', offline);
      window.removeEventListener('pn:chunk-failed', failed);
    };
  }, [t, flashToast]);
  const [burnTarget, setBurnTarget] = useState<
    ({ title: string; color: LookColor | null; font?: NoteFontOverride } & NonNullable<ReturnType<typeof prepareBurnPayload>>) | null
  >(null);
  const [burnError, setBurnError] = useState<string | null>(null);
  /**
   * The view the app opens on, from the Start in setting.
   *
   * Read straight from local storage rather than from the userSettings state
   * below, because that hook is declared further down and hook order is fixed.
   * The read is pure and the blob is already in memory, so paying for it twice
   * at mount costs nothing.
   *
   * Consumed once, here. A settings blob that arrives later from another
   * device does NOT move the person to a different list: by then they are
   * looking at one. A choice made elsewhere applies at the next cold start,
   * and anything that navigates on its own - a file association, an OAuth
   * return, a search hit - runs after mount and simply lands on top.
   */
  // With "Reopen where I left off" on, the list open at the last quit (#828)
  // takes the start view's place: its view, and its folder while that still
  // exists.
  const [lastList] = useState(() => {
    const saved = readLastList();
    if (!saved) return null;
    const stored = loadLocalSettings();
    const reopened = reopenView(saved.view, stored.hiddenViews);
    if (!reopened) return null;
    const folder = reopened !== 'dashboard' && (saved.folder === UNFILED_ID || stored.folders.some((f) => f.id === saved.folder))
      ? saved.folder : null;
    return { view: reopened, folder };
  });
  const [view, setView] = useState<View>(() => {
    if (lastList) return lastList.view;
    const stored = loadLocalSettings();
    return resolveStartView(stored.startView, stored.hiddenViews);
  });
  const [visibleTasks, setVisibleTasks] = useState<number>();
  // Archive is also a top-level category. Only a visit from the Tasks
  // menu should return there when the person presses Back.
  const [taskPage, setTaskPage] = useState<'rows' | 'lists' | 'sources' | 'archive'>('rows');
  useEffect(() => {
    if (taskPage === 'archive' ? view !== 'archive' : view !== 'tasks') setTaskPage('rows');
  }, [view, taskPage]);
  /** Vault sub-filter: narrow by item type within the vault view. */
  const [vaultFilter, setVaultFilter] = useState<VaultFilter>('all');
  /** Canvas sub-filter: narrow by item kind inside the Canvas view. */
  const [canvasFilter, setCanvasFilter] = useState<CanvasFilter>('all');
  useEffect(() => {
    if (view !== 'drawings' && canvasFilter !== 'all') setCanvasFilter('all');
  }, [view, canvasFilter]);
  /** Files pillar type filter - lifted here so it survives FilesList
   *  unmount/remount when the ternary swaps component types. */
  const [fileFilter, setFileFilter] = useState<FileType>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  /** Pro folders: active folder filter - the sibling of selectedTag.
   *  Ephemeral navigation state (per-session, like tag selection). */
  const [selectedFolder, setSelectedFolder] = useState<string | null>(lastList?.folder ?? null);
  useEffect(() => writeLastList({ view, folder: selectedFolder }), [view, selectedFolder]);
  const [toast, setToast] = useState<NewMilestone | null>(null);
  const [donationReason, setDonationReason] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const readDevShell = () => ({
    view: String(view),
    selectedId,
    selectedFolder,
    selectedTag,
    showSettings,
    settingsCategory: String(settingsCategory),
    search,
    noteCount: allNotes.length,
    syncPaused,
    unsyncedLocal,
    loadError,
  });
  const devShellRef = useRef(readDevShell);
  devShellRef.current = readDevShell;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerDevShell(() => devShellRef.current());
  }, []);
  return {
    allNotes, setNotes, personaIndexRef, loadError, setLoadError, selectedId, setSelectedId, latestSelectedIdRef,
    linkTargetRef, openItemsInTabs, mobileTabsOpen, setMobileTabsOpen, quickSwitcherInTab, setQuickSwitcherInTab,
    snapshotForbidden, setSnapshotForbidden, snapshotBannerDismissed, setSnapshotBannerDismissed, proActivationPending,
    setProActivationPending, search, setSearch, deferredSearch, showStats, setShowStats, showRewind, setShowRewind, showGraph, setShowGraph, statsTracker,
    setStatsTracker, trackerFocus, calendarTrackers, calendarWellness, showAbout, setShowAbout, showFeedback, setShowFeedback,
    showRate, setShowRate, showSyncOptions, setShowSyncOptions, syncOptionsSection, setSyncOptionsSection, showAppearance,
    setShowAppearance, showSecurity, setShowSecurity, showUpgrade, setShowUpgrade, exportProgress, setExportProgress, dmsWipe,
    tombstoneHold, refusedDelete, showNoteOptions, setShowNoteOptions, noteOptionsButtonRef, removeProtectionFor,
    setRemoveProtectionFor, requestRemoveProtection, historyForNoteId, setHistoryForNoteId, pinUnlockVersion, setPinUnlockVersion,
    markUnlocked, lockNote, unlockNote, gateCopy, feedEvent, setFeedEvent, calendarModal, setCalendarModal, importExportModal,
    setImportExportModal, showShareMenu, setShowShareMenu, showSettings, setShowSettings, generatorMode, setGeneratorMode,
    scanningTotp, setScanningTotp, pendingTotpAttach, setPendingTotpAttach, totpQrFileInputRef, syncPaused, unsyncedLocal,
    settingsSolo, setSettingsSolo, settingsCategory, setSettingsCategory, settingsRow, setSettingsRow, settingsLanding,
    setSettingsLanding, settingsAutoVerify, settingsSecurityReason, setSettingsSecurityReason, preselectHealthMetric,
    setPreselectHealthMetric, openSyncVerify, importToast, setImportToast, sizeToast, setSizeToast, sizeToastTimer, sizeToastShown,
    showSizeToast, noteOverLimit, flashToast, burnTarget, setBurnTarget, burnError, setBurnError, view, setView, taskPage, setTaskPage, visibleTasks, setVisibleTasks, vaultFilter,
    setVaultFilter, canvasFilter, setCanvasFilter, fileFilter, setFileFilter, selectedTag, setSelectedTag, selectedFolder,
    setSelectedFolder, toast, setToast, donationReason, setDonationReason, drawerOpen, setDrawerOpen,
  };
}

/**
 * Hydrated user settings, sidebar view order, section-locked notes, tag sort, and list preferences.
 * Moved from AuthenticatedView with hook, effect, and render-time side effects unchanged.
 */
export function useSettingsState(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  isNoteLocked: (n: LocalNote) => boolean;
}) {
  const { shell, auth, mutateSettings, isNoteLocked } = args;
  const { allNotes, view, selectedFolder, selectedTag } = shell;
  // Hydrated from localStorage; remote sync overwrites on mount if newer.
  const [userSettings, setUserSettings] = useState<UserSettings>(() => {
    const loaded = loadLocalSettings();
    // NOTE: the legacy per-device PIN migration that ran here was
    // removed. Its source keys are the same localStorage keys
    // syncPinCache writes, so on a shared browser it adopted the
    // PREVIOUS account's PIN into a brand-new account's synced
    // settings (foreign PIN prompt on the phrase tab, PIN hash leaked
    // across accounts). syncPinCache also clears the stale cache when
    // the loaded settings carry no PIN.
    //
    // Skip entirely in demo: the PIN cache and wrapped-phrase keys are
    // demo-bucketed (credentialKey, pin.ts and biometric.ts), and the demo
    // keeps no synced PIN to follow.
    if (!isDemoMode()) {
      syncPinCache(loaded);
      // The wrap follows the cached settings the same way the hash cache
      // above does, in both directions. The phrase rides along so the
      // removal direction cannot leave this device with no door.
      void syncPinWrap(loaded, auth.status === 'authenticated' ? auth.phrase : undefined, settingsKeyEpoch());
    }
    return loaded;
  });
  // Every list of views reads the person's sidebar order (viewRows.ts). Set
  // during render, not in an effect, so no surface draws the old order first.
  setViewOrder(userSettings.viewOrder);
  // Section lock: items of a shut section leave the list here, once, before
  // any view, count, search input, tab or widget reads it. The section's own
  // view shows its gate instead of a list, so nothing below needs them.
  const protectedViews = useMemo(() => protectedSections(userSettings.protectedViews), [userSettings.protectedViews]);
  const shutViews = useShutViews(protectedViews, userSettings.pinTimeoutMinutes);
  // Vim's memory goes on an account switch and when a note or section becomes protected (spec 6.5).
  useVimProtectWipe(auth.pubkey, allNotes, protectedViews, inSection);
  const notes = useMemo(
    () => (shutViews.size ? allNotes.filter((n) => !inSection(n, shutViews)) : allNotes),
    [allNotes, shutViews],
  );
  const latestNotesForToast = useRef(notes);
  latestNotesForToast.current = notes;
  // Tag sort control (persisted). Field = what to sort by, dir = asc/desc.
  // 'entries' sorts by number of notes carrying the tag.
  type TagSortField = 'name' | 'modified' | 'entries';
  type TagSortDir = 'asc' | 'desc';
  // Default is 'entries' descending: the most-used tags float to the
  // top where they're easiest to click. Anyone who prefers alphabetical
  // can switch and we'll remember it.
  const [tagSortField, setTagSortFieldState] = useState<TagSortField>(() => {
    const v = typeof window !== 'undefined'
      ? window.localStorage.getItem('privacynotes.tagSort.field')
      : null;
    return v === 'name' || v === 'modified' || v === 'entries' ? v : 'entries';
  });
  const [tagSortDir, setTagSortDir] = useState<TagSortDir>(() => {
    const v = typeof window !== 'undefined'
      ? window.localStorage.getItem('privacynotes.tagSort.dir')
      : null;
    return v === 'asc' ? 'asc' : 'desc';
  });
  // Picking a different field starts it in its natural direction: Name A to
  // Z, the counts and dates biggest or newest first. The direction is one
  // value for all three, so keeping it made Name read Z to A after Entries
  // (issue #611). Picking the field already active keeps the user's toggle.
  const setTagSortField = useCallback((field: TagSortField) => {
    if (field === tagSortField) return;
    setTagSortFieldState(field);
    setTagSortDir(field === 'name' ? 'asc' : 'desc');
  }, [tagSortField]);

  useEffect(() => {
    window.localStorage.setItem('privacynotes.tagSort.field', tagSortField);
  }, [tagSortField]);
  useEffect(() => {
    window.localStorage.setItem('privacynotes.tagSort.dir', tagSortDir);
  }, [tagSortDir]);

  // Live prefs - resolve per-pillar so each view can own its own copy
  // (bookmarks, files, journal, vault). Falls back to global, plus that
  // pillar's starting delta, when no copy exists.
  //
  // Memoized because `resolvePrefs` returns a FRESH object for any pillar
  // carrying a delta, and this value is a dependency of the list's sort and
  // filter memo below. Unmemoized it re-sorted the whole library on every
  // render.
  //
  // A folder or tag that remembers its own settings ("Keep for this
  // folder" or "for this tag") replaces Global while it is the one filter
  // open, in the lists that read Global.
  const pillar = viewToPillar(view);
  const prefsScope = pillar === 'global' ? prefsScopeOf(selectedFolder, selectedTag) : null;
  const scopeEntry = scopedPrefs(userSettings.scopedListPrefs, prefsScope);
  const listPrefs: ListPrefs = useMemo(
    () => scopeEntry?.prefs ?? resolvePrefs(userSettings.listPrefs, pillar),
    [userSettings.listPrefs, pillar, scopeEntry]
  );

  function handleListPrefsChange(nextStore: ListPrefsStore) {
    mutateSettings((prev) => ({ ...prev, listPrefs: nextStore }));
  }

  // Every write also drops the entries of folders and tags deleted here or
  // elsewhere. A tag lives while a note carries it; before the notes load
  // nothing tells, so a tag entry is kept then.
  function handleScopedListPrefsChange(next: ScopedListPrefsStore) {
    mutateSettings((prev) => {
      const folders = new Set(prev.folders.map((f) => f.id));
      folders.add(UNFILED_ID);
      const live = (scope: string) => {
        if (scope.startsWith('folder:')) return folders.has(scope.slice(7));
        const tag = scope.slice(4);
        return notes.length === 0 || notes.some((n) => n.deleted === 0 && noteHasTag(n, tag, isNoteLocked(n)));
      };
      return { ...prev, scopedListPrefs: pruneScopedPrefs(next, live) };
    });
  }

  // Mirror showDoneTasks onto synced settings. Local alias keeps all
  // the existing render sites untouched while the source of truth
  // lives on `userSettings.tasksShowDone`.
  const showDoneTasks = userSettings.tasksShowDone;
  function setShowDoneTasks(updater: boolean | ((v: boolean) => boolean)) {
    mutateSettings((prev) => ({
      ...prev,
      tasksShowDone: typeof updater === 'function' ? updater(prev.tasksShowDone) : updater,
    }));
  }
  return {
    userSettings, setUserSettings, protectedViews, shutViews, notes, latestNotesForToast, tagSortField, tagSortDir, setTagSortDir,
    setTagSortField, prefsScope, scopeEntry, listPrefs, handleListPrefsChange, handleScopedListPrefsChange, showDoneTasks,
    setShowDoneTasks,
  };
}
