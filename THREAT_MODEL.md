# Threat Model

Last updated: 2026-12-30 (Vault-bound Shared Spaces)

For reviewers: who PrivacyNotes trusts for what, which cryptography protects what, and every weakness we know of, one line each. The client code is the evidence, starting at [`crypto/crypto.ts`](crypto/crypto.ts). [SECURITY.md](SECURITY.md) says what each protection does for you; [VERIFY.md](VERIFY.md) says how to check it.

## System overview

Notes, tasks, journal and vault are encrypted on the user's device. A 12- or 24-word BIP-39 recovery phrase, generated there, is the root of trust; only ciphertext reaches the server.

- **Self-custody** (every phrase sign-up): the server holds nothing that opens the notes. The phrase leaves the device only encrypted under keys the server never holds: under the app lock secret in the encrypted settings, and under a sign-in passkey the user adds.
- **Custodial** (offered and preselected at OAuth sign-up): the server stores the phrase under a server-held key and can decrypt that account. This is the largest trust boundary.
- **Inbox:** the browser extension, the command line, phone autofill and a locked desktop app seal what they add to the account's inbox public key; only an app holding the phrase opens it.
- **Metadata** the server keeps is listed in SECURITY.md's "What we measure".

Below, self-custody unless stated.

## Trust boundaries

### Fully trusted

- **The user's device, browser and web view.** Full device access takes the phrase (out of scope); a copy of the stored files is in scope ("Local storage at rest").
- **The crypto libraries** (`@noble/*`, `@scure/bip39`, Web Crypto). Most are independently audited; the current `@noble/ed25519` rewrite, `argon2` in `@noble/hashes` and `@noble/post-quantum` are not yet.

### Partially trusted

None reads note content.

- **Supabase (server and database).** Sees public keys, ciphertext, nonces, times, sizes and the SECURITY.md metadata. A hostile server or database writer can delete or withhold data, serve stale data, watch access patterns (who syncs when, note count, sizes), move an account's own ciphertexts between its rows, and inject inbox items.
- **Cloudflare (CDN and Workers).** A compromised deployment could serve web app code that takes the phrase; the bundled desktop and phone apps narrow this.
- **Paddle, the App Store, Google Play.** Get transaction metadata; a store notice counts only after the store's API confirms it.
- **BlockBee (crypto payments).** Sees payer IP, coin, amount and paying address (never the public key); sales forward on chain to one address of ours; Lightning funds wait with its provider until a daily payout; its webhooks use 1024-bit RSA, so Pro waits for its API to confirm.
- **The passkey provider of a sign-in passkey.** Can release the phrase to whoever controls the passkey.
- **The map host (`maps.privacynotes.app`).** For a map in a note (the Welcome note has one), a place window or the Places map, also local-only and in the demo (including `?demo=1`): sees IP, when, the area viewed (the Places map fits your placed items and towns matched from Contact addresses) and the app language; never the note, a Contact or a search. "Open in" links hand the coordinates to OpenStreetMap or Google.
- **The plugin host.** Learns IP, user agent and which plugins and languages a device downloads.
- **The release host.** Learns IP and platform. Its controller can withhold the signed update policy or serve an older signed one to a build that holds none; versions before the signature check accept an unsigned one.
- **The file store (Cloudflare Worker and bucket, EU).** Sees public key, random id, size, time and ciphertext hash per file, IP and session token per request; logs a public key prefix. A compromised Worker can withhold, replace or delete files and use a passing token like a stolen session (custodial without 2FA: fetch the phrase). Ciphertext passes through a nearby Cloudflare data center.
- **The backup provider (EU).** Sees each file copy's name, size, SHA-256 and time.
- **Have I Been Pwned.** On a leak check: IP, time, first 5 hex of the password's SHA-1; a repeat sends the same 5; a check of all logins is a burst from one IP.

### Untrusted

- **The network.** TLS everywhere; content is already ciphertext.
- **Other users.** RLS policies enforce strict pubkey isolation.

## Cryptographic design

