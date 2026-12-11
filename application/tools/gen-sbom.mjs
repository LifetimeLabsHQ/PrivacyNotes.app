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
 * Parse a pnpm v9 lockfile (including pnpm v12 multi-document lockfiles) and
 * collect every runtime npm dependency reachable from `importers`.
 */
export function parsePnpmLock(lockText, shippedImporters = SHIPPED_IMPORTERS) {
  const docs = lockText.split(/^---\s*$/m).filter((d) => d.trim());
  const wsDoc = docs.find((d) => /^  packages\/web:/m.test(d)) ?? docs.at(-1) ?? '';

  const lines = wsDoc.split(/\r?\n/);
  let section = null;

  // importers[importerPath] = { deps: Array<{ name, version, optional }> }
  const importers = new Map();
  let curImporter = null;
  let curDepKind = null;
  let curDepName = null;

  // packages[`name@version`] = { hash }
  const packages = new Map();
  let curPkgKey = null;

  // snapshots[snapshotKey] = Array<{ name, version, optional }>
  const snapshots = new Map();
  let curSnapKey = null;
  let curSnapKind = null;

  for (const line of lines) {
    if (!line || line.trimStart().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (indent === 0) {
      if (trimmed === 'importers:') section = 'importers';
      else if (trimmed === 'packages:') section = 'packages';
      else if (trimmed === 'snapshots:') section = 'snapshots';
      else section = null;
      curImporter = null;
      curDepKind = null;
      curDepName = null;
      curPkgKey = null;
      curSnapKey = null;
      curSnapKind = null;
      continue;
    }

    if (section === 'importers') {
      if (indent === 2 && trimmed.endsWith(':')) {
        curImporter = unquote(trimmed.slice(0, -1));
        curDepKind = null;
        curDepName = null;
        if (!importers.has(curImporter)) importers.set(curImporter, []);
      } else if (indent === 4 && curImporter && trimmed.endsWith(':')) {
        const kind = trimmed.slice(0, -1);
        curDepKind = kind === 'dependencies' || kind === 'optionalDependencies' ? kind : null;
        curDepName = null;
      } else if (indent === 6 && curImporter && curDepKind && trimmed.endsWith(':')) {
        curDepName = unquote(trimmed.slice(0, -1));
      } else if (indent === 8 && curImporter && curDepKind && curDepName && trimmed.startsWith('version:')) {
        const ver = unquote(trimmed.slice('version:'.length));
        if (!ver.startsWith('link:') && !ver.startsWith('file:')) {
          importers.get(curImporter).push({
            name: curDepName,
            version: ver,
            optional: curDepKind === 'optionalDependencies',
          });
        }
      }
      continue;
    }

    if (section === 'packages') {
      if (indent === 2 && trimmed.endsWith(':')) {
        const parsed = parsePackageKey(trimmed.slice(0, -1));
        curPkgKey = parsed ? `${parsed.name}@${parsed.version}` : null;
        if (curPkgKey && !packages.has(curPkgKey)) packages.set(curPkgKey, { hash: null });
      } else if (indent === 4 && curPkgKey && trimmed.startsWith('resolution:')) {
        const m = /integrity:\s*([^\s,}]+)/.exec(trimmed);
        if (m) {
          const hash = parseSriHash(unquote(m[1]));
          if (hash) packages.get(curPkgKey).hash = hash;
        }
      }
      continue;
    }

    if (section === 'snapshots') {
      if (indent === 2 && (trimmed.endsWith(':') || trimmed.endsWith(': {}'))) {
        const keyRaw = trimmed.endsWith(': {}') ? trimmed.slice(0, -4) : trimmed.slice(0, -1);
        curSnapKey = unquote(keyRaw);
        curSnapKind = null;
        if (!snapshots.has(curSnapKey)) snapshots.set(curSnapKey, []);
      } else if (indent === 4 && curSnapKey && trimmed.endsWith(':')) {
        const kind = trimmed.slice(0, -1);
        curSnapKind = kind === 'dependencies' || kind === 'optionalDependencies' ? kind : null;
      } else if (indent === 6 && curSnapKey && curSnapKind) {
        const sep = trimmed.indexOf(': ');
        if (sep > 0) {
          const depName = unquote(trimmed.slice(0, sep));
          const depVer = unquote(trimmed.slice(sep + 2));
          snapshots.get(curSnapKey).push({
            name: depName,
            version: depVer,
            optional: curSnapKind === 'optionalDependencies',
          });
        }
      }
    }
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
    for (const dep of importers.get(imp) ?? []) {
      enqueue(toSnapshotKey(dep.name, dep.version), !dep.optional, true);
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

/** Build a complete, deterministic CycloneDX 1.5 SBOM object from repository sources. */
export function buildSbom({ versionSource, pnpmLockText, cargoLockText }) {
  const version = readAppVersion(versionSource);
  const npm = parsePnpmLock(pnpmLockText);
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
  return buildSbom({
    versionSource: readFileSync(path.join(repoRoot, 'packages/web/src/version.ts'), 'utf8'),
    pnpmLockText: readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8'),
    cargoLockText: readFileSync(path.join(repoRoot, 'packages/desktop/src-tauri/Cargo.lock'), 'utf8'),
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
