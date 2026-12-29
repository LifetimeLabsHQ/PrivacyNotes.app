import type { Icon } from './icons';
import {
  Scan,
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  TextH,
  ListChecks,
  ListBullets,
  ListNumbers,
  Link,
  BracketsSquare,
  TextAUnderline,
  TextT,
  TextAlignLeft,
  Highlighter,
  Megaphone,
  GridFour,
  Minus,
  Images,
  Calendar,
  Clock,
  ClockAfternoon,
  Quotes,
  CodeBlock,
  Copy,
  Kanban,
  SquaresFour,
  Columns,
  Code,
  MathOperations,
  Sigma,
  MusicNotes,
  TextSuperscript,
  TextSubscript,
  EyeSlash,
  Asterisk,
  Image,
  Paperclip,
  FileArrowUp,
  LineVertical,
  Microphone,
  Gear,
  ArticleMedium,
  ClipboardText,
  FileMd,
  TextIndent,
  TextOutdent,
  Shapes,
  Panorama,
  MapPin,
  Paragraph,
  ScribbleLoop,
  ArrowsInLineVertical,
  ArrowUUpLeft,
  ArrowUUpRight,
  SquareSplitHorizontal,
  PaintRoller,
  TextTSlash,
} from './icons';

/**
 * How each format bar item looks wherever it is listed: the icon and the label
 * key (editor namespace). The toolbar draws richer controls for some (split color
 * buttons, heading level); the Settings board and promoted buttons use these.
 */
export const FORMAT_BAR_LOOK: Record<string, { Icon: Icon; label: string }> = {
  // The tag row's own words, so the two read the same.
  undo: { Icon: ArrowUUpLeft, label: 'notes:editor.undo' },
  redo: { Icon: ArrowUUpRight, label: 'notes:editor.redo' },
  bold: { Icon: TextB, label: 'toolbar.bold' },
  italic: { Icon: TextItalic, label: 'toolbar.italic' },
  underline: { Icon: TextUnderline, label: 'toolbar.underline' },
  heading: { Icon: TextH, label: 'toolbar.heading' },
  tasks: { Icon: ListChecks, label: 'toolbar.taskList' },
  link: { Icon: Link, label: 'formatBar.items.link' },
  notelink: { Icon: BracketsSquare, label: 'formatBar.items.notelink' },
  color: { Icon: TextAUnderline, label: 'toolbar.textColor' },
  align: { Icon: TextAlignLeft, label: 'toolbar.align' },
  font: { Icon: TextT, label: 'toolbar.font' },
  highlight: { Icon: Highlighter, label: 'toolbar.highlight' },
  callout: { Icon: Megaphone, label: 'toolbar.callout' },
  // Collapse all or Expand all (foldAll.ts); the toolbar flips the label and
  // the icon, as the folder list's own control does (TagsRail.tsx).
  foldAll: { Icon: ArrowsInLineVertical, label: 'shell:folders.collapseAll' },
  strike: { Icon: TextStrikethrough, label: 'toolbar.strikethrough' },
  table: { Icon: GridFour, label: 'toolbar.table' },
  hr: { Icon: Minus, label: 'toolbar.divider' },
  bullets: { Icon: ListBullets, label: 'toolbar.bulletList' },
  numbered: { Icon: ListNumbers, label: 'toolbar.numberedList' },
  indent: { Icon: TextIndent, label: 'toolbar.indent' },
  outdent: { Icon: TextOutdent, label: 'toolbar.outdent' },
  fromFiles: { Icon: Images, label: 'toolbar.pictureFromFiles' },
  date: { Icon: Calendar, label: 'toolbar.date' },
  dateTime: { Icon: Clock, label: 'toolbar.dateTime' },
  // The word the Time callout uses already.
  time: { Icon: ClockAfternoon, label: 'callout.types.time' },
  template: { Icon: ClipboardText, label: 'notes:templates.label' },
  // The note menu's own label, so the two read the same.
  icon: { Icon: Shapes, label: 'shell:noteOptionsMenu.icon' },
  // The note's cover: a picture across the top of the note (image/cover.ts).
  cover: { Icon: Panorama, label: 'toolbar.cover' },
  // A map of a place in the body (PlaceMapNode.tsx); the window is the note's place window.
  location: { Icon: MapPin, label: 'notes:location.insertTitle' },
  // A pen drawing saved as a picture (doodle/DoodlePad.tsx).
  doodle: { Icon: ScribbleLoop, label: 'doodle.title' },
  lorem: { Icon: Paragraph, label: 'common:ninja.features.lorem.label' },
  quote: { Icon: Quotes, label: 'toolbar.quote' },
  codeblock: { Icon: CodeBlock, label: 'toolbar.codeBlock' },
  copybox: { Icon: Copy, label: 'toolbar.copyBox' },
  kanban: { Icon: Kanban, label: 'callout.types.kanban' },
  matrix: { Icon: SquaresFour, label: 'callout.types.matrix' },
  columns: { Icon: Columns, label: 'kanban.columns' },
  inlinecode: { Icon: Code, label: 'toolbar.inlineCode' },
  math: { Icon: MathOperations, label: 'toolbar.math' },
  blockmath: { Icon: Sigma, label: 'toolbar.blockMath' },
  music: { Icon: MusicNotes, label: 'toolbar.music' },
  superscript: { Icon: TextSuperscript, label: 'toolbar.superscript' },
  subscript: { Icon: TextSubscript, label: 'toolbar.subscript' },
  spoiler: { Icon: EyeSlash, label: 'toolbar.spoiler' },
  footnote: { Icon: Asterisk, label: 'toolbar.footnote' },
  image: { Icon: Image, label: 'toolbar.image' },
  attach: { Icon: FileArrowUp, label: 'toolbar.attachFile' },
  // Scan a page (scan/ScanEditor.tsx): a photo becomes a flat picture or PDF.
  // The menu names the text too, so the OCR door is found; the window keeps "Scan a page".
  scan: { Icon: Scan, label: 'media:scanOcr' },
  attachMenu: { Icon: Paperclip, label: 'formatBar.items.attachMenu' },
  // Every divider, of any number (isSeparatorKey in formatBar.ts), wears this look.
  separator: { Icon: LineVertical, label: 'formatBar.items.separator' },
  audio: { Icon: Microphone, label: 'formatBar.items.audio' },
  customize: { Icon: Gear, label: 'toolbar.customize' },
  // The Markdown view with its preview beside it (sourcePreviewButtons.tsx).
  splitView: { Icon: SquareSplitHorizontal, label: 'shell:markdown.chipPreview' },
  markdownView: { Icon: ArticleMedium, label: 'formatBar.items.markdownView' },
  copyAsPlain: { Icon: ClipboardText, label: 'bodyMenu.copyAsPlain' },
  copyAsMarkdown: { Icon: FileMd, label: 'bodyMenu.copyAsMarkdown' },
  formatPainter: { Icon: PaintRoller, label: 'toolbar.formatPainter' },
  clearFormatting: { Icon: TextTSlash, label: 'bodyMenu.clearFormatting' },
};

