/**
 * TipTap node for encrypted images. Its node view fetches and decrypts
 * `pn:img/<uuid>`, or `pn:file/<uuid>` for a picture placed from the Files
 * pillar (that upload's blob, not a copy). Pasted, dropped and uploaded images
 * are resized, WebP-encoded and EXIF-stripped client-side, then encrypted.
 */

import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { EncryptedImageView } from './image/ImageNodeView';
import { escapeEntityStarts } from './markdownEscape';
import { PICTURE_PLACEHOLDER, sharedPictureSource } from './mediaRefs';
import { PENDING_PREFIX } from './image/htmlPaste';
import { besideClickPlugin } from './image/besideClick';
import { coverAttributes, coverRulePlugin } from './image/cover';
import { createImageUploadPlugin } from './image/pastePlugin';
import { IMAGE_REF_ATTR, isBlobRef, safeImageLinkHref } from './image/store';
import { IMAGE_WIDTH_MAX, clampImageWidth } from './imageWidth';
import { allowedImageSource } from './markdownFolder/assetSource';
import { clampCoverY, coverYOfSuffix } from './noteCover';

export { copyPictureToClipboard, fetchLocalPicture, isPictureSelection, pictureClipboardHtml, sanitizePastedHtml } from './image/htmlPaste';
export { loadEncryptedImageUrl, loadStoredImageBytes, readEncryptedImageUrl, saveStoredImage, setImageStore } from './image/store';
export { insertPictureRef, registerPhotoGpsHandler, setImageUploadContext, storePicture, storePictureQuietly, storePictureWithOutcome, triggerImageUpload } from './image/upload';

// ------------------------------------------------------------------
// TipTap Extension
// ------------------------------------------------------------------

