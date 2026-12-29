#!/usr/bin/env node
// Sync the native build version from the single source of truth (web/src/version.ts)
// into tauri.conf.json, Cargo.toml, Cargo.lock, the Android version stamp and the iOS share
// extension's Info.plist, and the language list (SUPPORTED_LOCALES in
// web/src/i18n.ts) into both Info.plist files. Runs
// automatically before every Tauri dev/build (wired into
// beforeDevCommand/beforeBuildCommand in tauri.conf.json).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Resolve everything from this script's location so the cwd never matters.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const versionTsPath = resolve(root, 'packages/web/src/version.ts');
const versionTs = readFileSync(versionTsPath, 'utf8');
const match = versionTs.match(/export const VERSION = '([^']+)'/);
if (!match) {
  console.error('sync-version: could not find VERSION in', versionTsPath);
  process.exit(1);
}
const version = match[1];

function writeIfChanged(filePath, content) {
  try {
    if (readFileSync(filePath, 'utf8') === content) return false;
  } catch {
    // Missing or unreadable target; create parent directory and write fresh.
  }
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
  return true;
}

const updated = [];

// tauri.conf.json: top-level "version": "x.y.z"
const confPath = resolve(root, 'packages/desktop/src-tauri/tauri.conf.json');
const conf = readFileSync(confPath, 'utf8');
const confNext = conf.replace(/^(\s*"version":\s*")[^"]+(")/m, `$1${version}$2`);
if (confNext !== conf) {
  writeFileSync(confPath, confNext);
  updated.push('tauri.conf.json');
}

// Cargo.toml: the version line inside the [package] section only
const cargoPath = resolve(root, 'packages/desktop/src-tauri/Cargo.toml');
const cargo = readFileSync(cargoPath, 'utf8');
const cargoNext = cargo.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`);
if (cargoNext !== cargo) {
  writeFileSync(cargoPath, cargoNext);
  updated.push('Cargo.toml');
}

// Cargo.lock: the app's own `version` line, the one under `name = "privacynotes"`.
// Left behind, cargo has to rewrite the lockfile on every build, so a release
// could never run with `--locked` and would resolve a crate the commit does not
// pin (beta #236 item 1). Nothing else in the lockfile is touched.
const lockPath = resolve(root, 'packages/desktop/src-tauri/Cargo.lock');
const lock = readFileSync(lockPath, 'utf8');
const lockNext = lock.replace(/(\[\[package\]\]\r?\nname = "privacynotes"\r?\nversion = ")[^"]+(")/, `$1${version}$2`);
if (lockNext !== lock) {
  writeFileSync(lockPath, lockNext);
  updated.push('Cargo.lock');
}

// gen/android/app/tauri.properties: the versionName/versionCode gradle actually reads.
// Tauri writes it at `android init` and does not reliably refresh it afterwards, so without
// this an AAB ships new code under the previous stamp, which Play rejects as a duplicate
// versionCode. Skipped when the Android project has never been generated on this machine.
const androidPropsPath = resolve(
  root,
  'packages/desktop/src-tauri/gen/android/app/tauri.properties',
);
if (existsSync(androidPropsPath)) {
  const [major, minor, patch] = version.split('.').map(Number);
  // The encoding gives minor and patch 3 digits each, so either one reaching 1000 would
  // silently collide with the next major. Fail the build instead: a duplicate versionCode
  // cannot be un-published once Play has seen it.
  if (![major, minor, patch].every(Number.isInteger) || minor > 999 || patch > 999) {
    console.error(`sync-version: cannot encode "${version}" as an Android versionCode`);
    process.exit(1);
  }
  const versionCode = major * 1000000 + minor * 1000 + patch;
  const props = readFileSync(androidPropsPath, 'utf8');
  const propsNext = props
    .replace(/^(tauri\.android\.versionName=).*$/m, `$1${version}`)
    .replace(/^(tauri\.android\.versionCode=).*$/m, `$1${versionCode}`);
  if (propsNext !== props) {
    writeFileSync(androidPropsPath, propsNext);
    updated.push(`tauri.properties (versionCode ${versionCode})`);
  }
}

// XcodeGen can recreate the host plist from the project on a later build.
// Keep both in sync with the extensions even when the project already exists.
const appleRoot = resolve(root, 'packages/desktop/src-tauri');
const project = resolve(appleRoot, 'gen/apple/project.yml');
if (existsSync(project)) {
  const spec = readFileSync(project, 'utf8');
  const next = spec.replace(
    /^([ \t]*(?:CFBundleShortVersionString|CFBundleVersion):[ \t]*["']?)[0-9.]+(?=["']?[ \t]*$)/gm,
    (_, prefix) => prefix + version,
  );
  if (next !== spec && writeIfChanged(project, next)) updated.push('gen/apple/project.yml');
}

for (const relative of ['ios-share/Info.plist', 'ios-autofill/Info.plist', 'ios-widgets/Info.plist', 'gen/apple/privacynotes_iOS/Info.plist']) {
  const path = resolve(appleRoot, relative);
  if (relative !== 'ios-share/Info.plist' && !existsSync(path)) continue;
  const plist = readFileSync(path, 'utf8');
  const stamped = plist.replace(
    /(<key>(?:CFBundleShortVersionString|CFBundleVersion)<\/key>\s*<string>)[^<]*(<\/string>)/g,
    (_, open, close) => open + version + close,
  );
  if (stamped !== plist && writeIfChanged(path, stamped)) updated.push(relative);
}

// CFBundleLocalizations: the languages the macOS and iOS bundles declare. iOS hands
// the webview only those of the phone's languages the bundle declares, so a missing
// entry opens the app in English on a phone set to that language. The shared
// Info.plist is the one that ships: the macOS bundle takes it as it is, and Tauri
// merges it over the generated iOS plist on every iOS build, whole arrays included.
// The generated copy is written too, so the tracked file matches what that merge
// writes back into it; a freshly re-initialized one without the key is left alone,
// because the next iOS build merges the key in. Apple knows Traditional Chinese by
// its script tag.
const i18nPath = resolve(root, 'packages/web/src/i18n.ts');
const declared = readFileSync(i18nPath, 'utf8').match(/SUPPORTED_LOCALES = \[([\s\S]*?)\] as const;/);
if (!declared) {
  console.error('sync-version: could not find SUPPORTED_LOCALES in', i18nPath);
  process.exit(1);
}
const appleLocale = (lang) => (lang === 'zh-TW' ? 'zh-Hant' : lang === 'zh-CN' ? 'zh-Hans' : lang);
const localizations = [...(declared[1] ?? '').matchAll(/'([^']+)'/g)].map((m) =>
  appleLocale(m[1]),
);
const LOCALIZATIONS = /(<key>CFBundleLocalizations<\/key>\s*<array>)[\s\S]*?\n([ \t]*)(<\/array>)/;
for (const [plistRel, required] of [
  ['Info.plist', true],
  ['gen/apple/privacynotes_iOS/Info.plist', false],
]) {
  const plistPath = resolve(root, 'packages/desktop/src-tauri', plistRel);
  const plist = existsSync(plistPath) ? readFileSync(plistPath, 'utf8') : '';
  if (!LOCALIZATIONS.test(plist)) {
    if (!required) continue;
    console.error('sync-version: no CFBundleLocalizations array in', plistPath);
    process.exit(1);
  }
  const plistNext = plist.replace(LOCALIZATIONS, (_, open, indent, close) =>
    [open, ...localizations.map((tag) => `${indent}\t<string>${tag}</string>`), `${indent}${close}`].join('\n'),
  );
  if (plistNext !== plist) {
    writeFileSync(plistPath, plistNext);
    updated.push(`${plistRel} (CFBundleLocalizations)`);
  }
}

function readJson(dirPath, name) {
  const path = resolve(dirPath, name);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

// The share extension's UI strings, from the web catalogs, so the locale checks
// that guard every other string guard these too. A locale whose catalog lacks
// the base messages gets no folder, and iOS falls back to English for any newer
// key a locale does not carry yet. Apple knows Traditional Chinese by its
// script tag, as above.
for (const lang of readdirSync(resolve(root, 'packages/web/src/locales'))) {
  const dirPath = resolve(root, 'packages/web/src/locales', lang);
  const shellPath = resolve(dirPath, 'shell.json');
  if (!existsSync(shellPath)) continue;
  const shell = JSON.parse(readFileSync(shellPath, 'utf8'));
  const texts = shell.shareInbox;
  if (!texts?.saved || !texts?.failed || !texts?.tooLarge) continue;
  const common = readJson(dirPath, 'common.json');
  const notes = readJson(dirPath, 'notes.json');
  const editor = readJson(dirPath, 'editor.json');
  const extension = readJson(dirPath, 'extension.json');
  const entries = [
    ['saved', texts.saved],
    ['failed', texts.failed],
    ['tooLarge', texts.tooLarge],
    ['shareLimit', texts.shareLimit],
    ['partial', texts.partial],
    ['save', common.actions?.save],
    ['cancel', common.actions?.cancel],
    ['note', notes.newMenu?.note],
    ['bookmark', notes.newMenu?.bookmark],
    ['clipPage', notes.newMenu?.clipPage],
    ['savePictures', shell.clipper?.savePictures],
    ['task', notes.newMenu?.task],
    ['journal', notes.newMenu?.journal],
    ['files', shell.tagsRail?.files],
    ['folder', shell.folders?.chipUnfiled],
    ['unfiled', shell.folders?.unfiled],
    ['tags', shell.tagsRail?.tags],
    ['taskList', editor.toolbar?.taskList],
    ['quickTasks', texts.quickTasks],
    ['titlePlaceholder', texts.titlePlaceholder],
    ['notePlaceholder', texts.notePlaceholder],
    ['taskPlaceholder', texts.taskPlaceholder],
    ['journalHint', texts.journalHint],
    ['addTagPlaceholder', extension.organize?.addTag],
    ['photoCount', texts.photoCount],
    ['fileCount', texts.fileCount ?? shell.noteRow?.files_other],
    ['chooseTask', texts.chooseTask],
    ['pendingTask', texts.pendingTask],
  ].filter(([, value]) => typeof value === 'string' && value.length > 0);
  const quote = (s) => JSON.stringify(s);
  const strings = entries.map(([k, v]) => `"${k}" = ${quote(v)};\n`).join('');
  const dir = resolve(root, 'packages/desktop/src-tauri/ios-share', `${appleLocale(lang)}.lproj`);
  const stringsPath = resolve(dir, 'Localizable.strings');
  if (writeIfChanged(stringsPath, strings)) updated.push(`ios-share/${lang} strings`);
}

// Native Phone Autofill strings: iOS ios-autofill/<lang>.lproj/Localizable.strings
// and Android plugins/phone-autofill/android/src/main/res/values*/strings.xml.
// Merges unique keys from locales/<lang>/autofill.json with borrowed shared keys
// from common/security/extension/notes so no English string is duplicated.
const xmlEscape = (s) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'");

const androidValuesFolder = (lang) => {
  if (lang === 'en') return 'values';
  if (lang === 'zh-TW') return 'values-b+zh+Hant';
  if (lang === 'zh') return 'values-zh-rCN';
  if (lang === 'pt-BR') return 'values-pt-rBR';
  return `values-${lang.replace('-', '-r')}`;
};

// Native iOS and Android AutoFill read only keys present in the default English
// catalog; emitting CLDR-only plural forms (_zero/_two/_few/_many) triggers
// AAPT2 "removing resource ... without required default value" build warnings.
const enAutofill = readJson(resolve(root, 'packages/web/src/locales/en'), 'autofill.json');

for (const lang of readdirSync(resolve(root, 'packages/web/src/locales'))) {
  const dirPath = resolve(root, 'packages/web/src/locales', lang);
  const autofillPath = resolve(dirPath, 'autofill.json');
  if (!existsSync(autofillPath)) continue;
  const af = JSON.parse(readFileSync(autofillPath, 'utf8'));
  const common = readJson(dirPath, 'common.json');
  const security = readJson(dirPath, 'security.json');
  const extension = readJson(dirPath, 'extension.json');
  const notes = readJson(dirPath, 'notes.json');
  const auth = readJson(dirPath, 'auth.json');
  const shell = readJson(dirPath, 'shell.json');
  const collab = readJson(dirPath, 'collab.json');

  const merged = {
    ...Object.fromEntries(Object.entries(af).filter(([k]) => Object.hasOwn(enAutofill, k))),
    ...(af.wrongPinRemaining_one || !af.wrongPinRemaining_other ? {} : { wrongPinRemaining_one: af.wrongPinRemaining_other }),
    ...(af.wrongPasscodeRemaining_one || !af.wrongPasscodeRemaining_other ? {} : { wrongPasscodeRemaining_one: af.wrongPasscodeRemaining_other }),
    ...(af.wrongPinRemaining_other || !af.wrongPinRemaining_many ? {} : { wrongPinRemaining_other: af.wrongPinRemaining_many }),
    ...(af.wrongPasscodeRemaining_other || !af.wrongPasscodeRemaining_many ? {} : { wrongPasscodeRemaining_other: af.wrongPasscodeRemaining_many }),
    spaceLabel: shell.spaces?.label ?? 'Space',
    personalSpace: shell.spaces?.personal ?? 'Personal',
    sharedSpace: shell.spaces?.sharedMode ?? 'Shared',
    title: notes.settings?.groupBrand ?? 'PrivacyNotes',
    cancel: common.actions?.cancel ?? 'Cancel',
    done: common.actions?.done ?? 'Done',
    save: common.actions?.save ?? 'Save',
    fieldName: shell.filesList?.sortName ?? 'Name',
    websiteLabel: auth.loginForm?.websiteLabel ?? 'Website',
    usernameLabel: auth.loginForm?.usernameLabel ?? 'Username',
    passwordLabel: auth.loginForm?.passwordLabel ?? 'Password',
    usePinInstead: security.protectedGate?.usePinInstead ?? 'Use PIN instead',
    usePasscodeInstead: security.protectedGate?.usePasscodeInstead ?? 'Use passcode instead',
    enterPin: security.phoneAutofill?.pinLabel ?? extension.logins?.unlockPin ?? 'PrivacyNotes PIN',
    enterPasscode: security.phoneAutofill?.passcodeLabel ?? extension.logins?.unlockPasscode ?? 'PrivacyNotes passcode',
    badgeTotp: security.modal?.tabTwoFactor ?? '2FA',
    totpCopied: extension.logins?.codeCopied ?? '2FA code copied',
    createPasskeyButton: security.passkeysTab?.passwordSave ?? 'Save passkey',
    addLogin: extension.menu?.addLogin ?? 'Add login',
    regenerate: auth.loginForm?.regenerate ?? 'Regenerate',
    showPassword: auth.loginForm?.showPassword ?? 'Show password',
    hidePassword: auth.loginForm?.hidePassword ?? 'Hide password',
    generatePassword: auth.loginForm?.generatePassword ?? 'Generate password',
    lengthLabel: auth.loginForm?.lengthLabel ?? 'Length',
    digitsLabel: auth.loginForm?.digitsLabel ?? 'Digits',
    symbolsLabel: auth.loginForm?.symbolsLabel ?? 'Symbols',
    passwordPlaceholder: auth.loginForm?.passwordPlaceholder ?? 'Enter password',
    updateTitle: extension.notify?.updateTitle ?? 'Update saved password?',
    updateButton: extension.notify?.updateButton ?? 'Update password',
    active_one:
      security.phoneAutofill?.activeStatus_one ??
      security.phoneAutofill?.activeStatus_other ??
      'Active - {{count}} login ready offline',
    active_other:
      security.phoneAutofill?.activeStatus_other ??
      security.phoneAutofill?.activeStatus_many ??
      'Active - {{count}} logins ready offline',
    edit: common.actions?.edit ?? 'Edit',
    back: common.actions?.back ?? 'Back',
    remove: common.actions?.remove ?? 'Remove',
    add: common.actions?.add ?? 'Add',
    copyField: common.actions?.copy ?? 'Copy',
    copied: auth.createPhrase?.copied ?? 'Copied',
    filterAll: notes.vaultFilter?.all ?? 'All',
    filterLogins: notes.vaultFilter?.logins ?? 'Logins',
    filterCards: notes.vaultFilter?.cards ?? 'Cards',
    filterIdentities: notes.vaultFilter?.identities ?? 'Identities',
    generatorTitle: notes.vaultNew?.generator ?? 'Generator',
    modePassword: auth.loginForm?.passwordLabel ?? 'Password',
    modePassphrase: common.sshKeyForm?.passphrase ?? 'Passphrase',
    fillLogin: extension.menu?.fillLogin ?? 'Fill login',
    customFieldsLabel: auth.loginForm?.customFieldsLabel ?? 'Custom fields',
    addCustomField: shell.contacts?.addField ?? 'Add field',
    fieldLabelPlaceholder: shell.vaultItem?.fieldLabel ?? 'Label',
    fieldValuePlaceholder: auth.loginForm?.fieldValuePlaceholder ?? 'Value',
    fieldTypeText: auth.loginForm?.fieldTypeText ?? 'Text',
    fieldTypeHidden: auth.loginForm?.fieldTypeHidden ?? 'Hidden',
    fieldTypeQuestion: auth.loginForm?.fieldTypeQuestion ?? 'Security question',
    notesLabel: common.cardForm?.notes ?? 'Notes',
    cardNumberLabel: common.cardForm?.cardNumber ?? 'Card number',
    cardExpiryLabel: common.cardForm?.expiry ?? 'Expiry',
    cardCvvLabel: collab.fields?.securityCode ?? 'Security code',
    identityEmailLabel: shell.contacts?.groupEmail ?? 'Email',
    identityPhoneLabel: shell.contacts?.groupPhone ?? 'Phone',
    identityAddressLabel: shell.contacts?.groupAddress ?? 'Address',
    identityCompanyLabel: shell.contacts?.company ?? 'Company',
    identityPassportLabel: common.customForm?.presets?.passport ?? 'Passport',
    editLoginTitle: extension.logins?.editTitle ?? 'Edit login',
    modeUsername: auth.loginForm?.modeUsername ?? 'Username',
    modeAlias: auth.loginForm?.modeAlias ?? 'Alias',
    wordsLabel: auth.loginForm?.wordsLabel ?? 'Words',
    separatorLabel: auth.loginForm?.separatorLabel ?? 'Separator',
    separatorSpace: auth.loginForm?.separatorSpace ?? 'Space',
    capitalizeLabel: auth.loginForm?.capitalizeLabel ?? 'Capitalize',
    capitalizeOne: auth.loginForm?.capitalizeOne ?? 'One word',
    capitalizeAll: auth.loginForm?.capitalizeAll ?? 'All words',
    capitalizeUpper: auth.loginForm?.capitalizeUpper ?? 'All uppercase',
    capitalizeRandom: auth.loginForm?.capitalizeRandom ?? 'Random',
    capitalizeWords: auth.loginForm?.capitalizeWords ?? 'Capitalize words',
    addNumber: auth.loginForm?.addNumber ?? 'Add a number',
    addSymbol: auth.loginForm?.addSymbol ?? 'Add a symbol',
    pinPreset: auth.loginForm?.pinPreset ?? 'PIN (0-9)',
    avoidAmbiguousLabel: auth.loginForm?.avoidAmbiguousLabel ?? 'Avoid ambiguous',
    aliasPlus: auth.loginForm?.aliasPlus ?? '+ Plus address',
    aliasCatchAll: auth.loginForm?.aliasCatchAll ?? 'Catch-all domain',
    aliasEmailLabel: auth.loginForm?.aliasEmailLabel ?? 'Your email',
    aliasEmailPlaceholder: auth.loginForm?.aliasEmailPlaceholder ?? 'you@gmail.com',
    aliasDomainLabel: auth.loginForm?.aliasDomainLabel ?? 'Your domain',
    aliasDomainPlaceholder: auth.loginForm?.aliasDomainPlaceholder ?? 'mydomain.com',
    aliasUseSite: auth.loginForm?.aliasUseSite ?? 'Use website name ({{site}})',
    aliasRandom: auth.loginForm?.aliasRandom ?? 'Add random tag',
    passphraseProTitle: auth.loginForm?.passphraseProTitle ?? 'Passphrases are Pro',
    passphraseProBody: auth.loginForm?.passphraseProBody ?? 'A few random words you can say out loud and type on a phone.',
    strengthWeak: auth.loginForm?.strengthWeak ?? 'Weak',
    strengthFair: auth.loginForm?.strengthFair ?? 'Fair',
    strengthStrong: auth.loginForm?.strengthStrong ?? 'Strong',
    strengthVeryStrong: auth.loginForm?.strengthVeryStrong ?? 'Very strong',
    strengthBits_one:
      auth.loginForm?.strengthBits_one ??
      auth.loginForm?.strengthBits_other ??
      '{{count}} bit',
    strengthBits_other:
      auth.loginForm?.strengthBits_other ??
      auth.loginForm?.strengthBits_many ??
      '{{count}} bits',
    signInLabel: auth.loginForm?.signInLabel ?? 'Signed in with',
    itemDetails: shell.noteOptionsMenu?.details ?? 'Details',
    unlock: security.lockScreen?.unlock ?? 'Unlock',
    capitalizeOff: security.twoFactor?.offBadge ?? 'Off',
    separatorNone: shell.alerts?.none ?? 'None',
    identityJobTitleLabel: shell.contacts?.jobTitle ?? 'Job title',
  };

  // Native builds between translation batches still need every AutoFill string.
  for (const [key, value] of Object.entries(enAutofill)) merged[key] ??= value;
  const entries = Object.entries(merged).filter(([, v]) => typeof v === 'string' && v.length > 0);
  const iosStrings = entries.map(([k, v]) => `"${k}" = ${JSON.stringify(v)};\n`).join('');
  const iosDir = resolve(
    root,
    'packages/desktop/src-tauri/ios-autofill',
    `${appleLocale(lang)}.lproj`,
  );
  const iosStringsPath = resolve(iosDir, 'Localizable.strings');
  if (writeIfChanged(iosStringsPath, iosStrings)) updated.push(`ios-autofill/${lang} strings`);

  const androidKey = (k) => 'pn_af_' + k.replace(/([A-Z])/g, '_$1').toLowerCase();
  const androidXml =
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
    entries.map(([k, v]) => `    <string name="${androidKey(k)}">${xmlEscape(v)}</string>\n`).join('') +
    '</resources>\n';
  const androidResDir = resolve(
    root,
    'packages/desktop/src-tauri/plugins/phone-autofill/android/src/main/res',
    androidValuesFolder(lang),
  );
  const androidXmlPath = resolve(androidResDir, 'strings.xml');
  if (writeIfChanged(androidXmlPath, androidXml)) updated.push(`android-autofill/${lang} strings`);
}

const xmlTextEscape = (s) => xmlEscape(s).replace(/\n/g, '\\n');

// Keep Android layout IDs stable across translation passes.
for (const lang of readdirSync(resolve(root, 'packages/web/src/locales'))) {
  const dirPath = resolve(root, 'packages/web/src/locales', lang);
  const path = resolve(dirPath, 'shell.json');
  if (!existsSync(path)) continue;
  const shell = JSON.parse(readFileSync(path, 'utf8'));
  if (!shell.mobileWidgets) continue;
  const common = readJson(dirPath, 'common.json');
  const notes = readJson(dirPath, 'notes.json');
  const landing = readJson(dirPath, 'landing.json');
  const stats = readJson(dirPath, 'stats.json');
  const trackers = readJson(dirPath, 'trackers.json');
  const w = {
    actionNote: notes.newMenu?.note,
    actionTask: notes.newMenu?.task,
    actionJournal: notes.newMenu?.journal,
    actionBlindDrop: shell.mobileWidgets.blindDropTitle,
    encryptedTag: landing.heroCard?.encrypted,
    blindDropTitlePlaceholder: shell.shareInbox?.titlePlaceholder,
    blindDropSave: common.actions?.save,
    blindDropCancel: common.actions?.cancel,
    blindDropFailed: shell.shareInbox?.failed,
    streakDay: shell.repeat?.units?.day_one ?? shell.alerts?.units?.days,
    streakDays: shell.repeat?.units?.day_other ?? shell.alerts?.units?.days,
    streakLabel: stats.overview?.checkInStreak,
    tasksEmpty: shell.taskReminder?.noTasksToday,
    mood5: trackers.sleep?.quality?.okay,
    mood7: trackers.sleep?.quality?.good,
    ...shell.mobileWidgets,
  };
  const strings = Object.entries(w)
    .filter(([, value]) => typeof value === 'string' && value.length)
    .map(([key, value]) => `"${key}" = ${JSON.stringify(value)};\n`).join('');
  const ios = resolve(appleRoot, 'ios-widgets', `${appleLocale(lang)}.lproj/Localizable.strings`);
  if (writeIfChanged(ios, strings)) updated.push(`ios-widgets/${lang} strings`);

  const labels = {
    capture_bar: w.captureBarName, quick_pad: w.quickPadName, search: w.searchPlaceholder,
    note: w.actionNote, task: w.actionTask, journal: w.actionJournal, voice: w.actionVoice,
    streak_mood: w.streakMoodName,
    streak_one: w.streakDay && `%1$d ${w.streakDay}`,
    streak: w.streakDays && `%1$d ${w.streakDays}`,
    tasks: w.tasksName, no_tasks: w.tasksEmpty, pinned_note: w.pinnedNoteName,
    choose_note: w.pinnedNoteEmptyWidget, sign_in: w.stateSignIn, enable: w.stateEnable,
    locked: w.stateLocked, blind_drop: w.blindDropTitle, title: w.blindDropTitlePlaceholder,
    text: w.blindDropPlaceholder, drop: w.blindDropSave, cancel: w.blindDropCancel,
    drop_sign_in: w.blindDropSignIn, full: w.blindDropQueueFull, title_limit: w.blindDropTooLong,
    text_limit: w.blindDropTooLong, failed: w.blindDropFailed,
  };
  const xml = '<resources>\n' + Object.entries(labels)
    .filter(([, value]) => typeof value === 'string' && value.length)
    .map(([key, value]) => `    <string name="widget_${key}">${xmlTextEscape(value)}</string>\n`).join('') +
    '</resources>\n';
  const android = resolve(appleRoot, 'plugins/mobile-widgets/android/src/main/res', androidValuesFolder(lang), 'strings.xml');
  if (writeIfChanged(android, xml)) updated.push(`android-widgets/${lang} strings`);
}

// Android Health Connect rationale activity strings (`src/enabled/res/values*/strings.xml`),
// generated from `trackers.json` + borrowed `landing.json` / `common.json` keys so
// `/translate` reaches the Play-required rationale screen automatically.
for (const lang of readdirSync(resolve(root, 'packages/web/src/locales'))) {
  const dirPath = resolve(root, 'packages/web/src/locales', lang);
  const trackersPath = resolve(dirPath, 'trackers.json');
  if (!existsSync(trackersPath)) continue;
  const trackers = JSON.parse(readFileSync(trackersPath, 'utf8'));
  const hs = trackers.healthSync;
  if (!hs?.rationaleTitle || !hs?.rationaleBody) continue;
  const common = readJson(dirPath, 'common.json');
  const landing = readJson(dirPath, 'landing.json');
  const hsStrings = [
    ['pn_hs_rationale_title', hs.rationaleTitle],
    ['pn_hs_rationale_body', hs.rationaleBody],
    ['pn_hs_rationale_policy', landing.about?.privacyPolicy ?? 'Privacy Policy'],
    ['pn_hs_rationale_close', common.actions?.close ?? 'Close'],
  ];
  const hsXml =
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n' +
    hsStrings.map(([k, v]) => `    <string name="${k}">${xmlTextEscape(v)}</string>\n`).join('') +
    '</resources>\n';
  const hsResDir = resolve(
    root,
    'packages/desktop/src-tauri/plugins/health-sync/android/src/enabled/res',
    androidValuesFolder(lang),
  );
  const hsXmlPath = resolve(hsResDir, 'strings.xml');
  if (writeIfChanged(hsXmlPath, hsXml)) updated.push(`android-health-sync/${lang} strings`);
}

console.log(
  `sync-version: ${version}` +
    (updated.length ? ` -> updated ${updated.join(', ')}` : ' (already in sync)'),
);