| Primitive | Protects | Code |
|---|---|---|
| BIP-39 (`@scure/bip39`) | Root of every account key | `crypto/crypto.ts` |
| HKDF-SHA256 | One key per label from the phrase seed | `crypto/crypto.ts` |
| XChaCha20-Poly1305 | Notes, history, settings, files, backups, local database | `crypto/crypto.ts`, `crypto/blob.ts`, `application/packages/shared/src/chunkedBlob.ts` |
| Ed25519 | Account identity, request signatures | `crypto/crypto.ts` |
| HMAC-SHA256 | Device fingerprint hashes | `crypto/crypto.ts` |
| X25519 | The inbox key | `application/packages/shared/src/extension/inboxCrypto.ts` |
| AES-GCM, PBKDF2 (Web Crypto) | The phrase on a device, its app lock wrap | `application/packages/web/src/phraseAtRest.ts`, `application/packages/web/src/biometric/pinWrap.ts` |
| scrypt | Password-wrapped sign-in passkeys | `application/packages/shared/src/passkeyKdf.ts` |
| argon2 | The extension's unlock | `application/packages/shared/src/extension/unlockChecker.ts` |
| P-256 | Site passkeys in the Vault | `application/packages/shared/src/sitePasskey.ts` |
| ML-KEM-768 | A signed inbox format, built, not on | `application/packages/shared/src/inboxSigned.ts` |

### Key derivation

Each account key is HKDF-SHA256 of the seed under its own label (the README lists them), with no salt: the seed carries the phrase's entropy. Shared Spaces derive deterministic Ed25519 signing (`privacynotes-collab-sign-v1`), X25519 wrapping (`privacynotes-collab-box-v1`), and synced state (`privacynotes-collab-state-v1`) keys from the account's encryption key via HKDF-SHA256; each Shared Space's content key is a random 32-byte key wrapped to each member's X25519 key. Random, not derived: the extension's logins key (split between a browser and the server), each burn note's key (only in its link), each phone's autofill key.

## Known limitations

One line per weakness; parties above list what each sees.

### Server, sessions and the project

- **Server rows carry no AAD.** A database or bucket writer can swap an account's own ciphertexts between its rows or roll one back; apps refuse most, but not on a device that never held the newer text, for payloads or history written before the binding, for two versions with one stamp, for files written before they carried their id, or for a removed delete marker. No plaintext; the full fix is not scheduled.
- **Inbox injection.** The inbox public key is in every pairing code and rows name no sender, so the operator or a database writer can add notes, clips and logins the apps take as the owner's, reading nothing.
- **The session credential is derived from the phrase:** it reads, overwrites and deletes ciphertext, and no sign-out or device removal ends it.
- **Sessions outlive sign-outs** that never reach the server; on a device not marked as trusted a sign-out ends only that tab's session on the server; a session with no device bound keeps working while it refreshes.
- **Web clipper session.** The web clipper download accepts a signed session token until it expires. The configured lifetime is one hour. It does not recheck sign-out, account suspension, device removal, or whether two-factor sign-in is complete.
- **Replayable signatures.** While older apps are supported, their unstamped signatures verify for the life of the account, so one captured plus a live session repeats that operation (custody changes included); stamped ones replay for two minutes.
- **The web app code is fetched on every visit**, with no Subresource Integrity yet: a compromised server or CDN could serve code that takes the phrase.
- **Builds are not reproducible**: nothing yet ties a binary or the served web app to the source byte for byte.
- **No independent third-party audit yet.** SECURITY.md will link the report.

### OAuth users

- **OAuth links a provider email to the key:** Google, Apple and GitHub sign-ins resolve the account by confirmed email (this lets a Google signup later sign in with Apple), safe only while every enabled provider proves email ownership.
- **Email control is account control.** Merging into a victim's account requires controlling the victim's email address; the email login behind the session credential is enabled with confirmation required, and any method showing an unverified email as confirmed would expose custodial phrases.
- **A different email** from a second provider (such as Hide My Email) silently opens a fresh, empty account.
- **Native sign-in return.** An Android user can hand our return address to another app; Android 11 and older lets an app claim it; an app showing the provider page in its own window gets the password; a phone browser in desktop mode or without scripts still shows the desktop code.

### Custodial (keep it simple)

