/**
 * Release switch for passkeys. While false the page script wraps nothing, the
 * background takes no request, and the Edit button and "Offer passkeys" setting hide
 * (a dev build shows all). Turn on with the app's `PASSKEYS_RELEASED` after the server deploys.
 */
const PASSKEYS_RELEASED = true;

export function passkeysReleased(): boolean {
  return PASSKEYS_RELEASED || import.meta.env.DEV === true;
}
