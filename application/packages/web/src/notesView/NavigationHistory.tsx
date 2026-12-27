import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from '../icons';
import { deriveDisplayTitle } from '../notesViewUtils';
import { ActionItem } from '../OptionsMenu';
import { IconButton, Popover } from '../ui';
import type { NoteEditorPaneProps } from './noteEditorPane/types';

function focusVisit(row: Element | null | undefined) {
  const target = row?.querySelector('button') ?? row;
  if (target instanceof HTMLElement) target.focus();
}

export function NavigationHistory({ anchor, history, notes, isNoteLocked, onClose }: {
  anchor: HTMLButtonElement;
  history: NoteEditorPaneProps['headerNav']['history'];
  notes: NoteEditorPaneProps['notes'];
  isNoteLocked: NoteEditorPaneProps['isNoteLocked'];
  onClose: () => void;
}) {
  const { t } = useTranslation('notes');
  const list = useRef<HTMLOListElement>(null);
  const visits = history.visits().reverse();
  const current = history.current;

  useEffect(() => {
    const rows = list.current;
    if (!rows) return;
    const active = rows.querySelector('[aria-current]') ?? rows.firstElementChild;
    if (!active) return;
    focusVisit(active);
    // Popover measures at full height before applying the viewport limit.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (active.contains(document.activeElement)) active.scrollIntoView({ block: 'center' });
    });
    observer.observe(rows);
    return () => observer.disconnect();
  }, [current]);

  return (
    <Popover
      open
      anchorRef={{ current: anchor }}
      title={t('editor.navigationHistory')}
      stickyTitle
      className="w-80"
      onClose={() => { onClose(); anchor.focus({ preventScroll: true }); }}
    >
      <ol
        ref={list}
        // Ten rows at most, with space for the sheet header on small screens.
        className="grid grid-cols-1 auto-rows-[var(--visit)] overflow-x-hidden overflow-y-auto [--visit:2.25rem] [@media(hover:none)]:[--visit:2.75rem] [--room:calc(60dvh-6rem)] sm:[--room:calc(100dvh-9rem)] max-h-[min(10*var(--visit),max(var(--visit),var(--room)))]"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const row = (e.target as HTMLElement).closest('li');
          const next = e.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling;
          focusVisit(next);
        }}
      >
        {visits.map(visit => {
          const note = notes.find(n => n.id === visit.id);
          if (!note || note.trashed === 1) return null;
          const title = isNoteLocked(note) ? t('security:protectedGate.protectedItem') : deriveDisplayTitle(note);
          const label = <span dir="auto" className="block truncate">{title}</span>;
          if (visit === current) return (
            <li key={visit.key} aria-current="step" tabIndex={-1} className="flex items-center justify-between gap-3 rounded-md ps-4 pe-2 [@media(hover:none)]:pe-3 bg-accent/10 text-body text-accent-strong font-semibold">
              {label}
              <Check aria-hidden="true" className="shrink-0" />
            </li>
          );
          return (
            <li key={visit.key} className="group/visit flex items-center">
              <div className="min-w-0 flex-1">
                <ActionItem
                  label={label}
                  icon={null}
                  onClick={() => { onClose(); history.jump(visit); }}
                />
              </div>
              <IconButton
                label={t('editor.removeVisit')}
                aria-description={title}
                className="[@media(hover:hover)]:opacity-0 group-hover/visit:opacity-100 group-focus-within/visit:opacity-100"
                position="start"
                onClick={(e) => {
                  const row = e.currentTarget.closest('li');
                  focusVisit(row?.nextElementSibling ?? row?.previousElementSibling);
                  history.remove(visit);
                }}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ol>
    </Popover>
  );
}