export const EncryptedImage = Node.create<{ plaintextOnly: boolean; sharedMedia?: boolean; getNoteTitle?: () => string; onEditLink?: () => void }>({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: null,
        // renderHTML below swaps our `pn:img/<uuid>` ref out of `src` for a
        // placeholder, so `src` alone cannot be trusted to round-trip. Read
        // the ref back from the attribute that kept it.
        parseHTML: (el: HTMLElement) =>
          el.getAttribute(IMAGE_REF_ATTR) || el.getAttribute('src'),
      },
      alt: { default: null },
      title: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-caption') || el.getAttribute('title') || null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['title'] ? { 'data-caption': String(attrs['title']) } : {},
      },
      captionAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const v = el.getAttribute('data-caption-align');
          return v === 'center' || v === 'right' ? v : null;
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const v = attrs['captionAlign'];
          return attrs['title'] && (v === 'center' || v === 'right') ? { 'data-caption-align': v } : {};
        },
      },
      linkHref: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const direct = el.getAttribute('data-link-href');
          if (direct) return safeImageLinkHref(direct);
          const parentLink = el.parentElement?.tagName === 'A' ? el.parentElement.getAttribute('href') : null;
          return safeImageLinkHref(parentLink);
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const href = safeImageLinkHref(typeof attrs['linkHref'] === 'string' ? attrs['linkHref'] : null);
          return href ? { 'data-link-href': href } : {};
        },
      },
      linkTitle: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const direct = el.getAttribute('data-link-title');
          if (direct) return direct;
          const parentLink = el.parentElement?.tagName === 'A' ? el.parentElement : null;
          return parentLink?.getAttribute('data-title') || parentLink?.getAttribute('title') || null;
        },
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs['linkHref'] && attrs['linkTitle'] ? { 'data-link-title': String(attrs['linkTitle']) } : {},
      },
      // Null is the automatic size: the column, held under the screen's
      // height. A width the person chose, 100 included, is kept as given and
      // lifts that height cap (#1289).
      width: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          // Parse from data attribute (set by our markdown-it plugin below)
          // or from inline style width percentage. A pasted page's
          // `width: 100%` is its layout, not a size anyone chose here.
          const dataW = clampImageWidth(parseInt(el.getAttribute('data-width') ?? '', 10));
          if (dataW !== null) return dataW;
          const match = (el.getAttribute('style') || '').match(/width:\s*(\d+)%/);
          const styleW = match ? clampImageWidth(parseInt(match[1]!, 10)) : null;
          return styleW === IMAGE_WIDTH_MAX ? null : styleW;
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          if (typeof attrs['width'] !== 'number') return {};
          return { 'data-width': String(attrs['width']) };
        },
      },
      ...coverAttributes(),
    };
  },

  parseHTML() {
    return [{ tag: 'img[src]' }];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, string> }) {
    const attrs = mergeAttributes(HTMLAttributes);
    // A placeholder keeps the browser from loading a pn:img/ or pn:file/ ref (CSP blocks it); the ref rides in a
    // data attribute because copying serializes here, and sanitizePastedHtml drops a placeholder without its ref, so
    // cut-and-paste would do nothing. A source the picture rule refuses is held back too: ProseMirror also renders
    // here with no node view as the content unmounts, and an `<img>` loads `src` at once.
    if (typeof attrs.src === 'string' && (isBlobRef(attrs.src) || (this.options.sharedMedia ? !sharedPictureSource(attrs.src) : !allowedImageSource(attrs.src)))) {
      attrs[IMAGE_REF_ATTR] = attrs.src;
      attrs.src = PICTURE_PLACEHOLDER;
    }
    return ['img', attrs];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EncryptedImageView as never, {
      stopEvent: ({ event }) => {
        const target = event.target as Element | null;
        if (target?.closest?.('[data-caption-editor], .pn-cover--positioning')) {
          return !/^(dragover|dragenter|dragleave|drop)$/.test(event.type);
        }
        return false;
      },
    });
  },

  addOptions() {
    // True in a Markdown folder note: no picture from a paste, a drop or the
    // toolbar may go to the encrypted store there.
    return { plaintextOnly: false, getNoteTitle: undefined, onEditLink: undefined };
  },

  addProseMirrorPlugins() {
    return [createImageUploadPlugin(this.options.plaintextOnly, this.options.getNoteTitle), coverRulePlugin(), besideClickPlugin()];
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
          node: {
            attrs: {
              src: string;
              alt: string;
              title: string;
              captionAlign?: string | null;
              width: number;
              textAlign?: string;
              linkHref?: string | null;
              linkTitle?: string | null;
              cover?: number | null;
            };
          },
        ) {
          // A pending picture is a paste on its way to the store, never part
          // of the note. The swap in appendTransaction removes it first; this
          // is the second wall.
          if ((node.attrs.src || '').startsWith(PENDING_PREFIX)) return;
          const alt = state.esc(node.attrs.alt || '');
          const src = state.esc(node.attrs.src || '');
          const cleanTitle = typeof node.attrs.title === 'string'
            ? node.attrs.title.replace(/[\r\n]+/g, ' ').trim()
            : '';
          const title = cleanTitle
            ? ` "${escapeEntityStarts(cleanTitle).replace(/[\\"]/g, '\\$&')}"`
            : '';
          // Append a `{width=N align=X}` suffix for anything that is not the
          // default, so size and alignment survive the markdown roundtrip (the
          // core rule below reads it back). Alignment stays in the markdown, not
          // the raw-HTML escape hatch aligned prose needs: an image is one
          // self-contained token, and the export renderer keeps working on it.
          const attrs: string[] = [];
          // A cover fills its banner, so it has no size or side of its own.
          // `width=100` is for a client older than the cover (noteCover.ts).
          const cover = clampCoverY(node.attrs.cover);
          if (cover !== null) attrs.push('width=100', `cover=${cover}`);
          else if (typeof node.attrs.width === 'number') attrs.push(`width=${node.attrs.width}`);
          const align = node.attrs.textAlign;
          if (cover === null && align && align !== 'left') attrs.push(`align=${align}`);
          const capAlign = node.attrs.captionAlign;
          if (cleanTitle && (capAlign === 'center' || capAlign === 'right')) attrs.push(`caption-align=${capAlign}`);
          const suffix = attrs.length > 0 ? `{${attrs.join(' ')}}` : '';
          const imgMd = `![${alt}](${src}${title})`;
          const href = safeImageLinkHref(node.attrs.linkHref);
          if (href) {
            const cleanLinkTitle = typeof node.attrs.linkTitle === 'string'
              ? node.attrs.linkTitle.replace(/[\r\n]+/g, ' ').trim()
              : '';
            const lTitle = cleanLinkTitle ? ` "${escapeEntityStarts(cleanLinkTitle).replace(/[\\"]/g, '\\$&')}"` : '';
            state.write(`[${imgMd}](${href.replace(/[\\()"]/g, '\\$&')}${lTitle})${suffix}`);
          } else {
            state.write(`${imgMd}${suffix}`);
          }
          // closeBlock, NOT a trailing "\n" - see the same call in
          // EncryptedAttachment.tsx for what the bare newline cost. Two images
          // in a row hit it identically: consecutive lines became one paragraph
          // with a <br>, and the ghost <br>-paragraph left between them was two
          // lines of empty space that survived every reload.
          state.closeBlock(node);
        },
        parse: {
          // Register a markdown-it core rule that unwraps linked images
          // `[![alt](src "caption")](href "title")` into `data-link-href` /
          // `data-link-title` on the image token and extracts the `{...}`
          // attribute block (`width=N`, `align=X`) from the text token
          // immediately following an image token. Both are dropped from text
          // so the braces never show.
          setup(md: {
            core: {
              ruler: {
                push: (
                  name: string,
                  fn: (state: {
                    tokens: Array<{
                      type: string;
                      children: Array<{
                        type: string;
                        content: string;
                        attrGet: (k: string) => string | null;
                        attrSet: (k: string, v: string) => void;
                      }> | null;
                    }>;
                  }) => void,
                ) => void;
              };
            };
          }) {
            const applySuffix = (
              img: { attrSet: (k: string, v: string) => void },
              next: { type: string; content: string } | undefined,
            ) => {
              if (!next || next.type !== 'text') return;
              const block = next.content.match(/^\{([^}]*)\}/);
              if (!block) return;
              const width = block[1]!.match(/\bwidth=(\d+)\b/);
              const align = block[1]!.match(/(?:^|\s)align=(left|center|right|justify)\b/);
              const capAlign = block[1]!.match(/(?:^|\s)caption-align=(left|center|right)\b/);
              const cover = coverYOfSuffix(block[1]!);
              if (!width && !align && !capAlign && cover === null) return;
              if (cover !== null) img.attrSet('data-cover', String(cover));
              if (width) img.attrSet('data-width', width[1]!);
              if (align) img.attrSet('style', `text-align: ${align[1]!}`);
              if (capAlign && (capAlign[1] === 'center' || capAlign[1] === 'right')) {
                img.attrSet('data-caption-align', capAlign[1]);
              }
              next.content = next.content.slice(block[0]!.length);
            };
            md.core.ruler.push('image_attrs', (state) => {
              for (const blockToken of state.tokens) {
                const children = blockToken.children;
                if (!children) continue;
                // Unwrap `[![alt](src)](href "title")` into image attributes.
                for (let i = 0; i < children.length - 2; i++) {
                  const open = children[i]!;
                  const img = children[i + 1]!;
                  const close = children[i + 2]!;
                  if (open.type !== 'link_open' || img.type !== 'image' || close.type !== 'link_close') continue;
                  const href = safeImageLinkHref(open.attrGet('href'));
                  const title = open.attrGet('title');
                  if (href) {
                    img.attrSet('data-link-href', href);
                    if (title) img.attrSet('data-link-title', title);
                  }
                  children.splice(i + 2, 1);
                  children.splice(i, 1);
                }
                for (let i = 0; i < children.length - 1; i++) {
                  const cur = children[i]!;
                  if (cur.type !== 'image') continue;
                  applySuffix(cur, children[i + 1]);
                }
              }
            });
          },
        },
      },
    };
  },
});
