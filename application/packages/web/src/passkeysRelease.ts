/**
 * The release switch for passkey sign-in and the Vault's site passkeys: while
 * false a release build shows none of it, a dev build everything. It flips with
 * the extension's switch, the Passkeys tab's help chip and the held FAQ entries.
 */
const PASSKEYS_RELEASED = true;

/** True where the app may offer passkeys. Never read from Node (the
 *  help-site build): it reads `import.meta.env`. */
export function passkeysReleased(): boolean {
  return PASSKEYS_RELEASED || import.meta.env.DEV;
}

/** The help entries about passkey sign-in and Vault passkeys, held off the
 *  help site until the switch is on. Safe to read from Node. */
export function heldPasskeyFaqIds(): readonly string[] {
  return PASSKEYS_RELEASED ? [] : ['passkey-sign-in', 'vault-passkeys'];
}
