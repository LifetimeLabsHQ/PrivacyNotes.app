import type { View } from '../views';
import { useCallback, useState, useEffect, type RefObject } from 'react';
import { type SectionState, inSection, type SectionLockControls, isProtectableView } from '../sectionLock';
import { relockView, hasPin, clearViewRelock } from '../pin';
import { wipeVim } from '../vim/vimWipe';
import { viewRows } from '../viewRows';
import type { ContextMenuItem, useContextMenu } from '../ContextMenu';
import { iconOpenInTab, Shield, LockSimple, LockSimpleOpen, Trash } from '../icons';
import { viewTabIdFor } from './tabTargets';
import { SectionGate } from '../SectionGate';
import { withCredentialChanges, type UserSettings } from '../userSettings';
import type { TFunction } from 'i18next';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * Section lock: the state of each protected section, its row menu, and the gate that stands in for a shut one.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useSectionLock(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  flushEditingBodyRef: RefObject<() => void>;
  openSetPinForProtect: () => void;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  t: TFunction<"notes", undefined>;
  tShell: TFunction<"translation", undefined>;
  newForView: (view: View) => ContextMenuItem[];
  handleSelectView: (next: View) => Promise<void>;
  handleToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  ctxMenu: ReturnType<typeof useContextMenu>;
  tabsShown: boolean;
  onOpenViewTab?: (view: View) => void;
  markdownEntry: boolean;
  auth: Authed;
}) {
  const {
    shell, settingsBag, flushEditingBodyRef, openSetPinForProtect, mutateSettings, t, tShell, newForView, handleSelectView,
    handleToggleHiddenView, ctxMenu, markdownEntry, auth, tabsShown, onOpenViewTab,
  } = args;
  const { selectedId, allNotes, setSelectedId, setPinUnlockVersion, markUnlocked, view, setDrawerOpen } = shell;
  const { protectedViews, shutViews, userSettings } = settingsBag;
  // ── Section lock ────────────────────────────────────────────────
  // A whole section behind the PIN gate. The list filter is at the top of
  // this component; here are the row states, the row menu and the gate's
  // flows.
  /** The section whose protection is coming off: its pane shows the gate in
   *  its remove form until the PIN passes or the person backs out. */
  const [sectionRemove, setSectionRemove] = useState<View | null>(null);
  const sectionState = useCallback(
    (v: View): SectionState => (!protectedViews.includes(v) ? 'none' : shutViews.has(v) ? 'shut' : 'open'),
    [protectedViews, shutViews],
  );
  /** Shut one section now, the twin of Lock on a protected note. */
  const lockSection = (v: View) => {
    flushEditingBodyRef.current();
    // The open item of that section closes with it (section 7).
    const open = selectedId ? allNotes.find((n) => n.id === selectedId) : undefined;
    if (open && inSection(open, [v])) setSelectedId(null);
    relockView(v);
    wipeVim();
    setPinUnlockVersion((n) => n + 1);
  };
  const protectSection = (v: View) => {
    // Nothing to protect a section with until a PIN exists (decision S12).
    if (!hasPin()) {
      openSetPinForProtect();
      return;
    }
    mutateSettings((prev) => prev.protectedViews.includes(v) ? prev : { ...prev, protectedViews: [...prev.protectedViews, v] });
    // Shut at once, so the switch has a visible effect.
    lockSection(v);
  };
  const unprotectSection = (v: View) => {
    mutateSettings((prev) => ({ ...prev, protectedViews: prev.protectedViews.filter((x) => x !== v) }));
    clearViewRelock(v);
    setSectionRemove(null);
    setPinUnlockVersion((n) => n + 1);
  };
  /** The section's own gate opened it: it follows the shared window again. */
  const unlockSection = (v: View) => {
    clearViewRelock(v);
    markUnlocked();
  };
  const sectionLabel = (v: View) =>
    v === 'trash' ? t('shell:pillars.trash') : viewRows(tShell).find((r) => r.key === v)?.label ?? '';
  const openSectionMenu = (e: Parameters<SectionLockControls['openMenu']>[0], v: View) => {
    const state = sectionState(v);
    const canOpenTab = !!onOpenViewTab && tabsShown && state !== 'shut' && !!viewTabIdFor(v);
    if (!isProtectableView(v)) {
      if (!canOpenTab) return;
      const items: ContextMenuItem[] = [
        { label: t('shell:contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: () => onOpenViewTab(v) },
      ];
      if (v === 'dashboard') {
        items.push({ type: 'separator' });
        items.push({
          label: t('shell:tagsRail.showInSidebar'),
          checked: true,
          onSelect: () => handleToggleHiddenView('hiddenViews', v),
        });
      }
      ctxMenu.open(e, items, false, e.clear);
      return;
    }
    const items: ContextMenuItem[] = [];
    if (canOpenTab) {
      items.push({ label: t('shell:contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: () => onOpenViewTab(v) });
    }
    // A new item in a shut section would vanish the moment it is made.
    if (state !== 'shut') items.push(...newForView(v));
    if (items.length) items.push({ type: 'separator' });
    items.push({
      label: t('shell:tagsRail.protectSection', { section: sectionLabel(v) }),
      icon: <Shield aria-hidden="true" />,
      checked: state !== 'none',
      onSelect: () => {
        if (state === 'none') {
          protectSection(v);
          return;
        }
        setSectionRemove(v);
        void handleSelectView(v);
      },
    });
    if (state === 'open') {
      items.push({ label: t('notes:editor.lockNow'), icon: <LockSimple aria-hidden="true" />, onSelect: () => lockSection(v) });
    } else if (state === 'shut') {
      items.push({ label: t('security:lockScreen.unlock'), icon: <LockSimpleOpen aria-hidden="true" />, onSelect: () => void handleSelectView(v) });
    }
    // Trash has no switch in the sidebar options.
    if (v !== 'trash') {
      items.push({ type: 'separator' });
      items.push({
        label: t('shell:tagsRail.showInSidebar'),
        checked: true,
        onSelect: () => handleToggleHiddenView('hiddenViews', v),
      });
    }
    // A sidebar row holds no text to select, so a long press opens the menu
    // on touch too: it is the only way to these actions there.
    ctxMenu.open(e, items, false, e.clear);
  };
  const sectionLockControls: SectionLockControls = {
    stateOf: sectionState,
    lockNow: lockSection,
    openMenu: openSectionMenu,
  };
  /** The open view is a shut section: both panes show its gate. */
  const sectionGateView = shutViews.has(view) || sectionRemove === view ? view : null;
  // A remove form left behind by a move to another view is dropped.
  useEffect(() => {
    if (sectionRemove && sectionRemove !== view) setSectionRemove(null);
  }, [view, sectionRemove]);
  /** No list column: the Markdown entry state or a shut section owns the
   *  wide pane alone. */
  const listHidden = markdownEntry || sectionGateView != null;
  const sectionGatePane = sectionGateView && (
    <SectionGate
      key={sectionGateView}
      view={sectionGateView}
      onSelectView={handleSelectView}
      hiddenViews={userSettings.hiddenViews}
      onOpenDrawer={() => setDrawerOpen(true)}
      label={sectionLabel(sectionGateView)}
      icon={sectionGateView === 'trash' ? Trash : viewRows(tShell).find((r) => r.key === sectionGateView)?.icon ?? LockSimple}
      phrase={auth.phrase}
      removing={sectionRemove === sectionGateView}
      onUnlock={() => unlockSection(sectionGateView)}
      onRemoveProtection={() => unprotectSection(sectionGateView)}
      onExitRemove={() => setSectionRemove(null)}
      userSettings={userSettings}
      onSettingsChange={(next, base) => mutateSettings((prev) => withCredentialChanges(prev, base, next))}
    />
  );
  return { sectionLockControls, listHidden, sectionGatePane };
}
