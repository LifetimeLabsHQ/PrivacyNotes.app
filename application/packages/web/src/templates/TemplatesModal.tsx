import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { traitsOf } from '../noteTypes';
import { TEMPLATE_PILLARS } from './useTemplates';
import type { LocalNote } from '../db';
import {
  ClipboardText,
  Copy,
  DotsThree,
  PILLAR_GLYPHS,
  PencilSimple,
  Plus,
  Star,
} from '../icons';
import { ListSearchInput } from '../ListSearchInput';
import { PathGlyph, useItemLook } from '../looks/LookGlyph';
import { textMatcher } from '../textMatch';
import { deriveExcerpt } from '../notesViewUtils';
import {
  Badge,
  Button,
  DeleteButton,
  EmptyState,
  IconButton,
  KindChips,
  Popover,
  SectionEyebrow,
  SettingsSegmented,
  type KindChip,
} from '../ui';
import { DockableWindow } from '../ui/DockableWindow';
import {
  FREE_TEMPLATE_LIMIT,
  TEMPLATE_TARGET_TYPES,
  readTemplateMeta,
  type TemplateTargetType,
} from './templateMeta';
import { readDefaultTemplateId, type DefaultTemplatesSetting } from './defaultTemplates';
import { listTemplateTokenLabels } from './templateEngine';
import { STARTER_TEMPLATES, type StarterTemplateDef } from './starterTemplates';
import type { GalleryTemplate } from './templateGallery';
import { TemplateGalleryTab } from './TemplateGalleryTab';

type FilterKind = 'all' | TemplateTargetType;
type ModalTab = 'my' | 'gallery';

const GROUP_LABEL_KEYS: Record<TemplateTargetType, string> = {
  note: 'shell:calendar.kinds.note',
  task: 'shell:calendar.kinds.task',
  journal: 'shell:tagsRail.journals',
  event: 'shell:calendar.kinds.event',
};

export interface TemplatesModalProps {
  mode: 'create' | 'insert';
  /** Optional pre-selected target-type filter (e.g. from a pillar's `+ New` menu). */
  initialFilter?: TemplateTargetType;
  /** Optional starting tab (`my` by default; `gallery` from Ninja's Templates Gallery door). */
  initialTab?: ModalTab;
  /** Render inside SettingsShell without the DockableWindow frame. */
  embedded?: boolean;
  templates: readonly LocalNote[];
  defaultTemplates: DefaultTemplatesSetting;
  isPro: boolean;
  onSelectTemplate: (template: LocalNote, opts?: { keepOpen?: boolean }) => void;
  onNewTemplate: (targetType?: TemplateTargetType, opts?: { keepOpen?: boolean }) => void;
  onImportTemplates: (files: File[], opts?: { keepOpen?: boolean }) => void;
  onAddStarter: (starter: StarterTemplateDef, opts?: { keepOpen?: boolean }) => void;
  onUseGalleryTemplate?: (tpl: GalleryTemplate, opts?: { keepOpen?: boolean }) => void;
  onSaveGalleryTemplate?: (tpl: GalleryTemplate, opts?: { keepOpen?: boolean }) => void;
  onEditTemplate: (template: LocalNote, opts?: { keepOpen?: boolean }) => void;
  onDuplicateTemplate: (template: LocalNote, opts?: { keepOpen?: boolean }) => void;
  onToggleDefault: (template: LocalNote, makeDefault: boolean) => void;
  onDeleteTemplate: (template: LocalNote) => void;
  onClose: () => void;
}

