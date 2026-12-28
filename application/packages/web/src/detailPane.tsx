import { createContext, useContext, useEffect, useId, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HoverLabel } from './HoverLabel';
import { AccentBar, HeadlineRule } from './settingsUI';
import { openExternal } from './openExternal';
import { noteLinkDisplayText, plainNoteLinkPattern } from './noteLinks';
import { ArticleMedium, Check, Copy, TextAa } from './icons';
import { ProGlyph } from './proMark';
import { TOUCH_TARGET } from './touchTarget';
import { Button, IconButton } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { ITEM_TEXT_ALIGN } from './textDirection';
import { setVaultNotesMode, useVaultNotesMode, type VaultNotesMode } from './editorPrefs';

/**
 * The detail-pane kit: what a contact and a vault item share when they sit
 * under the standard note header. One column width, one hero, one row
 * anatomy (icon and label at the start, the value start-aligned, the row's
 * actions as ONE outlined group at the end), one headline over a group, one
 * notes block. A pane composes these and owns nothing of the look, which is
 * what keeps the two panes from drifting apart again.
 */

/**
 * The column. Every pane in the kit is a stack of label-and-value rows, so
 * at the editor column's full width the value sits stranded far from its
 * label. One number, shared by both panes and their edit forms. Wide enough
 * that a long value keeps its line next to the wider label column (#747).
 */
export const DETAIL_COLUMN = 'w-full max-w-[640px]';

// Bookmarks need extra room for a URL and its actions.
export function detailColumn(type: string | undefined) {
  return type === 'link' ? 'mx-auto w-full max-w-[720px]' : `mx-auto ${DETAIL_COLUMN}`;
}

/** The hero tile's edge in px: a photo chip, a favicon tile or a type tile. */
export const DETAIL_TILE_PX = 48;

/** The hero: the tile, the title, a second line, and the Edit button. */
export function DetailHero({ tile, title, subtitle, onEdit, editLabel, editKeys }: {
  tile: ReactNode;
  title: string;
  subtitle?: ReactNode;
  /** Absent when the item cannot be edited: trashed, or locked. */
  onEdit?: () => void;
  editLabel: string;
  /** Optional shortcut shown in the Edit button's hover tooltip. */
  editKeys?: string;
}) {
  const editButton = onEdit && (
    <Button action="edit" onClick={onEdit} className="shrink-0">
      {editLabel}
    </Button>
  );
  return (
    <div className="flex items-start justify-between gap-3 mb-2">
      <div className="flex items-start gap-4 min-w-0">
        {tile}
        <div className="min-w-0">
          <div className={`text-heading font-semibold break-words leading-snug text-pn ${ITEM_TEXT_ALIGN}`} dir="auto">{title}</div>
          {subtitle}
        </div>
      </div>
      {editButton && (editKeys ? (
        <HoverLabel label={editLabel} keys={editKeys} position="below-end">
          {editButton}
        </HoverLabel>
      ) : editButton)}
    </div>
  );
}

/**
 * A square hero tile. `light` keeps a light ground in both themes, which a
 * favicon needs; the default is the surface a type icon sits on.
 */
export function DetailTile({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <span
      // theme-ok: a light tile keeps dark favicons readable in every theme
      className={`shrink-0 rounded-md flex items-center justify-center overflow-hidden ${light ? 'bg-[#f0efec]' : 'bg-surface-1 border border-divider text-accent'}`}
      style={{ width: DETAIL_TILE_PX, height: DETAIL_TILE_PX }}
    >
      {children}
    </span>
  );
}

/** A group of rows under the headline every settings pane draws: the accent
 *  bar, the title, the rule that runs to the edge, and an optional trailing tool.
 *  `fold` turns the title into a disclosure that shows or hides the rows. */
export function DetailGroup({ heading, action, fold, children }: {
  heading: string;
  action?: ReactNode;
  fold?: { open: boolean; onOpenChange: (open: boolean) => void };
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className="mt-5">
      <div className="flex items-center gap-2.5 mb-1">
        <AccentBar />
        {fold ? (
          <Disclosure
            label={<span className="font-semibold text-pn" dir="auto">{heading}</span>}
            open={fold.open}
            onOpenChange={fold.onOpenChange}
            controlsId={panelId}
            className="min-w-0"
          />
        ) : (
          <h3 className="text-body font-semibold text-pn truncate" dir="auto">{heading}</h3>
        )}
        <HeadlineRule />
        {action}
      </div>
      {fold ? fold.open && <div id={panelId}>{children}</div> : children}
    </div>
  );
}

