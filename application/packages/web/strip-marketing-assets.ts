import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Removes deployed-site assets (`marketing/`, `og-image.png`, Apple Pay domain
 * file, `help/img/`, `help/table-formulas-examples.md`) from native app builds
 * in `outDir`, so `pnpm check:vim-phone` (`--outDir`) never touches `dist/`.
 */
export function stripMarketingAssets(isAppBuild: boolean): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'pn-strip-marketing-assets',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!isAppBuild) return;
      fs.rmSync(path.join(outDir, 'marketing'), { recursive: true, force: true });
      fs.rmSync(path.join(outDir, 'og-image.png'), { force: true });
      fs.rmSync(path.join(outDir, '.well-known/apple-developer-merchantid-domain-association'), {
        force: true,
      });
      fs.rmSync(path.join(outDir, 'help/img'), { recursive: true, force: true });
      fs.rmSync(path.join(outDir, 'help/table-formulas-examples.md'), { force: true });
    },
  };
}