function TemplateRow({
  template,
  targetType,
  isDefault,
  onSelect,
  onEdit,
  onDuplicate,
  onToggleDefault,
  onDelete,
}: {
  template: LocalNote;
  targetType: TemplateTargetType;
  isDefault: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onToggleDefault: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation('notes');
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const meta = useMemo(() => readTemplateMeta(template.trackers), [template.trackers]);
  const { row: rowStyle, icon: iconStyle, iconPaths: customIcon } = useItemLook(template.id, template.tags, template.folderId);
  const FallbackGlyph = PILLAR_GLYPHS[TEMPLATE_PILLARS[targetType]];
  const tokens = useMemo(() => listTemplateTokenLabels(meta.defaultTitle, template.body, 3), [meta.defaultTitle, template.body]);
  const excerpt = useMemo(() => deriveExcerpt(template), [template]);
  const title = template.title.trim() || t('templates.untitled');
  const targetLabel = t(traitsOf(targetType).labelKey);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      style={rowStyle}
      className="group flex items-center gap-3 rounded-lg border border-divider bg-surface-2 px-3 py-2.5 text-start transition hover:border-accent/50 hover:bg-pn/5 cursor-pointer"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-track text-pn-soft" style={iconStyle}>
        {customIcon ? (
          <PathGlyph paths={customIcon} size={16} />
        ) : (
          <FallbackGlyph aria-hidden="true" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="truncate text-row font-medium text-pn" dir="auto">{title}</span>
          {isDefault && (
            <Badge tone="info">{t('security:pinTab.badgeDefault')}</Badge>
          )}
        </div>
        {excerpt && (
          <p className="mt-0.5 truncate text-small text-pn-muted" dir="auto">{excerpt}</p>
        )}
        {tokens.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {tokens.map((tok, i) => (
              <span
                key={tok}
                className={`${i >= 2 ? 'hidden sm:inline-block' : 'inline-block'} max-w-[12rem] truncate rounded bg-track px-1.5 py-0.5 font-mono text-meta text-pn-muted`}
              >
                {tok}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
        <IconButton
          label={t('templates.editTemplate')}
          onClick={onEdit}
        >
          <PencilSimple aria-hidden="true" />
        </IconButton>

        <DeleteButton
          label={t('templates.deleteTemplate')}
          onConfirm={onDelete}
        />

        <IconButton
          ref={moreRef}
          label={t('templates.moreActions')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <DotsThree aria-hidden="true" />
        </IconButton>

        <Popover
          open={menuOpen}
          anchorRef={moreRef}
          onClose={() => setMenuOpen(false)}
          label={t('templates.moreActions')}
          align="end"
          className="w-56"
        >
          <button
            type="button"
            onClick={() => { setMenuOpen(false); onDuplicate(); }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-compact text-pn transition hover:bg-pn/5"
          >
            <Copy aria-hidden="true" className="shrink-0 text-pn-muted" />
            <span>{t('templates.duplicateTemplate')}</span>
          </button>
          <button
            type="button"
            onClick={() => { setMenuOpen(false); onToggleDefault(); }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-compact text-pn transition hover:bg-pn/5"
          >
            <Star aria-hidden="true" weight={isDefault ? 'fill' : 'regular'} className="shrink-0 text-accent" />
            <span>{isDefault ? t('templates.removeDefault') : t('templates.setAsDefault', { type: targetLabel })}</span>
          </button>
        </Popover>
      </div>
    </div>
  );
}

/**
 * Templates picker and manager window (lazy-loaded off the boot path).
 * Rows are grouped by target type so each template's custom icon stays free
 * in its left tile; every row has an inline `DeleteButton` (RULES.md rule 6).
 */
export function TemplatesModal({
  mode,
  initialFilter,
  initialTab,
  embedded = false,
  templates,
  defaultTemplates,
  isPro,
  onSelectTemplate,
  onNewTemplate,
  onImportTemplates,
  onAddStarter,
  onUseGalleryTemplate,
  onSaveGalleryTemplate,
  onEditTemplate,
  onDuplicateTemplate,
  onToggleDefault,
  onDeleteTemplate,
  onClose,
}: TemplatesModalProps) {
  const { t } = useTranslation('notes');
  const [tab, setTab] = useState<ModalTab>(initialTab ?? 'my');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKind>(initialFilter ?? 'all');
  const searchRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const enriched = useMemo(() => {
    return templates
      .map((tpl) => {
        const meta = readTemplateMeta(tpl.trackers);
        return { tpl, targetType: meta.targetType, defaultTitle: meta.defaultTitle ?? '' };
      })
      .sort((a, b) => (a.tpl.title || '').localeCompare(b.tpl.title || ''));
  }, [templates]);

  const countsByType = useMemo(() => {
    const counts: Record<TemplateTargetType, number> = { note: 0, task: 0, journal: 0, event: 0 };
    for (const item of enriched) counts[item.targetType]++;
    return counts;
  }, [enriched]);

  const chips = useMemo((): KindChip<FilterKind>[] => [
    { key: 'all', label: t('shell:filesList.filterAll'), Icon: null, count: enriched.length },
    ...TEMPLATE_TARGET_TYPES.map((kind) => ({
      key: kind,
      label: t(traitsOf(kind).labelKey),
      Icon: PILLAR_GLYPHS[TEMPLATE_PILLARS[kind]],
      count: countsByType[kind],
    })),
  ], [countsByType, enriched.length, t]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const match = q ? textMatcher(q) : null;
    return enriched.filter((item) => {
      if (filter !== 'all' && item.targetType !== filter) return false;
      if (!match) return true;
      return Boolean(
        match(item.tpl.title) ||
        match(item.defaultTitle) ||
        match(item.tpl.body) ||
        item.tpl.tags.some((tag) => match(tag)),
      );
    });
  }, [enriched, filter, query]);

  const atFreeCap = !isPro && templates.length >= FREE_TEMPLATE_LIMIT;
  const activeDefaults = useMemo(() => {
    const map = new Map<TemplateTargetType, string | null>();
    for (const kind of TEMPLATE_TARGET_TYPES) {
      map.set(kind, readDefaultTemplateId(defaultTemplates, kind));
    }
    return map;
  }, [defaultTemplates]);

  const freeBadge = !isPro ? (
    <Badge tone={atFreeCap ? 'warning' : 'neutral'}>
      {t('templates.freeUsage', { used: Math.min(templates.length, FREE_TEMPLATE_LIMIT), limit: FREE_TEMPLATE_LIMIT })}
    </Badge>
  ) : null;

  const renderContent = ({ docked, wide }: { docked: boolean; wide: boolean }) => {
    const keepOpts = docked ? { keepOpen: true } : undefined;
    const actions = (
      <>
        <Button action="add" variant="primary" pro={atFreeCap} onClick={() => onNewTemplate(filter === 'all' ? 'note' : filter, keepOpts)}>
          {t('templates.newTemplate')}
        </Button>
        <Button action="import" variant="secondary" pro={atFreeCap} onClick={() => (atFreeCap ? onImportTemplates([], keepOpts) : importRef.current?.click())}>
          {t('templates.importMd')}
        </Button>
      </>
    );
    const renderRow = ({ tpl, targetType }: (typeof filtered)[number]) => {
      const isDef = activeDefaults.get(targetType) === tpl.id;
      return (
        <TemplateRow
          key={tpl.id}
          template={tpl}
          targetType={targetType}
          isDefault={isDef}
          onSelect={() => onSelectTemplate(tpl, keepOpts)}
          onEdit={() => onEditTemplate(tpl, keepOpts)}
          onDuplicate={() => onDuplicateTemplate(tpl, keepOpts)}
          onToggleDefault={() => onToggleDefault(tpl, !isDef)}
          onDelete={() => onDeleteTemplate(tpl)}
        />
      );
    };
    const wrapClass = wide ? 'mx-auto w-full max-w-3xl' : 'w-full';
    const padX = embedded ? 'px-6' : 'px-5';
    const tabBar = onUseGalleryTemplate ? (
      <div className={`shrink-0 border-b border-divider ${padX} py-2.5`}>
        <div className={`${tab === 'gallery' ? 'w-full' : wrapClass} flex flex-wrap items-center justify-between gap-2`}>
          <SettingsSegmented<ModalTab>
            value={tab}
            onChange={setTab}
            label={t('templates.title')}
            options={[
              { value: 'my', label: t('templates.myTemplatesTab') },
              { value: 'gallery', label: t('editor:toolbar.pictureFromFiles') },
            ]}
          />
          {embedded && freeBadge}
        </div>
      </div>
    ) : null;

    if (tab === 'gallery' && onUseGalleryTemplate) {
      return (
        <>
          {tabBar}
          <TemplateGalleryTab
            mode={mode}
            docked={docked}
            wide={wide}
            embedded={embedded}
            isPro={isPro}
            atFreeCap={atFreeCap}
            onUseGalleryTemplate={(tpl) => onUseGalleryTemplate(tpl, keepOpts)}
            onSaveGalleryTemplate={onSaveGalleryTemplate ? (tpl) => onSaveGalleryTemplate(tpl, keepOpts) : undefined}
          />
        </>
      );
    }

    return (
      <>
        {tabBar}
        <div className={`shrink-0 border-b border-divider ${padX} py-3`}>
          <div className={`${wrapClass} flex flex-wrap items-center gap-2`}>
            <div className="min-w-[11rem] flex-1">
              <ListSearchInput
                value={query}
                onChange={setQuery}
                placeholder={t('templates.searchPlaceholder')}
                inputRef={searchRef}
                ariaLabel={t('templates.searchPlaceholder')}
              />
            </div>
            {embedded && !tabBar && freeBadge}
            {actions}
            <input
              ref={importRef}
              hidden
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              multiple
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length) onImportTemplates(files, keepOpts);
              }}
            />
          </div>
        </div>

        {enriched.length > 0 && (
          <div className={`shrink-0 ${padX} pt-3`}>
            <div className={wrapClass}>
              <KindChips
                kinds={chips}
                value={filter}
                onChange={setFilter}
                variant="surface"
                expandActive
                bare
              />
            </div>
          </div>
        )}

        <div className={`min-h-0 flex-1 overflow-y-auto ${padX} py-4`}>
          <div className={wrapClass}>
            {enriched.length === 0 ? (
              <div className="space-y-5">
                <EmptyState
                  icon={<ClipboardText weight="duotone" />}
                  title={t('templates.emptyTitle')}
                  actions={actions}
                >
                  {t('templates.emptyHint')}
                </EmptyState>

                <div className="space-y-2 border-t border-divider pt-4">
                  <SectionEyebrow>{t('templates.startersHeading')}</SectionEyebrow>
                  <div className={`grid gap-2 ${docked ? 'grid-cols-1' : 'sm:grid-cols-3'}`}>
                    {STARTER_TEMPLATES.map((starter) => {
                      const Glyph = PILLAR_GLYPHS[TEMPLATE_PILLARS[starter.targetType]];
                      return (
                        <div
                          key={starter.id}
                          className="flex flex-col justify-between gap-2.5 rounded-lg border border-divider bg-surface-2 p-3"
                        >
                          <div>
                            <div className="flex items-center gap-2 text-body font-medium text-pn">
                              <Glyph aria-hidden="true" className="shrink-0 text-accent" />
                              <span>{t(starter.nameKey)}</span>
                            </div>
                            <p className="mt-1 text-small text-pn-muted">{t(starter.descKey)}</p>
                          </div>
                          <Button
                            variant="secondary"
                            icon={<Plus aria-hidden="true" />}
                            onClick={() => onAddStarter(starter, keepOpts)}
                            className="w-full"
                          >
                            {t('common:actions.add')}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                compact
                title={t('templates.emptySearchTitle')}
                actions={
                  filter !== 'all' && !query.trim() ? (
                    <Button
                      action="add"
                      variant="primary"
                      pro={atFreeCap}
                      onClick={() => onNewTemplate(filter, keepOpts)}
                    >
                      {t('templates.newTemplate')}
                    </Button>
                  ) : undefined
                }
              />
            ) : filter === 'all' && !query.trim() ? (
              <div className="space-y-4">
                {TEMPLATE_TARGET_TYPES.map((kind) => {
                  const items = filtered.filter((item) => item.targetType === kind);
                  if (items.length === 0) return null;
                  const GroupGlyph = PILLAR_GLYPHS[TEMPLATE_PILLARS[kind]];
                  return (
                    <section key={kind} className="space-y-1.5">
                      <SectionEyebrow icon={GroupGlyph}>
                        {t(GROUP_LABEL_KEYS[kind])}
                      </SectionEyebrow>
                      <div className="space-y-1.5">
                        {items.map(renderRow)}
                      </div>
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-1.5">
                {filtered.map(renderRow)}
              </div>
            )}
          </div>
        </div>
      </>
    );
  };

  if (embedded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {renderContent({ docked: false, wide: false })}
      </div>
    );
  }

  return (
    <DockableWindow
      storagePrefix="privacynotes.templates"
      title={mode === 'insert' ? t('templates.insertModeTitle') : t('templates.title')}
      icon={<ClipboardText />}
      headerExtra={freeBadge ?? undefined}
      onClose={onClose}
      normalClassName={tab === 'gallery' ? 'max-w-5xl h-[min(88vh,50rem)]' : 'max-w-3xl h-[min(85vh,46rem)]'}
      backdropTone="subtle"
      noAppMenu
    >
      {renderContent}
    </DockableWindow>
  );
}