/** One row: the icon (accent) and the label at the start, the value, and the row's actions. */
export function DetailRow({ icon, label, children, actions, multiline = false, wideLabel = false }: {
  icon?: ReactNode;
  label: ReactNode;
  wideLabel?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  multiline?: boolean;
}) {
  return (
    // Under 384 px (a phone, a narrow editor pane) the label takes its own
    // line above the value, so an address keeps the width it needs.
    <div className={`@container/row flex flex-wrap ${multiline ? 'items-start' : 'items-center'} gap-x-3 gap-y-1 py-2 border-b border-divider last:border-b-0`}>
      {/* A label wraps, never truncates: a translation or a label the user
          typed can be longer than the column, and a cut label is unreadable (#747). */}
      <span className={`shrink-0 ${wideLabel ? 'w-full @[30rem]/row:w-56' : 'w-32 @max-[23.98rem]/row:w-full'} flex items-start gap-1.5 text-small text-pn-muted pt-0.5`}>
        {icon && <span className="shrink-0 flex items-center h-[1lh] text-accent" aria-hidden="true">{icon}</span>}
        <span className={`min-w-0 break-words ${ITEM_TEXT_ALIGN}`} dir="auto">{label}</span>
      </span>
      <div className={`min-w-0 flex-1 text-body text-pn break-words ${ITEM_TEXT_ALIGN}`} dir="auto">{children}</div>
      {actions && <span className="shrink-0 inline-flex items-center rounded-md border border-divider bg-surface-1">{actions}</span>}
    </div>
  );
}

/** One cell of a row's action group. The hover fill sits on the cell, which
 *  rounds at the group's ends; the group never clips, so the hover label shows. */
export function DetailAction({ label, keys, onClick, href, pro = false, children }: {
  label: string;
  /** Optional shortcut shown in the tooltip's native key format (`HoverLabel.keys`). */
  keys?: string;
  onClick?: () => void;
  href?: string;
  /** Pro-gated for this user: corner rocket on the glyph and gold "· Pro" on the tooltip. */
  pro?: boolean;
  children: ReactNode;
}) {
  // Accent, like every glyph beside a label in the app: a grey one in a
  // bordered cell read as a disabled control rather than as a button.
  const cls = `w-8 h-8 ${TOUCH_TARGET} inline-flex items-center justify-center text-accent/70 hover:text-accent transition`;
  const body = <ProGlyph pro={pro}>{children}</ProGlyph>;
  return (
    <span className="inline-flex border-s border-divider first:border-s-0 first:rounded-s-[5px] last:rounded-e-[5px] hover:bg-accent/10 transition">
      <HoverLabel label={label} keys={keys} pro={pro} position="above">
        {href ? (
          <a
            href={href}
            target={href.startsWith('http') ? '_blank' : undefined}
            rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
            aria-label={label}
            className={cls}
          >
            {body}
          </a>
        ) : (
          <button type="button" onClick={onClick} aria-label={label} className={cls}>{body}</button>
        )}
      </HoverLabel>
    </span>
  );
}

/** The copy cell: a check replaces the icon while `copied` names this row. */
export function DetailCopyAction({ value, id, copied, onCopy, label, keys, secret }: {
  value: string;
  id: string;
  copied: string | null;
  onCopy: (text: string, id: string, opts?: { secret?: boolean }) => void;
  label: string;
  /** Optional shortcut shown in the tooltip while not in the "Copied!" state. */
  keys?: string;
  secret?: boolean;
}) {
  return (
    <DetailAction label={label} keys={copied === id ? undefined : keys} onClick={() => onCopy(value, id, secret ? { secret: true } : undefined)}>
      {copied === id ? <Check className="text-success" /> : <Copy />}
    </DetailAction>
  );
}

/** A web address as a link: it opens the way the Open cell does, and reads as a link, like an email. */
export function DetailLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-open-browser=""
      onClick={(e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        openExternal(href, { browser: true });
      }}
      className="text-accent hover:underline break-all"
      dir="ltr"
    >
      {children}
    </a>
  );
}

/** The renderer, once loaded: it is the export chunk's, so the pane imports it
 *  only when Markdown notes show, and after sign-in it is usually prefetched. */
type Renderer = typeof import('./markdownRender');
let renderer: Renderer | null = null;

/** The notes as HTML, or null until the renderer has loaded (or for plain
 *  notes). The module itself is the state, never a "loaded" flag beside the
 *  module variable: the two could disagree, and the notes then stay raw.
 *  With `noteLinks`, each `[[Note]]` is a link (`data-note-link`). */
