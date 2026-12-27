import { Suspense } from 'react';
import type { TFunction } from 'i18next';
import type { SupabaseClient } from '@notes/shared';
import { useBackupLive } from '../autoBackup/runner';
import { recordAdminEvent } from '../adminEvents';
import { lazyPart } from '../chunkLoad';
import { ConfirmModal } from '../ConfirmModal';
import { ExportProgressModal } from '../ExportProgressModal';
import { Fire } from '../icons';
import { Snackbar } from '../ui';
import { BurnShareModal } from './BurnShareModal';
import type { useExports } from './useExports';
import type { useShellState } from './useShellState';

// The automatic backup pane imports Settings parts (CommandLinePane's Step and
// what it pulls), so its toast and its after-export line load only when shown.
const AutoBackupToastLazy = lazyPart(() => import('../autoBackup/AutomaticPane').then((m) => m.AutoBackupToast));
const AutomaticAfterExportLazy = lazyPart(() => import('../autoBackup/AutomaticPane').then((m) => m.AutomaticAfterExport));

/** Mounts the backup toast only while there is a message, so NotesView itself
 *  never renders again on a backup's progress. */
export function AutoBackupToastSlot({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { message, running } = useBackupLive();
  if (!message || running) return null;
  return (
    <Suspense fallback={null}>
      <AutoBackupToastLazy onOpenSettings={onOpenSettings} />
    </Suspense>
  );
}

export function renderExportProgress(args: {
  shell: ReturnType<typeof useShellState>;
  t: TFunction<'notes'>;
  closeExportProgress: ReturnType<typeof useExports>['closeExportProgress'];
  openAutomaticBackups: () => void;
}) {
  const { shell, t, closeExportProgress, openAutomaticBackups } = args;
  const { exportProgress, dmsWipe } = shell;
  return exportProgress?.confirmPrint ? (
    <ConfirmModal
      title={t('share.printTitle')}
      variant="warning"
      focusCancel
      confirmLabel={t('share.formatPrint')}
      onConfirm={() => exportProgress.confirmPrint?.(true)}
      onClose={closeExportProgress}
    >
      {exportProgress.status}
    </ConfirmModal>
  ) : exportProgress && (
    <ExportProgressModal
      status={exportProgress.status}
      done={exportProgress.done}
      error={exportProgress.error}
      savedPath={exportProgress.savedPath}
      steps={exportProgress.steps}
      onClose={closeExportProgress}
      // A full backup made by hand is the moment to offer the automatic one.
      // Not the one the dead man's switch window asked for: its account is gone.
      afterDone={exportProgress.fullBackup && !dmsWipe ? <Suspense fallback={null}><AutomaticAfterExportLazy onOpen={() => { closeExportProgress(); openAutomaticBackups(); }} /></Suspense> : undefined}
    />
  );
}

export function renderBurnError(args: { burnError: ReturnType<typeof useShellState>['burnError'] }) {
  const { burnError } = args;
  return burnError && (
    <Snackbar tone="danger" icon={<Fire aria-hidden="true" />}>
      {burnError}
    </Snackbar>
  );
}

export function renderBurnShare(args: {
  shell: ReturnType<typeof useShellState>;
  isMobile: boolean;
  supabase: SupabaseClient;
}) {
  const { shell, isMobile, supabase } = args;
  const { burnTarget, setBurnTarget, setSettingsCategory, setShowSettings } = shell;
  return burnTarget && (
    <BurnShareModal
      title={burnTarget.title}
      body={burnTarget.body}
      fields={burnTarget.fields}
      color={burnTarget.color}
      font={burnTarget.font}
      imagesStripped={burnTarget.stripped}
      isMobile={isMobile}
      onCreated={() => recordAdminEvent(supabase, 'export', 'burn')}
      onOpenSync={() => { setBurnTarget(null); setSettingsCategory('me'); setShowSettings(true); }}
      onClose={() => setBurnTarget(null)}
    />
  );
}
