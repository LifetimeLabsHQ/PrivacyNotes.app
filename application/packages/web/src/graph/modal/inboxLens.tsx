import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import {
  CaretDown,
  Crosshair,
  Graph,
  LinkSimple,
  Sparkle,
  X,
} from '../../icons';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  ListSearchInput,
  SectionEyebrow,
} from '../../ui';
import type { LocalNote } from '../../db';
import type { buildExploreInbox } from '../graphModel';
import { formatWhyText, INBOX_INITIAL_ROWS } from './derived';
import { NoteGlyph } from './parts';
import type { OpenNoteFn } from './types';

type FilteredInbox = ReturnType<typeof buildExploreInbox>;

export interface InboxLensContext {
  compact: boolean;
  docked: boolean;
  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  filteredInbox: FilteredInbox;
  missingLimit: number;
  setMissingLimit: Dispatch<SetStateAction<number>>;
  orphanLimit: number;
  setOrphanLimit: Dispatch<SetStateAction<number>>;
  notesById: ReadonlyMap<string, LocalNote>;
  jumpToGraphNode: (id: string, ensureOrphans?: boolean) => void;
  focusGraphNode: (id: string, depth?: 1 | 2) => void;
  openNote: OpenNoteFn;
  handleLinkNotes: (sourceId: string, targetId: string, suggested?: boolean) => Promise<boolean>;
  handleDismissSuggestion: (sourceId: string, targetId: string) => void;
  onCreateMissingNote: (title: string, opts?: { keepOpen?: boolean }) => Promise<void>;
  t: TFunction;
}

