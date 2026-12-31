/**
 * A plain-text attachment (`.txt`, logs, JSON, CSV, Markdown, config or code)
 * drawn as React text: in the shared viewer (with in-file search and copy),
 * and as the card preview of a Files note. Decoded on the device from
 * decrypted bytes, never parsed as HTML: nothing executes, nothing hits the network.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, CaretUp } from './icons';
import { Callout, CopyButton, IconButton, ListSearchInput } from './ui';
import { loadAttachmentHead } from './EncryptedAttachment';
import { isBlobDamaged } from './blobDamaged';
import { formatBytes } from './formatBytes';
import { onMediaWipe } from './mediaWipe';
import { MAX_CELLS } from './tableGrid';
import {
  decodeTextBytes,
  findTextMatches,
  TEXT_VIEW_MAX_BYTES,
  type TextMatch,
} from './textDecode';

type ReadableDoc = {
  text: string;
  rows?: string[][] | null;
  binary: boolean;
  truncated: boolean;
  totalBytes: number;
  shownBytes?: number;
};

type TextLoadState =
  | { kind: 'ok'; doc: ReadableDoc }
  | { kind: 'encrypted' }
  | { kind: 'tooLarge' }
  | { kind: 'damaged' }
  | { kind: 'failed' };

/** One decode per stored file for the session, shared by the card and the viewer. */
const decodedCache = new Map<string, Promise<TextLoadState>>();
onMediaWipe(() => decodedCache.clear());

function loadTextDoc(source: string | File, rich: boolean, filename: string, mime: string): Promise<TextLoadState> {
  const read = () => (rich ? readRichDoc(source, filename, mime) : readPlainTextDoc(source))
    .catch((err: unknown): TextLoadState => ({ kind: isBlobDamaged(err) ? 'damaged' : 'failed' }));
  if (typeof source !== 'string') return read();
  const key = rich ? `rich:${source}` : source;
  let p = decodedCache.get(key);
  if (!p) {
    p = read();
    decodedCache.set(key, p);
    // Failures are evicted so a retry or reopen reads again.
    void p.then((res) => { if (res.kind !== 'ok') decodedCache.delete(key); });
  }
  return p;
}

async function readHead(source: string | File, cap: number) {
  if (typeof source === 'string') return loadAttachmentHead(source, cap);
  const data = new Uint8Array(await source.slice(0, cap).arrayBuffer());
  return { data, totalBytes: source.size, meta: { name: source.name } };
}

async function readPlainTextDoc(source: string | File): Promise<TextLoadState> {
  const head = await readHead(source, TEXT_VIEW_MAX_BYTES);
  if (!head) return { kind: 'failed' };
  const doc: ReadableDoc = decodeTextBytes(head.data, head.totalBytes, TEXT_VIEW_MAX_BYTES);
  if (typeof source !== 'string' && /\.[ct]sv$/i.test(source.name) && !doc.binary && doc.text.trim()) {
    const { parseCsvRows } = await import('./import/passwordCsv');
    let cells = 0;
    try {
      const rows = parseCsvRows(doc.text, /\.tsv$/i.test(source.name) ? '\t' : undefined, () => {
        if (++cells > MAX_CELLS) throw new RangeError();
      });
      // A ragged table can still make the browser lay out a huge rectangular grid.
      doc.rows = rows.every(row => row.length * rows.length <= MAX_CELLS) ? rows : null;
    } catch (err) {
      if (cells <= MAX_CELLS) throw err;
      doc.rows = null;
    }
  }
  return { kind: 'ok', doc };
}

async function readRichDoc(source: string | File, filename: string, mime: string): Promise<TextLoadState> {
  const {
    DOC_VIEW_MAX_BYTES,
    DOC_VIEW_MAX_CHARS,
    RTF_READ_MAX_BYTES,
    extractDocumentText,
    looksLikeRtf,
  } = await import('./docExtract');
  const cap = looksLikeRtf(mime, filename) ? RTF_READ_MAX_BYTES : DOC_VIEW_MAX_BYTES + 1;
  const head = await readHead(source, cap);
  if (!head) return { kind: 'failed' };
  const res = await extractDocumentText(head.data, filename || head.meta.name || '', head.totalBytes, DOC_VIEW_MAX_CHARS);
  if (res.kind === 'encrypted') return { kind: 'encrypted' };
  if (res.kind === 'tooLarge') return { kind: 'tooLarge' };
  if (res.kind === 'unsupported') return { kind: 'failed' };
  return {
    kind: 'ok',
    doc: { text: res.text, binary: false, truncated: res.truncated, totalBytes: res.totalBytes },
  };
}

