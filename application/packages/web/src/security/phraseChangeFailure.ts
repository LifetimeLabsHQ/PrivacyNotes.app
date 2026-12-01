/**
 * The line the phrase change shows for a refusal code (PhraseChangeWizard.tsx):
 * a key of locales/en/security.json. Its own module, so the codes it names are
 * read without the wizard's whole tree (tests/phraseChangeStorageLines.test.ts).
 */
/** The refusal codes the wizard names; any other reads as "did not change". */
export function failureKey(code: string): string {
  if (code === 'phrase_change_too_many') return 'phraseChange.failedTooMany';
  if (code === 'phrase_change_settings_moved') return 'phraseChange.failedSettingsMoved';
  if (code === 'phrase_change_conflict') return 'phraseChange.failedMoved';
  if (code.startsWith('mfa_') || code === 'phrase_change_keep_factor') return 'phraseChange.failedTwoFactor';
  if (code === 'key_ring_incomplete') return 'phraseChange.failedKeyRing';
  if (code === 'biometric_required') return 'phraseChange.failedBiometric';
  if (code === 'biometric_cannot_bind') return 'phraseChange.failedCannotBind';
  if (code === 'settings_unsynced') return 'phraseChange.failedUnsynced';
  // The key record of the person's own storage (0185): moved meanwhile, or not openable on this device.
  if (code === 'phrase_change_storage_moved') return 'phraseChange.failedStorageMoved';
  if (code === 'storage_unreadable') return 'phraseChange.failedStorageUnreadable';
  if (code === 'phrase_change_unavailable_now' || code === 'account_unavailable' || code === 'settings_unavailable' || code === 'storage_unavailable') return 'phraseChange.failedOffline';
  return 'phraseChange.failed';
}
