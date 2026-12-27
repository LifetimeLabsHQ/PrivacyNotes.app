// Excalidraw starts loading a dropped scene's pictures before onChange.
// Guard its one file intake in both builds.
export function guardDrawingFiles(code: string, guardPath: string): string {
  const loop = /("addMissingFiles",[^{}]*\{[\s\S]{0,300}?for\s*\((?:const|let) \w+ of )(\w+)\)/g;
  return 'import { embeddedPicture as pnEmbeddedPicture } from ' + JSON.stringify(guardPath) + ';\n' +
    replaceOnce(code, loop, '$1$2.filter(pnEmbeddedPicture))', 'file intake');
}

// A dependency update must fail the build if it moves or duplicates a rewrite target.
function replaceOnce(code: string, pattern: RegExp, replacement: string, part: string): string {
  if (Array.from(code.matchAll(pattern)).length !== 1) throw new Error(`Unexpected Excalidraw ${part}`);
  return code.replace(pattern, replacement);
}

export function withoutDrawingUnload(code: string): string {
  // The unload handler only calls onBlur. The blur and beforeunload listeners have separate jobs.
  const unload = /(?<![\w$.])[\w$]+\(window,\s*"unload"(?: \/\* UNLOAD \*\/)?,\s*this\.onUnload,\s*(?:false|!1)\),/g;
  return replaceOnce(code, unload, '', 'unload listener');
}

export function localDrawingFonts(code: string): string {
  // The CDN is appended even when EXCALIDRAW_ASSET_PATH points to our local fonts.
  const append = /(?<![\w$.])(?:return )?([\w$]+)\.push\(new URL\([\w$]+,\s*[\w$]+\.ASSETS_FALLBACK_URL\)\)(?:,\1|;\s*return \1;)/g;
  const field = /(?<![\w$.])[\w$]+\([\w$]+,\s*"ASSETS_FALLBACK_URL",\s*`https:\/\/esm\.sh\/\$\{[^;\n]+\}\/dist\/prod\/`\);/g;
  code = replaceOnce(code, append, 'return $1;', 'font fallback');
  code = replaceOnce(code, field, '', 'font CDN');

  // Select the existing main-thread branch before the subsetter can request a worker.
  if (code.includes('var shouldUseWorkers =')) {
    const worker = /if \(!shouldUseWorkers\)(?= \{\s*return subsetToBase64\()/g;
    return replaceOnce(code, worker, 'if (true)', 'font worker');
  }
  const worker = /(let\{Commands:[\w$]+,subsetToBase64:[\w$]+,toBase64:[\w$]+\}=await [\w$]+\(\);return )[\w$]+\?/g;
  return replaceOnce(code, worker, '$1false?', 'font worker');
}
