import { useTranslation } from 'react-i18next';
import type { Phase } from './types';
import { settingsAfterRestore, type RawCarriedSettings } from '../../backupRestore';
import { liveCalendarFeeds } from '../../calendarFeeds';
import { ConfirmModal } from '../../ConfirmModal';
import type { MergeRestoredSettings } from '../../notesView/useExports';
import { SETTINGS_HELP } from '../../settingsUI';
import { readDefaultTemplateId } from '../../templates/defaultTemplates';
import { TEMPLATE_TARGET_TYPES } from '../../templates/templateMeta';
import { loadLocalSettings, type UserSettings } from '../../userSettings';

function effectsOf(before: UserSettings, after: UserSettings) {
  // Counts alone cannot distinguish a different subscription or default.
  // Calendar addresses stay out of the displayed text.
  const removed = liveCalendarFeeds(before.calendarFeeds)
    .filter(({ id, url }) => after.calendarFeeds[id]?.v !== url)
    .sort((a, b) => a.id.localeCompare(b.id));
  const changed = TEMPLATE_TARGET_TYPES.flatMap((type) => {
    const from = readDefaultTemplateId(before.defaultTemplates, type);
    const to = readDefaultTemplateId(after.defaultTemplates, type);
    return from === to ? [] : [{ type, from, to }];
  });
  return { removed, changed };
}

export type RestoreEffects = ReturnType<typeof effectsOf>;

export function restoreEffects(settings?: RawCarriedSettings) {
  const { calendarFeeds, defaultTemplates } = settings ?? {};
  if (calendarFeeds === undefined && defaultTemplates === undefined) return;
  const before = loadLocalSettings();
  return effectsOf(before, settingsAfterRestore(before, { calendarFeeds, defaultTemplates }));
}

export function sameEffects(a: RestoreEffects, b: RestoreEffects | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface PendingRestore {
  effects: RestoreEffects;
  retry: () => PendingRestore | undefined;
}

// The updater runs synchronously against the latest cache. Retry only that
// merge, using the same folder mapping and a fresh pair of settings.
export function tryRestoreSettings(
  merge: MergeRestoredSettings,
  settings: RawCarriedSettings,
  ids: ReadonlyMap<string, string>,
  approved: RestoreEffects | undefined,
): PendingRestore | undefined {
  let pending: PendingRestore | undefined;
  merge(settings, ids, (before, after) => {
    if (!approved) return true;
    const effects = effectsOf(before, after);
    if (sameEffects(approved, effects)) return true;
    pending = { effects, retry: () => tryRestoreSettings(merge, settings, ids, effects) };
    return false;
  });
  return pending;
}

export function EffectCounts({ effects }: { effects: RestoreEffects }) {
  const { t } = useTranslation('importExport');
  const removed = effects.removed.length;
  const changed = effects.changed.length;
  return (
    <>
      {removed > 0 && <p className={SETTINGS_HELP}>{t('preview.removeSubscriptions', { count: removed })}</p>}
      {changed > 0 && <p className={SETTINGS_HELP}>{t('preview.changeDefaults', { count: changed })}</p>}
    </>
  );
}

export function RestoreReview({ review }: { review: Extract<Phase, { kind: 'reviewSettings' }> }) {
  const { effects, decide, revision } = review;
  const { t } = useTranslation('importExport');
  return (
    <ConfirmModal
      title={t('settingsBackup.previewTitle')}
      confirmLabel={t('settingsBackup.restoreButton')}
      cancelLabel={t('preview.skipSettings')}
      variant="warning"
      layer="z-[60]"
      focusCancel
      onConfirm={() => decide(true)}
      onClose={() => decide(false)}
    >
      <p>{revision ? t('preview.settingsChangedAgain') : t('preview.settingsChanged')}</p>
      {effects.removed.length || effects.changed.length
        ? <EffectCounts effects={effects} />
        : <p className={SETTINGS_HELP}>{t('preview.noRemovalsOrDefaults')}</p>}
    </ConfirmModal>
  );
}
