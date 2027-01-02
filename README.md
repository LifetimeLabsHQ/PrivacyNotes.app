<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
  <img src="assets/logo-light.png" alt="PrivacyNotes" width="380">
</picture>
<br><br>

**Notes, tasks, and journal, encrypted on your device.**<br>
Your 12- or 24-word recovery phrase is your identity and your key. With a phrase sign-up there is no email to give and no password to choose.

[**Website**](https://privacynotes.app/) &nbsp;·&nbsp; [**Try it, no account**](https://try.privacynotes.app) &nbsp;·&nbsp; [**Verify it yourself**](VERIFY.md) &nbsp;·&nbsp; [**Security**](SECURITY.md) &nbsp;·&nbsp; [**Threat model**](THREAT_MODEL.md)

Signed apps for [**macOS**](https://privacynotes.app/downloads), [**Windows**](https://privacynotes.app/downloads), [**Linux**](https://privacynotes.app/downloads), [**Android**](https://privacynotes.app/downloads) and [**iOS**](https://apps.apple.com/app/id6785958812), or run it in the browser.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL--3.0-1E40AF.svg)](LICENSE)
[![Encryption](https://img.shields.io/badge/Encryption-XChaCha20--Poly1305-10B981.svg)](crypto/crypto.ts)
[![Release](https://img.shields.io/github/v/release/LifetimeLabsHQ/PrivacyNotes.app)](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/releases)
[![Stars](https://img.shields.io/github/stars/LifetimeLabsHQ/PrivacyNotes.app)](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/stargazers)
[![GitGem](https://gitgem.org/api/badge/github/LifetimeLabsHQ/PrivacyNotes.app.svg)](https://gitgem.org/github/LifetimeLabsHQ/PrivacyNotes.app)

<br>

<a href="https://try.privacynotes.app">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/app-dark.webp">
  <img src="assets/app.webp" alt="The PrivacyNotes app" width="820">
</picture>
</a>

<em>This screenshot is a link. It opens the <a href="https://try.privacynotes.app">live demo</a> in your browser:<br>
no account and nothing synced: the real app, whose notes stay in this browser,<br>unencrypted, until the demo opens here again.</em>

<br>

### What your data looks like on our server

<img src="assets/database.webp" alt="Real rows from the notes table, containing only ciphertext" width="760">

<em>Real rows from the <code>notes</code> table in production. A public key, a ciphertext, a nonce.<br>
No title, no body, no tags. Just bytes that your phrase opens.</em>

<br>

**Do not take our word for it.** [**Check it yourself in about a minute**](VERIFY.md), with nothing but your browser's network tab.

<br>

<a href="https://privacytools.io/app/privacynotes">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://privacytools.io/stats/privacynotes.dark.svg">
    <img src="https://privacytools.io/stats/privacynotes.light.svg" alt="PrivacyNotes GitHub stats on PrivacyTools.io" width="100%">
  </picture>
</a>

</div>

---

## What PrivacyNotes is

A notes, tasks and journal app for macOS, Windows, Linux, Android, iOS and the browser, encrypted on your device. You get a 12- or 24-word recovery phrase instead of an email and a password, and everything you write is encrypted on your device under keys derived from it, on disk and on the way to us. The few exceptions, such as the domain of a link the app fetches an icon for, or a Markdown folder you choose to keep as plain files, are listed in [VERIFY.md](VERIFY.md) and [THREAT_MODEL.md](THREAT_MODEL.md). Under self-custody, those keys are yours alone. Notes, journal entries, tasks, a password vault, and file attachments all live under that one phrase.

---

## Why this repo exists

Privacy claims need proof. The parts you actually have to trust are here: the client applications, the cryptographic core, and the threat model - the real files that ship, not summaries. Reading `crypto.ts` lets you check the encryption; the client around it lets you check that every path uses it.

Three claims we make, and where to check each one without taking our word for it:

| The claim | Check it here |
| :--- | :--- |
| With self-custody, synced App Lock settings and sign-in passkeys can each store an encrypted copy of your phrase on our server. The server has no key to open either copy. | [VERIFY.md](VERIFY.md) tiers 1 and 2, and [`crypto/crypto.ts`](crypto/crypto.ts) |
| Your notes are encrypted on your device, at rest and on the way to us | [`crypto/crypto.ts`](crypto/crypto.ts), the XChaCha20-Poly1305 path |
| The server stores your notes only as ciphertext | [VERIFY.md](VERIFY.md) tier 1: watch your own notes leave in your browser's network tab |

If any of those stops holding, the claim is broken and you can prove it. That is the entire point of this repo.

The first claim holds under self-custody, which every phrase sign-up uses. Its exception is [custodial mode](#custodial-mode-the-exception-to-the-first-claim), which a sign-up with Google, Apple or GitHub preselects.

---

## What is in here

| Path | What it is |
| :--- | :--- |
| [`application/`](application/) | The client applications, as we build them: the web app, the desktop and mobile shells, and the shared crypto package. `cd application && pnpm install && pnpm build`, with the two public build values from [VERIFY.md](VERIFY.md#tier-3-a-weekend-building-it). |
| [`crypto/crypto.ts`](crypto/crypto.ts) | Key derivation and note encryption, about 800 lines, commented step by step. Not a reference implementation. The production code, copied here so the link is short; the canonical file is `application/packages/shared/src/crypto.ts`. Attachments and images use the same cipher through [`crypto/blob.ts`](crypto/blob.ts), which is another 50 lines; large uploads over 50 MB use chunked format 2 sealing in [`application/packages/shared/src/chunkedBlob.ts`](application/packages/shared/src/chunkedBlob.ts). |
| [`SECURITY.md`](SECURITY.md) | What we protect against, what we do not, and what the server can see. Written for users. |
| [`THREAT_MODEL.md`](THREAT_MODEL.md) | Trust boundaries, cryptographic detail, and known limitations, including the unflattering ones. Written for auditors. **Start here if you are reviewing the project.** |

### The design in brief

**Identity and key derivation.** A 12- or 24-word BIP-39 mnemonic (128 or 256 bits of entropy) is generated on your device and turned into a 64-byte seed via the standard BIP-39 PBKDF2 path. The keys below come out of that seed via HKDF-SHA256, each under its own domain-separated info string so that no two uses share key material:

| Info string | Produces | Used for |
| :--- | :--- | :--- |
| `privacynotes-signing-v1` | Ed25519 private key | Signs sensitive requests (devices, custody, account changes); its public key is your account ID (your first phrase's, if you change it) |
| `privacynotes-encryption-v1` | 32-byte symmetric key | Note, attachment and image encryption |
| `privacynotes-local-at-rest-v1` | 32-byte symmetric key | Seals note content at rest in the device's own storage; derived at each unlock, never stored or sent except, after a phrase change, inside the key ring encrypted under the new phrase |
| `privacynotes-auth-password-v1` | 32-byte secret | The password for the anonymous account that carries your session |
| `privacynotes-fp-pepper-v1` | 32-byte pepper | Hashes the device-grouping signals described in SECURITY.md, so the server never sees the raw GPU, core count or language values |
| `privacynotes-clip-inbox-v1` | X25519 key pair | Opens what the browser extension, the command line, phone autofill and a locked desktop app seal for your apps |

**Note encryption.** XChaCha20-Poly1305 with a random 24-byte nonce per write. Title, body, tags and flags travel inside one ciphertext. The rest of the key tree, and how requests are signed, is in [THREAT_MODEL.md](THREAT_MODEL.md#cryptographic-design).

**Dependencies**, all from the [@noble](https://github.com/paulmillr/noble-hashes) and [@scure](https://github.com/paulmillr/scure-bip39) families: `@scure/bip39`, `@noble/hashes`, `@noble/ed25519`, `@noble/curves`, `@noble/ciphers`, `@noble/post-quantum`. No dependencies beyond each other, and written to be audited.

**Updates and checks.** A bot proposes updates for the npm, Cargo and GitHub Actions dependencies every week in our working repository, and the lockfiles here are what was accepted. Every change to this repository is installed from the lockfile, type-checked, run against the known-answer tests of the encryption and of the backup format, and built by the [Verify workflow](.github/workflows/verify.yml), with no secret in the environment.

---

## Verify it yourself

**Read it.** [`crypto/crypto.ts`](crypto/crypto.ts) is one file and you can finish it in a sitting.

**Run the derivation.** The same path the app uses, from the same audited packages, in a scratch directory you can delete afterwards. Copy the whole block:

```bash
mkdir -p /tmp/pn-verify && cd /tmp/pn-verify
npm install --silent @scure/bip39@^2 @noble/hashes@^2

node --input-type=module -e "
import { generateMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const utf8 = new TextEncoder();
const hex  = b => Buffer.from(b).toString('hex');

const phrase = generateMnemonic(wordlist, 128);
const seed   = mnemonicToSeedSync(phrase);
const encKey = hkdf(sha256, seed, undefined, utf8.encode('privacynotes-encryption-v1'), 32);
const sigKey = hkdf(sha256, seed, undefined, utf8.encode('privacynotes-signing-v1'), 32);

console.log('Phrase           :', phrase);
console.log('Encryption key   :', hex(encKey));
console.log('Signing key      :', hex(sigKey));
console.log('Deterministic    :', hex(hkdf(sha256, mnemonicToSeedSync(phrase), undefined, utf8.encode('privacynotes-encryption-v1'), 32)) === hex(encKey));
console.log('Domain-separated :', hex(encKey) !== hex(sigKey));
"
```

Two lines of that output are the ones that matter. `Deterministic: true` says the phrase alone reproduces the key, on any machine, forever, with nothing fetched from us. `Domain-separated: true` shows the two keys differ: HKDF gives each info string its own key, and one does not reveal the other, so publishing your account ID does not leak the key your notes are under.

**Diff it against production.** The bundle is minified, so a textual diff is not practical, but the derivation is falsifiable anyway. Open the JavaScript that `https://use.privacynotes.app` loads and search it for `privacynotes-signing-v1` and `privacynotes-encryption-v1`. They are in there right now. If they ever are not, we are lying and you can show it.

**Watch the wire.** The strongest check needs no source at all. Open your browser's network tab, type a word into a note, and read what the app sends: a ciphertext, a nonce, the note's id, a public key and timestamps. No title, no body, nothing you typed. [VERIFY.md](VERIFY.md) walks it in about a minute.

---

## The parts that are not absolute

[SECURITY.md](SECURITY.md) states each one in full, and [THREAT_MODEL.md](THREAT_MODEL.md) says how it works.

### Custodial mode, the exception to the first claim

A sign-up with Google, Apple or GitHub preselects custodial mode: your phrase is kept on our server under a key we hold, so we could decrypt your notes. A phrase sign-up never uses it, and Settings > Account > Key custody switches either way. [SECURITY.md](SECURITY.md#oauth-and-custodial-mode) has the full trade.

### The rest, one line each

- **Metadata.** The server sees your public key, ciphertext sizes, timestamps, note counts, request IPs and sync patterns.
- **OAuth.** A Google, Apple or GitHub sign-in links that provider's email to your key, custodial or not.
- **Web code.** A browser fetches the app's code again on every visit, so if your threat model includes us being coerced, prefer the signed native apps.
- **Your device.** Malware on your device reads what you read, and a lost phrase under self-custody means lost notes.

---

## Security contact

Found a flaw in the crypto, the derivation, or the client? [**Report it privately on GitHub**](https://github.com/LifetimeLabsHQ/PrivacyNotes.app/security/advisories/new) rather than opening a public issue, or email **sec@lifetimelabs.dev** if you cannot use GitHub. [SECURITY.md](SECURITY.md#reporting-a-vulnerability) has the details.

**No third-party audit has been performed yet.** One is planned, with Cure53 as the target firm, and [SECURITY.md](SECURITY.md#audit-status) will link the report.

---

<!-- credits:start -->
## Credits

PrivacyNotes is shaped by the people who report bugs and ask for features in our issues. 186 people have opened an issue, and 927 reports are now fixed or built.

<p align="center">
<a href="https://github.com/tech2-user" title="tech2-user, 122 shipped"><img src="https://github.com/tech2-user.png?size=112" width="56" height="56" alt="tech2-user"></a>
<a href="https://github.com/harishbewe" title="harishbewe, 64 shipped"><img src="https://github.com/harishbewe.png?size=112" width="56" height="56" alt="harishbewe"></a>
<a href="https://github.com/amirhafez69" title="amirhafez69, 52 shipped"><img src="https://github.com/amirhafez69.png?size=112" width="56" height="56" alt="amirhafez69"></a>
<a href="https://github.com/snogglefromp" title="snogglefromp, 45 shipped"><img src="https://github.com/snogglefromp.png?size=112" width="56" height="56" alt="snogglefromp"></a>
<a href="https://github.com/hall9989" title="hall9989, 44 shipped"><img src="https://github.com/hall9989.png?size=112" width="56" height="56" alt="hall9989"></a>
<a href="https://github.com/scamidge" title="scamidge, 35 shipped"><img src="https://github.com/scamidge.png?size=112" width="56" height="56" alt="scamidge"></a>
<a href="https://github.com/MrJarvisHere" title="MrJarvisHere, 34 shipped"><img src="https://github.com/MrJarvisHere.png?size=112" width="56" height="56" alt="MrJarvisHere"></a>
<a href="https://github.com/Real-Fruit-Snacks" title="Real-Fruit-Snacks, 30 shipped"><img src="https://github.com/Real-Fruit-Snacks.png?size=112" width="56" height="56" alt="Real-Fruit-Snacks"></a>
<a href="https://github.com/AndreFeliciano" title="AndreFeliciano, 29 shipped"><img src="https://github.com/AndreFeliciano.png?size=112" width="56" height="56" alt="AndreFeliciano"></a>
<a href="https://github.com/shriganesh" title="shriganesh, 21 shipped"><img src="https://github.com/shriganesh.png?size=112" width="56" height="56" alt="shriganesh"></a>
<a href="https://github.com/LTR26" title="LTR26, 20 shipped"><img src="https://github.com/LTR26.png?size=112" width="56" height="56" alt="LTR26"></a>
<a href="https://github.com/mburr" title="mburr, 17 shipped"><img src="https://github.com/mburr.png?size=112" width="56" height="56" alt="mburr"></a>
<a href="https://github.com/les-incompetent" title="les-incompetent, 16 shipped"><img src="https://github.com/les-incompetent.png?size=112" width="56" height="56" alt="les-incompetent"></a>
<a href="https://github.com/laulaugaby" title="laulaugaby, 16 shipped"><img src="https://github.com/laulaugaby.png?size=112" width="56" height="56" alt="laulaugaby"></a>
<a href="https://github.com/thediamondgeezer" title="thediamondgeezer, 15 shipped"><img src="https://github.com/thediamondgeezer.png?size=112" width="56" height="56" alt="thediamondgeezer"></a>
<a href="https://github.com/grub-basket" title="grub-basket, 14 shipped"><img src="https://github.com/grub-basket.png?size=112" width="56" height="56" alt="grub-basket"></a>
<a href="https://github.com/modeselektor22" title="modeselektor22, 12 shipped"><img src="https://github.com/modeselektor22.png?size=112" width="56" height="56" alt="modeselektor22"></a>
<a href="https://github.com/deftly1970" title="deftly1970, 11 shipped"><img src="https://github.com/deftly1970.png?size=112" width="56" height="56" alt="deftly1970"></a>
<a href="https://github.com/Tobias1000" title="Tobias1000, 11 shipped"><img src="https://github.com/Tobias1000.png?size=112" width="56" height="56" alt="Tobias1000"></a>
<a href="https://github.com/block6791" title="block6791, 10 shipped"><img src="https://github.com/block6791.png?size=112" width="56" height="56" alt="block6791"></a>
<a href="https://github.com/javaskript" title="javaskript, 10 shipped"><img src="https://github.com/javaskript.png?size=112" width="56" height="56" alt="javaskript"></a>
<a href="https://github.com/AstroByteOne" title="AstroByteOne, 10 shipped"><img src="https://github.com/AstroByteOne.png?size=112" width="56" height="56" alt="AstroByteOne"></a>
<a href="https://github.com/TheArtForm" title="TheArtForm, 9 shipped"><img src="https://github.com/TheArtForm.png?size=112" width="56" height="56" alt="TheArtForm"></a>
<a href="https://github.com/pdmcgeejr" title="pdmcgeejr, 8 shipped"><img src="https://github.com/pdmcgeejr.png?size=112" width="56" height="56" alt="pdmcgeejr"></a>
<a href="https://github.com/RuinTD" title="RuinTD, 8 shipped"><img src="https://github.com/RuinTD.png?size=112" width="56" height="56" alt="RuinTD"></a>
<a href="https://github.com/thecoffeebin" title="thecoffeebin, 8 shipped"><img src="https://github.com/thecoffeebin.png?size=112" width="56" height="56" alt="thecoffeebin"></a>
<a href="https://github.com/MaudMan" title="MaudMan, 8 shipped"><img src="https://github.com/MaudMan.png?size=112" width="56" height="56" alt="MaudMan"></a>
<a href="https://github.com/Alexander182182" title="Alexander182182, 7 shipped"><img src="https://github.com/Alexander182182.png?size=112" width="56" height="56" alt="Alexander182182"></a>
<a href="https://github.com/stevesbrain" title="stevesbrain, 7 shipped"><img src="https://github.com/stevesbrain.png?size=112" width="56" height="56" alt="stevesbrain"></a>
<a href="https://github.com/RobotCabbage674" title="RobotCabbage674, 6 shipped"><img src="https://github.com/RobotCabbage674.png?size=112" width="56" height="56" alt="RobotCabbage674"></a>
<a href="https://github.com/gijs-epping" title="gijs-epping, 6 shipped"><img src="https://github.com/gijs-epping.png?size=112" width="56" height="56" alt="gijs-epping"></a>
<a href="https://github.com/iplayball" title="iplayball, 6 shipped"><img src="https://github.com/iplayball.png?size=112" width="56" height="56" alt="iplayball"></a>
<a href="https://github.com/mr-ukrist" title="mr-ukrist, 6 shipped"><img src="https://github.com/mr-ukrist.png?size=112" width="56" height="56" alt="mr-ukrist"></a>
<a href="https://github.com/minamfg" title="minamfg, 5 shipped"><img src="https://github.com/minamfg.png?size=112" width="56" height="56" alt="minamfg"></a>
<a href="https://github.com/825i" title="825i, 5 shipped"><img src="https://github.com/825i.png?size=112" width="56" height="56" alt="825i"></a>
<a href="https://github.com/BackupSFG" title="BackupSFG, 4 shipped"><img src="https://github.com/BackupSFG.png?size=112" width="56" height="56" alt="BackupSFG"></a>
<a href="https://github.com/michaeldurland" title="michaeldurland, 4 shipped"><img src="https://github.com/michaeldurland.png?size=112" width="56" height="56" alt="michaeldurland"></a>
<a href="https://github.com/ajgraves" title="ajgraves, 4 shipped"><img src="https://github.com/ajgraves.png?size=112" width="56" height="56" alt="ajgraves"></a>
<a href="https://github.com/FrostyLime" title="FrostyLime, 4 shipped"><img src="https://github.com/FrostyLime.png?size=112" width="56" height="56" alt="FrostyLime"></a>
<a href="https://github.com/gitglub" title="gitglub, 4 shipped"><img src="https://github.com/gitglub.png?size=112" width="56" height="56" alt="gitglub"></a>
<a href="https://github.com/GregHabiskis" title="GregHabiskis, 4 shipped"><img src="https://github.com/GregHabiskis.png?size=112" width="56" height="56" alt="GregHabiskis"></a>
<a href="https://github.com/texinick" title="texinick, 4 shipped"><img src="https://github.com/texinick.png?size=112" width="56" height="56" alt="texinick"></a>
<a href="https://github.com/ylnztrkk" title="ylnztrkk, 4 shipped"><img src="https://github.com/ylnztrkk.png?size=112" width="56" height="56" alt="ylnztrkk"></a>
<a href="https://github.com/Xarcell" title="Xarcell, 3 shipped"><img src="https://github.com/Xarcell.png?size=112" width="56" height="56" alt="Xarcell"></a>
<a href="https://github.com/tactfuljeer" title="tactfuljeer, 3 shipped"><img src="https://github.com/tactfuljeer.png?size=112" width="56" height="56" alt="tactfuljeer"></a>
<a href="https://github.com/YasinKsmG" title="YasinKsmG, 3 shipped"><img src="https://github.com/YasinKsmG.png?size=112" width="56" height="56" alt="YasinKsmG"></a>
<a href="https://github.com/a4s8" title="a4s8, 3 shipped"><img src="https://github.com/a4s8.png?size=112" width="56" height="56" alt="a4s8"></a>
<a href="https://github.com/jntnlima" title="jntnlima, 3 shipped"><img src="https://github.com/jntnlima.png?size=112" width="56" height="56" alt="jntnlima"></a>
<a href="https://github.com/jrcacd" title="jrcacd, 3 shipped"><img src="https://github.com/jrcacd.png?size=112" width="56" height="56" alt="jrcacd"></a>
<a href="https://github.com/stepoviy-hub" title="stepoviy-hub, 3 shipped"><img src="https://github.com/stepoviy-hub.png?size=112" width="56" height="56" alt="stepoviy-hub"></a>
<a href="https://github.com/adrcotfas" title="adrcotfas, 3 shipped"><img src="https://github.com/adrcotfas.png?size=112" width="56" height="56" alt="adrcotfas"></a>
<a href="https://github.com/ameetjeeva" title="ameetjeeva, 3 shipped"><img src="https://github.com/ameetjeeva.png?size=112" width="56" height="56" alt="ameetjeeva"></a>
<a href="https://github.com/clouderadaze" title="clouderadaze, 3 shipped"><img src="https://github.com/clouderadaze.png?size=112" width="56" height="56" alt="clouderadaze"></a>
<a href="https://github.com/dreh65" title="dreh65, 3 shipped"><img src="https://github.com/dreh65.png?size=112" width="56" height="56" alt="dreh65"></a>
<a href="https://github.com/Duckto" title="Duckto, 3 shipped"><img src="https://github.com/Duckto.png?size=112" width="56" height="56" alt="Duckto"></a>
<a href="https://github.com/lprell" title="lprell, 3 shipped"><img src="https://github.com/lprell.png?size=112" width="56" height="56" alt="lprell"></a>
<a href="https://github.com/mtsgsr" title="mtsgsr, 3 shipped"><img src="https://github.com/mtsgsr.png?size=112" width="56" height="56" alt="mtsgsr"></a>
<a href="https://github.com/simonthexylem" title="simonthexylem, 3 shipped"><img src="https://github.com/simonthexylem.png?size=112" width="56" height="56" alt="simonthexylem"></a>
<a href="https://github.com/Wolkenloch1st" title="Wolkenloch1st, 3 shipped"><img src="https://github.com/Wolkenloch1st.png?size=112" width="56" height="56" alt="Wolkenloch1st"></a>
</p>

Everyone, with their counts, is in [CREDITS.md](CREDITS.md).
<!-- credits:end -->

---

## License

This repository is **AGPL-3.0**. Read it, audit it, build it, fork it. If you run a modified version as a network service, publish your changes.

The name PrivacyNotes, the wordmark and the icon are not part of that grant. A fork needs its own name.

<img src="assets/icon.png" alt="The PrivacyNotes app icon" width="64" height="64">

Writing about PrivacyNotes? The square app icon is [`assets/icon.png`](assets/icon.png), and the full brand kit, with lockups and usage rules, is at [privacynotes.app/brand](https://privacynotes.app/brand). [NOTICE.md](NOTICE.md) says what the license grant does not cover.

A note on the earlier MIT releases of the encryption files is in [`crypto/README.md`](crypto/README.md).

The app is built on other open source software. Every package, font and crate it includes, each with its license, is listed at [privacynotes.app/licenses](https://privacynotes.app/licenses).
