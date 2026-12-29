import badgeCss from '../styles/inline-badge.css?inline';
import { lineHeightCss, paragraphGapCss, readCheckedTaskStyle, readNestedNumbers } from '../theme';
import { pageNumbersPrintCss, type PageNumbersSetting } from '../pageNumbers';

/**
 * The stylesheet of the HTML document of one note (./noteHtml).
 */

/** The text between the document's style tags. The values that come from
 *  the device are made safe by the caller (styleSafe in ./noteHtml). */
export function noteDocumentCss({ bodyFontCss, pageBg, isTinted, customFontOverrides, pageNumbers }: {
  bodyFontCss: string;
  pageBg: string;
  isTinted: boolean;
  customFontOverrides: string;
  pageNumbers: PageNumbersSetting;
}): string {
  return `${badgeCss}
  *, *::before, *::after {
    box-sizing: border-box;
  }
  :root {
    color-scheme: light only;
    /* The editor's own stacks and light-theme tokens, so an exported or
       printed note reads as the note that was written. The body font follows
       the reader's Note font choice (sans, serif, mono, or custom device font). */
    --pn-sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", "Noto Sans Arabic", "Geeza Pro", Tahoma, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
    --pn-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    --pn-body-font: ${bodyFontCss};
    --pn-page-bg: ${pageBg};
    --pn-text: #0a0a0a;
    --pn-text-soft: #404040;
    --pn-muted: #6a6a6a;
    --pn-accent: #1e40af;
    --pn-table-border: ${isTinted ? 'rgba(10, 10, 10, 0.14)' : '#e5e5e5'};
  }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--pn-page-bg);
    color: var(--pn-text-soft);
    font-family: var(--pn-body-font);
    font-size: 15.5px;
    line-height: ${lineHeightCss()};
    /* The app renders with class="antialiased" on its own body. Without
       the same two declarations the very same stack renders heavier here
       than in the editor on macOS, which reads as a different, muddier
       face. No backticks in this comment on purpose: the whole stylesheet
       is one template literal and a backtick ends it. */
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  sub, sup {
    font-size: 75%;
    line-height: 0;
    position: relative;
    vertical-align: baseline;
  }
  sub { bottom: -0.25em; }
  sup { top: -0.5em; }
  .page {
    max-width: 720px;
    margin: 0 auto;
    padding: 48px 32px 64px;
  }
  header.note-head {
    border-bottom: 1px solid var(--pn-table-border);
    padding-bottom: 16px;
    margin-bottom: 24px;
  }
  h1.note-title {
    font-size: 2.2rem;
    line-height: 1.2;
    margin: 0 0 8px;
    font-weight: 700;
    color: var(--pn-text);
    unicode-bidi: plaintext;
  }
  .meta {
    font-size: 0.85rem;
    color: var(--pn-muted);
    font-family: var(--pn-sans);
  }
  .tags {
    margin-top: 8px;
    font-family: var(--pn-sans);
    font-size: 0.8rem;
  }
  .tag {
    display: inline-block;
    margin-inline-end: 6px;
    color: var(--pn-muted);
    unicode-bidi: isolate;
  }
  .content h1, .content h2, .content h3,
  .content h4, .content h5, .content h6 {
    font-family: inherit;
    font-weight: 700;
    color: var(--pn-text);
  }
  .content strong {
    font-weight: 700;
    color: var(--pn-text);
  }
  .content span[style*="color:"] strong,
  .content span[style*="color:"] code {
    color: inherit;
  }
  /* The editor's heading ladder, same six ratios against body copy so both
     screen (15.5px) and print (11pt) keep the exact hierarchy. */
  .content h1 { font-size: 1.452em; line-height: 1.24; letter-spacing: -0.024em; margin: 1.65em 0 0.45em; }
  .content h2 { font-size: 1.258em; line-height: 1.28; letter-spacing: -0.018em; margin: 1.5em 0 0.38em; }
  .content h3 { font-size: 1.129em; line-height: 1.34; letter-spacing: -0.012em; margin: 1.3em 0 0.3em; }
  .content h4 { font-size: 1.065em; line-height: 1.38; letter-spacing: -0.008em; margin: 1.15em 0 0.25em; }
  .content h5 { font-size: 1.032em; line-height: 1.42; letter-spacing: -0.004em; margin: 1.05em 0 0.22em; }
  .content h6 { font-size: 1em; line-height: 1.44; letter-spacing: 0.02em; margin: 1em 0 0.2em; }
  .content :is(h1, h2, h3, h4, h5, h6) + :not(h1):not(h2):not(h3):not(h4):not(h5):not(h6) {
    margin-top: 0;
  }
  .content :is(h1, h2, h3, h4, h5, h6) + :is(h1, h2, h3, h4, h5, h6) {
    margin-top: 0.65em;
  }
  .content > :first-child {
    margin-top: 0;
  }
${customFontOverrides}  .content {
    /* A pasted URL or an unbroken long word must wrap, not push the page
       sideways (or off the printable area). Inherited, so it covers
       paragraphs, list items, links and table cells alike. */
    overflow-wrap: break-word;
  }
  /* Per-block direction resolution, mirroring the editor's rule in
     index.css: each block reads its own text and resolves LTR or RTL from
     its first strong character, so an Arabic paragraph right-aligns in the
     export and the PDF exactly as it does in the editor. Explicit
     text-align styles keep winning on top, unchanged. */
  .content p, .content h1, .content h2, .content h3,
  .content h4, .content h5, .content h6, .content li {
    unicode-bidi: plaintext;
  }
  /* Code and math stay LTR always, even inside an RTL note - same as the
     editor: identifiers, syntax and formulas are not bidi prose, and isolate
     keeps inline spans from perturbing surrounding RTL runs. */
  .content pre, .content code, .content .katex, .content .katex-display, .content math {
    direction: ltr;
    unicode-bidi: isolate;
  }
  /* Keep opposite-direction items anchored beside their list marker instead
     of jumping across the page, and prevent unicode-bidi: plaintext on <li>
     from flipping outside ::marker bullets to the far margin in WebKit. */
  .content li:not([dir]):not([style*='text-align']) {
    text-align: -webkit-match-parent;
    text-align: match-parent;
  }
  .content :is(ul, ol)[dir] li {
    unicode-bidi: normal;
  }
  .content :is(ul, ol)[dir='rtl'] li:not([style*='text-align']) {
    text-align: right;
  }
  .content :is(ul, ol)[dir='ltr'] li:not([style*='text-align']) {
    text-align: left;
  }
  /* The reader's own paragraph gap, so an exported or printed note lays out
     the way it looked on screen. A fixed 1em here reopened every break a
     compact editor closes. */
  .content p {
    white-space: break-spaces;
    margin: ${paragraphGapCss()} 0;
  }
  /* Logical sides: a list or quote takes its dir from its own text
     (markdownRender.ts), so a Persian list indents and puts its bullets on
     the right, as in the editor (GitHub #725). */
  .content ul, .content ol {
    margin: 0.5em 0;
    margin-inline-start: 1.5em;
    padding: 0;
  }
  /* Tiered bullets by nesting depth (GitHub #1007), matching the editor:
     disc, circle, square, cycling for deeper levels. Task lists carry inline
     list-style:none and are excluded so a bullet inside a task starts at disc. */
  .content ul:not([style*="list-style:none"]) {
    list-style-type: disc;
  }
  .content ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) {
    list-style-type: circle;
  }
  .content ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) {
    list-style-type: square;
  }
  .content ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) {
    list-style-type: disc;
  }
  .content ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) {
    list-style-type: circle;
  }
  .content ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) > li > ul:not([style*="list-style:none"]) {
    list-style-type: square;
  }
  .content li > ul, .content li > ol {
    margin-top: 0.2em;
    margin-bottom: 0;
  }
  .content li {
    margin: 0.2em 0;
  }
  .content li::marker {
    color: var(--pn-muted);
  }
${nestedNumbersCss()}  .content blockquote {
    border-inline-start: 2.5px solid rgba(30, 64, 175, 0.45);
    background: rgba(10, 10, 10, 0.025);
    border-start-end-radius: 6px;
    border-end-end-radius: 6px;
    margin: 0.85em 0;
    padding-block: 0.35em;
    padding-inline: 1em;
    color: var(--pn-text-soft);
    font-weight: 400;
    font-style: normal;
  }
  .content a {
    color: var(--pn-accent);
    text-decoration: none;
  }
  .content a:hover {
    text-decoration: underline;
  }
  /* Note-links keep the editor's distinct underlined accent look so they read
     differently from web links. */
  .content .pn-note-link {
    color: var(--pn-accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    unicode-bidi: isolate;
  }
  /* Inline #tags: accent pill matching the editor and burn viewer. */
  .content .pn-inline-tag {
    padding: 0.04em 0.36em;
    border-radius: 9999px;
    background: rgba(30, 64, 175, 0.12);
    color: var(--pn-accent);
    font-weight: 500;
    unicode-bidi: isolate;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  /* Computed table formula value: subtle dotted underline matching editor. */
  .content .pn-formula-value {
    border-bottom: 1px dotted rgba(10, 10, 10, 0.35);
    direction: ltr;
    unicode-bidi: isolate;
  }
  /* Checked task reminder pill follows the checked task style setting (#963). */
${checkedTaskReminderCss()}  /* Location map card. */
  .content .pn-map-card {
    margin: 0.75em 0;
  }
  .content .pn-map-link {
    color: var(--pn-accent);
  }
  .content .pn-map-link:hover {
    text-decoration: none;
    background: rgba(128, 128, 128, 0.12) !important;
  }
  /* Footnotes, matching the editor's quiet reference numbers and ruled footer. */
  .content .footnote-ref a {
    color: var(--pn-accent);
    font-weight: 600;
    text-decoration: none;
    padding: 0 0.15em;
  }
  .content .footnotes {
    margin-top: 2em;
    padding-top: 0.75em;
    border-top: 1px solid var(--pn-table-border);
    font-size: 0.875em;
    line-height: 1.55;
    color: var(--pn-text-soft);
  }
  .content .footnotes hr {
    display: none;
  }
  .content .footnotes ol {
    margin: 0;
    margin-inline-start: 1.5em;
    padding: 0;
  }
  .content .footnotes li {
    margin: 0.3em 0;
  }
  .content .footnotes li p {
    margin: 0.2em 0;
  }
  .content .footnotes li p:first-child {
    margin-top: 0;
  }
  .content .footnotes li p:last-child {
    margin-bottom: 0;
  }
  .content .footnote-backref {
    color: var(--pn-accent);
    text-decoration: none;
    margin-inline-start: 0.25em;
  }
  .content .footnote-backref:hover {
    text-decoration: underline;
  }
  /* Highlights. The document had no rule at all, so a plain ==highlight==
     fell back to the browser's flat yellow instead of the wash the editor
     shows. These values mirror the light-theme mark rule in index.css -
     the exported page is always a white page, so there is no dark pair. A
     COLORED highlight carries its own inline background-color, which beats
     this rule, so one declaration serves both. */
  .content mark {
    background: rgb(250 224 108 / 0.55);
    color: inherit;
    border-radius: 2px;
    padding: 0 0.1em;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  /* A spoiler stays blurred until it is clicked or tabbed to. Print shows
     it: paper cannot be clicked. */
  .content .pn-spoiler {
    padding: 0 2px;
    border-radius: 4px;
    cursor: pointer;
    background-color: rgb(0 0 0 / 0.1);
    background-image: repeating-linear-gradient(135deg, rgb(0 0 0 / 0.07) 0 3px, transparent 3px 7px);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  .content .pn-spoiler-text { filter: blur(4px); opacity: 0.6; }
  .content .pn-spoiler:focus { outline: none; background: rgb(0 0 0 / 0.05); }
  .content .pn-spoiler:focus .pn-spoiler-text { filter: none; opacity: 1; }
  .content code {
    font-family: var(--pn-mono);
    background: rgba(10, 10, 10, 0.07);
    color: var(--pn-text);
    font-weight: 400;
    padding: 0.12em 0.35em;
    border-radius: 4px;
    font-size: 0.875em;
  }
  /* Code blocks are a dark panel with the editor's own syntax palette -
     the editor's panel is dark in BOTH app themes, so the export matches
     what the note looks like where it was written. */
  .content pre {
    background: #262626;
    color: #e5e5e5;
    border: none;
    padding: 12px 16px;
    overflow-x: auto;
    border-radius: 8px;
    margin: 0.85em 0;
  }
  .content pre[data-lang]::before {
    content: attr(data-lang);
    display: block;
    font-family: var(--pn-sans);
    font-size: 0.75rem;
    font-weight: 500;
    color: #8b949e;
    margin-bottom: 8px;
  }
  .content pre .code-title[data-lang]::after {
    content: attr(data-lang);
    font-family: var(--pn-sans);
    font-size: 0.75rem;
    font-weight: 500;
    color: #8b949e;
    flex-shrink: 0;
  }
  .content pre code {
    background: transparent;
    color: inherit;
    padding: 0;
    font-size: 0.875em;
  }
  /* Copy box: light rounded card in the note's own font, never the dark code panel. */
  .content pre.pn-copybox {
    background: rgba(10, 10, 10, 0.04);
    color: var(--pn-text);
    border: 1px solid rgba(10, 10, 10, 0.14);
    border-radius: 10px;
    padding: 0.6rem 0.9rem;
    font-family: inherit;
    font-size: 1em;
    line-height: inherit;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    direction: inherit;
    unicode-bidi: plaintext;
  }
  .content pre.pn-copybox code {
    font-family: inherit;
    font-size: inherit;
    color: inherit;
    direction: inherit;
    unicode-bidi: inherit;
  }
  /* hljs token colors, mirroring the hand-picked palette in index.css
     (the .prose pre .hljs-* block) - change the two together. */
  .content pre .hljs-comment, .content pre .hljs-quote { color: #8b949e; font-style: italic; }
  .content pre .hljs-keyword, .content pre .hljs-selector-tag, .content pre .hljs-meta { color: #c297ff; }
  .content pre .hljs-string, .content pre .hljs-regexp, .content pre .hljs-addition { color: #7ee787; }
  .content pre .hljs-number, .content pre .hljs-literal, .content pre .hljs-deletion { color: #ffa657; }
  .content pre .hljs-title, .content pre .hljs-section { color: #79c0ff; }
  .content pre .hljs-title.class_, .content pre .hljs-type, .content pre .hljs-built_in { color: #f2cc60; }
  .content pre .hljs-attr, .content pre .hljs-attribute, .content pre .hljs-variable,
  .content pre .hljs-template-variable, .content pre .hljs-selector-class, .content pre .hljs-selector-id { color: #6fd7e4; }
  .content pre .hljs-symbol, .content pre .hljs-bullet { color: #f1a5c0; }
  .content pre .hljs-emphasis { font-style: italic; }
  .content pre .hljs-strong { font-weight: 700; }
  .content img {
    max-width: 100%;
    border-radius: 8px;
    margin: 0.5em 0;
  }
  .content table {
    border-collapse: collapse;
    width: 100%;
    font-size: 0.903em;
    line-height: 1.48;
    font-variant-numeric: tabular-nums;
    /* Equal columns unless the note stores widths (markdownRender writes
       them as a colgroup), matching the editor. Sizing from content here
       would give the same table different proportions on paper than on
       screen. */
    table-layout: fixed;
    margin: 1em 0;
  }
  .content th, .content td {
    border: 1px solid var(--pn-table-border);
    padding: 6px 10px;
    text-align: start;
    vertical-align: top;
  }
  .content th > p, .content td > p {
    margin: 0;
  }
  .content th > p + p, .content td > p + p {
    margin-top: 0.375em;
  }
  .content th {
    font-weight: 600;
    color: var(--pn-text);
    background: rgba(10, 10, 10, 0.05);
  }
  .content hr {
    border: none;
    border-top: 1px solid var(--pn-table-border);
    margin: 1.75em 0;
  }
  /* Frame on the table box, inner lines on cell top/right edges only, and
     the .content prefix is required - see the note above this function. */
  .content .vault-fields {
    border-collapse: separate;
    border-spacing: 0;
    border: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.18)' : '#d4d4d4'};
    width: 100%;
    margin: 0 0 1.5em;
    table-layout: fixed;
  }
  .content .vault-fields th {
    width: 140px;
    font-weight: 600;
    text-align: start;
    padding: 8px 12px;
    border: none;
    border-inline-end: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.18)' : '#d4d4d4'};
    background: ${isTinted ? 'rgba(10, 10, 10, 0.05)' : '#f8f8f8'};
    font-family: var(--pn-sans);
    font-size: 0.9em;
    vertical-align: top;
  }
  .content .vault-fields td {
    padding: 8px 12px;
    border: none;
    word-break: break-word;
    overflow-wrap: break-word;
  }
  .content .vault-fields tr + tr th,
  .content .vault-fields tr + tr td {
    border-top: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.18)' : '#d4d4d4'};
  }
  .content .vault-fields td.mono {
    font-family: var(--pn-mono);
    font-size: 0.85em;
    word-break: break-all;
  }
  .vault-notes {
    margin-top: 1em;
  }
  .vault-notes > strong {
    display: block;
    margin-bottom: 4px;
    font-family: var(--pn-sans);
    font-size: 0.9em;
  }
  .vault-notes-body > :first-child {
    margin-top: 0;
  }
  .vault-notes-body > :last-child {
    margin-bottom: 0;
  }
  /* A value keeps its own line breaks: a private key, a multi-line note. */
  .content .vault-fields td {
    white-space: pre-wrap;
  }
  /* The contact hero: the round tile beside the name, like the app pane. */
  header.note-head.has-tile {
    display: flex;
    align-items: center;
    gap: 20px;
  }
  .note-head-text {
    min-width: 0;
  }
  .contact-tile {
    flex: none;
    width: 72px;
    height: 72px;
    border-radius: 50%;
    object-fit: cover;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .contact-initials {
    display: flex;
    align-items: center;
    justify-content: center;
    background: ${isTinted ? 'rgba(10, 10, 10, 0.08)' : '#ece9e4'};
    color: #57534e;
    font-size: 1.6rem;
    font-weight: 600;
  }
  .contact-role {
    margin: -2px 0 6px;
    font-size: 1.05rem;
    color: #444;
  }
  .contact-group {
    margin: 0 0 1.1rem;
  }
  /* The .content prefix outranks the body heading rules above. */
  .content .contact-group-title {
    margin: 0 0 0.25rem;
    line-height: 1.4;
    font-family: var(--pn-sans);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #6b6660;
  }
  .contact-rows {
    margin: 0;
  }
  .contact-row {
    display: grid;
    grid-template-columns: 9rem minmax(0, 1fr);
    gap: 1rem;
    padding: 0.3rem 0;
    border-top: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.12)' : '#eeece7'};
  }
  .contact-row dt {
    color: #6b6660;
    overflow-wrap: anywhere;
  }
  .contact-row dd {
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .contact-notes {
    margin: 0;
    padding-top: 0.3rem;
    border-top: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.12)' : '#eeece7'};
  }
  .contact-notes > :first-child {
    margin-top: 0;
  }
  .contact-notes > :last-child {
    margin-bottom: 0;
  }
  summary.pn-callout-summary::-webkit-details-marker { display: none }
  summary.pn-callout-summary { list-style: none }
  details.pn-callout-typed > summary .pn-callout-caret { display: none }
  details.pn-callout-typed > summary:hover .pn-callout-type-icon,
  details.pn-callout-typed > summary:focus-visible .pn-callout-type-icon { display: none !important }
  details.pn-callout-typed > summary:hover .pn-callout-caret,
  details.pn-callout-typed > summary:focus-visible .pn-callout-caret { display: inline-flex !important }
  details.pn-callout:not([open]) > summary .pn-caret-down { display: none !important }
  details.pn-callout:not([open]) > summary .pn-caret-right { display: inline-block !important }
  details.pn-callout:dir(rtl) > summary .pn-caret-right { transform: scaleX(-1) }
  .content .pn-callout-body > :first-child { margin-top: 0 }
  .content .pn-callout-body > :last-child { margin-bottom: 0 }
  /* Kanban cards: top-level task items in a column sit on framed white cards. */
  .content .pn-callout-column .pn-kanban-col-body > ul {
    margin: 0.45em 0 0 !important;
    margin-inline-start: 0 !important;
    padding: 0 !important;
  }
  .content .pn-callout-column .pn-kanban-col-body > ul > li {
    margin: 0.4em 0 0 !important;
    padding: 0.35em 0.45em !important;
    border: 1px solid rgba(10, 10, 10, 0.1);
    border-radius: 6px;
    background: #ffffff;
    font-size: 0.933em;
  }
  .content .pn-callout-column .pn-kanban-col-body > ul > li ul {
    margin-inline-start: 0.4em;
  }
  .content .pn-callout-kanban[data-kanban-checkboxes="false"] .pn-callout-column .pn-kanban-col-body > ul > li > input[type="checkbox"] {
    display: none !important;
  }
  .content .pn-callout-kanban[data-kanban-checkboxes="false"] .pn-callout-column .pn-kanban-col-body > ul > li > span > .pn-task-done {
    text-decoration: none !important;
    opacity: 1 !important;
  }
  @media (max-width: 520px) {
    .content .pn-matrix-body {
      grid-template-columns: minmax(0, 1fr) !important;
      align-items: start !important;
    }
  }
  .content .pn-columns-col > :first-child { margin-top: 0 }
  .content .pn-columns-col > :last-child { margin-bottom: 0 }
  .content .pn-columns[data-border-style="divider"] > .pn-columns-col { position: relative }
  .content .pn-columns[data-border-style="divider"] > .pn-columns-col + .pn-columns-col::before {
    content: "";
    position: absolute;
    top: 2px;
    bottom: 2px;
    inset-inline-start: calc(-0.625rem - var(--pn-col-bw, 1px) / 2);
    border-inline-start: var(--pn-col-bw, 1px) var(--pn-col-bs, solid) var(--pn-col-bc, rgba(128,128,128,0.45));
  }
  .content .pn-columns[data-border-style="boxes"] > .pn-columns-col {
    padding: 0.65rem 0.85rem;
    border-radius: 7px;
    border: var(--pn-col-bw, 1px) var(--pn-col-bs, solid) var(--pn-col-bc, rgba(128,128,128,0.45));
    background: var(--pn-col-bg, transparent);
  }
  .content .pn-columns[data-border-style="frame"] > .pn-columns-col { padding: 0.65rem 0.85rem }
  .content .pn-columns[data-border-style="frame"] > .pn-columns-col + .pn-columns-col {
    border-inline-start: var(--pn-col-bw, 1px) var(--pn-col-bs, solid) var(--pn-col-bc, rgba(128,128,128,0.45));
  }
  @media (max-width: 560px) {
    .content .pn-columns { grid-template-columns: minmax(0, 1fr) !important; }
    .content .pn-columns[data-border-style="divider"] > .pn-columns-col + .pn-columns-col::before {
      top: calc(-0.625rem - var(--pn-col-bw, 1px) / 2);
      bottom: auto;
      inset-inline: 2px;
      border-inline-start: 0;
      border-top: var(--pn-col-bw, 1px) var(--pn-col-bs, solid) var(--pn-col-bc, rgba(128,128,128,0.45));
    }
    .content .pn-columns[data-border-style="frame"] > .pn-columns-col + .pn-columns-col {
      border-inline-start: 0;
      border-top: var(--pn-col-bw, 1px) var(--pn-col-bs, solid) var(--pn-col-bc, rgba(128,128,128,0.45));
    }
  }
${pageNumbersPrintCss(pageNumbers, pageBg)}
  @media print {
    /* Paper cannot be clicked, so spoilers print legible inside a subtle
       dashed pill that still marks them as spoilers. */
    .content .pn-spoiler {
      background: rgba(10, 10, 10, 0.06) !important;
      background-image: none !important;
      border: 1px dashed rgba(10, 10, 10, 0.25);
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .content .pn-spoiler-text { filter: none; opacity: 1; }
    html, body {
      background: var(--pn-page-bg);
      /* Slightly softer than screen #404040 and 10pt to match the editor's
         perceived weight and line density in vector PDF output (where
         -webkit-font-smoothing: antialiased does not thin stems). Exact color
         adjustment on root inherits to every colored text span so print
         engines never brighten mid-luminance palette colors under default
         economy mode. */
      color: #4a4a4a;
      font-size: 10pt;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }${isTinted ? `
    /* Fixed viewport layer repeats on every printed page in WebKit/Safari and
       Firefox so tinted notes fill half-empty trailing pages cleanly. */
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      background: var(--pn-page-bg);
      z-index: -1;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }` : ''}
    .content {
      /* 1px horizontal breathing room keeps border-collapse half-pixel right
         borders and rounded right edges of callouts and copy boxes inside the
         print clip rect across every engine. */
      padding-inline: 1px;
    }
    .content a {
      color: var(--pn-accent);
      text-decoration: none;
    }
    .content .footnote-backref {
      color: var(--pn-accent);
      text-decoration: none;
    }
    .content code {
      background: rgba(10, 10, 10, 0.07) !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    /* The dark code panel and its token colors survive printing - print
       engines drop backgrounds unless told not to. Long lines wrap on paper
       instead of clipping past the right margin. The PNG/JPG export repeats
       this wrap rule in exportImage.ts (renderHtmlToImageBlob); change the
       two together. */
    .content pre:not(.pn-copybox) {
      background: #262626 !important;
      white-space: pre-wrap;
      overflow-wrap: break-word;
      overflow-x: visible;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .content pre:not(.pn-copybox) code {
      background: transparent !important;
      white-space: pre-wrap;
      overflow-wrap: break-word;
    }
    .content pre.pn-copybox {
      background: rgba(10, 10, 10, 0.04) !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .content pre.pn-copybox code {
      background: transparent !important;
    }
    /* Preserve every tinted surface when print engines default printBackground off. */
    .content input[type="checkbox"],
    .content mark,
    .content th,
    .content td[data-fill],
    .content th[data-fill],
    .content .vault-fields th,
    .content .pn-columns,
    .content .pn-columns-col,
    .content .pn-callout,
    .content .pn-callout-kanban,
    .content .pn-callout-column,
    .content .pn-column-count,
    .content .pn-callout-column .pn-kanban-col-body > ul > li,
    .content .pn-inline-tag,
    .content .pn-task-reminder,
    .content .pn-task-priority,
    .content .pn-task-done-stamp,
    .content .pn-attachment-chip,
    .content .pn-map-link,
    .content figure.doodle,
    .content figure.pn-abc,
    .trackers,
    .contact-initials {
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .content blockquote, .content img, .content figure,
    .content li, .content .pn-columns, .content pre.pn-copybox,
    .content .pn-map-card, .content .pn-callout-kanban, .content .pn-callout-column {
      break-inside: avoid;
    }
    /* A table kept whole moves to the next page when it does not fit and
       leaves the rest of the page empty, so a table breaks between rows and
       only a row stays whole. The header row repeats on each page. A vault
       key row can itself be longer than a page, so it is the one row that
       may break. */
    .content table {
      break-inside: auto;
    }
    .content thead {
      display: table-header-group;
    }
    .content tr:not(:has(td.mono)), .contact-row {
      break-inside: avoid;
    }
    /* Firefox leaves the header row alone at the foot of a page when the
       first row does not fit under it, and repeats it over the rows on the
       next page. No break rule keeps the two together there (it splits
       neither a short row nor honors break-after: avoid), so Firefox keeps
       a table whole, and splits only one taller than a page. */
    @supports (-moz-appearance: none) {
      .content table:not(.vault-fields) {
        break-inside: avoid;
      }
    }
    .vault-notes strong, .content .contact-group-title {
      break-after: avoid;
    }
    details.pn-callout { break-inside: avoid; }
    details.pn-callout-typed > summary .pn-callout-type-icon { display: inline-flex !important; }
    details.pn-callout-typed > summary .pn-callout-caret { display: none !important; }
    details.pn-callout:not([open])::details-content { display: block !important; content-visibility: visible !important; }
    details.pn-callout:not([open]) > .pn-callout-body { display: block !important; }
    details.pn-callout:not(.pn-callout-typed):not([open]) > summary .pn-caret-down { display: inline-block !important; }
    details.pn-callout:not(.pn-callout-typed):not([open]) > summary .pn-caret-right { display: none !important; }
    .content h1, .content h2, .content h3,
    .content h4, .content h5, .content h6 {
      break-after: avoid;
    }
    .content p, .content li {
      orphans: 3;
      widows: 3;
    }
  }
  .note-folder {
    margin-top: 0.35rem;
    font-family: var(--pn-sans);
    font-size: 0.8rem;
    color: #6b6660;
  }
  /* Trackers - a quiet data block between the header and the prose, so a
     printed journal entry carries what the pill row shows in the app. */
  .trackers {
    margin: 0 0 1.75rem;
    padding: 0.85rem 1rem;
    border: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.12)' : '#e6e3dd'};
    border-radius: 8px;
    background: ${isTinted ? 'rgba(255, 255, 255, 0.45)' : '#fbfaf8'};
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .trackers-title {
    margin: 0 0 0.6rem;
    font-family: var(--pn-sans);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #6b6660;
  }
  .tracker-list {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    gap: 0.4rem 1.25rem;
  }
  .tracker-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.75rem;
    border-bottom: 1px solid ${isTinted ? 'rgba(10, 10, 10, 0.1)' : '#eeece7'};
    padding-bottom: 0.3rem;
  }
  .tracker-row dt {
    font-family: var(--pn-sans);
    font-size: 0.82rem;
    color: #6b6660;
  }
  .tracker-row dd {
    margin: 0;
    font-family: var(--pn-sans);
    font-size: 0.82rem;
    font-weight: 600;
    color: #1c1917;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }`;
}

