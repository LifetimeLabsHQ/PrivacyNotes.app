/**
 * A plain-text attachment (`.txt`, logs, JSON, CSV, Markdown, config or code)
 * drawn as React text: in the shared viewer (with in-file search and copy),
 * and as the card preview of a Files note that holds one. Decoded on the
 * device from decrypted bytes, never parsed as HTML, so nothing executes and
 * nothing reaches the network (#1119).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, CaretUp } from './icons';
import { Callout, CopyButton, IconButton, ListSearchInput } from './ui';
import { loadAttachmentHead } from './EncryptedAttachment';
import { isBlobDamaged } from './blobDamaged';
import { formatBytes } from './formatBytes';
import {
  decodeTextBytes,
  findTextMatches,
  TEXT_VIEW_MAX_BYTES,
  type DecodedText,
  type TextMatch,
} from './textDecode';

type TextLoadState =
  | { kind: 'ok'; doc: DecodedText }
  | { kind: 'damaged' }
  | { kind: 'failed' };

/** One decode per stored file for the session, shared by the card and the viewer. */
const decodedCache = new Map<string, Promise<TextLoadState>>();

function loadTextDoc(uuid: string): Promise<TextLoadState> {
  let p = decodedCache.get(uuid);
  if (!p) {
    p = loadAttachmentHead(uuid, TEXT_VIEW_MAX_BYTES)
      .then((head): TextLoadState => {
        if (!head) return { kind: 'failed' };
        return { kind: 'ok', doc: decodeTextBytes(head.data, head.totalBytes, TEXT_VIEW_MAX_BYTES) };
      })
      .catch((err: unknown): TextLoadState => ({
        kind: isBlobDamaged(err) ? 'damaged' : 'failed',
      }));
    decodedCache.set(uuid, p);
    // Failures are evicted so a retry or reopen reads again.
    void p.then((res) => { if (res.kind !== 'ok') decodedCache.delete(uuid); });
  }
  return p;
}

function useTextDoc(uuid: string): TextLoadState | 'loading' {
  const [state, setState] = useState<TextLoadState | 'loading'>('loading');
  useEffect(() => {
    let alive = true;
    setState('loading');
    void loadTextDoc(uuid).then((res) => { if (alive) setState(res); });
    return () => { alive = false; };
  }, [uuid]);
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

/** Plain-text file in the shared viewer: searchable, copyable, scrollable React text. */
export function TextView({ uuid }: { uuid: string }) {
  const { t } = useTranslation(['media', 'notes']);
  const state = useTextDoc(uuid);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeMarkRef = useRef<HTMLElement | null>(null);

  const text = state !== 'loading' && state.kind === 'ok' && !state.doc.binary ? state.doc.text : '';
  const trimmed = query.trim();
  const { matches, capped } = useMemo(
    () => (trimmed ? findTextMatches(text, trimmed) : { matches: [], capped: false }),
    [text, trimmed],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmed, uuid]);

  useEffect(() => {
    if (matches.length === 0) return;
    activeMarkRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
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
    setActiveIndex((i) => (i + delta + matches.length) % matches.length);
  };

  return (
    <div data-backdrop="" className="h-full flex flex-col items-center px-3 sm:px-0 py-1 min-h-0">
      <article className="w-full max-w-4xl flex flex-col max-h-full min-h-0 rounded-lg bg-surface-2 text-pn border border-divider overflow-hidden select-text">
        {!doc.binary && doc.text.length > 0 && (
          <div className="shrink-0 flex items-center gap-1.5 px-3 py-2 border-b border-divider">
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
            {trimmed && (
              <>
                <span className="text-small tabular-nums text-pn-muted whitespace-nowrap px-1">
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
        )}
        {doc.truncated && !doc.binary && (
          <div className="shrink-0 px-3 pt-2">
            <Callout tone="info">
              {t('textView.truncated', {
                shown: formatBytes(doc.shownBytes),
                total: formatBytes(doc.totalBytes),
              })}
            </Callout>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
          {doc.binary ? (
            <p className="text-body text-pn-muted">{t('textView.binary')}</p>
          ) : doc.text.length === 0 ? (
            <p className="text-body text-pn-muted">{t('textView.empty')}</p>
          ) : (
            <pre
              dir="auto"
              className="m-0 font-mono text-compact leading-relaxed whitespace-pre-wrap break-words text-pn"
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

/** The card preview of a Files note holding one plain-text file. Spans
 *  throughout because this sits inside a button in `FilePreview`. */
export function TextCover({ uuid }: { uuid: string }) {
  const { t } = useTranslation('media');
  const state = useTextDoc(uuid);
  if (state === 'loading' || state.kind !== 'ok') {
    const message = state === 'loading'
      ? t('textView.loading')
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
        className="block font-mono text-compact text-pn-soft leading-snug line-clamp-6 whitespace-pre-wrap break-words"
        dir="auto"
      >
        {doc.text.slice(0, 600)}
      </span>
    </span>
  );
}
