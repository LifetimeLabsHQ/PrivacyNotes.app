/**
 * What the shared viewer can show: pictures, PDFs, saved emails and plain text
 * files, each as the `src` a note stores (`pn:img/`, `pn:file/`, or a path or
 * URL), resolved as the note does. Recordings and other files keep their chip.
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { isUuid } from './uuid';
import { isSameOriginPath } from './sameOriginPath';
import { allowedImageSource } from './markdownFolder/assetSource';

export type MediaRef = {
  /** Files navigation can cross notes while the selected pane stays put. */
  noteId?: string;
  /** What the note stores: `pn:img/<uuid>`, `pn:file/<uuid>`, or a path. */
  src: string;
  /** Shown in the viewer header; empty when the note records none. */
  name: string;
  /** Files keeps its display label separate from the picture's recorded name. */
  downloadName?: string;
  /** The recorded MIME type, or '' for a picture node, which carries none. */
  mime: string;
  /** An OS-opened file has an empty src so it cannot name a vault file or URL. */
  localFile?: File;
  /** Optional image caption shown below the picture in the viewer. */
  caption?: string;
  /** Optional handler to open the Edit PDF modal for this PDF ref (carries
   *  the chip's in-place Replace/Save callbacks when opened from a note). */
  onEdit?: () => void;
};

export const PICTURE_PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export const IMAGE_REF_PREFIX = 'pn:img/';
export const FILE_REF_PREFIX = 'pn:file/';
export const SHARED_IMAGE_REF_PREFIX = 'pn:simg/';
export const SHARED_FILE_REF_PREFIX = 'pn:sfile/';

export function parseSharedMediaRef(src: string): { kind: 'simg' | 'sfile'; blobId: string } | null {
  const kind = src.startsWith(SHARED_IMAGE_REF_PREFIX) ? 'simg' : src.startsWith(SHARED_FILE_REF_PREFIX) ? 'sfile' : null;
  if (!kind) return null;
  const blobId = src.slice(kind === 'simg' ? SHARED_IMAGE_REF_PREFIX.length : SHARED_FILE_REF_PREFIX.length);
  return isUuid(blobId) ? { kind, blobId } : null;
}

export function isSharedMediaRef(src: string): boolean {
  return parseSharedMediaRef(src) !== null;
}

export function sharedPictureSource(src: string): boolean {
  return isSharedMediaRef(src) || (isSameOriginPath(src) && allowedImageSource(src));
}

/** Every `pn:img/<uuid>` in a body; global, so reset `lastIndex` before an exec loop. */
export const IMAGE_REF_RE = /pn:img\/([0-9a-f-]{36})/g;

/** The uuids of every `pn:file/` reference in a body: a file chip, a picture placed from Files, a vault file. */
export function extractAttachmentIds(body: string): Set<string> {
  const ids = new Set<string>();
  if (!body || !body.includes(FILE_REF_PREFIX)) return ids;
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

function isFileRef(ref: MediaRef): boolean {
  return Boolean(ref.localFile) || ref.src.startsWith(FILE_REF_PREFIX) || parseSharedMediaRef(ref.src)?.kind === 'sfile';
}

export function isPdfRef(ref: MediaRef): boolean {
  return isFileRef(ref) && isPdf(ref.mime, ref.name);
}

/** A saved email (.eml), by type, or by name when the platform stored no
 *  useful type. Outlook's .msg is a different, binary format and is not one. */
export function isMail(mime: string, name: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type === 'message/rfc822') return true;
  return /\.eml$/i.test(name.trim()) && (type === '' || type === 'application/octet-stream' || type.startsWith('message/') || type === 'text/plain');
}

export function isMailRef(ref: MediaRef): boolean {
  return isFileRef(ref) && isMail(ref.mime, ref.name);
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

/** MIME types for readable rich documents (.docx, .odt, .rtf). */
const RICH_DOC_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'text/rtf',
  'application/rtf',
]);

/**
 * A rich document (.docx, .odt, .rtf) whose text can be read in the viewer.
 * Legacy binary .doc (application/msword) stays download-only unless its MIME names RTF/DOCX/ODT.
 */
