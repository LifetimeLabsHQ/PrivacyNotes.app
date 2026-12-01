import { useEffect, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { LinkSimple, LockSimple } from './icons';
import { formatInstant } from './intlFormat';
import { linkDomain, parseLinkBody } from './linkBody';
import { typeGlyph } from './NoteRow';
import { traitsOf } from './noteTypes';
import { deriveDisplayTitle, deriveExcerpt, editedAtOf } from './notesViewUtils';
import { Badge, PickerModal } from './ui';

/**
 * Picker shown when a clicked `[[note-link]]` matches more than one live item
 * (for example, a bookmark and the note created from it with "Save as note").
 * Instead of silently guessing or stopping at a dead-end notice, each matching
 * item is listed with its type icon, kind badge, and a short detail line so the
 * reader can open the one they meant right away.
 *
 * PIN-protected items behind a closed gate show no excerpt, domain, or folder.
 */
export function AmbiguousLinkModal({
  title,
  matches,
  isNoteLocked,
  folderNames,
  onSelect,
  onClose,
}: {
  title: string;
  matches: readonly LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  folderNames: ReadonlyMap<string, string>;
  onSelect: (note: LocalNote) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['notes', 'shell', 'common']);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-ambiguous-item]');
      if (!buttons || buttons.length === 0) return;
      e.preventDefault();
      const index = Array.from(buttons).indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown'
        ? (index + 1) % buttons.length
        : (index <= 0 ? buttons.length - 1 : index - 1);
      buttons[next]?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <PickerModal
      title={t('notes:ambiguousLink.title')}
      icon={<LinkSimple />}
      onClose={onClose}
      maxWidth="max-w-lg"
      maxHeight="max-h-[70vh]"
      bodyClassName="flex-1 overflow-y-auto px-3 py-3 min-h-0"
    >
      <p className="px-2 pb-3 text-body text-pn-muted leading-relaxed">
        <Trans
          i18nKey="notes:ambiguousLink.body"
          values={{ title }}
          components={{ highlight: <span className="font-medium text-pn" /> }}
        />
      </p>
      <div ref={listRef} className="space-y-1">
        {matches.map((note) => {
          const locked = isNoteLocked(note);
          const { Icon, color } = typeGlyph(note.type);
          const typeLabel = t(traitsOf(note.type).labelKey as never);
          const displayTitle = deriveDisplayTitle(note, locked);
          const metaParts: string[] = [];
          if (!locked) {
            const folder = note.folderId ? folderNames.get(note.folderId) : undefined;
            if (folder) metaParts.push(folder);
            if (note.type === 'link') {
              const domain = linkDomain(parseLinkBody(note.body).url);
              if (domain) metaParts.push(domain);
            } else {
              const excerpt = deriveExcerpt(note);
              if (excerpt) metaParts.push(excerpt);
            }
            const edited = editedAtOf(note);
            if (edited) metaParts.push(formatInstant(edited, 'date'));
          }
          const meta = metaParts.join(' · ');

          return (
            <button
              key={note.id}
              type="button"
              data-ambiguous-item=""
              onClick={() => onSelect(note)}
              className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-md text-body text-start cursor-pointer hover:bg-pn/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition min-h-[44px]"
            >
              <span className={`shrink-0 mt-0.5 inline-flex ${color}`} aria-hidden="true">
                <Icon />
              </span>
              <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="min-w-0 flex-1 truncate font-medium text-pn" dir="auto">
                    {displayTitle}
                  </span>
                  <span className="sr-only sm:hidden">{typeLabel}</span>
                  <span className="hidden sm:inline-flex shrink-0">
                    <Badge tone="neutral">{typeLabel}</Badge>
                  </span>
                  {note.archived === 1 && (
                    <Badge tone="neutral">{t('notes:noteRow.archived')}</Badge>
                  )}
                </span>
                {locked ? (
                  <span className="flex items-center gap-1 text-small text-pn-muted">
                    <LockSimple aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{t('notes:noteRow.pinProtected')}</span>
                  </span>
                ) : meta ? (
                  <span className="truncate text-small text-pn-muted" dir="auto">
                    {meta}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </PickerModal>
  );
}