export function renderInboxLens(ctx: InboxLensContext): ReactNode {
  const {
    compact,
    docked,
    searchQuery,
    setSearchQuery,
    filteredInbox,
    missingLimit,
    setMissingLimit,
    orphanLimit,
    setOrphanLimit,
    notesById,
    jumpToGraphNode,
    focusGraphNode,
    openNote,
    handleLinkNotes,
    handleDismissSuggestion,
    onCreateMissingNote,
    t,
  } = ctx;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center border-b border-divider bg-surface-2 px-4 py-2">
        <div className="w-full max-w-md">
          <ListSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t('notes:graph.searchGraphPlaceholder')}
            ariaLabel={t('notes:graph.searchGraphPlaceholder')}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-surface-0 p-4">
      <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'md:grid-cols-2'}`}>
        {/* Suggested bridges */}
        <section className="flex flex-col gap-2 rounded-lg border border-divider bg-surface-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <SectionEyebrow icon={Sparkle}>{t('notes:graph.inboxSuggested')}</SectionEyebrow>
            <Badge tone="success">{filteredInbox.suggested.length}</Badge>
          </div>
          {filteredInbox.suggested.length === 0 ? (
            <EmptyState compact>{t('notes:graph.inboxSuggestedEmpty')}</EmptyState>
          ) : (
            <ul className="divide-y divide-divider">
              {filteredInbox.suggested.map((pair) => {
                const whyText = formatWhyText(pair.why, t);
                return (
                  <li key={pair.key} className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-0">
                    <div className="flex items-center gap-1.5 text-body font-medium text-pn">
                      <button
                        type="button"
                        onClick={() => jumpToGraphNode(pair.sourceId)}
                        className="min-w-0 truncate text-start transition hover:text-accent hover:underline"
                        dir="auto"
                      >
                        {pair.sourceTitle}
                      </button>
                      <span aria-hidden="true" className="shrink-0 text-pn-muted">-</span>
                      <button
                        type="button"
                        onClick={() => jumpToGraphNode(pair.targetId)}
                        className="min-w-0 truncate text-start transition hover:text-accent hover:underline"
                        dir="auto"
                      >
                        {pair.targetTitle}
                      </button>
                    </div>
                    {whyText && (
                      <p className="text-small text-pn-muted" dir="auto">
                        {whyText}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <Button
                        variant="primary"
                        icon={<LinkSimple aria-hidden="true" />}
                        onClick={() => void handleLinkNotes(pair.sourceId, pair.targetId, true)}
                      >
                        {t('notes:graph.linkNotes')}
                      </Button>
                      <IconButton
                        label={t('notes:connections.notRelated')}
                        onClick={() => handleDismissSuggestion(pair.sourceId, pair.targetId)}
                      >
                        <X aria-hidden="true" />
                      </IconButton>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Missing note-links */}
        <section className="flex flex-col gap-2 rounded-lg border border-divider bg-surface-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <SectionEyebrow icon={LinkSimple}>{t('notes:graph.inboxMissing')}</SectionEyebrow>
            <Badge tone="warning">{filteredInbox.missing.length}</Badge>
          </div>
          {filteredInbox.missing.length === 0 ? (
            <EmptyState compact>{t('notes:graph.inboxMissingEmpty')}</EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-divider">
                {filteredInbox.missing.slice(0, missingLimit).map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-1 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body font-medium text-pn" dir="auto">
                        {`[[${m.name}]]`}
                      </p>
                      <p className="text-small text-pn-muted">
                        {t('notes:graph.referrersCount', { count: m.referrerCount })}
                      </p>
                    </div>
                    <Button action="create" onClick={() => void (docked ? onCreateMissingNote(m.name, { keepOpen: true }) : onCreateMissingNote(m.name))}>
                      {t('notes:createNote.confirm')}
                    </Button>
                  </li>
                ))}
              </ul>
              {filteredInbox.missing.length > missingLimit && (
                <Button
                  icon={<CaretDown aria-hidden="true" />}
                  className="w-full justify-center"
                  onClick={() => setMissingLimit((n) => n + INBOX_INITIAL_ROWS)}
                >
                  {t('notes:graph.showMoreRows', { count: filteredInbox.missing.length - missingLimit })}
                </Button>
              )}
            </>
          )}
        </section>

        {/* Unconnected items */}
        <section className="flex flex-col gap-2 rounded-lg border border-divider bg-surface-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <SectionEyebrow icon={Graph}>{t('notes:graph.inboxOrphans')}</SectionEyebrow>
            <Badge tone="neutral">{filteredInbox.orphans.length}</Badge>
          </div>
          {filteredInbox.orphans.length === 0 ? (
            <EmptyState compact>{t('notes:graph.inboxOrphansEmpty')}</EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-divider">
                {filteredInbox.orphans.slice(0, orphanLimit).map((node) => {
                  const realNote = notesById.get(node.id);
                  return (
                    <li key={node.id} className="flex items-center gap-2 py-2 first:pt-1 last:pb-0">
                      <button
                        type="button"
                        onClick={() => jumpToGraphNode(node.id, true)}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start transition hover:bg-pn/5"
                      >
                        {realNote && <NoteGlyph note={realNote} />}
                        <span className="min-w-0 flex-1 truncate text-body text-pn" dir="auto">
                          {node.title}
                        </span>
                      </button>
                      <Button action="open" onClick={() => openNote(node.id)}>
                        {t('shell:contacts.open')}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {filteredInbox.orphans.length > orphanLimit && (
                <Button
                  icon={<CaretDown aria-hidden="true" />}
                  className="w-full justify-center"
                  onClick={() => setOrphanLimit((n) => n + INBOX_INITIAL_ROWS)}
                >
                  {t('notes:graph.showMoreRows', { count: filteredInbox.orphans.length - orphanLimit })}
                </Button>
              )}
            </>
          )}
        </section>

        {/* Top hubs */}
        <section className="flex flex-col gap-2 rounded-lg border border-divider bg-surface-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <SectionEyebrow icon={Crosshair}>{t('notes:graph.inboxHubs')}</SectionEyebrow>
            <Badge tone="info">{filteredInbox.hubs.length}</Badge>
          </div>
          {filteredInbox.hubs.length === 0 ? (
            <EmptyState compact>{t('notes:graph.inboxHubsEmpty')}</EmptyState>
          ) : (
            <ul className="divide-y divide-divider">
              {filteredInbox.hubs.map((node) => {
                const realNote = notesById.get(node.id);
                return (
                  <li key={node.id} className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-0">
                    <div className="flex min-w-0 items-center gap-2">
                      {realNote && <NoteGlyph note={realNote} />}
                      <span className="min-w-0 flex-1 truncate text-body font-medium text-pn" dir="auto">
                        {node.title}
                      </span>
                      <Badge tone="info">
                        {t('notes:graph.connectionsCount', { count: node.degree })}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Button
                        icon={<Crosshair aria-hidden="true" />}
                        onClick={() => focusGraphNode(node.id, 2)}
                      >
                        {t('notes:graph.focus2Hop')}
                      </Button>
                      <Button action="open" onClick={() => openNote(node.id)}>
                        {t('shell:contacts.open')}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      </div>
    </div>
  );
}