export function isRichDoc(mime: string, name: string): boolean {
  if (isPictureMime(mime) || isPdf(mime, name) || isMail(mime, name)) return false;
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (RICH_DOC_MIMES.has(type)) return true;
  const trimmed = name.trim();
  if (/\.rtf$/i.test(trimmed)) {
    return type === '' || type === 'application/octet-stream' || type === 'text/plain' || type === 'application/msword';
  }
  if (/\.(?:docx|odt)$/i.test(trimmed)) {
    return type === '' || type === 'application/octet-stream' || type === 'application/zip' || type === 'application/x-zip-compressed';
  }
  return false;
}

export function isRichDocRef(ref: MediaRef): boolean {
  return isFileRef(ref) && isRichDoc(ref.mime, ref.name);
}

/**
 * A plain-text file (`.txt`, logs, CSV, JSON, Markdown, config or source code),
 * read from its decrypted bytes as React text. Pictures (including SVG), PDFs,
 * saved emails (`.eml`) and rich documents keep their own handling and are never matched here.
 */
export function isText(mime: string, name: string): boolean {
  if (isPictureMime(mime) || isPdf(mime, name) || isMail(mime, name) || isRichDoc(mime, name)) return false;
  const type = mime.split(';')[0]!.trim().toLowerCase();
  if (type.startsWith('text/') || TEXT_APP_MIMES.has(type)) return true;
  const trimmed = name.trim();
  // Windows browsers often tag `.csv` with Excel's MIME type.
  if (type === 'application/vnd.ms-excel' && /\.csv$/i.test(trimmed)) return true;
  return (type === '' || type === 'application/octet-stream') && TEXT_EXT_RE.test(trimmed);
}

export function isTextRef(ref: MediaRef): boolean {
  return isFileRef(ref) && isText(ref.mime, ref.name);
}

/** A file the viewer reads from its stored bytes rather than as a picture. */
export function isDocumentRef(ref: MediaRef): boolean {
  return isPdfRef(ref) || isMailRef(ref) || isTextRef(ref) || isRichDocRef(ref);
}

/**
 * Every picture, PDF, saved email and plain-text file in a note, in document order,
 * beside the position of each node. The position is what a node view knows about
 * itself, and it tells two references to one stored file apart, which the uuid cannot.
 */
export function mediaInDoc(doc: PMNode, plaintextOnly = false, sharedMedia = false): { refs: MediaRef[]; positions: number[] } {
  const refs: MediaRef[] = [];
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    const name = node.type.name;
    if (name === 'image') {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      // The image node shows no asset address that note text spelled, so the viewer does not either.
      if (plaintextOnly && (src.startsWith(IMAGE_REF_PREFIX) || src.startsWith(FILE_REF_PREFIX))) return false;
      if (sharedMedia ? !sharedPictureSource(src) : src.startsWith('pn:s')) return false;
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
    if (name === 'attachment' && !plaintextOnly) {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      const mime = typeof node.attrs.mimetype === 'string' ? node.attrs.mimetype : '';
      const file = typeof node.attrs.filename === 'string' ? node.attrs.filename : '';
      const fileRef = sharedMedia ? parseSharedMediaRef(src)?.kind === 'sfile' : src.startsWith(FILE_REF_PREFIX);
      if (fileRef && (isPictureMime(mime) || isPdf(mime, file) || isMail(mime, file) || isText(mime, file) || isRichDoc(mime, file))) {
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

type ViewerListener = (req: ViewerRequest | 'closeLocalFile') => void;
let viewerListener: ViewerListener | null = null;
let pickerListener: ((req: PickerRequest) => void) | null = null;

export function openMediaViewer(req: ViewerRequest): void {
  if (req.items.length === 0 || !req.items[req.index]) return;
  viewerListener?.(req);
}

/** Open the viewer on the node at `pos`, moving through the rest of its note. */
export function openMediaViewerInDoc(doc: PMNode, pos: number, onEditCurrent?: () => void, noteId?: string, plaintextOnly = false, sharedMedia = false): void {
  const { refs, positions } = mediaInDoc(doc, plaintextOnly, sharedMedia);
  const index = positions.indexOf(pos);
  if (index >= 0) {
    if (noteId) for (const ref of refs) ref.noteId = noteId;
    if (onEditCurrent) refs[index] = { ...refs[index]!, onEdit: onEditCurrent };
    openMediaViewer({ items: refs, index });
  }
}

export function openPicturePicker(req: PickerRequest): void {
  pickerListener?.(req);
}

export function closeLocalFile(): void {
  viewerListener?.('closeLocalFile');
}

export function listenForMediaViewer(listener: ViewerListener): () => void {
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
