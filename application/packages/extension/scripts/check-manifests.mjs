#!/usr/bin/env node
// Fail-closed verifier for shipped browser extension manifests across Chrome,
// Firefox, and Edge. Ensures unreviewed permissions, hosts, static content
// scripts, web-accessible resources, CSP weakenings, or externally_connectable
// rules never reach a store build.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(HERE, '..');

const BASE_PERMISSIONS = [
  'activeTab',
  'alarms',
  'clipboardRead',
  'clipboardWrite',
  'contextMenus',
  'idle',
  'scripting',
  'storage',
  'tabGroups',
];

const CHROMIUM_PERMISSIONS = [...BASE_PERMISSIONS, 'offscreen', 'unlimitedStorage'];
const REVIEWED_HOST_PERMISSIONS = ['*://*/*'];
const REVIEWED_WAR_MATCHES = ['http://*/*', 'https://*/*'];
const REVIEWED_SANDBOX_PAGES = ['inline-button.html', 'inline-list.html', 'inline-notify.html', 'inline-palette.html'];
const REVIEWED_SANDBOX_WAR_RESOURCES = [
  'inline-button.html',
  'inline-button.js',
  'inline-list.html',
  'inline-list.js',
  'inline-notify.html',
  'inline-notify.js',
  'inline-palette.html',
  'inline-palette.js',
];
const REVIEWED_SANDBOX_CSP =
  "sandbox allow-scripts; script-src 'self'; img-src 'self' https://privacynotes.app data:; style-src 'self' 'unsafe-inline'";

const CHROMIUM_POLICY = {
  dir: 'chrome-mv3',
  manifestVersion: 3,
  permissions: CHROMIUM_PERMISSIONS,
  optionalPermissions: [],
  hostPermissions: REVIEWED_HOST_PERMISSIONS,
  optionalHostPermissions: [],
  contentScripts: [],
  webAccessibleResources: [
    { resources: ['inline-shell.html'], matches: REVIEWED_WAR_MATCHES, use_dynamic_url: true },
    { resources: REVIEWED_SANDBOX_WAR_RESOURCES, matches: REVIEWED_WAR_MATCHES },
  ],
  sandboxPages: REVIEWED_SANDBOX_PAGES,
  csp: { sandbox: REVIEWED_SANDBOX_CSP },
  background: { service_worker: 'background.js' },
  gecko: null,
};