- **The server can decrypt:** the operator, or anyone with the database and the server secret, reads the phrase and all data; a legal order could compel it. A database-only breach stays unreadable.
- **No signature guards the phrase fetch.** Without 2FA, a fresh provider sign-in can get the phrase, including from a stolen provider session. A direct password sign-in cannot.
- **Releases are shown, not stopped**, and only on devices that are opened.
- **Sessions have no timebox:** a refreshing copy stays valid until it is signed out or revoked; there is an inactivity timeout of 60 days, and refresh-token rotation ends a copy at the legitimate device's next refresh.
- **A session more than a day old cannot set a password on its account** without an email code; a younger one can, though that sign-in gets no phrase.
- **The phrase can be uploaded from any signed-in device, any time** (the signature bounds who, not when), with no rate limit beyond platform defaults.
- **An empty provider login** (no note, device or stored phrase) can be moved to a key the session holds.
- **The phrase passes through server memory** without explicit zeroing.

### Two-factor sign-in

- **Access control, not encryption:** the server stores the authenticator secret and a compromised server can bypass it.
- **Extension and command line tokens skip it** (turning it on disconnects existing ones).
- **No recovery:** losing the authenticator and the backup key blocks new server access; no email or operator reset.

### Passkey sign-in

- **Whoever controls a PRF passkey** (its sync provider account or a device) gets the phrase.
- **A password-wrapped passkey** lets its controller guess the password offline, unthrottled; a password stored beside the passkey exposes both.
- **2FA does not cover** a database dump plus a recovered phrase.
- **Retired slots:** until removed or used, a database copy plus the old passkey's handle or PRF output recovers a replaced phrase.

### Phrase change

- **Old rows stay under old keys** until re-encrypted, open to an earlier phrase plus a database copy.
- **A database writer holding the replaced phrase** can set the change time and pass off a note or delete as the owner's.
- **The current phrase (and 2FA) owns the account** and can change the phrase.

### QR sign-in and phrase handoff

- **The QR is the phrase**, and so is a saved image; scanning a stranger's code signs an empty device into their account.
- **Camera apps** can offer to copy or search the code; an older link QR opened there left the phrase in browser history (synced history carries it off), and old app versions still draw that QR.

### Burn notes (one-time shares)

- **The link is the key:** whoever opens it first reads it; unopened, it waits as ciphertext for at most 7 days.

### Shared Spaces

- **Vault-bound membership:** your recovery phrase derives your Shared Space keys and opens your synced Shared Space state, so whoever holds your phrase (including our server for a custodial member) can open every Shared Space you belong to.
- **A member's custodial mode reaches the Space:** if any member uses custodial mode, the server's ability to decrypt that member's phrase reaches every Shared Space that member belongs to.
- **Pending invite window:** an accepted invite waits for manual approval; once verification words are revealed, admission expires after 15 minutes, and before reveal an unapproved invite remains open until canceled or its 7-day expiry.
- **Removal cannot recall prior copies:** removing a member closes their live connection and rotates the Space key for future updates, while copies already saved on their devices stay there.

### Devices and fingerprint hashes

- **A device row shows** its name (with the OS name, readable), platform, last-seen time and four peppered fingerprint hashes.
- **Removal stops a stolen session, not the phrase.** Unregistered sessions are unbound, the binding trusts the first device named, a marked session can return with an earlier registration, and without 2FA a marked session less than a day old can get an unmarked one through the sign-in service.

### Local storage at rest

Notes are sealed on the device; disk encryption and a screen lock stay the real boundary. A storage copy yields:

