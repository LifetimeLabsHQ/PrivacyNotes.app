#!/usr/bin/env node
// Deterministic CycloneDX 1.5 SBOM generator for PrivacyNotes.
//
// Reads only tracked repository inputs (zero network calls, no node_modules
// required):
//   - packages/web/src/version.ts           product version
//   - pnpm-lock.yaml                        shipped JS/TS runtime dependencies
//   - packages/desktop/src-tauri/Cargo.lock desktop/mobile Rust crates
//
// Usage:
//   node tools/gen-sbom.mjs                 print CycloneDX 1.5 JSON to stdout
//   node tools/gen-sbom.mjs --out <path>    write CycloneDX 1.5 JSON to <path>
//   node tools/gen-sbom.mjs --check         validate invariants and determinism

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Zero-dependency, fail-closed YAML parser for pnpm-lock.yaml (multi-document
 * mappings, block/flow collections, quoted keys/scalars, inline comments).
 * Kept dependency-free so CI pre-install gates and release publish jobs run
 * without node_modules.
 */
function stripInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") {
        if (line[i + 1] === "'") i++;
        else quote = null;
      }
    } else if (quote === '"') {
      if (ch === '\\') i++;
      else if (ch === '"') quote = null;
    } else {
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  if (quote) throw new Error(`Unterminated ${quote} string`);
  return line.trimEnd();
}

function decodeDoubleQuoted(inner) {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= inner.length) throw new Error('Trailing backslash in double-quoted string');
    const next = inner[++i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === '\\' || next === '"' || next === '/') out += next;
    else if (next === 'u') {
      const hex = inner.slice(i + 1, i + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('Invalid \\u escape');
      out += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else {
      out += next;
    }
  }
  return out;
}

function parseFlow(text, start = 0) {
  const len = text.length;
  let i = start;
  const skipWs = () => {
    while (i < len && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };
  const parseString = () => {
    const q = text[i++];
    const from = i;
    if (q === "'") {
      let out = '';
      while (i < len) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") {
            out += "'";
            i += 2;
            continue;
          }
          i++;
          return out;
        }
        out += text[i++];
      }
      throw new Error('Unterminated single-quoted string in flow collection');
    }
    while (i < len) {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === '"') {
        const raw = text.slice(from, i);
        i++;
        return decodeDoubleQuoted(raw);
      }
      i++;
    }
    throw new Error('Unterminated double-quoted string in flow collection');
  };
  const parsePlain = (stopChars) => {
    const from = i;
    while (i < len) {
      const ch = text[i];
      if (stopChars.includes(ch)) break;
      if (ch === ':' && (i + 1 >= len || text[i + 1] === ' ' || text[i + 1] === '\t' || stopChars.includes(text[i + 1]))) {
        if (stopChars.includes(':')) break;
      }
      i++;
    }
    return parsePlainScalar(text.slice(from, i).trim());
  };
  const parseValue = (stopChars) => {
    skipWs();
    if (i >= len) return null;
    const ch = text[i];
    if (ch === '{') {
      i++;
      const obj = Object.create(null);
      skipWs();
      if (i < len && text[i] === '}') {
        i++;
        return obj;
      }
      while (i < len) {
        skipWs();
        if (text[i] === '}') {
          i++;
          return obj;
        }
        const key = text[i] === "'" || text[i] === '"' ? parseString() : String(parsePlain(':,}'));
        skipWs();
        if (text[i] !== ':') throw new Error(`Expected ':' after key "${key}" in flow mapping`);
        i++;
        skipWs();
        const val = text[i] === ',' || text[i] === '}' ? null : parseValue(',}');
        if (Object.hasOwn(obj, key)) throw new Error(`Duplicate key "${key}" in flow mapping`);
        obj[key] = val;
        skipWs();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return obj;
        }
        throw new Error(`Expected ',' or '}' in flow mapping near "${text.slice(i, i + 20)}"`);
      }
      throw new Error('Unclosed flow mapping "{"');
    }
    if (ch === '[') {
      i++;
      const arr = [];
      skipWs();
      if (i < len && text[i] === ']') {
        i++;
        return arr;
      }
      while (i < len) {
        skipWs();
        if (text[i] === ']') {
          i++;
          return arr;
        }
        arr.push(parseValue(',]'));
        skipWs();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        throw new Error(`Expected ',' or ']' in flow sequence near "${text.slice(i, i + 20)}"`);
      }
      throw new Error('Unclosed flow sequence "["');
    }
    if (ch === "'" || ch === '"') return parseString();
    return parsePlain(stopChars);
  };
  const value = parseValue('');
  skipWs();
  if (i < len) throw new Error(`Unexpected trailing tokens in flow value: "${text.slice(i)}"`);
  return value;
}