export const TARGET_POLICIES = {
  chrome: { ...CHROMIUM_POLICY, dir: 'chrome-mv3' },
  edge: { ...CHROMIUM_POLICY, dir: 'edge-mv3' },
  firefox: {
    dir: 'firefox-mv3',
    manifestVersion: 3,
    permissions: BASE_PERMISSIONS,
    optionalPermissions: [],
    hostPermissions: REVIEWED_HOST_PERMISSIONS,
    optionalHostPermissions: [],
    contentScripts: [],
    webAccessibleResources: [
      { resources: ['inline-shell.html'], matches: REVIEWED_WAR_MATCHES },
      { resources: REVIEWED_SANDBOX_WAR_RESOURCES, matches: REVIEWED_WAR_MATCHES },
    ],
    sandboxPages: null,
    csp: null,
    background: { scripts: ['background.js'] },
    gecko: {
      id: 'extension@privacynotes.app',
      requiredDataCollection: ['authenticationInfo', 'websiteContent'],
    },
  },
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function checkStringSet(errors, label, actual, expected, { allowAbsent = false } = {}) {
  if (actual === undefined) {
    if (allowAbsent && expected.length === 0) return;
    if (expected.length > 0) errors.push(`${label}: missing (expected ${JSON.stringify(expected)})`);
    return;
  }
  if (!Array.isArray(actual) || actual.some((item) => typeof item !== 'string')) {
    errors.push(`${label}: must be an array of strings`);
    return;
  }
  const seen = new Set();
  for (const item of actual) {
    if (seen.has(item)) errors.push(`${label}: duplicate entry ${JSON.stringify(item)}`);
    seen.add(item);
  }
  const want = new Set(expected);
  for (const item of [...seen].sort()) {
    if (!want.has(item)) errors.push(`${label}: unreviewed entry ${JSON.stringify(item)}`);
  }
  for (const item of [...want].sort()) {
    if (!seen.has(item)) errors.push(`${label}: missing reviewed entry ${JSON.stringify(item)}`);
  }
}

function parseCspDirectives(policy) {
  const directives = new Map();
  for (const raw of policy.split(';')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const name = parts[0].toLowerCase();
    const values = parts.slice(1);
    if (!directives.has(name)) directives.set(name, values);
  }
  return directives;
}

function checkCspPolicyString(errors, label, policy) {
  if (typeof policy !== 'string' || !policy.trim()) {
    errors.push(`${label}: must be a non-empty string`);
    return;
  }
  const directives = parseCspDirectives(policy);
  for (const [dir, tokens] of directives) {
    for (const rawTok of tokens) {
      const tok = rawTok.toLowerCase();
      if (tok === "'unsafe-eval'" || tok === "'wasm-unsafe-eval'") {
        errors.push(`${label}: forbids ${rawTok} in ${dir}`);
      }
      if (tok === "'unsafe-inline'" && (dir === 'script-src' || dir === 'script-src-elem' || dir === 'default-src')) {
        errors.push(`${label}: forbids ${rawTok} in ${dir}`);
      }
      if ((dir === 'script-src' || dir === 'script-src-elem' || dir === 'object-src') && tok !== "'self'" && tok !== "'none'") {
        errors.push(`${label}: forbids non-self source ${rawTok} in ${dir}`);
      }
      if (dir === 'default-src' && (/^(?:https?:|data:|blob:|filesystem:|\*)/i.test(rawTok) || rawTok.includes('://'))) {
        errors.push(`${label}: forbids remote or wildcard source ${rawTok} in ${dir}`);
      }
    }
  }
}

function checkContentSecurityPolicy(errors, actual, expected) {
  if (actual === undefined) {
    if (expected !== null) {
      errors.push(`content_security_policy: missing (expected ${JSON.stringify(expected)})`);
    }
    return;
  }
  if (typeof actual === 'string') {
    checkCspPolicyString(errors, 'content_security_policy', actual);
    errors.push('content_security_policy: MV3 policy must be an object, not a string');
    return;
  }
  if (!isPlainObject(actual)) {
    errors.push('content_security_policy: must be an object');
    return;
  }
  for (const [key, val] of Object.entries(actual)) {
    checkCspPolicyString(errors, `content_security_policy.${key}`, val);
  }
  if (expected === null) {
    errors.push(`content_security_policy: must be absent for this target (found keys: ${Object.keys(actual).sort().join(', ')})`);
    return;
  }
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  for (const key of actualKeys) {
    if (!Object.hasOwn(expected, key)) {
      errors.push(`content_security_policy: unreviewed key ${JSON.stringify(key)}`);
    } else if (actual[key] !== expected[key]) {
      errors.push(`content_security_policy.${key}: mismatch (got ${JSON.stringify(actual[key])})`);
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(actual, key)) {
      errors.push(`content_security_policy: missing reviewed key ${JSON.stringify(key)}`);
    }
  }
}

function normalizeWarEntry(entry) {
  const resources = Array.isArray(entry.resources) ? [...entry.resources].sort() : [];
  const matches = Array.isArray(entry.matches) ? [...entry.matches].sort() : [];
  const out = { resources, matches };
  if (entry.use_dynamic_url !== undefined) out.use_dynamic_url = entry.use_dynamic_url;
  return JSON.stringify(out);
}

function checkWebAccessibleResources(errors, actual, expected) {
  if (!Array.isArray(actual)) {
    errors.push('web_accessible_resources: must be an array');
    return;
  }
  const allowedKeys = new Set(['resources', 'matches', 'use_dynamic_url']);
  const actualNorm = [];
  for (let i = 0; i < actual.length; i++) {
    const entry = actual[i];
    const prefix = `web_accessible_resources[${i}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${prefix}: must be an object`);
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (!allowedKeys.has(key)) errors.push(`${prefix}: unreviewed key ${JSON.stringify(key)}`);
    }
    if (!Array.isArray(entry.resources) || entry.resources.some((r) => typeof r !== 'string')) {
      errors.push(`${prefix}.resources: must be an array of strings`);
    } else {
      for (const res of entry.resources) {
        if (res.includes('*')) errors.push(`${prefix}.resources: wildcard resource ${JSON.stringify(res)} is forbidden`);
      }
    }
    if (!Array.isArray(entry.matches) || entry.matches.some((m) => typeof m !== 'string')) {
      errors.push(`${prefix}.matches: must be an array of strings`);
    } else {
      for (const match of entry.matches) {
        if (match === '<all_urls>' || !/^https?:\/\//.test(match)) {
          errors.push(`${prefix}.matches: unreviewed match scope ${JSON.stringify(match)}`);
        }
      }
    }
    actualNorm.push(normalizeWarEntry(entry));
  }
  const expectedNorm = expected.map(normalizeWarEntry);
  const actualSet = new Set(actualNorm);
  const expectedSet = new Set(expectedNorm);
  if (actualNorm.length !== actualSet.size) {
    errors.push('web_accessible_resources: duplicate entries');
  }
  for (const item of actualSet) {
    if (!expectedSet.has(item)) errors.push(`web_accessible_resources: unreviewed entry ${item}`);
  }
  for (const item of expectedSet) {
    if (!actualSet.has(item)) errors.push(`web_accessible_resources: missing reviewed entry ${item}`);
  }
}