- **A copied localStorage file alone, or a script-level dump,** opens no note or phrase by itself, but holds the PIN or passcode wrap (while the lock is on, or while it keeps no phrase at rest that opens), any biometric enrollment that is not bound, and the sign-in session if the lock is off or an older copy still awaits sealing.
- **A copy of the whole browser profile or app data folder, without the app lock,** opens phrase and notes in a browser, on a Mac without a Secure Enclave and on a Linux desktop without an unlocked keyring. It also carries the PIN or passcode wrap if a trusted device keeps it outside the sealed settings while its own lock is on or while it keeps no phrase at rest that opens (sealed by a device key where one exists; elsewhere, on such an account, open to offline search), any biometric enrollment that is not bound (no search needed), and the sign-in session.
- **The same copy with the app lock on** carries no envelope: the phrase is only under the lock's wraps, bounded by the offline search cost of that secret (in the apps whose device keeps the key, also sealed); a legacy unbound biometric sits beside it; the lock is per device.
- **Shared Spaces.** The phrase-derived local key protects cached content and the Space list. Lock clears the open copy. Sign-out, a duress wipe and startup cleanup after an untrusted session remove the stored copy.
- **Readable row fields:** which rows exist, when changed, starred, archived, trashed, PIN-protected, folder; old rows' type; the extension's item and bookmark count.
- **Storage artifacts:** free pages before compaction, dedupe content hashes, undetectable single-row rollback, rows unsealed until the first unlock after the update, a plaintext demo database.
- **Readable caches:** icon count, sizes and times; pre-unlock settings (lock switches, PIN salt, hash, iterations); theme, layout and custom theme code; pending History ids and times; the day ledger seals its counts of writing but not its days; the account panel (public key, devices, quota, plans); resumable upload records; health sync types, times and deleted ids.
- **Outside the app:** the Markdown folder is plaintext by design; share-sheet items wait unsealed until unlock (on iOS with the lock off, a side file holds task list titles, Pro folder names and tags); alert titles and folders sit with the OS scheduler when titles in reminders are on.
- **Credential Exchange files** are unencrypted (passwords, 2FA keys, passkey and SSH private keys); an imported file stays where saved; a passkey without a PRF secret gets a new one, so a PRF site sees a different output.
- **Credential Exchange between apps (iOS 26):** before iOS 26.4 PRF secrets are left out; the other app's handling is its own.
- **Credential Exchange between apps (Android):** logins in a protected section go out after the autofill unlock alone; the system library reads an incoming document whole before PrivacyNotes checks its size; the other app's handling is its own.
- **Process memory:** the lock reload drops but does not zero the phrase and keys; offline browsers, phrase-at-rest devices and imports skip it; the open note id, Zen mode, scroll and lock-safe reminder times survive it.
- **Sign-out leftovers.** Forced sign-out keeps unsent rows sealed. Every sign-out keeps the backup setup, file list and log, last account ID and sign-in times. Signing out voluntarily on a trusted device keeps the remembered Markdown folder. Desktop folder access can last until the app exits. On upgrade, the desktop app retires older folder grants and keeps individual file picks. A failed removal can leave a saved grant on disk.
- **Devices not marked as trusted** (OAuth always trusts): memory stays off disk only without swap or hibernation; the sealed database stays until the next browser start with no session (kept without Web Locks), day-ledger days after; the server keeps a closed tab's session until its timeout.

**The phrase itself is wrapped.** Without the app lock, by a device key that never prompts, so code running as the user opens it: hardware-bound with a Secure Enclave, Android Keystore or a Windows TPM; login-bound with DPAPI or a Linux keyring (a disk backup plus the login password opens it, as does an empty or synced keyring password); otherwise a browser key in the profile. A legacy plaintext phrase stays until a wrap succeeds, with a Settings warning.

### PIN protection

- **A 4-digit PIN falls offline in minutes to hours**; a passcode of 8 to 256 characters costs more with length.
- **The wrap travels.** The phrase's wrap under this secret is the account's and travels in the encrypted settings; a trusted device keeps a copy outside them only while its own lock is on, or while it keeps no phrase at rest that opens. Storage still holds the PIN's salt and hash, so a copy finds the PIN (with a device key, it opens the phrase only there). Leftovers: pre-compaction remnants, a startup wrap before the local key, a seal that failed until retried.
- **The lockout stops casual guessing only**; on offline PIN changes on two devices, the server's wins.
- **Duress PIN.** A logical wipe: flash remnants, backups, external files, an unlocked extension and the clipboard survive; unsynced changes are lost; an offline or sealed session may stay, a copied token lives until expiry, a slow link misses the deadline, an offline tab keeps memory; remote PIN removal or kind switch disarms it, a matching remote PIN triggers it; biometrics bypass it; custodial OAuth without 2FA signs back in; Settings and autofill take it as wrong, and lockout blocks it; its hash, a skipped biometric prompt, a banner and timing hint that it is set, and the wiped storage shows a wipe ran.

### Lock / PIN-protect notes

- **Not encrypted a second time:** any client with the phrase reads them; lists show title, tags, folder, dates and marks; protected-section reminders ring as "Reminder"; older apps, the extension and phone autofill ignore protected sections.

### Local phrase-at-rest: biometric and PIN wrapping

