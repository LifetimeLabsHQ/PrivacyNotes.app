/**
 * What the shared viewer can show, and the two requests that open it and the
 * Files picture picker.
 *
 * A reference is the `src` a note already stores: `pn:img/<uuid>` for a
 * picture written into a note, `pn:file/<uuid>` for an attachment, or a plain
 * path or URL, which is how the starter notes and a Markdown folder carry
 * their pictures. The viewer resolves it the same way the note does, so
 * nothing reaches the viewer that the note itself would not render.
 *
 * The viewer moves through the list that opened it, and that list holds only
 * what the viewer can show: pictures, PDFs, saved emails and plain-text files.
 * A recording keeps its player in the chip, and any other file keeps its Download button.
 *
 * Spec: docs/internal/design/ui-patterns.md (section 98, the picture viewer)
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { allowedImageSource } from './markdownFolder/assetSource';

export type MediaRef = {
  /** What the note stores: `pn:img/<uuid>`, `pn:file/<uuid>`, or a path. */
  src: string;
  /** Shown in the viewer header; empty when the note records none. */
  name: string;
  /** The recorded MIME type, or '' for a picture node, which carries none. */
  mime: string;
  /** Optional image caption shown below the picture in the viewer (#969). */
  caption?: string;
  /** Optional handler to open the Edit PDF modal for this PDF ref (carries
   *  the chip's in-place Replace/Save callbacks when opened from a note). */
  onEdit?: () => void;
};

export const IMAGE_REF_PREFIX = 'pn:img/';
export const FILE_REF_PREFIX = 'pn:file/';
/** Every `pn:img/<uuid>` in a body; global, so reset `lastIndex` before an exec loop. */
export const IMAGE_REF_RE = /pn:img\/([0-9a-f-]{36})/g;

/** The uuids of every `pn:file/` reference in a body: a file chip, a picture placed from Files, a vault file. */
export function extractAttachmentIds(body: string): Set<string> {
  const ids = new Set<string>();
  const re = /pn:file\/([0-9a-f-]{36})/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    ids.add(match[1]!);
  }
  return ids;
}

/**
 * Formats every browser we ship on draws in an `<img>`. HEIC and TIFF are not
 * here: Chromium cannot draw them, and the upload pipeline re-encodes both
 * before they are stored, so only a file stored before that pipeline existed
 * carries one.
 */
const PICTURE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/svg+xml',
]);

export function isPictureMime(mime: string): boolean {
  return PICTURE_MIMES.has(mime.split(';')[0]!.trim().toLowerCase());
}

/** A PDF, by type, or by name when the platform stored no type. */
export function isPdf(mime: string, name: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type === 'application/pdf') return true;
  return (type === '' || type === 'application/octet-stream') && /\.pdf$/i.test(name.trim());
}

export function isPdfRef(ref: MediaRef): boolean {
  return ref.src.startsWith(FILE_REF_PREFIX) && isPdf(ref.mime, ref.name);
}

/** A saved email (.eml), by type, or by name when the platform stored no
 *  useful type. Outlook's .msg is a different, binary format and is not one. */
export function isMail(mime: string, name: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type === 'message/rfc822') return true;
  return /\.eml$/i.test(name.trim()) && (type === '' || type === 'application/octet-stream' || type.startsWith('message/') || type === 'text/plain');
}

export function isMailRef(ref: MediaRef): boolean {
  return ref.src.startsWith(FILE_REF_PREFIX) && isMail(ref.mime, ref.name);
}

/** Application MIME types that hold human-readable plain text. */
const TEXT_APP_MIMES = new Set([
  'application/json',
  'application/ld+json',
  'application/x-ndjson',
  'application/jsonl',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/toml',
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'application/typescript',
  'application/sql',
  'application/x-sh',
  'application/x-httpd-php',
]);

/** Extensions read as plain text when the platform stored no useful MIME type. */
const TEXT_EXT_RE = /\.(?:txt|log|md|markdown|csv|tsv|json|jsonl|ndjson|xml|yaml|yml|toml|ini|cfg|conf|properties|env|sql|sh|bash|zsh|bat|ps1|py|js|mjs|cjs|ts|tsx|jsx|css|scss|less|html|htm|rs|go|java|kt|swift|c|h|cpp|hpp|cs|rb|php|lua|pl|r|diff|patch|ics|vcf|srt|vtt)$/i;