/**
 * The Markdown an item writes, shown beside its entry in the '+' menu of
 * both toolbars, the formatted one (EditorToolbar.tsx) and the Markdown
 * view's (MarkdownSourceBar.tsx), so the two teach the same syntax.
 */
export const FORMAT_BAR_HINT = {
  bold: '**x**', italic: '*x*', strike: '~~x~~', tasks: '[]', notelink: '[[',
  hr: '---', bullets: '-', numbered: '1.', quote: '>', codeblock: '```', copybox: '```copy',
  inlinecode: '`x`', math: '$x$', blockmath: '$$x$$', music: '```abc', spoiler: '||x||', footnote: '[^1]',
  highlight: '==x==', callout: '> [!note]', lorem: '/lorem',
} as const satisfies Record<string, string>;

/** The hint for any key, or null where the item has none. */
export function formatBarHint(key: string): string | null {
  return (FORMAT_BAR_HINT as Record<string, string | undefined>)[key] ?? null;
}

/**
 * Extra search keywords for format-bar and insert-menu items so people find
 * entries under common Markdown, LaTeX, or app-specific names in both the '/'
 * slash menu and the '+' insert menu.
 */
export const FORMAT_BAR_SEARCH_KEYWORDS: Readonly<Record<string, string>> = {
  tasks: 'todo checklist checkbox []',
  bullets: 'unordered ul list -',
  numbered: 'ordered ol list 1.',
  indent: 'tab shift nest',
  outdent: 'unindent shift tab',
  table: 'grid spreadsheet',
  hr: 'divider rule line separator ---',
  callout: 'admonition alert box > [!',
  badge: 'badge badges pill',
  quote: 'blockquote citation >',
  codeblock: 'fence snippet pre ```',
  copybox: 'clipboard snippet ```copy',
  kanban: 'board cards columns',
  matrix: 'eisenhower quadrants priority urgent important gtd grid 2x2',
  columns: 'layout side by side grid',
  notelink: 'note link mention [[',
  link: 'url href web address',
  date: 'today calendar',
  dateTime: 'now timestamp clock',
  time: 'clock hour now',
  template: 'template snippet boilerplate reuse pattern',
  icon: 'emoji logo glyph symbol',
  cover: 'banner header photo picture image top',
  location: 'map place pin address gpx kml kmz geojson track route hike',
  doodle: 'draw sketch pen scribble',
  lorem: 'lorem ipsum placeholder dummy filler text',
  image: 'photo picture upload',
  fromFiles: 'gallery files vault picture',
  attach: 'file pdf document paperclip upload',
  scan: 'ocr camera page document',
  audio: 'voice record microphone memo',
  inlinecode: 'code span monospace',
  math: 'latex equation katex inline',
  blockmath: 'latex equation sigma display',
  music: 'abc sheet score notes tab guitar staff melody ```abc',
  spoiler: 'hidden blur secret ||',
  footnote: 'reference citation [^1]',
  superscript: 'sup exponent',
  subscript: 'sub index',
  formatPainter: 'copy paste style brush paint format',
};