- **Per device:** a device where the lock is off keeps its envelope, and turning the lock off leaves any biometric enrollment in place (see "Local storage at rest" and "PIN protection"); a new device keeps it until the account wrap arrives; a rare boot rewrap can write it back.
- **Windows Hello** takes any Hello face, finger or PIN, ignores enrollment changes, is software without a TPM, and the app cannot verify where Windows put the key.
- **Older Apple and Android enrollments** take any enrolled biometric until their next unlock migrates them.
- **Browser biometric unlock** takes any verification the passkey provider allows; a synced passkey reduces it to that account plus a storage copy.
- **Legacy unbound enrollments** keep their key beside the wrap: a storage copy opens the phrase, bypassing even a long passcode.
- **Secret-wrapped phrase.** Guessing the PIN wrap offline yields the phrase itself, within "PIN protection" and "Local storage at rest".

With the app lock armed, the app saves only a sealed session. If sealing fails, you may need to sign in again. A device removed while locked learns it after unlock. With the lock off the session is stored as it is: a copy of the device's storage holds it and can delete or overwrite server notes, not read them; on a custodial account it fetches the phrase only right after sign-in (with 2FA, with a fresh code); a refreshing copy never expires.

### Phone autofill

- **The copy lags:** a phone keeps its last copy and old PIN wrap until the app next syncs a PIN change, phrase change or removal.
- **Its key sits behind a 10-try wipe counter**, which full live-device compromise is not bound by: the PIN hash is in app storage and root can roll the counter back.
- **Saves wait in a sealed local outbox until the app next opens;** after a wipe, a pending passkey lands as a separate login.
- **iOS suggestions:** domains, usernames and passkey ids are indexed in Apple's local `ASCredentialIdentityStore`, and list even for protected-section logins.
- **iOS App Group:** the share and widget extensions can read the copy's metadata (public key, login count, update time, PIN kind, flags) and delete or replace its files, including an older PIN wrap, but not decrypt.
- **The Android passkey index** shows the domain count, keeps deleted tags until rebuilt, and its unauthenticated key lets on-device code test domains.
- **2FA codes go to the clipboard:** on iOS kept on this device only and expired after 90 seconds; on Android marked sensitive on 13 and later, and cleared after 90 seconds only while the process runs.
- **Android 8.0 and 8.1** treat a verified browser's plain-HTTP page as HTTPS.

### Mobile home screen widgets

- **Action widgets and Blind Drop** read no notes; Blind Drop queues plaintext in OS-protected local app storage until the next unlocked drain (the same local-queue residual as Share into the app).
- **Opt-in content widgets** (off by default, cleared when App Lock turns on or on sign-out, excluding Vault, PIN-protected items and protected sections) store a plain JSON snapshot in OS-protected app storage while App Lock is off; Android credential-encrypted storage stays unlocked after first device unlock, and the phone launcher or iOS Home Screen can briefly cache rendered widget images after lock or sign-out.

### Browser extension

- **The server learns** that an account uses it, browser, version, clip times and rough sizes, and the IP; never the page.
- **The logins copy:** vault items, bookmarks and a single 4 KiB-padded row carrying folder names and tags, under a separate key; the server sees counts, changes, unlocks and pulls, and keeps half the key and a PIN checker.
- **Shared passwords.** The server sees which browser can use which Space. An approved browser can receive the last synced password until refreshed. Removing access cannot recall a password already read.
- **Drafts** sit in session memory: vault drafts up to 10 minutes, note drafts until the browser exits.
- **The pairing code is enough:** whoever pastes it first in 10 minutes connects and reads the copy; Remove does not undo what was read, and its sent passkeys and edits still wait for an app.
- **Removing a browser.** An older app can expose the new key to someone holding the removed browser's key and both server halves. An outdated browser can keep the old key. An inbox writer can substitute a half only while a remaining browser still has the old key tag after removal.
- **A filled login belongs to the page:** its scripts, injected ones too, read it; Autofill on page load (off by default) hands it over on page open.
- **The in-field menu** can be disturbed by a compromised renderer, a page rewriting a field inside a trusted event, or an overlay race. Turning it off removes the menu. Sites may still detect the installed extension through its public interface files.
- **Identity fills** fill every field the page marks, faint or tiny ones too.
- **Passkey probing.** Pages can detect the extension. A focused site can test for a named passkey without a click (a match prompts). Related sites need authorization before lookup. Silent checks there require a visible, focused page and share a one-minute limit per registrable domain. An unlocked extension counts as user verification.
- **Script address leak:** an error stack shows the extension's address; in Firefox it is a per-install id, the same on every site.
- **Lost passkeys:** a save that landed after the page gave up leaves a passkey the site never got.