/**
 * The reader's nested numbers (#689) for the export stylesheet: on
 * 'outline', 1.1 and 1.1.1, as in the editor. markdownRender writes a
 * Persian list's numerals as an inline list-style-type, which the marker
 * content would hide, so that list counts in Persian here too.
 * Spec: index.css (Nested numbers)
 */
function nestedNumbersCss(): string {
  if (readNestedNumbers() !== 'outline') return '';
  return `  .content ol ol:not(ul ol):not(.footnotes ol) > li::marker { content: counters(list-item, '.') '. '; }
  .content ol ol[style*="persian"]:not(ul ol):not(.footnotes ol) > li::marker { content: counters(list-item, '.', persian) '. '; }
  .content ol ol:not(ul ol):not(.footnotes ol) { margin-inline-start: 2.5em; }
`;
}

/**
 * Checked task reminder pill styling for the export stylesheet (#963),
 * matching the editor's `data-checked-task-style` rules.
 */
function checkedTaskReminderCss(): string {
  const style = readCheckedTaskStyle();
  if (style === 'none') return '';
  const fade = style === 'fade-strike' || style === 'fade';
  const strike = style === 'fade-strike' || style === 'strike';
  const decls: string[] = [];
  if (fade) {
    decls.push(
      '    border-color: var(--pn-table-border) !important;',
      '    background: rgba(10, 10, 10, 0.04) !important;',
      '    color: var(--pn-muted) !important;',
    );
  }
  if (strike) {
    decls.push('    text-decoration: line-through;');
  }
  return `  .content .pn-task-done .pn-task-reminder,\n  .content .pn-task-done .pn-task-priority {\n${decls.join('\n')}\n  }\n`;
}