function parsePlainScalar(raw) {
  if (raw === '' || raw === 'null' || raw === '~') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(raw)) return Number(raw);
  return raw;
}

function parseScalarOrFlow(raw) {
  const s = raw.trim();
  if (s === '') return null;
  if (s.startsWith('{') || s.startsWith('[')) return parseFlow(s);
  if (s.startsWith("'") || s.startsWith('"')) {
    const val = parseFlow(s);
    return val;
  }
  return parsePlainScalar(s);
}

function splitMappingEntry(trimmed) {
  if (trimmed.startsWith("'") || trimmed.startsWith('"')) {
    const q = trimmed[0];
    let i = 1;
    let key = '';
    while (i < trimmed.length) {
      if (q === "'") {
        if (trimmed[i] === "'") {
          if (trimmed[i + 1] === "'") {
            key += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        key += trimmed[i++];
      } else {
        if (trimmed[i] === '\\') {
          i += 2;
          continue;
        }
        if (trimmed[i] === '"') {
          key = decodeDoubleQuoted(trimmed.slice(1, i));
          i++;
          break;
        }
        i++;
      }
    }
    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) i++;
    if (trimmed[i] !== ':') return null;
    if (i + 1 < trimmed.length && trimmed[i + 1] !== ' ' && trimmed[i + 1] !== '\t') return null;
    return { key, rest: trimmed.slice(i + 1).trim() };
  }
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === ':' && (i + 1 === trimmed.length || trimmed[i + 1] === ' ' || trimmed[i + 1] === '\t')) {
      return { key: trimmed.slice(0, i).trim(), rest: trimmed.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseYamlDocument(rawLines) {
  const entries = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const cleaned = stripInlineComment(rawLines[idx]);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    if (cleaned.slice(0, indent).includes('\t')) {
      throw new Error(`Tab indentation is not allowed (line ${idx + 1})`);
    }
    entries.push({ indent, text: cleaned.slice(indent), lineNo: idx + 1 });
  }
  if (entries.length === 0) return null;

  let pos = 0;
  const parseBlock = (minIndent) => {
    const first = entries[pos];
    if (!first || first.indent < minIndent) return null;
    const baseIndent = first.indent;
    if (first.text === '-' || first.text.startsWith('- ')) {
      const arr = [];
      while (pos < entries.length && entries[pos].indent === baseIndent) {
        const cur = entries[pos];
        if (cur.text !== '-' && !cur.text.startsWith('- ')) break;
        const rest = cur.text.slice(1).trim();
        pos++;
        if (!rest) {
          arr.push(parseBlock(baseIndent + 1));
        } else {
          const kv = splitMappingEntry(rest);
          if (kv) {
            const itemObj = Object.create(null);
            itemObj[kv.key] = kv.rest ? parseScalarOrFlow(kv.rest) : parseBlock(baseIndent + 2);
            while (pos < entries.length && entries[pos].indent > baseIndent) {
              const nested = parseBlock(entries[pos].indent);
              if (isPlainObject(nested)) {
                for (const [k, v] of Object.entries(nested)) {
                  if (Object.hasOwn(itemObj, k)) throw new Error(`Duplicate key "${k}"`);
                  itemObj[k] = v;
                }
              }
            }
            arr.push(itemObj);
          } else {
            arr.push(parseScalarOrFlow(rest));
          }
        }
      }
      return arr;
    }

    const obj = Object.create(null);
    while (pos < entries.length && entries[pos].indent === baseIndent) {
      const cur = entries[pos];
      if (cur.text === '-' || cur.text.startsWith('- ')) {
        throw new Error(`Unexpected sequence item inside mapping at line ${cur.lineNo}`);
      }
      const kv = splitMappingEntry(cur.text);
      if (!kv || !kv.key) {
        throw new Error(`Malformed YAML mapping entry at line ${cur.lineNo}: "${cur.text}"`);
      }
      if (Object.hasOwn(obj, kv.key)) {
        throw new Error(`Duplicate YAML key "${kv.key}" at line ${cur.lineNo}`);
      }
      pos++;
      if (kv.rest) {
        obj[kv.key] = parseScalarOrFlow(kv.rest);
      } else if (pos < entries.length && entries[pos].indent > baseIndent) {
        obj[kv.key] = parseBlock(entries[pos].indent);
      } else if (
        pos < entries.length &&
        entries[pos].indent === baseIndent &&
        (entries[pos].text === '-' || entries[pos].text.startsWith('- '))
      ) {
        obj[kv.key] = parseBlock(baseIndent);
      } else {
        obj[kv.key] = null;
      }
    }
    return obj;
  };

  const doc = parseBlock(0);
  if (pos < entries.length) {
    throw new Error(`Unexpected YAML content at line ${entries[pos].lineNo}: "${entries[pos].text}"`);
  }
  return doc;
}

function parseYamlDocuments(lockText) {
  const lines = lockText.split(/\r?\n/);
  const docChunks = [];
  let current = [];
  for (const line of lines) {
    if (/^---(?:\s+#.*|\s*)$/.test(line)) {
      if (current.some((l) => stripInlineComment(l).trim())) docChunks.push(current);
      current = [];
      continue;
    }
    if (/^\.\.\.(?:\s+#.*|\s*)$/.test(line)) {
      if (current.some((l) => stripInlineComment(l).trim())) docChunks.push(current);
      current = [];
      continue;
    }
    current.push(line);
  }
  if (current.some((l) => stripInlineComment(l).trim())) docChunks.push(current);
  return docChunks.map((chunk, idx) => {
    try {
      return parseYamlDocument(chunk);
    } catch (err) {
      throw new Error(`pnpm-lock.yaml document ${idx + 1} failed to parse: ${err.message}`);
    }
  });
}

// Workspace packages whose runtime dependencies ship in PrivacyNotes products
// (web, desktop, mobile, browser extension, CLI). Internal-only workspaces
// (admin console, root test tooling) are excluded so the SBOM reflects shipped
// artifacts and reproduces identically in the public source mirror.
export const SHIPPED_IMPORTERS = [
  'packages/web',
  'packages/shared',
  'packages/desktop',
  'packages/clipper',
  'packages/extension',
  'packages/cli',
];

const unquote = (raw) => {
  const s = raw.trim();
  if (s.length >= 2 && ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"')))) {
    return s.slice(1, -1);
  }
  return s;
};

/** Split a package key like `@scope/pkg@1.2.3(peer@1.0.0)` into { name, version }. */
export function parsePackageKey(rawKey) {
  const clean = unquote(rawKey);
  const base = clean.split('(')[0];
  const at = base.lastIndexOf('@');
  if (at <= 0) return null;
  const name = base.slice(0, at);
  const version = base.slice(at + 1);
  if (!name || !version) return null;
  return { name, version };
}

/** Build a Package URL (PURL) for an npm package. */
export function npmPurl(name, version) {
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    const scope = encodeURIComponent(name.slice(0, slash));
    const pkg = encodeURIComponent(name.slice(slash + 1));
    return `pkg:npm/${scope}/${pkg}@${encodeURIComponent(version)}`;
  }
  return `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
}

/** Build a Package URL (PURL) for a crates.io Rust crate. */
export function cargoPurl(name, version) {
  return `pkg:cargo/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
}

/** Convert an SRI integrity string (`sha512-<b64>`) into a CycloneDX hash entry. */
export function parseSriHash(sri) {
  const m = /^(sha512|sha384|sha256)-([A-Za-z0-9+/=]+)$/.exec(sri.trim());
  if (!m) return null;
  const algMap = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256' };
  const hex = Buffer.from(m[2], 'base64').toString('hex');
  return { alg: algMap[m[1]], content: hex };
}

/** Derive a deterministic RFC 4122 v5-formatted URN UUID from canonical content. */
function deterministicSerialNumber(payload) {
  const bytes = createHash('sha256').update(payload).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Extract VERSION from packages/web/src/version.ts. */
export function readAppVersion(versionSource) {
  const m = /\bVERSION\s*=\s*['"]([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)['"]/.exec(versionSource);
  if (!m) throw new Error('Could not read VERSION from packages/web/src/version.ts');
  return m[1];
}

/**
 * Parse a pnpm v9 lockfile (including pnpm v12 multi-document lockfiles)
 * structurally with YAML and collect every runtime npm dependency reachable
 * from `shippedImporters`, optionally reconciling against `package.json` manifests.
 */
export function parsePnpmLock(lockText, shippedImporters = SHIPPED_IMPORTERS, { manifests } = {}) {
  const rawDocs = parseYamlDocuments(lockText);
  if (rawDocs.length === 0) throw new Error('pnpm-lock.yaml contains no YAML documents');
  const parsedDocs = [];
  for (let i = 0; i < rawDocs.length; i++) {
    const js = rawDocs[i];
    if (js != null) {
      if (!isPlainObject(js)) {
        throw new Error(`pnpm-lock.yaml document ${i + 1} must be a YAML mapping`);
      }
      parsedDocs.push(js);
    }
  }
  const wsDoc =
    parsedDocs.find(
      (d) => isPlainObject(d.importers) && shippedImporters.some((imp) => Object.hasOwn(d.importers, imp)),
    ) ?? parsedDocs.findLast((d) => isPlainObject(d.importers));
  if (!wsDoc || !isPlainObject(wsDoc.importers) || !isPlainObject(wsDoc.packages) || !isPlainObject(wsDoc.snapshots)) {
    throw new Error('pnpm-lock.yaml is missing required importers, packages, or snapshots mappings');
  }

  // importers[importerPath] = Array<{ name, version, optional }>
  const importers = new Map();
  for (const [impName, impData] of Object.entries(wsDoc.importers)) {
    const list = [];
    if (isPlainObject(impData)) {
      for (const [kind, optional] of [['dependencies', false], ['optionalDependencies', true]]) {
        const block = impData[kind];
        if (!isPlainObject(block)) continue;
        for (const [depName, entry] of Object.entries(block)) {
          const ver = typeof entry === 'string' ? entry : isPlainObject(entry) ? entry.version : null;
          if (typeof ver !== 'string' || !ver) {
            throw new Error(`pnpm-lock.yaml importer "${impName}" ${kind}."${depName}" has no version`);
          }
          if (!ver.startsWith('link:') && !ver.startsWith('file:')) {
            list.push({ name: depName, version: ver, optional });
          }
        }
      }
    }
    importers.set(impName, list);
  }

  // packages[`name@version`] = { hash }
  const packages = new Map();
  for (const [rawKey, entry] of Object.entries(wsDoc.packages)) {
    const parsed = parsePackageKey(rawKey);
    if (!parsed) continue;
    const pkgKey = `${parsed.name}@${parsed.version}`;
    const integrity = isPlainObject(entry) && isPlainObject(entry.resolution) ? entry.resolution.integrity : null;
    const hash = typeof integrity === 'string' ? parseSriHash(integrity) : null;
    packages.set(pkgKey, { hash });
  }

  // snapshots[snapshotKey] = Array<{ name, version, optional }>
  const snapshots = new Map();
  for (const [rawSnapKey, entry] of Object.entries(wsDoc.snapshots)) {
    const snapKey = unquote(rawSnapKey);
    const list = [];
    if (isPlainObject(entry)) {
      for (const [kind, optional] of [['dependencies', false], ['optionalDependencies', true]]) {
        const block = entry[kind];
        if (!isPlainObject(block)) continue;
        for (const [depName, depVer] of Object.entries(block)) {
          if (typeof depVer === 'string' && depVer) {
            list.push({ name: depName, version: depVer, optional });
          }
        }
      }
    }
    snapshots.set(snapKey, list);
  }

  // Resolve a dependency entry (which may be a normal version or an npm alias
  // like `wrap-ansi@7.0.0`) to a snapshot key + package identity.
  const toSnapshotKey = (name, version) => {
    const direct = `${name}@${version}`;
    if (snapshots.has(direct)) return direct;
    if (snapshots.has(version)) return version;
    return direct;
  };

  const directRefs = new Set();
  const componentMap = new Map(); // purl -> { name, version, hash, required }
  const edgeMap = new Map(); // purl -> Set<purl>
  const visitedSnaps = new Map(); // snapKey -> boolean (visitedAsRequired)
  const queue = [];

  const enqueue = (snapKey, required, isDirect) => {
    const parsed = parsePackageKey(snapKey);
    if (!parsed) return null;
    const purl = npmPurl(parsed.name, parsed.version);
    const pkgInfo = packages.get(`${parsed.name}@${parsed.version}`);
    const existing = componentMap.get(purl);
    if (!existing) {
      componentMap.set(purl, {
        name: parsed.name,
        version: parsed.version,
        purl,
        hash: pkgInfo?.hash ?? null,
        required,
      });
    } else if (required && !existing.required) {
      existing.required = true;
    }
    if (!edgeMap.has(purl)) edgeMap.set(purl, new Set());
    if (isDirect) directRefs.add(purl);

    const prevReq = visitedSnaps.get(snapKey);
    if (prevReq === undefined || (required && !prevReq)) {
      visitedSnaps.set(snapKey, required);
      queue.push({ snapKey, purl, required });
    }
    return purl;
  };

  for (const imp of shippedImporters) {
    const manifest = manifests && Object.hasOwn(manifests, imp) ? manifests[imp] : null;
    if (manifest && !importers.has(imp)) {
      throw new Error(`pnpm-lock.yaml is missing shipped importer "${imp}"`);
    }
    const deps = importers.get(imp) ?? [];
    const seenByKind = { dependencies: new Set(), optionalDependencies: new Set() };
    for (const dep of deps) {
      const purl = enqueue(toSnapshotKey(dep.name, dep.version), !dep.optional, true);
      if (!purl) {
        throw new Error(`pnpm-lock.yaml importer "${imp}" dependency "${dep.name}@${dep.version}" could not be resolved`);
      }
      seenByKind[dep.optional ? 'optionalDependencies' : 'dependencies'].add(dep.name);
    }
    if (manifest) {
      for (const kind of ['dependencies', 'optionalDependencies']) {
        for (const [depName, spec] of Object.entries(manifest[kind] ?? {})) {
          if (typeof spec === 'string' && /^(?:workspace:|link:|file:)/.test(spec)) continue;
          if (!seenByKind[kind].has(depName)) {
            throw new Error(
              `pnpm-lock.yaml importer "${imp}" is missing ${kind} entry "${depName}" declared in ${imp}/package.json`,
            );
          }
        }
      }
    }
  }

  while (queue.length > 0) {
    const { snapKey, purl, required } = queue.shift();
    for (const child of snapshots.get(snapKey) ?? []) {
      const childPurl = enqueue(toSnapshotKey(child.name, child.version), required && !child.optional, false);
      if (childPurl && childPurl !== purl) edgeMap.get(purl).add(childPurl);
    }
  }

  return { components: componentMap, directRefs, edges: edgeMap };
}

/**
 * Parse packages/desktop/src-tauri/Cargo.lock for every registry crate and its
 * dependency edges. Local workspace crates (entries without `source`) are used
 * to identify direct registry dependencies of the native shell.
 */
export function parseCargoLock(cargoLockText) {
  const blocks = cargoLockText.split(/^\[\[package\]\]\s*$/m).slice(1);
  const allPackages = [];
  const byName = new Map();

  for (const block of blocks) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (!name || !version) continue;
    const source = /^source = "([^"]+)"/m.exec(block)?.[1] ?? null;
    const checksum = /^checksum = "([^"]+)"/m.exec(block)?.[1] ?? null;
    const depsBlock = /^dependencies = \[([\s\S]*?)^\]/m.exec(block)?.[1] ?? '';
    const deps = [...depsBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const entry = { name, version, source, checksum, deps };
    allPackages.push(entry);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(entry);
  }

  const resolveDep = (spec) => {
    const parts = spec.split(/\s+/);
    const depName = parts[0];
    const depVersion = parts[1] ?? null;
    const candidates = byName.get(depName) ?? [];
    if (depVersion) return candidates.find((c) => c.version === depVersion) ?? null;
    return candidates.length === 1 ? candidates[0] : candidates[0] ?? null;
  };

  const components = new Map();
  const directRefs = new Set();
  const edges = new Map();

  for (const pkg of allPackages) {
    if (!pkg.source || !pkg.source.startsWith('registry+')) continue;
    const purl = cargoPurl(pkg.name, pkg.version);
    components.set(purl, {
      name: pkg.name,
      version: pkg.version,
      purl,
      hash: pkg.checksum ? { alg: 'SHA-256', content: pkg.checksum } : null,
      required: true,
    });
    if (!edges.has(purl)) edges.set(purl, new Set());
  }

  for (const pkg of allPackages) {
    const isRegistry = Boolean(pkg.source && pkg.source.startsWith('registry+'));
    const parentPurl = isRegistry ? cargoPurl(pkg.name, pkg.version) : null;
    for (const depSpec of pkg.deps) {
      const target = resolveDep(depSpec);
      if (!target || !target.source || !target.source.startsWith('registry+')) continue;
      const targetPurl = cargoPurl(target.name, target.version);
      if (isRegistry) {
        if (targetPurl !== parentPurl) edges.get(parentPurl).add(targetPurl);
      } else {
        // Local workspace crate (the Tauri app or one of its bundled plugins).
        directRefs.add(targetPurl);
      }
    }
  }

  return { components, directRefs, edges };
}

/**
 * Build a complete, deterministic CycloneDX 1.5 SBOM object from repository sources.
 * @param {{ versionSource: string, pnpmLockText: string, cargoLockText: string, manifests?: Record<string, any> }} opts
 */
export function buildSbom({ versionSource, pnpmLockText, cargoLockText, manifests = undefined }) {
  const version = readAppVersion(versionSource);
  const npm = parsePnpmLock(pnpmLockText, SHIPPED_IMPORTERS, { manifests });
  const cargo = parseCargoLock(cargoLockText);

  const rootRef = `pkg:github/LifetimeLabsHQ/PrivacyNotes.app@${version}`;

  const toComponent = (entry) => {
    const isScoped = entry.name.startsWith('@') && entry.name.includes('/');
    const comp = {
      type: 'library',
      'bom-ref': entry.purl,
      ...(isScoped ? { group: entry.name.slice(0, entry.name.indexOf('/')) } : {}),
      name: isScoped ? entry.name.slice(entry.name.indexOf('/') + 1) : entry.name,
      version: entry.version,
      scope: entry.required ? 'required' : 'optional',
      purl: entry.purl,
      ...(entry.hash ? { hashes: [entry.hash] } : {}),
    };
    return comp;
  };

  const components = [...npm.components.values(), ...cargo.components.values()]
    .map(toComponent)
    .sort((a, b) => (a['bom-ref'] < b['bom-ref'] ? -1 : a['bom-ref'] > b['bom-ref'] ? 1 : 0));

  const rootDirect = [...new Set([...npm.directRefs, ...cargo.directRefs])].sort();
  const dependencies = [{ ref: rootRef, dependsOn: rootDirect }];

  const mergedEdges = new Map([...npm.edges, ...cargo.edges]);
  for (const ref of [...mergedEdges.keys()].sort()) {
    const deps = [...mergedEdges.get(ref)].sort();
    dependencies.push({ ref, dependsOn: deps });
  }

  const body = {
    $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      tools: {
        components: [
          {
            type: 'application',
            name: 'privacynotes-gen-sbom',
            version: '1.0.0',
          },
        ],
      },
      component: {
        type: 'application',
        'bom-ref': rootRef,
        name: 'PrivacyNotes',
        version,
        purl: rootRef,
        licenses: [{ license: { id: 'AGPL-3.0-only' } }],
        supplier: {
          name: 'Lifetime Labs LLC',
          url: ['https://lifetimelabs.dev'],
        },
      },
      manufacturer: {
        name: 'Lifetime Labs LLC',
        url: ['https://lifetimelabs.dev'],
        contact: [{ name: 'Lifetime Labs Security', email: 'sec@lifetimelabs.dev' }],
      },
    },
    components,
    dependencies,
  };

  const serialNumber = deterministicSerialNumber(JSON.stringify(body));
  return {
    $schema: body.$schema,
    bomFormat: body.bomFormat,
    specVersion: body.specVersion,
    serialNumber,
    version: body.version,
    metadata: body.metadata,
    components: body.components,
    dependencies: body.dependencies,
  };
}