function useNotesHtml(md: string | null, noteLinks: boolean): string | null {
  const [loaded, setLoaded] = useState<Renderer | null>(() => renderer);
  useEffect(() => {
    if (md === null || loaded) return;
    let live = true;
    void import('./markdownRender').then((m) => {
      renderer = m;
      if (live) setLoaded(() => m);
    });
    return () => { live = false; };
  }, [md, loaded]);
  return useMemo(() => {
    if (md === null || !loaded) return null;
    const text = loaded.keepBlankLines(md);
    return noteLinks ? loaded.renderMarkdownWithNoteLinks(text) : loaded.renderMarkdownSafe(text);
  }, [md, loaded, noteLinks]);
}

/** A link in rendered notes opens the way DetailLink does, out of the app;
 *  a note-link opens its note in the app. */
function notesLinkClick(onNoteLink?: (target: string) => void) {
  return (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a[href]');
    if (!a) return;
    const target = a.getAttribute('data-note-link');
    if (target !== null) {
      e.preventDefault();
      onNoteLink?.(target);
      return;
    }
    if (e.defaultPrevented) return;
    e.preventDefault();
    const href = a.getAttribute('href')!;
    if (href !== '#') openExternal(href, { browser: true });
  };
}

/**
 * Plain notes (a contact's) with each `[[Note]]` or `[[Note|label]]` as a
 * button that opens its note; the rest stays as written.
 */
function plainWithNoteLinks(text: string, onNoteLink: (target: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = plainNoteLinkPattern();
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[1] === undefined) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    const target = m[1];
    out.push(
      <button key={m.index} type="button" className="text-accent hover:underline" onClick={() => onNoteLink(target)}>
        {m[2] ?? noteLinkDisplayText(target)}
      </button>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** True when notes text contains Markdown or note-link syntax worth toggling formatted vs raw. */
const MARKDOWN_SYNTAX = /(?:^|\n)\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|~~~|[-*_]{3,}\s*$|\|[^\n]+\|)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\]|(?:^|[\s(])(?:\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/m;

// The item and its preview share sanitized formatting. Only a view with a
// navigation handler can open note-links.
export function NotesText({ text, markdown, raw = false, pad = 'py-2', onNoteLink }: { text: string; markdown?: boolean; raw?: boolean; pad?: string; onNoteLink?: (target: string) => void }) {
  const html = useNotesHtml(markdown ? text : null, !!onNoteLink);
  return html !== null ? (
    <div
      className={`pn-detail-notes prose prose-pn max-w-none ${pad} text-body text-pn [--tw-prose-body:var(--pn-text)] break-words [&>:first-child]:mt-0 [&>:last-child]:mb-0`}
      dir="auto"
      onClick={notesLinkClick(onNoteLink)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : (
    <div className={`${pad} text-body text-pn whitespace-pre-wrap break-words`} dir="auto">
      {onNoteLink && !markdown && !raw ? plainWithNoteLinks(text, onNoteLink) : text}
    </div>
  );
}

/**
 * How a note-link in an item's notes opens its note: the editor pane provides
 * `navigateToNoteByTitle`, so a contact or a login can link to a note (#852).
 * Without a provider (a history preview) a note-link stays plain text.
 */
export const NoteLinkOpenContext = createContext<((target: string) => void) | null>(null);

/**
 * Default display mode for Markdown Notes blocks in view mode when the user
 * has not explicitly toggled Vault Notes on this device (`userSettings.editorMode`).
 * GitHub #1128.
 */
export const DefaultNotesModeContext = createContext<VaultNotesMode>('formatted');

/**
 * The notes block: an eyebrow and the text (NotesText). For Markdown notes
 * (vault items), respects the Show markdown / Show formatted choice and offers
 * the same toggle right on the section header (#1128).
 */
export function DetailNotes({ heading, children, markdown }: { heading: string; children: string; markdown?: boolean }) {
  const { t } = useTranslation(['notes', 'editor']);
  const onNoteLink = useContext(NoteLinkOpenContext) ?? undefined;
  const pref = useVaultNotesMode();
  const defaultMode = useContext(DefaultNotesModeContext);
  const showFormatted = !markdown || (pref ?? defaultMode) === 'formatted';
  const showToggle = Boolean(markdown && MARKDOWN_SYNTAX.test(children));
  const toggle = showToggle ? (
    <IconButton
      label={showFormatted ? t('editor:formatBar.items.markdownView') : t('notes:editor.showFormatted')}
      position="above-end"
      onClick={() => setVaultNotesMode(showFormatted ? 'markdown' : 'formatted')}
    >
      {showFormatted ? <ArticleMedium aria-hidden="true" /> : <TextAa aria-hidden="true" />}
    </IconButton>
  ) : undefined;
  return (
    <DetailGroup heading={heading} action={toggle}>
      <NotesText text={children} markdown={markdown && showFormatted} raw={!!markdown && !showFormatted} onNoteLink={onNoteLink} />
    </DetailGroup>
  );
}
