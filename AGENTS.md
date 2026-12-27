# Agent guide for this public repository

An orientation guide for outside reviewers, security researchers, and AI coding agents inspecting the PrivacyNotes client source (`LifetimeLabsHQ/PrivacyNotes.app`).

**The code in `application/` is the source of truth.** Verify every claim against it; if the code contradicts [SECURITY.md](SECURITY.md), [THREAT_MODEL.md](THREAT_MODEL.md), or [VERIFY.md](VERIFY.md), that mismatch is a real finding worth reporting.

## Read first

Before scanning code or writing up findings, read these four files:

1. [THREAT_MODEL.md](THREAT_MODEL.md) - trust boundaries, cryptographic primitives, **Known limitations** (every weakness we already know about and accept, one line each), and **Out-of-scope threats**.
2. [SECURITY.md](SECURITY.md) - what the server stores and sees, self-custody vs. custodial mode, and the vulnerability reporting rules (including requirements for AI-assisted reports).
3. [VERIFY.md](VERIFY.md) - what leaves the client on the wire, how local storage sealing works, what a backdoor would look like, and how to build or check release signatures.
4. [CONTRIBUTING.md](CONTRIBUTING.md) - how this one-way mirror is structured and which commands work in a public clone.

## Where security-critical code lives

- `crypto/crypto.ts` and `crypto/blob.ts` - convenience copies of the canonical files in `application/packages/shared/src/` (the apps build against `application/`; if the copies ever differ, report that as a bug).
- `application/packages/shared/src/` - cryptographic core:
  - `crypto.ts` - XChaCha20-Poly1305 note/JSON sealing, Ed25519 signing, BIP-39 phrase to seed, and HKDF-SHA256 key derivation.
  - `blob.ts` and `chunkedBlob.ts` - encrypted attachment sealing (format 1 single-shot, format 2 chunked for files over 50 MB).
  - `noteBind.ts`, `backup.ts`, `collab.ts`, `minisign.ts`, `sigv4.ts`, `totp.ts`.
  - `extension/` and `extension.ts` - X25519 inbox sealing, split logins key, Argon2 unlock checker, pairing payloads.
  - `passkeyKdf.ts`, `sitePasskey.ts`, `phoneFill.ts` - passkey wrapping, Vault passkeys, and phone autofill payload crypto.
- `application/packages/web/src/` - React/TypeScript web app (also bundled inside desktop and mobile):
  - Auth, custody, sessions, deep links: `auth.tsx`, `authCustody.ts`, `authOAuth.ts`, `deepLinks.ts`, `oauthPending.ts`, `qrSignIn.ts`, `passkeySignIn.ts`, `phraseChange.ts`.
  - Phrase at rest, app lock, PIN/biometrics, local storage sealing: `phraseAtRest.ts`, `biometric/`, `pin.ts`, `pinWrapSeal.ts`, `localSeal.ts`, `sessionSeal.ts`, `settingsSeal.ts`, `tombstoneSeal.ts`, `db.ts`, `notesRepo.ts`.
  - Sync, attachments, Own Storage, Shared Spaces, burn notes: `sync.ts`, `sync/`, `blobStore.ts`, `ownStorage*.ts`, `collab/`, `burnShare.ts`, `BurnNote.tsx`.
  - Untrusted input parsers, renderers, and workers: `import/`, `markdownRender.ts`, `markdownRender/`, `export/`, `plugins/` (isolated WebAssembly plugin worker).
  - Demo mode isolation: `demo.ts`, `demoAuth.ts`.
- `application/packages/desktop/src-tauri/` - Tauri native wrapper for macOS, Windows, Linux, iOS, and Android:
  - `src/` - Rust commands, OS keychain/Secure Enclave/TPM/DPAPI bridges, file grants, local CLI socket/pipe bridge, mobile autofill and widget bridges.
  - `capabilities/` - Tauri ACLs and filesystem scopes.
  - `tauri.conf.json` and platform configs - CSP, updater public key, deep-link schemes.
  - `ios-autofill/`, `ios-share/`, `ios-widgets/`, `plugins/` - Swift and Kotlin native extensions.
