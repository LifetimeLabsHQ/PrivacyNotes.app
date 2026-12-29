/**
 * TipTap node for encrypted file attachments: a one-line chip whose tile shows a
 * picture or PDF, or a card in a Files-pillar note that holds one such file
 * (`filePreview`, `showsFileCard`). Files are encrypted client-side, stored in
 * the same bucket as images, and referenced as `pn:file/<uuid>`.
 */

import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { EncryptedAttachmentView } from './attachment/AttachmentNodeView';
import { createAttachmentUploadPlugin } from './attachment/pastePlugin';
import type { AttachmentOptions } from './attachment/store';
import { cleanFileName } from './fileNames';

export { holdsOneFile, showsFileCard } from './attachment/FilePreview';
export { registerGeoDropPlaceHandler } from './attachment/pastePlugin';
export { attachmentIdForUrl, audioDurationFromBytes, cachedAttachmentUrl, cachedPdfCover, cachedPdfStrip, loadAttachmentData, loadAttachmentHead, loadAttachmentUrl, loadPdfCover, loadPdfStrip, ownPictureMiss, readAttachmentUrl, requestAttachmentRename, resolveDuration, saveStoredAttachment, setAttachmentStore } from './attachment/store';
export type { PdfCoverImage } from './attachment/store';
export { setAttachmentUploadContext, triggerAttachmentUpload } from './attachment/upload';

// ------------------------------------------------------------------
// TipTap Extension
// ------------------------------------------------------------------

export const EncryptedAttachment = Node.create<AttachmentOptions>({
  name: 'attachment',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return { onRename: null, allowRename: false, filePreview: false };
  },

  addAttributes() {
    return {
      src: { default: null },
      filename: { default: null },
      filesize: { default: null },
      mimetype: { default: null },
    };
  },

  parseHTML() {
    return [
      // Explicit data-attachment tag (from renderHTML).
      {
        tag: 'a[data-attachment]',
        getAttrs(dom) {
          const el = dom as HTMLAnchorElement;
          return {
            src: el.getAttribute('href'),
            filename: el.getAttribute('data-filename'),
            filesize: el.getAttribute('data-filesize'),
            mimetype: el.getAttribute('data-mimetype'),
          };
        },
      },
      // markdown-it produces <a href="pn:file/uuid">name|size|mime</a>
      // from [name|size|mime](pn:file/uuid). Detect via href prefix.
      {
        tag: 'a[href^="pn:file/"], a[href^="pn:sfile/"]',
        getAttrs(dom) {
          const el = dom as HTMLAnchorElement;
          const href = el.getAttribute('href') || '';
          // Parse pipe-delimited text: "filename|size|mime"
          const text = el.textContent || '';
          const parts = text.split('|');
          return {
            src: href,
            // The link text is whatever the note holds, an import's included,
            // so the name shown and saved goes through the same cleaning as
            // a rename.
            filename: cleanFileName(parts[0] || '', 'Attachment'),
            filesize: parts[1] || '',
            mimetype: parts[2] || '',
          };
        },
        // Higher priority than the Link extension so we intercept first.
        priority: 60,
      },
    ];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, string> }) {
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        'data-attachment': 'true',
        'data-filename': HTMLAttributes.filename,
        'data-filesize': HTMLAttributes.filesize,
        'data-mimetype': HTMLAttributes.mimetype,
        href: HTMLAttributes.src,
      }),
      HTMLAttributes.filename || 'Attachment',
    ];
  },

  addNodeView() {
    // Keep the Markdown node and its metadata without mounting vault media.
    if (this.options.plaintextOnly) return ({ node }) => {
      const dom = document.createElement('div');
      dom.textContent = node.attrs.filename;
      dom.contentEditable = 'false';
      return { dom };
    };
    return ReactNodeViewRenderer(EncryptedAttachmentView as never);
  },

  addProseMirrorPlugins() {
    return this.options.plaintextOnly ? [] : [createAttachmentUploadPlugin()];
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (s: string) => void;
            esc: (s: string) => string;
            closeBlock: (n: unknown) => void;
          },
          node: { attrs: { src: string; filename: string; filesize: string; mimetype: string } },
        ) {
          // Serialize as: [filename|size|mime](pn:file/<uuid>)
          // The pipe-delimited format packs metadata into the link text
          // so it survives markdown roundtrip without needing extra syntax.
          const name = state.esc(node.attrs.filename || 'Attachment');
          const size = state.esc(node.attrs.filesize || '');
          const mime = state.esc(node.attrs.mimetype || '');
          const src = state.esc(node.attrs.src || '');
          state.write(`[${name}|${size}|${mime}](${src})`);
          // closeBlock, not a trailing "\n": only closeBlock leaves the blank
          // line that makes the next block its own paragraph. With a bare
          // newline, markdown-it (breaks: true) turns the softbreak between two
          // chips into a two-line-tall <br>-only paragraph that returns on every
          // reload, and glues the paragraph after a chip onto the chip's line.
          state.closeBlock(node);
        },
      },
    };
  },
});
