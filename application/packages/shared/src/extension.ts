/**
 * The extension never holds the content key: a clip is sealed to the inbox public key every app derives from the
 * seed and no server sees. Logins come under a key that opens nothing else, split between the browser and the
 * server, which releases its half only after it checked the extension's PIN or passcode. Pinned by tools/crypto-kat.mjs.
 */

export type { SitePasskey } from './sitePasskey.js';
// The site passkeys' authenticator runs only in the extension, so it is on
// this entry, never on the app's barrel.
export * from './passkeyAuthenticator.js';

export * from './extension/spaceCopy.js';
export { INBOX_VERSION, LOGINEDIT_INBOX_VERSION, SIGNED_INBOX_VERSION, deriveInboxKeyPair, inboxItemId, inboxRowVersion, inboxTabItemId, inboxVersionKnown, openInbox, padInboxJson, sealInbox } from './extension/inboxCrypto.js';
export type { InboxContext, InboxKeyPair, InboxKind, VaultEditKind } from './extension/inboxCrypto.js';
export { PAIRING_SECRET_BYTES, decodePairingCode, encodePairingCode, hashHex } from './extension/pairing.js';
export type { PairingCode } from './extension/pairing.js';
export { UNLOCK_KDF, UNLOCK_SALT_BYTES, deriveProofWrapKey, deriveUnlockProof, unlockChecker } from './extension/unlockChecker.js';
export { browserHalfId, deriveLoginsIdKey, deriveLoginsWrapKey, joinLoginsKey, loginEditProof, loginEditProofOk, loginsCopyAad, loginsFingerprint, loginsRowId, newLoginsKey, parseInboxKeyHalf, serverHalf, splitLoginsKey, vaultEditProof, vaultEditProofOk } from './extension/loginsKey.js';
export type { InboxKeyHalf } from './extension/loginsKey.js';
export { INBOX_CUSTOM_FIELD_LIMITS, INBOX_LOGINEDIT_LIMITS, INBOX_NOTE_LIMITS, INBOX_TABS_LIMITS, LOGIN_EDIT_FIELDS, inboxNoteTitle, isAndroidAppUrl, isAppBoundLogin, isBoundedString, isIsoExpiryDay, packInboxPicture, parseClipImage, parseInboxClip, parseInboxCustomFields, parseInboxFolder, parseInboxLogin, parseInboxLoginEdit, parseInboxNewFolder, parseInboxNote, parseInboxTabs, parseInboxTags, splitTagText, unpackInboxPicture, validWebUrl } from './extension/payloads.js';
export type { AutofillSpace, InboxClip, InboxCustomField, InboxLogin, InboxLoginEdit, InboxNewFolder, InboxNote, InboxNoteFrom, InboxPictureHeader, InboxTabItem, InboxTabs, LoginEditField, ParsedInboxClip } from './extension/payloads.js';
export { CARD_EDIT_FIELDS, CUSTOM_EDIT_FIELDS, CUSTOM_ITEM_FIELD_TYPES, IDENTITY_BODY_FIELDS, IDENTITY_EDIT_FIELDS, INBOX_CARD_LIMITS, INBOX_CUSTOM_LIMITS, INBOX_IDENTITY_LIMITS, INBOX_SSH_LIMITS, SSH_EDIT_FIELDS, parseInboxCard, parseInboxCardEdit, parseInboxCustom, parseInboxCustomEdit, parseInboxCustomItemFields, parseInboxIdentity, parseInboxIdentityEdit, parseInboxSshKey, parseInboxSshKeyEdit } from './extension/vaultPayloads.js';
export type { CardEditField, CustomEditField, IdentityBodyField, IdentityEditField, InboxCard, InboxCardEdit, InboxCustom, InboxCustomEdit, InboxCustomItemField, InboxCustomItemFieldType, InboxIdentity, InboxIdentityEdit, InboxSshKey, InboxSshKeyEdit, SshEditField } from './extension/vaultPayloads.js';
export { COPY_KINDS, COPY_PERSONA_NAME_MAX, COPY_VERSION, ORGANIZER_ITEM_ID, ORGANIZER_LIMITS, padOrganizerEntry, parseCopyEntry, parseOrganizerEntry } from './extension/copyEntries.js';
export type { BookmarkCopyEntry, CardCopyEntry, CopyEntry, CopyKind, CopyPersonaLink, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, OrganizerCopyEntry, OrganizerFolder, SshKeyCopyEntry } from './extension/copyEntries.js';

export const BRIDGE_MAX_BATCH_IDS = 100;
export const BRIDGE_TRASH_PER_10_MIN = 50;
export const BRIDGE_TRASH_SPLIT = `Split the request into batches of up to ${BRIDGE_TRASH_PER_10_MIN} notes. You can move ${BRIDGE_TRASH_PER_10_MIN} notes to the trash every 10 minutes.`;
