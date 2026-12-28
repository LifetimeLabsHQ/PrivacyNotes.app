import {
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveFpPepper,
  bytesToHex,
} from '@notes/shared';
import { clearLocalDatabase } from './notesRepo';
import { clearLocalSettings, loadLocalSettings } from './userSettings';
import { settingsLocalKey } from './settingsLocalKey';
import { saveSeedSettings } from './seeds/demoSetup';
import { DEMO_PHRASE, demoSessionIsFresh, markDemoSessionReady } from './demo';
import { demoShowcaseDashboard, writeDashboardSetting } from './dashboard/dashboardLayout';
import {
  DEMO_WATER_COUNTER_ID,
  demoMedications,
  demoWaterCounter,
  seedOnboardingNotes,
  withSeedFactors,
} from './welcomeNote';
import type { AuthState } from './auth';

// StrictMode runs the auth effect twice in dev: the second pass seeded while
// the first pass's clear of a fresh session still ran, and the clear wiped
// its writes. Both passes share one clear and seed.
let preparing: Promise<void> | null = null;
function prepareDemoData(pubkey: string): Promise<void> {
  return (preparing ??= (async () => {
    if (!demoSessionIsFresh()) return;
    await clearLocalDatabase();
    await (await import('./collab/collabStore')).clearCollabStore();
    (await import('./collab/sharedSpacesIndex')).clearSharedSpaceList();
    clearLocalSettings();
    if (localStorage.getItem(settingsLocalKey()) !== null) throw new Error('Demo settings were not cleared');
    await seedOnboardingNotes(pubkey);
    seedDemoSettings();
    markDemoSessionReady();
  })().finally(() => {
    preparing = null;
  }));
}

function seedDemoSettings(): void {
  // Seed the demo medications, Water counter, factors, and showcase Home
  // dashboard so every new widget opens with live interactive data.
  const s = loadLocalSettings();
  const meds = demoMedications();
  const existingMedIds = new Set((s.medications ?? []).map((m) => m.id));
  const nextMeds = [...(s.medications ?? []), ...meds.filter((m) => !existingMedIds.has(m.id))];
  const existingCustom = s.trackerSettings?.customTrackers ?? [];
  const hasWater = existingCustom.some((c) => c.id === DEMO_WATER_COUNTER_ID);
  const nextCustomTrackers = hasWater ? existingCustom : [...existingCustom, demoWaterCounter()];
  saveSeedSettings({
    ...s,
    medications: nextMeds,
    factors: withSeedFactors(s.factors),
    ...(s.trackerSettings ? { trackerSettings: { ...s.trackerSettings, customTrackers: nextCustomTrackers } } : {}),
    dashboard: writeDashboardSetting(s.dashboard ?? {}, demoShowcaseDashboard(DEMO_WATER_COUNTER_ID)),
  });
}

export async function buildDemoAuthState(): Promise<AuthState> {
  const seed = phraseToSeed(DEMO_PHRASE);
  const { privateKey, publicKey } = await deriveSigningKey(seed);
  const encryptionKey = deriveEncryptionKey(seed);
  const fpPepper = deriveFpPepper(seed);
  const pubkey = bytesToHex(publicKey);
  await prepareDemoData(pubkey);
  return {
    status: 'authenticated',
    method: 'phrase',
    phrase: DEMO_PHRASE,
    pubkey,
    // The demo phrase is its own account: it never changes.
    signingPubkey: pubkey,
    encryptionKey,
    signingPrivateKey: privateKey,
    fpPepper,
    deviceId: 'demo',
    isPro: false,
    isEarlySupporter: false,
    isCustodial: false,
    localOnly: false,
  };
}