/**
 * A plain-text file (`.txt`, logs, CSV, JSON, Markdown, config or source code),
 * read from its decrypted bytes as React text. Pictures (including SVG), PDFs,
 * saved emails (`.eml`) and RTF keep their own handling and are never matched here.
 */
export function isText(mime: string, name: string): boolean {
  if (isPictureMime(mime) || isPdf(mime, name) || isMail(mime, name)) return false;
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type === 'text/rtf' || type === 'application/rtf') return false;
  if (type.startsWith('text/') || TEXT_APP_MIMES.has(type)) return true;
  const trimmed = name.trim();
  // Windows browsers often tag `.csv` with Excel's MIME type.
  if (type === 'application/vnd.ms-excel' && /\.csv$/i.test(trimmed)) return true;
  return (type === '' || type === 'application/octet-stream') && TEXT_EXT_RE.test(trimmed);
}

export function isTextRef(ref: MediaRef): boolean {
  return ref.src.startsWith(FILE_REF_PREFIX) && isText(ref.mime, ref.name);
}

/** A file the viewer reads from its stored bytes rather than as a picture. */
export function isDocumentRef(ref: MediaRef): boolean {
  return isPdfRef(ref) || isMailRef(ref) || isTextRef(ref);
}

/**
 * Every picture, PDF, saved email and plain-text file in a note, in document order,
 * beside the position of each node. The position is what a node view knows about
 * itself, and it tells two references to one stored file apart, which the uuid cannot.
 */
export function mediaInDoc(doc: PMNode): { refs: MediaRef[]; positions: number[] } {
  const refs: MediaRef[] = [];
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    const name = node.type.name;
    if (name === 'image') {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      // The image node shows no asset address that note text spelled, so the viewer does not either.
      if (src && allowedImageSource(src)) {
        const caption = typeof node.attrs.title === 'string' && node.attrs.title.trim() ? node.attrs.title.trim() : undefined;
        refs.push({
          src,
          name: typeof node.attrs.alt === 'string' ? node.attrs.alt : '',
          mime: '',
          ...(caption ? { caption } : {}),
        });
        positions.push(pos);
      }
      return false;
    }
    if (name === 'attachment') {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      const mime = typeof node.attrs.mimetype === 'string' ? node.attrs.mimetype : '';
      const file = typeof node.attrs.filename === 'string' ? node.attrs.filename : '';
      if (src.startsWith(FILE_REF_PREFIX) && (isPictureMime(mime) || isPdf(mime, file) || isMail(mime, file) || isText(mime, file))) {
        refs.push({ src, name: file, mime });
        positions.push(pos);
      }
      return false;
    }
    return true;
  });
  return { refs, positions };
}

// ── Requests ────────────────────────────────────────────────────────
//
// A node view, the Files list and a contact all open the same viewer, and a
// node view can be torn down while its viewer is still open. So the viewer is
// not rendered by whoever asks for it: one host in NotesView listens here and
// owns it.

export type ViewerRequest = {
  items: MediaRef[];
  index: number;
  /** Told which item was on screen when the viewer closed. */
  onClose?: (index: number) => void;
};

export type PickerRequest = {
  onPick: (ref: MediaRef) => void;
};

let viewerListener: ((req: ViewerRequest) => void) | null = null;
let pickerListener: ((req: PickerRequest) => void) | null = null;

export function openMediaViewer(req: ViewerRequest): void {
  if (req.items.length === 0 || !req.items[req.index]) return;
  viewerListener?.(req);
}

/** Open the viewer on the node at `pos`, moving through the rest of its note. */
export function openMediaViewerInDoc(doc: PMNode, pos: number, onEditCurrent?: () => void): void {
  const { refs, positions } = mediaInDoc(doc);
  const index = positions.indexOf(pos);
  if (index >= 0) {
    if (onEditCurrent) refs[index] = { ...refs[index]!, onEdit: onEditCurrent };
    openMediaViewer({ items: refs, index });
  }
}

export function openPicturePicker(req: PickerRequest): void {
  pickerListener?.(req);
}

export function listenForMediaViewer(listener: (req: ViewerRequest) => void): () => void {
  viewerListener = listener;
  return () => {
    if (viewerListener === listener) viewerListener = null;
  };
}

export function listenForPicturePicker(listener: (req: PickerRequest) => void): () => void {
  pickerListener = listener;
  return () => {
    if (pickerListener === listener) pickerListener = null;
  };
}