function useTextDoc(source: string | File, rich = false, filename = '', mime = ''): TextLoadState | 'loading' {
  const [state, setState] = useState<TextLoadState | 'loading'>('loading');
  useEffect(() => {
    let alive = true;
    setState('loading');
    void loadTextDoc(source, rich, filename, mime).then((res) => { if (alive) setState(res); });
    return () => { alive = false; };
  }, [source, rich, filename, mime]);
  return state;
}

function HighlightedText({ text, matches, activeIndex, activeRef }: {
  text: string;
  matches: readonly TextMatch[];
  activeIndex: number;
  activeRef: React.RefObject<HTMLElement | null>;
}) {
  if (matches.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    if (m.start > cursor) parts.push(text.slice(cursor, m.start));
    const active = i === activeIndex;
    parts.push(
      <mark
        key={m.start}
        ref={active ? activeRef : undefined}
        className={active ? 'bg-accent-fill text-white rounded-sm' : 'bg-accent/25 text-pn rounded-sm'}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    cursor = m.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** Plain-text or rich-document file in the shared viewer: searchable, copyable, scrollable React text. */
export function TextView({ source, rich = false, filename = '', mime = '' }: {
  source: string | File;
  rich?: boolean;
  filename?: string;
  mime?: string;
}) {
  const { t } = useTranslation(['media', 'notes']);
  const state = useTextDoc(source, rich, filename, mime);
  const local = typeof source !== 'string';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeMarkRef = useRef<HTMLElement | null>(null);

  const text = state !== 'loading' && state.kind === 'ok' && !state.doc.binary && !state.doc.rows ? state.doc.text : '';
  const trimmed = query.trim();
  const { matches, capped } = useMemo(
    () => (trimmed ? findTextMatches(text, trimmed) : { matches: [], capped: false }),
    [text, trimmed],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmed, source]);

  useEffect(() => {
    if (matches.length === 0) return;
    activeMarkRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    // Skip height-only resizes (e.g. mobile scroll chrome hiding/showing) so
    // scrolling away from a search hit does not snap the reader back.
    let lastWidth = window.innerWidth;
    let lastHeight = window.innerHeight;
    const recenter = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const heightOnly = w === lastWidth && h !== lastHeight;
      lastWidth = w;
      lastHeight = h;
      if (heightOnly) return;
      activeMarkRef.current?.scrollIntoView?.({ block: 'center' });
    };
    window.addEventListener('resize', recenter);
    return () => window.removeEventListener('resize', recenter);
  }, [activeIndex, matches]);

  // Cmd/Ctrl+F focuses the in-file search field instead of opening browser find.
  useEffect(() => {
    if (!text) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [text]);

  if (state === 'loading' || state.kind !== 'ok') {
    const message = state === 'loading'
      ? t('textView.loading')
      : state.kind === 'encrypted'
        ? t(local ? 'viewer.localEncrypted' : 'textView.encrypted')
        : local ? t('viewer.localFailed')
        : state.kind === 'tooLarge'
          ? t('attachment.previewTooLarge')
          : state.kind === 'damaged'
            ? t('attachment.damaged')
            : t('textView.failed');
    return (
      <div data-backdrop="" className="h-full flex items-center justify-center px-6 text-body text-white/70 text-center">
        {message}
      </div>
    );
  }

  const { doc } = state;
  const step = (delta: number) => {
    if (matches.length === 0) return;
    if (matches.length === 1) return activeMarkRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    setActiveIndex((i) => (i + delta + matches.length) % matches.length);
  };

  return (
    <div data-backdrop="" className="h-full flex flex-col items-center px-3 sm:px-0 py-1 min-h-0">
      <article className="w-full max-w-4xl flex flex-col max-h-full min-h-0 rounded-lg bg-surface-2 text-pn border border-divider overflow-hidden select-text">
        {text && (
          <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-divider">
            <div className="min-w-[11rem] flex-1">
              <ListSearchInput
                inputRef={searchInputRef}
                value={query}
                onChange={setQuery}
                placeholder={t('textView.findPlaceholder')}
                ariaLabel={t('textView.findPlaceholder')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && matches.length > 0) {
                    e.preventDefault();
                    step(e.shiftKey ? -1 : 1);
                  }
                }}
              />
            </div>
            <div className="ms-auto flex max-w-full items-center gap-1.5">
              {trimmed && (
                <>
                  <span className="min-w-0 text-small tabular-nums text-pn-muted text-end break-words px-1">
                    {matches.length === 0
                      ? t('notes:empty.noMatches')
                      : capped
                        ? t('textView.matchCountCapped', { index: activeIndex + 1, count: matches.length })
                        : t('viewer.position', { index: activeIndex + 1, count: matches.length })}
                  </span>
                  <IconButton
                    label={t('viewer.previous')}
                    position="below"
                    disabled={matches.length === 0}
                    onClick={() => step(-1)}
                  >
                    <CaretUp aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={t('viewer.next')}
                    position="below"
                    disabled={matches.length === 0}
                    onClick={() => step(1)}
                  >
                    <CaretDown aria-hidden="true" />
                  </IconButton>
                </>
              )}
              <CopyButton value={doc.text} label={t('copyText')} position="below-end" />
            </div>
          </div>
        )}
        {doc.rows === null && (
          <div className="shrink-0 px-3 pt-2">
            <Callout tone="info">{t('textView.tableTooLarge')}</Callout>
          </div>
        )}
        {doc.truncated && !doc.binary && (
          <div className="shrink-0 px-3 pt-2">
            <Callout tone="info">
              {local ? t('viewer.localTruncated') : doc.shownBytes !== undefined
                ? t('textView.truncated', {
                    shown: formatBytes(doc.shownBytes),
                    total: formatBytes(doc.totalBytes),
                  })
                : t('textView.truncatedDoc')}
            </Callout>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-5">
          {doc.binary ? (
            <p className="text-body text-pn-muted">{t(local ? 'viewer.localFailed' : 'textView.binary')}</p>
          ) : doc.text.length === 0 ? (
            <p className="text-body text-pn-muted">{t('textView.empty')}</p>
          ) : doc.rows ? (
            <table aria-label={filename} className="w-max min-w-full text-compact border-collapse">
              <tbody>
                {doc.rows.map((row, i) => (
                  <tr key={i} className="first:bg-track first:font-medium">
                    {row.map((cell, j) => (
                      <td key={j} dir="auto" className="border border-divider px-3 py-2 max-w-96 align-top whitespace-pre-wrap break-words">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <pre
              dir="auto"
              className={
                rich
                  ? 'm-0 font-sans text-body leading-relaxed whitespace-pre-wrap break-words text-pn'
                  : 'm-0 font-mono text-compact leading-relaxed whitespace-pre-wrap break-words text-pn'
              }
            >
              <HighlightedText
                text={doc.text}
                matches={matches}
                activeIndex={activeIndex}
                activeRef={activeMarkRef}
              />
            </pre>
          )}
        </div>
      </article>
    </div>
  );
}

/** The card preview of a Files note holding one plain-text or rich-document file. Spans
 *  throughout because this sits inside a button in `FilePreview`. */
export function TextCover({ uuid, rich = false, filename = '', mime = '' }: {
  uuid: string;
  rich?: boolean;
  filename?: string;
  mime?: string;
}) {
  const { t } = useTranslation('media');
  const state = useTextDoc(uuid, rich, filename, mime);
  if (state === 'loading' || state.kind !== 'ok') {
    const message = state === 'loading'
      ? t('textView.loading')
      : state.kind === 'encrypted'
        ? t('textView.encrypted')
        : state.kind === 'tooLarge'
          ? t('attachment.previewTooLarge')
          : state.kind === 'damaged'
            ? t('attachment.damaged')
            : t('textView.failed');
    return (
      <span className="block px-4 py-10 text-body text-center text-pn-muted">
        {message}
      </span>
    );
  }
  const { doc } = state;
  if (doc.binary || doc.text.length === 0) {
    return (
      <span className="block px-4 py-10 text-body text-center text-pn-muted">
        {doc.binary ? t('textView.binary') : t('textView.empty')}
      </span>
    );
  }
  return (
    <span className="block p-4 text-start">
      <span
        className={`block ${rich ? 'font-sans' : 'font-mono'} text-compact text-pn-soft leading-snug line-clamp-6 whitespace-pre-wrap break-words`}
        dir="auto"
      >
        {doc.text.slice(0, 600)}
      </span>
    </span>
  );
}