function checkContentScripts(errors, actual, expected) {
  if (actual === undefined) {
    if (expected.length > 0) errors.push('content_scripts: missing reviewed entries');
    return;
  }
  if (!Array.isArray(actual)) {
    errors.push('content_scripts: must be an array');
    return;
  }
  if (expected.length === 0) {
    if (actual.length > 0) {
      for (let i = 0; i < actual.length; i++) {
        const s = actual[i];
        const summary = isPlainObject(s)
          ? `matches=${JSON.stringify(s.matches)} all_frames=${JSON.stringify(s.all_frames)} run_at=${JSON.stringify(s.run_at)} world=${JSON.stringify(s.world)}`
          : String(s);
        errors.push(`content_scripts[${i}]: unreviewed static content script (${summary})`);
      }
    }
    return;
  }
  if (actual.length !== expected.length) {
    errors.push(`content_scripts: expected ${expected.length} entries, got ${actual.length}`);
  }
}

function checkBackground(errors, actual, expected) {
  if (!isPlainObject(actual)) {
    errors.push('background: must be an object');
    return;
  }
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    errors.push(`background: unexpected keys ${JSON.stringify(actualKeys)} (expected ${JSON.stringify(expectedKeys)})`);
    return;
  }
  for (const key of expectedKeys) {
    if (JSON.stringify(actual[key]) !== JSON.stringify(expected[key])) {
      errors.push(`background.${key}: expected ${JSON.stringify(expected[key])}, got ${JSON.stringify(actual[key])}`);
    }
  }
}

function checkSandbox(errors, actual, expectedPages) {
  if (expectedPages === null) {
    if (actual !== undefined) errors.push('sandbox: must be absent for this target');
    return;
  }
  if (!isPlainObject(actual)) {
    errors.push('sandbox: must be an object');
    return;
  }
  const extraKeys = Object.keys(actual).filter((k) => k !== 'pages');
  if (extraKeys.length > 0) errors.push(`sandbox: unreviewed keys ${JSON.stringify(extraKeys.sort())}`);
  checkStringSet(errors, 'sandbox.pages', actual.pages, expectedPages);
}

