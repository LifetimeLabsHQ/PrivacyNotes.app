/**
 * Release switch for the crypto checkout (BlockBee). While false, a release build
 * offers no crypto payment anywhere; a dev build (5173) still shows it. Switching it
 * off again also needs the copy naming crypto pulled and worker.ts's copy flipped.
 */
import { heldPasskeyFaqIds } from './passkeysRelease.ts';
import { heldOwnStorageFaqIds } from './ownStorageHelp.ts';

const CRYPTO_CHECKOUT_RELEASED = true;

/** The switch itself, for the tests that ask whether the crypto checkout is
 *  released: `hiddenFaqIds()` also holds the passkey entries, so its length
 *  says nothing about crypto. Safe to read from Node. */
export const cryptoCheckoutReleasedConstant: boolean = CRYPTO_CHECKOUT_RELEASED;

/** True where the app may offer the crypto checkout. Never read from Node
 *  (the help-site build): it reads `import.meta.env`. */
export function cryptoCheckoutReleased(): boolean {
  return CRYPTO_CHECKOUT_RELEASED || import.meta.env.DEV;
}

/** The help entries held off the help site until their feature is
 *  released: the crypto checkout's, the passkey ones (passkeysRelease.ts)
 *  and the own storage ones (ownStorageHelp.ts). The one list help-page.ts
 *  and tools/check-llms.mjs read. Safe to read from Node. */
export function hiddenFaqIds(): readonly string[] {
  return [...(CRYPTO_CHECKOUT_RELEASED ? [] : ['pay-with-crypto']), ...heldPasskeyFaqIds(), ...heldOwnStorageFaqIds()];
}
