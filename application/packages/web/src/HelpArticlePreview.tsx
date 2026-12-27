import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowSquareOut, BookOpenText, Check } from './icons';
import { helpIdFromHref } from './helpIndexData';
import type { HelpArticle } from './helpSearch';
import { Button, SETTINGS_EYEBROW } from './ui';

const COPY_ROW = /^`([^`\n]+)`$/;
const BADGE_ROW = /^\[!\[([^\]]*)\]\([^)]+\)\]\(([^)]+)\)$/;
const FILE_ROW = /^\[([^\]]+)\]\(([^)]+\.[a-z0-9]{1,8})\)$/i;
const INLINE_TOKEN = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

function CopyRow({ value }: { value: string }) {
  const { t } = useTranslation(['common', 'shell']);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(value).then(() => setCopied(true)).catch(() => {});
  };

  return (
    <div className="flex items-center gap-2 rounded-md border border-divider bg-surface-1 px-3 py-2">
      <code dir="ltr" className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap select-all font-mono text-compact text-pn">
        {value}
      </code>
      {copied ? (
        <Button
          variant="successSoft"
          icon={<Check aria-hidden="true" />}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCopy}
          className="shrink-0"
        >
          {t('shell:markdown.braveCopied')}
        </Button>
      ) : (
        <Button
          action="copy"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCopy}
          className="shrink-0"
        />
      )}
    </div>
  );
}

const BASIC_TOKEN = /\*\*([^*]+)\*\*|`([^`]+)`/g;

function renderInlineBasic(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  BASIC_TOKEN.lastIndex = 0;
  for (let m = BASIC_TOKEN.exec(text); m; m = BASIC_TOKEN.exec(text)) {
    if (m.index > cursor) out.push(text.slice(cursor, m.index));
    if (m[1] !== undefined) {
      out.push(<strong key={key++} className="font-semibold">{m[1]}</strong>);
    } else if (m[2] !== undefined) {
      out.push(
        <code key={key++} dir="ltr" className="rounded border border-divider bg-surface-1 px-1 py-0.5 font-mono text-compact">
          {m[2]}
        </code>,
      );
    }
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

function renderInline(
  text: string,
  onLink: (href: string) => void,
): ReactNode[] {
  const out: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  INLINE_TOKEN.lastIndex = 0;
  for (let m = INLINE_TOKEN.exec(text); m; m = INLINE_TOKEN.exec(text)) {
    if (m.index > cursor) out.push(text.slice(cursor, m.index));
    if (m[1] !== undefined && m[2] !== undefined) {
      const label = m[1];
      const href = m[2];
      const isInternal = helpIdFromHref(href) !== null;
      // Rendered as an inline role="link" span (no href) so prose wraps
      // word-by-word across lines and App.tsx's capture-phase native anchor
      // interceptor never fires a duplicate openExternal() on Tauri.
      out.push(
        <span
          key={key++}
          role="link"
          tabIndex={0}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onLink(href)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onLink(href);
            }
          }}
          className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent transition cursor-pointer"
        >
          {renderInlineBasic(label)}
          {!isInternal && <ArrowSquareOut className="inline ms-0.5 align-[-2px]" size={13} aria-hidden="true" />}
        </span>,
      );
    } else if (m[3] !== undefined) {
      out.push(
        <strong key={key++} className="font-semibold text-pn">
          {m[3]}
        </strong>,
      );
    } else if (m[4] !== undefined) {
      out.push(
        <code
          key={key++}
          dir="ltr"
          className="rounded border border-divider bg-surface-1 px-1.5 py-0.5 break-words font-mono text-compact text-pn"
        >
          {m[4]}
        </code>,
      );
    }
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

/**
 * Offline Help article reader rendered inside the Ninja dialog.
 * Covers all seven FAQ markdown shapes (prose, bold, inline code, links,
 * bullet lists, copy rows, badge/download links) using theme tokens and
 * zero raw HTML injection.
 */
export function HelpArticlePreview({
  article,
  scrollRef,
  onBack,
  onOpenExternal,
  onFollowLink,
  onReadingTouch,
}: {
  article: HelpArticle;
  scrollRef: RefObject<HTMLDivElement | null>;
  onBack: () => void;
  onOpenExternal: () => void;
  onFollowLink: (href: string) => void;
  /** Called when the reader touches or scrolls the article so a soft keyboard folds away. */
  onReadingTouch?: () => void;
}) {
  return (
    <PreviewFrame key={article.id} group={article.groupLabel} title={article.q} icon={<BookOpenText size={16} />}
      scrollRef={scrollRef} onBack={onBack} onOpen={onOpenExternal} onReadingTouch={onReadingTouch}>
      <div className="space-y-3 sm:ps-9 text-body leading-relaxed text-pn-soft">
        {article.paragraphs.map((para, idx) => {
          const copy = COPY_ROW.exec(para);
          if (copy) return <CopyRow key={idx} value={copy[1]!} />;
          const link = BADGE_ROW.exec(para) ?? FILE_ROW.exec(para);
          if (link) {
            return (
              <div key={idx}>
                <Button
                  action="open"
                  iconEnd
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onFollowLink(link[2]!)}
                >
                  {link[1]}
                </Button>
              </div>
            );
          }
          const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
          if (lines.length > 0 && lines.every((l) => l.startsWith('- '))) {
            return (
              <ul key={idx} className="space-y-1.5 ps-4 list-disc marker:text-accent/70">
                {lines.map((line, li) => (
                  <li key={li}>{renderInline(line.slice(2), onFollowLink)}</li>
                ))}
              </ul>
            );
          }
          return <p key={idx}>{renderInline(para, onFollowLink)}</p>;
        })}
      </div>
    </PreviewFrame>
  );
}

export function PreviewFrame({ title, group, icon, iconTone = 'bg-accent/10 text-accent', scrollRef, onBack, onOpen, onReadingTouch, children }: {
  title: string;
  group: string;
  icon: ReactNode;
  iconTone?: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  onBack: () => void;
  onOpen: () => void;
  onReadingTouch?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation(['common', 'shell']);
  return (
    <div id="pn-quick-switcher-list" role="region" aria-label={title} className="min-h-0 flex-1 flex flex-col">
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-divider bg-surface-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onBack}
            aria-label={t('common:actions.back')}
            className="inline-flex shrink-0 max-w-full [overflow-wrap:anywhere] items-center gap-1 rounded-md px-2 py-1 text-small font-medium text-pn-soft hover:bg-pn/5 hover:text-pn transition cursor-pointer"
          >
            <ArrowLeft className="shrink-0" size={14} aria-hidden="true" />
            <span>{t('common:actions.back')}</span>
          </button>
          <span className="h-3.5 w-px shrink-0 bg-divider" aria-hidden="true" />
          <span className={`${SETTINGS_EYEBROW} truncate !tracking-wider !text-accent`}>
            {group}
          </span>
        </div>
        <Button
          action="open"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpen}
          className="max-w-[45%] [overflow-wrap:anywhere]"
        >
          {t('shell:contacts.open')}
        </Button>
      </div>

      <div
        ref={scrollRef}
        onTouchStart={onReadingTouch}
        onScroll={onReadingTouch}
        className="min-h-0 flex-1 sm:max-h-[min(60vh,30rem)] overflow-y-auto overscroll-contain px-4 sm:px-5 py-4"
      >
        <div className="mb-3 flex items-center gap-2.5">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${iconTone}`}
            aria-hidden="true"
          >
            {icon}
          </span>
          <h3 dir="auto" className="min-w-0 text-title font-semibold leading-snug text-pn [overflow-wrap:anywhere]">
            {title}
          </h3>
        </div>

        {children}
      </div>
    </div>
  );
}
