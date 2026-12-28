# Verify it yourself

You should not have to take our word for any of this.

This page is three ways to check that your notes are encrypted on your device. They take about a minute, about ten minutes, and about a weekend. The first needs nothing but a browser and shows what leaves your machine; the second checks that no key leaves with it.

**One caveat before you start.** Everything below describes self-custody, which every phrase sign-up uses. A sign-up with Google, Apple or GitHub preselects the custodial option instead, and if your account uses it, the server holds your phrase and can decrypt your notes - the trade is spelled out in [SECURITY.md](SECURITY.md) - though tier 1 still shows you ciphertext on the wire either way.

---

## Tier 1: one minute, no tools

You need a browser. You do not need an account you care about, an email address, or a build toolchain.

1. Open the app and create an account. It is 12 or 24 words, generated in your browser. No email, no password.
2. Open your browser's developer tools (F12) and select the **Network** tab.
3. Type something into a note that you would never find anywhere else. Something like `platypus-hovercraft` works.
4. Leave the note, or press the sync indicator at the bottom of the window. Writes are batched, so they do not go out on every keystroke.
5. Find the request to `sync.privacynotes.app/rest/v1/notes` and look at its payload.
6. Then switch to the **Application** tab, open **IndexedDB**, database `privacynotes`, store `notes`, and search it for the same word.

Step 5 shows you what leaves your machine. Step 6 shows you what stays on it. Both come back with no hit.

The payloads below are real, captured from a sync of our own test account. The first save of a note starts with a short update in the second form below, with `nonce=eq.unrecorded` in its query string. It finds no row, so the app then sends the full row:

```json
{
  "id": "bb7506a2-2023-471e-b07a-e6b57d4b862f",
  "user_pubkey": "79b23779e6e3956403cf9048927bd308...",
  "ciphertext": "1FxKFzrSSSU/bbJYhzor3hwSNI9346KXJQIE8RvfM0uFjvGvxHhdfQGT...",
  "nonce": "8hI8KZZ4ufirRPcKPwzY54s1w8sWWkVD",
  "created_at": "2026-12-01T09:30:16.141Z",
  "updated_at": "2026-12-01T09:30:16.141Z",
  "key_epoch": 3,
  "client_bind": 1
}
```

Every later edit to that note sends even less, because the row already exists:

```json
{
  "ciphertext": "PeL0QQwyykCETgBkvkY+YP5kutGph5NPYdc/Yu/3uTDJ2gMhxlYZoo+k...",
  "nonce": "nEsCRyO2iATqjVmCK9DAn2+QEiuZmW7m",
  "updated_at": "2026-12-01T09:30:20.672Z",
  "key_epoch": 3,
  "client_bind": 1
}
```

Now the actual test: **use find-in-page on that payload and search for `platypus-hovercraft`.** Zero hits. Search for your note's title. Zero hits. The only thing carrying your words is `ciphertext`, an opaque base64 blob; under self-custody, our server holds nothing that opens it.

**The stronger version of the same check, if you want it.** Do not filter the network list at all. Type your note, let it sync, and look at every request the app made. **Your words appear in none of them: not in a body, not in a URL, not in a query string.**

You will see more than one host, so here is the complete list of what can appear and why, before you find it yourself:

