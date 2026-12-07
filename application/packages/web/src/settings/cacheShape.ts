// The local settings cache as it sits in memory and on the disk. Part of the
// settings sync; userSettings.ts is the public entry point.
import type { UserSettings } from '../userSettingsShape';

export type LocalCache = {
  settings: UserSettings;
  // ISO timestamp of the last local mutation - used as "client updatedAt"
  // when pushing to the server, so last-write-wins is deterministic.
  updatedAt: string;
  // Whether we have a local change that hasn't been pushed yet. Set on
  // every mutation; cleared after a successful push.
  dirty: boolean;
  // Whether this device has ever SEEN the server's settings row: a pull
  // that decrypted it, a pre-push merge that decrypted it, or a pull that
  // proved no row exists. While false, this device's blob is defaults plus
  // seconds of local history - so a dirty push must take the server row as
  // its base (full mergeSettings), never the ad-hoc local-wins merge. A
  // fresh device that went dirty before its first pull (the v0.450.0
  // firstSeenAt stamp, a pre-pull note create) used to skip the pull AND
  // win the push, overwriting the account's folders, favorite tags, PIN
  // and prefs with defaults. Legacy caches lack the field and default to
  // TRUE: they belong to devices that synced before this field shipped,
  // and treating them as never-pulled would revert their next genuine
  // scalar edit.
  everPulled: boolean;
  // Whether this device already owns its per-device lock settings
  // (DEVICE_SETTINGS: appLockEnabled, appLockTimeoutMinutes,
  // pinTimeoutMinutes) while `everPulled` is false: either because a
  // previously pulled split envelope lost/failed to open its sealed part
  // (the readable lock settings survived even though sealed lists must
  // re-pull from the server), or because this device explicitly changed a
  // lock setting before its first pull finished. Written on the readable
  // envelope only while `everPulled` is false so a recovery pull never
  // overwrites this device's appLockEnabled with the server row's copy.
  // GitHub #1186.
  deviceSettingsOwned?: boolean;
  // Whether this tab does NOT know the account's PIN fields. The four wrap
  // fields are a durable copy of the phrase under four digits, and the PIN's
  // own salt and hash give the four digits up to an offline search in
  // minutes, so a device the user marked untrusted keeps all of them out of
  // localStorage the way it keeps the phrase out: the envelope on disk
  // carries them as null there, and the real values live in a side key in
  // the tab's own memory (tabSecrets) for as long as the page does. With no side key the fields are
  // unknown, which is NOT the same as the account holding none: syncPinWrap
  // does nothing with an unknown wrap, and the push takes the fields from the
  // server row it reads rather than sending nulls over the account's PIN.
  // Never written to disk. Always false on a trusted device, whose envelope
  // carries the fields.
  wrapWithheld: boolean;
  // The account's freshness counter as of the last completed sync: the row
  // this device last adopted or pushed. A server row below it is a
  // rollback: the restore of unknown wrap fields refuses it, and the push
  // keeps this device's values over it. None of them can use
  // `settings.settingsRev`, because a dirty cache also counts this device's
  // own unpushed saves and an honest row would read as a rollback. Written
  // to disk on every device; a trusted envelope wrote none at first.
  syncedRev: number;
  // A fingerprint per top-level setting of the values as last synced (the row
  // this device last adopted or pushed), so a push sends only what changed
  // here and keeps the server's value for everything else. Absent on a cache
  // written before this shipped, which pushes as before until its next sync.
  // The PIN group has one fingerprint under PIN_GROUP_KEY, kept off the disk
  // of an untrusted device with the fields themselves.
  syncedKeys?: Record<string, string>;
  // Whether the sealed part of the cache (settingsSeal.ts) was locked when
  // this cache was read: no local data key yet, at the boot or on the lock
  // screen. Its settings are then placeholders, a write keeps the sealed part
  // as it is, and no settings pass runs. Never written to disk.
  sealedLocked?: boolean;
  // The PIN wrap of a version 3 envelope whose sealed part did not open or
  // holds none of its fields: unknown, never a removal (isPinWrapWithheld).
  // Never written to disk.
  wrapUnknown?: boolean;
  // The key epoch (keyRing.ts) of the server row these settings were last
  // read from. Absent is epoch 1, so the cache of an account that never
  // changed its phrase keeps its shape. syncPinWrap installs no wrap from a
  // cache below the account's epoch: its wrap is one of an earlier phrase.
  // Spec: docs/internal/plans/phrase-change.md (6.5, settings epoch)
  keyEpoch?: number;
  // Step 3 (own-storage.md 8.8): two independent monotonic freshness counters
  // (rowRev/syncedRowRev for the server row's PIN group + pointer, and
  // objRev/syncedObjRev for the s/<hex> object), dirty flags split by target,
  // and the last synced s/<hex> nonce. Written only in DEV; absent in server mode.
  rowRev?: number;
  syncedRowRev?: number;
  objRev?: number;
  syncedObjRev?: number;
  dirtyRow?: boolean;
  dirtyObj?: boolean;
  settingsObjNonce?: string;
};

/** The cache field for a key epoch: none for epoch 1 or an unreadable one. */
export function epochField(epoch: number | undefined): { keyEpoch?: number } {
  return epoch !== undefined && Number.isSafeInteger(epoch) && epoch > 1 ? { keyEpoch: epoch } : {};
}

/**
 * The fields this bundle keeps beside the fence on a split envelope. The
 * envelope's own `updatedAt` and `everPulled` are written as the epoch and
 * false, for the bundles before the split: they read the readable part,
 * whose sealed settings are missing, as a device that never pulled, so their
 * pass takes the server copy and never pushes the empty lists over it.
 * Spec: docs/internal/specs/local-at-rest.md (section 3.4, the fence)
 */
// Version 2 seals every setting but the readable list (RFS #226); version 1
// sealed a named list of fifteen. A bundle that knows only version 1 reads a
// version 2 envelope as one from before the split, the fence above: the
// settings it does not find sealed are not in its readable part, and it
// takes the server copy rather than read them as defaults it pulled. This
// bundle reads both, and writes a version 1 envelope again as version 2.
// Version 3, written in the apps and (since stage 2 of derived-keys-design.md)
// in a browser, also seals the account's PIN wrap
// (settingsSeal.ts, `splitVersionHere`): a bundle that knows only 1 and 2
// reads it as an envelope from before the split, the fence above, so it never
// reads the four missing wrap fields as a PIN removed. This bundle reads all
// three; a readable wrap of a version 2 envelope stands until the next write
// moves it into the sealed part.
export type SplitMeta = { v: 1 | 2 | 3; updatedAt: string; everPulled: boolean };

export type OpenedEnvelope = {
  /** The settings to hydrate. */
  settings: unknown;
  updatedAt: unknown;
  everPulled: unknown;
  /** The sealed part is there and no key is registered. */
  locked: boolean;
  /** The sealed part merged back into a readable cache, with a change. */
  absorbed: boolean;
  /** Write the cache back split once read. */
  rewrite: boolean;
  /** The per-key base sealed with the sealed part, when it opened. */
  base?: Record<string, string>;
  /** A version 3 envelope whose sealed part did not open or holds
   *  no wrap fields: the PIN wrap is unknown here, never removed. */
  wrapUnknown?: boolean;
  /** The readable part already owns this device's lock settings even when
   *  `everPulled` resets to false to recover the sealed part from the server. */
  deviceSettingsOwned?: boolean;
};