/** Validate structural invariants of a generated CycloneDX 1.5 SBOM. */
export function validateSbom(sbom) {
  const errors = [];
  if (sbom.bomFormat !== 'CycloneDX') errors.push('bomFormat must be CycloneDX');
  if (sbom.specVersion !== '1.5') errors.push('specVersion must be 1.5');
  if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sbom.serialNumber ?? '')) {
    errors.push(`invalid serialNumber: ${sbom.serialNumber}`);
  }
  const rootRef = sbom.metadata?.component?.['bom-ref'];
  if (!rootRef) errors.push('missing metadata.component.bom-ref');

  const knownRefs = new Set([rootRef]);
  let npmCount = 0;
  let cargoCount = 0;
  for (const c of sbom.components ?? []) {
    if (!c['bom-ref'] || !c.purl || !c.name || !c.version) {
      errors.push(`component missing required fields: ${JSON.stringify(c)}`);
      continue;
    }
    if (knownRefs.has(c['bom-ref'])) errors.push(`duplicate component bom-ref: ${c['bom-ref']}`);
    knownRefs.add(c['bom-ref']);
    if (c.purl.startsWith('pkg:npm/')) npmCount++;
    else if (c.purl.startsWith('pkg:cargo/')) cargoCount++;
    for (const h of c.hashes ?? []) {
      if (!/^[0-9a-f]+$/.test(h.content)) errors.push(`non-hex hash on ${c['bom-ref']}`);
    }
  }
  if (npmCount === 0) errors.push('SBOM contains zero npm components');
  if (cargoCount === 0) errors.push('SBOM contains zero cargo components');

  const rootDeps = (sbom.dependencies ?? []).find((d) => d.ref === rootRef);
  if (!rootDeps || rootDeps.dependsOn.length === 0) errors.push('root component has zero direct dependencies');

  for (const dep of sbom.dependencies ?? []) {
    if (!knownRefs.has(dep.ref)) errors.push(`dependency entry references unknown ref: ${dep.ref}`);
    for (const target of dep.dependsOn ?? []) {
      if (!knownRefs.has(target)) errors.push(`dependency edge ${dep.ref} -> ${target} references unknown ref`);
    }
  }

  return { errors, npmCount, cargoCount, directCount: rootDeps?.dependsOn.length ?? 0 };
}