- `application/packages/extension/` - browser extension (web clipper, Vault autofill, in-field menu, site passkeys).
- `application/packages/clipper/` - page extraction engine shared by web and extension.
- `application/packages/cli/` - `privacynotes` CLI (`pn`) and local bridge client.
- `application/tools/` - known-answer tests (`crypto-kat.mjs`, `backup-kat.mjs`, `fixtures/`), deterministic SBOM generator (`gen-sbom.mjs`), and build helper (`sync-help-chips.mjs`).

## Common false positives and scope boundaries

Checking these before writing a report saves everyone time:

- **Client-side scope:** This repository holds the client applications. Verify what leaves the device on the wire ([VERIFY.md](VERIFY.md#tier-1-one-minute-no-tools)) rather than guessing server behavior.
- **Already documented in [THREAT_MODEL.md](THREAT_MODEL.md#known-limitations):** Known trade-offs listed there (for example: no AAD on server rows, 4-digit PIN offline search cost, inbox injection by a database writer, unstamped legacy signatures while older apps are supported, server-visible metadata, or web-bundle trust) are not new findings unless you demonstrate a cheaper precondition, a wider impact, or behavior that breaks what the document states.
- **Custodial mode vs. self-custody:** OAuth sign-ups (Google, Apple, GitHub) preselect custodial mode, where the server intentionally keeps a copy of the phrase encrypted under a server key ([SECURITY.md](SECURITY.md#oauth-and-custodial-mode)). Server decryption in custodial mode is a documented trade-off, not a hidden backdoor. Self-custody (every phrase sign-up, or OAuth switched to self-custody) exposing the phrase or content keys is a real, high-severity vulnerability.
- **Demo mode (`isDemoMode()`):** The public demo (`try.privacynotes.app`, `?demo=1`) intentionally uses a fixed demo phrase and unencrypted local storage. The server rejects that phrase for real accounts. Demo-only behavior is a finding only if it leaks into real accounts or credentials.
- **Hosted sync server:** The app connects to our hosted sync server only. Findings that require an attacker-operated sync server are lower priority unless they also apply to our hosted server or an offline copy of local storage.
- **Out-of-scope vs. in-scope threats:** Full live-device compromise (malware running as the user's OS account), denial of service against Cloudflare or Supabase, OS clipboard history, social engineering, and post-quantum attacks on X25519 or Ed25519 are out of scope ([THREAT_MODEL.md](THREAT_MODEL.md#out-of-scope-threats)). High-value in-scope surfaces include: an offline copy of local browser or app storage ([THREAT_MODEL.md](THREAT_MODEL.md#local-storage-at-rest)), sandboxed store apps, untrusted imported files/HTML/burn notes, malicious web pages interacting with the browser extension or `privacynotes://` deep links, cross-origin/CSP escapes, and Tauri capability or filesystem-scope bypasses.

## Checks you can run locally

From `application/`:

```bash
pnpm install
pnpm typecheck               # builds shared and type-checks web
pnpm check:extension-types   # builds shared and type-checks the browser extension
pnpm test:crypto             # encryption known-answer tests
pnpm test:backup             # .pnbackup format known-answer tests
pnpm sbom                    # reproduce the CycloneDX SBOM
```

Build commands (`pnpm build`, `pnpm desktop:build`) and the two public build values needed for a full web or desktop build are documented in [VERIFY.md](VERIFY.md#tier-3-a-weekend-building-it) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Reporting a vulnerability

Follow [SECURITY.md](SECURITY.md#reporting-a-vulnerability):

- **Report privately** via [GitHub Security Advisories](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/security/advisories/new) (backup: `sec@lifetimelabs.dev`). Never post unverified or live vulnerabilities in public issues or discussions.
- **Verify against code or the running app.** Cite the exact file path, symbol, reachable call path, and version or commit SHA. Do not submit raw scanner dumps or unverified guesses about server behavior.
- **Disclose AI assistance** and state clearly which claims a human verified directly.
- **One issue per report**, with minimal reproduction steps and concrete impact.