- **`use.privacynotes.app`**, which served the app you are looking at.
- **`sync.privacynotes.app`**, carrying the ciphertext from tier 1.
- **`files.privacynotes.app`**, our own file host, when a picture or a file in a note is uploaded, opened or deleted. It carries ciphertext only: your pictures and files are encrypted on your device, and each one has a random name. [THREAT_MODEL.md](THREAT_MODEL.md) says what it sees.
- **`collab.privacynotes.app`**, our own collaboration host, only when you open a Shared Space: it relays encrypted edits and stores encrypted shared files. Everything in a Shared Space is encrypted on your device under that Space's own key. [SECURITY.md](SECURITY.md#what-we-measure) says what it sees.
- **`/favicon?domain=...`**, while site icons are on (Settings > Lists): the domain of each web link the app shows, including links someone else wrote, such as in a burn note sent to you or a calendar you subscribe to. Never the note or the link's path. The browser extension does the same for its vault rows, and its own Settings switch it off.
- **`/clip-fetch`**, in the web app and the demo only, when you clip a page or import or subscribe to a calendar (a subscribed calendar about once an hour while the app is open). A browser page may not read another site, so our Worker downloads it for the app and keeps neither the address nor what it downloaded; its rate-limit counters are in [SECURITY.md](SECURITY.md#what-we-measure). The desktop and mobile apps download these themselves.
- **`maps.privacynotes.app`**, our own map host, whenever a map shows: a note with a map in its text (the Welcome note every new account starts with has one, so you see it right after step 1), the window of a place you set, and the Places map. It also sends the list of places in your app language, for the place search and for matching Contact towns, which both run on your device. The host learns the area you look at and your app language, never the note, a Contact's address or what you type into the place search. Local-only installs and the demo (including `?demo=1`) call it the same way ([THREAT_MODEL.md](THREAT_MODEL.md#partially-trusted)).
- **`plugins.privacynotes.app`**, our own plugin host, only if you download a plugin in Settings > Apps & plugins > Manage plugins: the Smart connections model, the files of Text in pictures, Voice to text and Remove noise, the Translate languages you add, and the plugin engine they share. It sends those files and receives nothing from your notes.
- **`releases.privacynotes.app`**, our own release host. The website's download buttons ask it for the latest version numbers, and every desktop and phone app asks it for updates. It sends version files and installers and receives nothing from your notes.
- **`api.pwnedpasswords.com`**, Have I Been Pwned's password list, only when you press Check for leaks on a login: the first 5 characters of a SHA-1 hash of that password, never the password ([THREAT_MODEL.md](THREAT_MODEL.md#partially-trusted)). The demo never calls it.
- **`challenges.cloudflare.com`**, only if the sign-up gate asked you to prove you are human. It is a bot check and it loads only when there is a challenge.
- **Nothing from a payment processor.** Buying opens a separate checkout page on `pay.privacynotes.app`, an origin of its own, where Paddle's script runs; it never runs in the app. Paying in crypto opens BlockBee's own site from a page of ours that loads no third-party script.

No analytics host, no error reporter, and nothing else at all. The desktop and mobile apps do not load Turnstile. Of these, only the icon lookups, `/clip-fetch` and the map host carry something readable from your notes or settings.

**Check the content security policies.** They are what keeps third-party script out of the app, and you can read them from any terminal. These are different answers from the same servers:

```
curl -sI https://use.privacynotes.app | grep -i content-security-policy   # no paddle, no profitwell
curl -sI https://privacynotes.app | grep -i content-security-policy   # no paddle, no profitwell
curl -sI https://pay.privacynotes.app/checkout | grep -i content-security-policy   # paddle
curl -sI https://privacynotes.app/checkout | grep -i '^location'   # https://pay.privacynotes.app/checkout#
curl -sI https://privacynotes.app/crypto-checkout | grep -i content-security-policy   # no third-party host
```

The plugin worker allows WebAssembly and blocks network connections. Check both script policies together. One restricts imports to the same origin and the other to `/assets/`. Replace `<hash>` with the value in your network tab after using a plugin.

```
curl -sI https://use.privacynotes.app/assets/pluginWorker-<hash>.js | grep -i content-security-policy   # 'wasm-unsafe-eval', connect-src 'none', script-src *:*/assets/
```

That is the wire half of the claim, checked without trusting us or reading any code. Tier 2 is where you check that no key leaves with it.

### What else you can see, and what it means

Be suspicious of anyone who shows you only the good part, so here is the rest of that payload:

- **`user_pubkey`** is your public identity, derived from your phrase (your first phrase, if you change it). The server needs it to know which rows are yours. It also rides in the query string of update and fetch requests, for the same reason.
- **`id`, `created_at`, `updated_at`** are the note's id and timestamps, in the clear. Our server therefore knows how many notes you have and when you touched them. It cannot know what any of them say.
- **`client_bind`** is always `1`. It tells the server that this app version names, inside the ciphertext, the row each note was written for, so the server can refuse a note write from an app version that does not. The server keeps nothing from it.
- **`nonce`** is a fresh 24 random bytes for every single write. It is not secret and it is not a key. An update also carries the previous write's nonce in its query string, so it lands only on the version this device last synced.
- **`key_epoch`** appears only after a phrase change, as on the test account above: the number of the key the row was written under, so your devices know which key opens it.

That is the complete list. The full accounting of what our server can observe, including device records and quota counters, is in [SECURITY.md](SECURITY.md#what-we-measure).

### What step 6 showed you, and what it does not buy

The rows in that store are not your notes. Each one carries `sv: 1` and a `sealed` field holding a nonce and a ciphertext, and the title, body, tags and tracker data live inside that ciphertext. That is why the search came back empty. The key, `deriveLocalDataKey` in the table below, comes from your phrase.

One panel over, in **Local Storage**, the key `privacynotes.phrase` holds your phrase in a wrapped form: its value starts with `pnwrap1:`, not with your raw recovery words. Turn the app lock on in this browser, and that key goes away.

This step shows what sits on the disk. It does not show what a copy of the whole disk can open, which depends on the app lock; "Local storage at rest" in [THREAT_MODEL.md](THREAT_MODEL.md) sets that out, with every field that stays readable for the indexes.

---

## Tier 2: ten minutes, reading code

About 800 lines decide everything about how your notes are encrypted. They are in [`crypto/crypto.ts`](crypto/crypto.ts), and these functions are the whole story for your notes; file blobs are in [`crypto/blob.ts`](crypto/blob.ts) and [`application/packages/shared/src/chunkedBlob.ts`](application/packages/shared/src/chunkedBlob.ts), and the keys of the browser extension and their seals are in [`application/packages/shared/src/extension.ts`](application/packages/shared/src/extension.ts):

| Function | What to check |
| :--- | :--- |
| `phraseToSeed` | Your recovery words become a 64-byte BIP-39 seed. Standard, offline, no network. |
| `deriveEncryptionKey` | HKDF-SHA256 over that seed with the info string `privacynotes-encryption-v1` produces the 32-byte content key. Same phrase, same key, on every device, with nothing to fetch. |
| `deriveLocalDataKey` | The same HKDF construction under `privacynotes-local-at-rest-v1` produces the key that seals rows in your own browser storage. Disjoint from the sync key by its info string, so a local ciphertext can never pass as a server row or the reverse. |
| `encryptNote` | XChaCha20-Poly1305. A fresh random 24-byte nonce per write. Title, body, tags, flags, tracker data, folder id and the "last edited" date the lists show all go inside one JSON blob before encryption, so none of them leak as separate fields. |
| `decryptNote` | The inverse. Wrong key or tampered ciphertext throws on the Poly1305 authentication check rather than returning garbage. |

Identity works the same way: `deriveSigningKey` derives an Ed25519 keypair from the same seed under a different info string, and the public half is your account id (your first phrase's, if you change it). Signatures authenticate sensitive operations like registering or revoking a device.

**What a backdoor would look like, so you know what to look for.** This is more useful than "read the code":

- The encryption key, the seed, or the phrase being sent anywhere. Follow `deriveEncryptionKey`'s return value: on the device it keys your notes and their history, your settings (`encryptJson`), your files (`encryptBlob` and format 2 chunked sealing in [`application/packages/shared/src/chunkedBlob.ts`](application/packages/shared/src/chunkedBlob.ts)) and your backups, and seeds the sub-keys in [THREAT_MODEL.md](THREAT_MODEL.md#key-derivation). It is never sent, except that after a phrase change the earlier key travels in a key ring encrypted under the new one ([THREAT_MODEL.md](THREAT_MODEL.md#phrase-change)). The phrase leaves the device on purpose in three forms only, all described in [THREAT_MODEL.md](THREAT_MODEL.md): to our server in custodial mode, wrapped under your app lock PIN or passcode inside your encrypted settings once you turn on the app lock (until you remove the PIN or passcode), and sealed under a sign-in passkey you add.
- A second recipient. Anything wrapping the content key under a second key, or encrypting for anyone but you, would be key escrow. There is one key for your notes. Four other keys are deliberate and documented in [THREAT_MODEL.md](THREAT_MODEL.md#key-derivation): the inbox key that the browser extension, the command line and phone autofill seal to, the random key of the extension's logins copy (half of which our server keeps), the random key in each burn note's link, and each phone's local autofill key. (Note history is not that: a version row is the same note encrypted again under the SAME key, so what to look for is a second KEY, never a second ciphertext.)
- A predictable or reused nonce. Single-shot writes use `randomBytes(24)` on every call; format 2 chunked files (>50 MB) derive a fresh per-file key and random 16-byte nonce prefix per upload with a strictly increasing chunk index.
- Plaintext on the wire. Tier 1 already covers this from the outside.

---

## Tier 3: a weekend, building it

**What you can check today.** The full client source is in this repository, and it builds:

```
cd application
pnpm install
pnpm build          # the web app
pnpm desktop:build  # the desktop app, for the machine you are on
```

No secrets and no signing keys. The build needs two public values, the address of our sync server and its public key: copy `packages/web/.env.example` to `packages/web/.env.local`, set `VITE_SUPABASE_URL` to `https://sync.privacynotes.app`, and set `VITE_SUPABASE_ANON_KEY` to the `apikey` header of any request the web app sends to that address. Every shipped build carries both. Run what you built, point your network tab at it, and tier 1 applies to your own binary. Separately, every release we ship is published with hashes, and the macOS, Windows, AppImage, deb and Android builds are signed, so you can confirm a downloaded file is the file we built.

- **Desktop (macOS `.dmg`, Windows `-setup.exe`, Linux `.AppImage` and `.deb`):** each download ships a detached `.minisig` file beside it on GitHub Releases and on `releases.privacynotes.app`. Check it with minisign against the updater public key in `application/packages/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`, decoded to `RWRfnhiSh2aXbA/0gQgYs9RQ7IgwDelX0gXFO8GUNLQAK0I7Rzc5dt/f`, key ID `6C97668792189E5F`):
  ```
  minisign -Vm <downloaded-file> -P RWRfnhiSh2aXbA/0gQgYs9RQ7IgwDelX0gXFO8GUNLQAK0I7Rzc5dt/f
  ```
- **Platform signatures:** macOS builds are Apple-notarized under Developer ID `Lifetime Labs LLC (PV88JJL329)`; Windows installers carry an Authenticode signature from `Lifetime Labs LLC`; the direct Android APK is signed with certificate SHA-256 `98:A0:BB:5A:AF:69:4F:6B:EA:50:AD:CB:4A:36:D4:B5:7A:3C:3E:42:F6:7A:FF:08:FB:EA:46:89:69:6C:AA:87` (also published at `https://privacynotes.app/.well-known/assetlinks.json`).

**What each check proves, weakest to strongest.** The source is published: you can read what we say we ship. A hash matches: the file you hold is the file we uploaded. A signature verifies: that file came from our key, not a stranger's. A tag names a version: the commit it marks carries that version's source, because the source is pushed to the public repo before a release is built (except the oldest releases: some predate the published client source, and the first ones after it name the commit that carries it in their release notes). A reproducible build: the file you hold was built from that source, byte for byte.

**What that does not prove.** Only a reproducible build ties a binary to the source you just read, and we do not ship one yet. The Android APK and the Linux AppImage are the realistic first targets. We will say so on this page when that changes, and not before.

**The web app is the weakest case and always will be.** JavaScript served over the web can in principle be changed per user, per session, and no amount of published source fixes that, for us or for anyone else in this category. If that is inside your threat model, use the desktop or mobile app, where you hold a signed artifact whose code changes only when an update is installed.

---

## What is published today, and what follows

| | Status |
| :--- | :--- |
| Encryption layer (`crypto/`) | Published |
| Threat model | Published |
| Full client source (web, desktop, mobile) | Published, in [`application/`](application/) |
| Third-party security audit report | Planned, published in full or in summary when it is done |
| Sync backend, including the database schema and the protocol | Closed. See the note under this table |

The sync backend is closed because the hosted service is what funds the product, and the database schema is part of it. Nothing in the three tiers depends on either. The client you can read encrypts your notes on your device, and tier 1 shows you from the outside what reaches the server: of your notes, ciphertext, nonces, ids and timestamps under your public key, and nothing readable; of your device, the record [SECURITY.md](SECURITY.md#what-we-measure) lists. That is a stronger check than reading our table definitions, because it measures what actually leaves your machine rather than what we say we store. If self-hosting ever ships, the schema ships with it.

---

## Found something?

If any of the above does not hold up on your machine, we want the report more than we want to be right. Security contact and disclosure policy are in [SECURITY.md](SECURITY.md).