/** Generate the SBOM from the repository on disk. */
export function generateRepoSbom(repoRoot = ROOT) {
  const manifests = Object.fromEntries(
    SHIPPED_IMPORTERS.map((imp) => [imp, JSON.parse(readFileSync(path.join(repoRoot, imp, 'package.json'), 'utf8'))]),
  );
  return buildSbom({
    versionSource: readFileSync(path.join(repoRoot, 'packages/web/src/version.ts'), 'utf8'),
    pnpmLockText: readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8'),
    cargoLockText: readFileSync(path.join(repoRoot, 'packages/desktop/src-tauri/Cargo.lock'), 'utf8'),
    manifests,
  });
}

function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  if (outIdx >= 0 && !outPath) {
    console.error('Missing path after --out');
    process.exit(1);
  }

  const sbom = generateRepoSbom(ROOT);
  const json = `${JSON.stringify(sbom, null, 2)}\n`;

  if (check) {
    const second = `${JSON.stringify(generateRepoSbom(ROOT), null, 2)}\n`;
    const result = validateSbom(sbom);
    if (json !== second) result.errors.push('SBOM output is not deterministic across repeated runs');
    if (result.errors.length > 0) {
      for (const e of result.errors) console.error(`sbom: FAIL - ${e}`);
      process.exit(1);
    }
    const total = result.npmCount + result.cargoCount;
    console.log(
      `sbom: ok (v${sbom.metadata.component.version}, ${result.npmCount} npm + ${result.cargoCount} cargo = ${total} components, ${result.directCount} direct deps)`,
    );
    return;
  }

  if (outPath) {
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    writeFileSync(outPath, json, 'utf8');
    console.log(`Wrote CycloneDX 1.5 SBOM (${sbom.components.length} components) to ${outPath}`);
    return;
  }

  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0);
    throw err;
  });
  process.stdout.write(json);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main();
}
