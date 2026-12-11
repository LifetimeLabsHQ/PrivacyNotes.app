/**
 * Fence highlighting for markdownRender, a separate module it imports
 * dynamically: dynamically importing the 'lowlight' package itself keeps every
 * grammar (it quadrupled the chunk); the static import below tree-shakes to the
 * editor's grammar set. Spans are colored by `.prose pre .hljs-*` in index.css.
 */
import { createCodeLowlight } from './codeGrammars';
import { EXTRA_GRAMMARS } from './codeGrammarsExtra';
import { escapeHtml } from './escapeHtml';

export { codeLanguageLabel } from './codeLanguageLabels';

// This module is already a lazy chunk, so the extra grammars register here
// at once rather than through loadExtraGrammars.
const lowlight = createCodeLowlight();
lowlight.register(EXTRA_GRAMMARS);

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function hastToHtml(nodes: HastNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text') {
      out += escapeHtml(n.value ?? '');
    } else if (n.type === 'element' && n.tagName === 'span') {
      out += `<span class="${(n.properties?.className ?? []).join(' ')}">${hastToHtml(n.children ?? [])}</span>`;
    } else if (n.children) {
      out += hastToHtml(n.children);
    }
  }
  return out;
}

/** hljs-tokenized HTML for the fence, or null when the language is unknown. */
export function highlightCode(code: string, lang: string): string | null {
  try {
    if (!lang || !lowlight.registered(lang)) return null;
    return hastToHtml(lowlight.highlight(lang, code).children as unknown as HastNode[]);
  } catch {
    return null;
  }
}