function checkGecko(errors, actual, expected) {
  if (expected === null) {
    if (actual !== undefined) errors.push('browser_specific_settings: must be absent for this target');
    return;
  }
  const gecko = isPlainObject(actual) ? actual.gecko : null;
  if (!isPlainObject(gecko)) {
    errors.push('browser_specific_settings.gecko: must be an object');
    return;
  }
  if (gecko.id !== expected.id) {
    errors.push(`browser_specific_settings.gecko.id: expected ${JSON.stringify(expected.id)}, got ${JSON.stringify(gecko.id)}`);
  }
  const dcp = gecko.data_collection_permissions;
  if (!isPlainObject(dcp)) {
    errors.push('browser_specific_settings.gecko.data_collection_permissions: must be an object');
  } else {
    checkStringSet(errors, 'browser_specific_settings.gecko.data_collection_permissions.required', dcp.required, expected.requiredDataCollection);
  }
}

/**
 * Verify one parsed extension manifest against the reviewed target policy.
 * Fails closed on unknown targets or any unreviewed capability widening.
 */
export function checkManifest(target, manifest) {
  const errors = [];
  if (!Object.hasOwn(TARGET_POLICIES, target)) {
    return { ok: false, errors: [`unknown target: ${String(target)}`] };
  }
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: ['manifest must be a JSON object'] };
  }
  const policy = TARGET_POLICIES[target];
  if (manifest.manifest_version !== policy.manifestVersion) {
    errors.push(`manifest_version: expected ${policy.manifestVersion}, got ${JSON.stringify(manifest.manifest_version)}`);
  }
  checkStringSet(errors, 'permissions', manifest.permissions, policy.permissions);
  checkStringSet(errors, 'optional_permissions', manifest.optional_permissions, policy.optionalPermissions, { allowAbsent: true });
  checkStringSet(errors, 'host_permissions', manifest.host_permissions, policy.hostPermissions);
  checkStringSet(errors, 'optional_host_permissions', manifest.optional_host_permissions, policy.optionalHostPermissions, { allowAbsent: true });
  checkContentScripts(errors, manifest.content_scripts, policy.contentScripts);
  checkWebAccessibleResources(errors, manifest.web_accessible_resources, policy.webAccessibleResources);
  checkSandbox(errors, manifest.sandbox, policy.sandboxPages);
  checkContentSecurityPolicy(errors, manifest.content_security_policy, policy.csp);
  if (manifest.externally_connectable !== undefined) {
    errors.push(`externally_connectable: unreviewed external connectivity (${JSON.stringify(manifest.externally_connectable)})`);
  }
  checkBackground(errors, manifest.background, policy.background);
  checkGecko(errors, manifest.browser_specific_settings, policy.gecko);
  if (!isPlainObject(manifest.omnibox) || manifest.omnibox.keyword !== 'pn') {
    errors.push(`omnibox.keyword: expected "pn", got ${JSON.stringify(manifest.omnibox?.keyword)}`);
  }
  return { ok: errors.length === 0, errors };
}

function main(argv) {
  let outDir = process.env.PN_EXT_OUT_DIR || '.output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out-dir' && argv[i + 1]) {
      outDir = argv[i + 1];
      i++;
    }
  }
  const baseDir = resolve(PKG, outDir);
  const targets = Object.keys(TARGET_POLICIES);
  let failed = false;
  for (const target of targets) {
    const manifestPath = join(baseDir, TARGET_POLICIES[target].dir, 'manifest.json');
    if (!existsSync(manifestPath)) {
      console.error(`FAIL  ${target}: missing built manifest at ${manifestPath}`);
      failed = true;
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      console.error(`FAIL  ${target}: invalid JSON in ${manifestPath}: ${err.message}`);
      failed = true;
      continue;
    }
    const result = checkManifest(target, manifest);
    if (!result.ok) {
      failed = true;
      console.error(`FAIL  ${target} (${manifestPath}):`);
      for (const err of result.errors) console.error(`  - ${err}`);
    }
  }
  if (failed) return 1;
  console.log(`check:manifests: ${targets.join(', ')} OK`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