### Command line and quick notes

- **The token can add notes** until that computer is removed; the readable config also holds the inbox public key, account id, label and last note title. The server sees arrival time and padded size.
- **Local access trusts your user account:** it runs over a local socket that only your user account on that computer can open, so any program running as you can read, edit and trash shared notes (never for vault items, notes behind a PIN or protected sections); what it read stays read, an AI app may send it on, and the optional Pictures switch (off by default) lets a prompt-injected agent read shared pictures or attach local ones.
- **The app answers only while it is open and unlocked**, and the tray keeps it unlocked; refusing to delete a shared folder of only hidden items reveals that one exists.
- **A locked computer** running PrivacyNotes lets anyone at it add notes, not read them.

**Local-only mode (installed apps).** Still checks for updates, loads tiles and places for a map in a note, a place window, phone auto-location or the Places map, sends domains for website icons if turned back on, and contacts outside hosts on your actions; with no server copy, sign-out or wipe destroys notes not backed up.

**Calendars and clipped pages.** The native apps fetch them directly (the host sees IP and time); the web app fetches through our Worker, which sees each page clipped and each calendar fetched, hourly; a private calendar address works like a password.

### Encrypted attachments

- **Stores see** an opaque object per file: public key, random id, size, upload time.
- **Deleted files linger** up to 30 days in the trash and 35 in the backup; 40 after a dead man's switch; locked trash up to 30 after account deletion.
- **The Worker's secrets** let their holder delete files outside the locked trash and backups, and fake ledger rows for their own session's account; they open no file.
- **An older app's delete** leaves the file store copy, counted, until a current app checks.
- **An upload running at account deletion** can leave ciphertext for up to 37 days.
- **Upload links last two hours**, so a revoked or banned session's early links can still write under its own prefix for that long.

### Own storage

- **The storage can refuse, drop, delay or replay** objects, and holds older note versions during clean-up.
- **Our server still picks the version a device reads**; notes have no rollback counter.
- **Our copies stay a week** after the move.
- **The dead man's switch trusts our server.** A false signal can make a returning device empty an armed account's storage.
- **Interrupted S3 uploads** can keep accruing charges until a device cleans them up or the bucket expires them.
- **Still on our server:** the extension copy and inbox, the command line inbox, burn notes.
- **Settings risks:** a public-read bucket publishes ciphertext and script-written text; a WebDAV password reaches beyond the folder; a web view script can use (not read) the storage, and a person could confirm a script's proposal or type the secret elsewhere.

### Sync, conflicts, and deletion

- **Last edit wins a field**, by the device's clock, without a dialog; a line merge keeps contradicting edits on separate lines.
- **A permanent delete is final everywhere**, synced edits and version history included; the tombstone keeps note id, public key, times, seal and key number.
- **A stolen session can empty the server** (delete needs no key); devices keep notes on a bad seal and ask above ten unsealed deletes a day, but follow fewer.
- **Replayed Trash flags:** a keyless session can copy an older trashed payload onto other rows, trashing them everywhere, auto-deleted in 30 days.
- **Replaced text** is kept 30 days per device, but the replacement still happens; tag, flag or folder changes keep no copy; ten copies at most; a device that never held the note keeps none.
- **Deleted files** count toward the quota for a short grace.

### Plugins

- **WebAssembly:** the app's pages and its other workers allow no WebAssembly, except on Linux, whose web view (WebKitGTK) does not enforce it, so every worker of the app can compile WebAssembly.
- **The plugin worker can read the app's storage**, keys included. Its web policy blocks connections and limits script imports to the app's own assets. The app trusts the pinned code and hash. Cached files reveal plugin use, and Apple learns the IP and language on speech model downloads.

## Out-of-scope threats

- **Device compromise**, including any program running as your user; a sandboxed store app is in scope.
- **Denial of service** against Cloudflare or Supabase.
- **The clipboard:** the apps and extension clear a copied secret as best effort, the web app makes no wipe claim, and a clipboard history, sync or manager can keep it.
- **Social engineering** for the phrase or a sign-in code.
- **Quantum computing:** XChaCha20 holds; Ed25519 and X25519 (the inbox key) fall to Shor, so a recorded inbox row could open later.
