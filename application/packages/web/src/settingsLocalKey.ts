import { isDemoMode } from './demo';

/**
 * The settings cache key, in its own module so a light module (notesCreated.ts)
 * can reach it without the userSettings chain, which reads browser globals at
 * load. Demo gets its own key: `?demo=1` shares the origin of a real install,
 * so account settings would show in the demo and demo seeds leak back.
 */
const LOCAL_KEY = 'privacynotes.settings';
const DEMO_LOCAL_KEY = 'privacynotes.demo.settings';

export function settingsLocalKey(): string {
  return isDemoMode() ? DEMO_LOCAL_KEY : LOCAL_KEY;
}
