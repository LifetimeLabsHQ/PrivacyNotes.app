/**
 * Step 8 sets PHRASE_CHANGE_LAUNCHED in the release that opens the server
 * allowlist to every managed account. Until then the 24-word choice and demo
 * Phrase tiles show in dev builds only; a real Phrase tab needs no switch.
 */
const PHRASE_CHANGE_LAUNCHED = true;

/** Whether the parts with no server gate show: after launch, or in a dev build. */
export const PHRASE_CHANGE_PREVIEW: boolean = PHRASE_CHANGE_LAUNCHED || import.meta.env.DEV;
