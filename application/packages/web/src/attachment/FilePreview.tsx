import { useMediaRevision } from '../mediaWipe';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isBlobDamaged } from '../blobDamaged';
import { Archive, File as FileGlyph, FileText, Image, MusicNotes, VideoCamera } from '../icons';
import { cachedAttachmentUrl, ownPictureMiss, readAttachmentUrl } from './store';

// The glyph inside a chip button takes no pointer events, so a press on it
// lands on the button itself. The editor ignores a press on a button and
// handles one on anything else, so a press on a bare glyph would also select
// the chip under the button's own action.
export const BUTTON_CONTENT = '[&>*]:pointer-events-none';

// ------------------------------------------------------------------
// File type icon helper
// ------------------------------------------------------------------

/** SVG icon for file type - replaces emoji for a cleaner look. */
export function FileTypeIcon({ mime, text = false, size = 18 }: { mime: string; text?: boolean; size?: number }) {
  if (mime.startsWith('audio/')) {
    return <MusicNotes size={size} />;
  }
  if (mime.startsWith('video/')) {
    return <VideoCamera size={size} />;
  }
  if (mime.startsWith('image/')) {
    return <Image size={size} />;
  }
  if (mime === 'application/zip' || mime.includes('compressed') || mime.includes('archive')) {
    return <Archive size={size} />;
  }
  if (text || mime.startsWith('text/')) {
    return <FileText size={size} />;
  }
  return <FileGlyph size={size} />;
}

// ------------------------------------------------------------------
// The file card's preview
// ------------------------------------------------------------------

/** Answered once per document: every chip in a note asks after each edit,
 *  and a document is never changed in place. */
const oneFileDocs = new WeakMap<ProseMirrorNode, boolean>();

/**
 * Whether a document holds exactly one file chip. A picture placed from Files
 * is a picture node, not a chip, so it is not one of the note's files.
 */
export function holdsOneFile(doc: ProseMirrorNode): boolean {
  let one = oneFileDocs.get(doc);
  if (one === undefined) {
    let chips = 0;
    doc.descendants((node) => {
      if (node.type.name === 'attachment') chips += 1;
      // A chip is a block, so the inside of a paragraph never holds one.
      return !node.isTextblock;
    });
    one = chips === 1;
    oneFileDocs.set(doc, one);
  }
  return one;
}

/**
 * Whether a note's picture or PDF draws as the file card: only in a note the
 * Files pillar made, and only while that note holds one file. A note of
 * several files reads as a list, and a card per file would make it a gallery.
 */
export function showsFileCard(fileNote: boolean, doc: ProseMirrorNode): boolean {
  return fileNote && holdsOneFile(doc);
}

// pdf.js is fetched the first time a PDF card or the viewer needs it, never
// on the way to the first render.
const PdfCover = lazy(() => import('../PdfPages').then((m) => ({ default: m.PdfCover })));
const MailCover = lazy(() => import('../MailView').then((m) => ({ default: m.MailCover })));
const TextCover = lazy(() => import('../TextView').then((m) => ({ default: m.TextCover })));

/**
 * The file itself on the card a Files upload opens as: a picture at its
 * stored size, never scaled up, or a PDF's first page with its page count.
 * The whole area opens the viewer. Spans, not divs: it sits inside a button.
 */
export function FilePreview({ uuid, pdf, mail, text, richDoc = false, name, mime = '', onOpen, onDamaged }: {
  uuid: string;
  pdf: boolean;
  mail: boolean;
  text: boolean;
  richDoc?: boolean;
  name: string;
  mime?: string;
  onOpen: () => void;
  /** The picture's bytes do not open; the chip shows that state in place of this card. */
  onDamaged: () => void;
}) {
  const { t } = useTranslation('media');
  // A PDF, mail, plain-text or rich-document file is read from its bytes; only a picture has a URL.
  const revision = useMediaRevision();
  const readableText = text || richDoc;
  const fromBytes = pdf || mail || readableText;
  const [url, setUrl] = useState<string | null>(() => (fromBytes ? null : cachedAttachmentUrl(uuid)));
  const [missing, setMissing] = useState(false);
  // Fig 9's line for an account in its own storage; null keeps "Image not found".
  const [missLine, setMissLine] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (fromBytes) return;
    const cached = cachedAttachmentUrl(uuid);
    setUrl(cached);
    setMissing(false);
    if (cached) return;
    let alive = true;
    void readAttachmentUrl(uuid).then((loaded) => {
      if (!alive) return;
      if (loaded) setUrl(loaded);
      else {
        setMissLine(ownPictureMiss(false));
        setMissing(true);
      }
    }, (err: unknown) => {
      if (!alive) return;
      if (isBlobDamaged(err)) onDamaged();
      else {
        setMissLine(ownPictureMiss(true, err));
        setMissing(true);
      }
    });
    return () => { alive = false; };
  }, [uuid, fromBytes, onDamaged, revision]);

  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); onOpen(); }}
      aria-label={t('attachment.view')}
      className={`block w-full bg-surface-1 ${mail || readableText ? 'cursor-pointer' : 'cursor-zoom-in'} outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${BUTTON_CONTENT}`}
    >
      {mail ? (
        <Suspense fallback={<span className="block py-10" />}>
          <MailCover uuid={uuid} />
        </Suspense>
      ) : readableText ? (
        <Suspense fallback={<span className="block py-10" />}>
          <TextCover uuid={uuid} rich={richDoc} filename={name} mime={mime} />
        </Suspense>
      ) : pdf ? (
        <Suspense fallback={<span className="block py-16" />}>
          <PdfCover key={uuid} uuid={uuid} name={name} />
        </Suspense>
      ) : url ? (
        <span className="flex justify-center p-3">
          <img
            src={url}
            alt={name}
            draggable={false}
            className="block max-w-full max-h-[60vh] !my-0 rounded-md"
          />
        </span>
      ) : (
        <span className="block px-4 py-16 text-body text-center text-pn-muted">
          {missing ? missLine ?? t('image.notFound') : t('image.loading')}
        </span>
      )}
    </button>
  );
}

