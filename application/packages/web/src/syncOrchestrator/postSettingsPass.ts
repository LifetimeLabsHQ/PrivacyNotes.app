import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { db } from '../db';
import { accountKeyEpoch, epochOf } from '../keyRing';
import { signedOutSince, type SignInStamp } from '../liveSignIn';
import { clearDuressPin, isOwnPinUpgrade, type PinCredential } from '../pin';
import { sync, type SyncResult } from '../sync';
import {
  hasSettingsPulled,
  isPinWrapWithheld,
  settingsKeyEpoch,
  syncUserSettings,
  updateLocalSettings,
  type UserSettings,
} from '../userSettings';
import type { Authed } from './types';

export function syncRemotePinAutofill({
  auth,
  settingsPass,
  signedInAt,
  beforePin,
  merged,
}: {
  auth: Authed;
  settingsPass: { readServer: boolean };
  signedInAt: SignInStamp;
  beforePin: PinCredential;
  merged: UserSettings;
}): void {
  // D3: Remote PIN change drops secret.wrap immediately while keeping
  // bio.wrap and app.wrap intact; remote PIN removal drains and clears
  // Phone autofill. Strictly guarded on a verified server settings read at
  // the current key epoch, ignoring cold-cache fills and local rehashes.
  if (
    settingsPass.readServer &&
    hasSettingsPulled() &&
    !isPinWrapWithheld() &&
    epochOf(settingsKeyEpoch()) >= accountKeyEpoch() &&
    beforePin.pinHash !== null &&
    !isOwnPinUpgrade(merged)
  ) {
    const pinRemovedRemotely = !merged.pinHash;
    const pinChangedRemotely =
      Boolean(merged.pinHash) &&
      (merged.pinHash !== beforePin.pinHash || merged.pinSalt !== beforePin.pinSalt);
    if (pinRemovedRemotely) {
      clearDuressPin();
      void Promise.all([
        import('../phoneFillCopy'),
        import('../useFillOutbox'),
      ])
        .then(([fill, outbox]) =>
          fill.clearPhoneAutofill({
            mode: 'all',
            drainFirst: async () =>
              outbox.drainPhoneFillOutbox({
                account: auth.pubkey,
                phrase: auth.phrase,
                isCurrent: () => !signedOutSince(signedInAt),
              }),
          }),
        )
        .catch(() => {});
    } else if (pinChangedRemotely) {
      void import('../phoneFillCopy')
        .then((m) => m.dropPhoneFillSecretWrap(auth.pubkey))
        .catch(() => {});
    }
  }
}

export async function seedWelcomeNoteIfNeeded({
  auth,
  supabase,
  syncResult,
  merged,
  hadSyncedBefore,
  signedInAt,
  onPushError,
  mayMergeBody,
  onBodyMerged,
  setFreshVaultNotice,
}: {
  auth: Authed;
  supabase: SupabaseClient;
  syncResult: SyncResult;
  merged: UserSettings;
  hadSyncedBefore: boolean;
  signedInAt: SignInStamp;
  onPushError: (id: string, message: string) => void;
  mayMergeBody: (noteId: string) => boolean;
  onBodyMerged: (noteId: string) => void;
  setFreshVaultNotice: Dispatch<SetStateAction<boolean>>;
}): Promise<UserSettings> {
  // One-shot welcome-note seed, once per user: gated on the synced
  // `welcomeNoteSeeded` flag so a second device with the same phrase doesn't
  // re-seed. The note's ID is derived from pubkey, so a double mount just
  // overwrites it. Deleting the note leaves the flag true.
  let effective = merged;
  // The gate only runs when this pass completed a successful pull. A skipped
  // or failed pass leaves IndexedDB unrepresentative of the server (zero
  // notes, no cursor), which fires a false "fresh vault" verdict on a
  // populated account. The gate re-evaluates on the next clean pass.
  if (syncResult.ran && syncResult.pullOk && !merged.welcomeNoteSeeded) {
    // One-shot marker set by Onboarding's "Sign in with existing
    // phrase" form. Consumed here so a stale marker can't leak into
    // a later signup in the same tab.
    let fromPhraseImport = false;
    try {
      fromPhraseImport = sessionStorage.getItem('privacynotes.phraseImport') === '1';
      sessionStorage.removeItem('privacynotes.phraseImport');
    } catch { /* ignore */ }
    // A user who already has notes or has synced before is not new: the flag
    // just didn't survive (settings pull failed, multi-browser race, account
    // switch). Set it and skip seeding.
    const existingCount = await db.notes.where('deleted').equals(0).count();
    if (existingCount > 0 || hadSyncedBefore) {
      effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
      void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
        (err) => console.error('[welcome] push seeded flag (existing notes) failed:', err)
      );
    } else if (fromPhraseImport && auth.method === 'phrase') {
      // "Sign in with existing phrase" but the first pull found nothing for
      // this pubkey: the vault was deleted, or the phrase is wrong. Signing in
      // always (re)creates an account, and seeding onboarding content would
      // make a fresh vault look like surviving data. Skip the seed and say the
      // vault is new.
      effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
      void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
        (err) => console.error('[welcome] push seeded flag (fresh vault) failed:', err)
      );
      setFreshVaultNotice(true);
    } else {
      try {
        // A real account gets one note: the joined welcome note.
        const { seedOnboardingNotes } = await import('../welcomeNote');
        await seedOnboardingNotes(auth.pubkey);
        // Push the seeded notes BEFORE marking seeding done: otherwise the
        // flag can land on the server while the notes are still local-only,
        // and a sign-out before the next pass leaves an empty app.
        await sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, undefined, onPushError, undefined, { mayMergeBody, onBodyMerged });
        // Against the cache, like every other settings write: a whole
        // object taken before the sync above could drop what it pulled.
        effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
        // Push the flag now that the notes are safely on the server.
        void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
          (err) => console.error('[welcome] push seeded flag failed:', err)
        );
      } catch (err) {
        console.error('[welcome] seed failed:', err);
      }
    }
  }
  return effective;
}
