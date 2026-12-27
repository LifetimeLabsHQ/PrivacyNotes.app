// What the auth provider and its modules load on demand, so that none of it joins the boot path:
// the key ring of an account that changed its phrase, the phrase change module, a phone's
// scheduled reminders and the Smart connections index. No state lives here.
// Imported only by auth.tsx and the modules split out of it.
import { writeIdentityBinding } from './identity';
import { phraseChangeEnv } from './phraseChangeEnv';
import { runLockWipes } from './lockWipe';

// How long a vault-opening path waits for another tab's start wipe before it
// fails this attempt (the request stays queued for the next one).
export const LOCAL_DATA_LOCK_WAIT_MS = 20_000;

// Only an account that changed its phrase needs the key ring, so it loads
// on demand and stays off the boot path.
export const takeCachedKeyRing = (...a: Parameters<typeof import('./keyRingStore').takeCachedKeyRing>) =>
  import('./keyRingStore').then((m) => m.takeCachedKeyRing(...a));
export const takeKeyRing = (...a: Parameters<typeof import('./keyRingStore').takeKeyRing>) =>
  import('./keyRingStore').then((m) => m.takeKeyRing(...a));
// The phrase change's client side: loaded when a change is made or a change
// this device did not finish is found, never by an ordinary boot.
const phraseChangeImport = () => import('./phraseChange');
// With the boot functions it uses (phraseChangeEnv.ts says why they travel this way).
export async function phraseChangeModule(): Promise<Awaited<ReturnType<typeof phraseChangeImport>>> {
  const m = await phraseChangeImport();
  m.registerChangeEnv({ ...phraseChangeEnv, writeIdentityBinding });
  return m;
}

const NATIVE_MOBILE = __PN_BUILD_PLATFORM__ === 'ios' || __PN_BUILD_PLATFORM__ === 'android';

/** Take a phone's scheduled reminders off the OS (cancelDeviceReminders).
 *  Only a phone hands reminders to the OS, so no other build loads the
 *  module from here. A failure never stops the wipe that follows. */
export async function cancelPhoneReminders(): Promise<void> {
  if (!NATIVE_MOBILE) return;
  try {
    const { cancelDeviceReminders } = await import('./notesView/useReminders');
    await cancelDeviceReminders();
  } catch {
    /* the module did not load: nothing of the sign-out waits on it */
  }
}

/** Empty the passages of search by meaning (every wipe a lock runs,
 *  lockWipe.ts) and the Smart connections index of the account that leaves.
 *  A lock keeps the note vectors; a sign-out never does. Loaded on demand:
 *  a module that never loaded holds nothing to wipe. */
export function dropMeaningIndex(): void {
  runLockWipes();
  void import('./onDeviceAi').then((m) => m.dropMeaningIndex()).catch(() => {});
}

/** Demo session builder: loaded only in demo mode so demo seeds and showcase
 *  dashboard layout stay off real users' boot path. */
export const buildDemoAuthState = (...a: Parameters<typeof import('./demoAuth').buildDemoAuthState>) =>
  import('./demoAuth').then((m) => m.buildDemoAuthState(...a));

/** Fresh-vault starter notes: loaded only once per brand-new account so the
 *  seed markdown files stay off the boot path. */
export const seedOnboardingNotes = (...a: Parameters<typeof import('./welcomeNote').seedOnboardingNotes>) =>
  import('./welcomeNote').then((m) => m.seedOnboardingNotes(...a));
