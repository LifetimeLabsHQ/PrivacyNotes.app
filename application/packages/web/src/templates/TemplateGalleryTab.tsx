import { Suspense, use, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  ButtonRow,
  EmptyState,
  KindChips,
  Spinner,
  type KindChip,
} from '../ui';
import { ListSearchInput } from '../ListSearchInput';
import { Briefcase, Browsers, PILLAR_GLYPHS, Shield, Star, Wallet, type Icon } from '../icons';
import { textMatcher } from '../textMatch';
import { traitsOf } from '../noteTypes';
import { activeLocale } from '../i18n';
import { noteFontStack } from '../theme';
import { headingScale } from '../noteFont';
import { TEMPLATE_PILLARS } from './useTemplates';
import {
  GALLERY_CATEGORY_META,
  GALLERY_TEMPLATES,
  type GalleryCategory,
  type GalleryTemplate,
} from './templateGallery';

type GalleryFilter = 'all' | 'best' | GalleryCategory;

interface RenderedPreview {
  id: string;
  title: string;
  html: string;
}

const PREVIEW_REF_DATE = new Date(2026, 11, 29, 9, 30, 0);

const CATEGORY_ICONS: Record<GalleryCategory, Icon> = {
  money: Wallet,
  pages: Browsers,
  privacy: Shield,
  everyday: Briefcase,
};

const previewCache = new Map<string, Promise<RenderedPreview>>();

function loadRenderedPreview(template: GalleryTemplate, locale: string): Promise<RenderedPreview> {
  const key = `${locale}:${template.id}`;
  const cached = previewCache.get(key);
  if (cached) return cached;
  const promise = (async () => {
    const [{ resolveTemplate }, { prepareRender, renderMarkdown }] = await Promise.all([
      import('./templateEngine'),
      import('../markdownRender'),
    ]);
    const resolved = resolveTemplate(
      template.defaultTitle,
      template.body,
      {
        referenceDate: PREVIEW_REF_DATE,
        weekStart: 'mon',
        title: template.name,
        folder: '',
        tags: [...template.tags],
        createdAt: PREVIEW_REF_DATE.toISOString(),
        noteId: `gallery-${template.id}`,
        clipboard: '',
        answers: template.previewAnswers ?? {},
      },
      { emitCursorSentinel: false },
    );
    await prepareRender(resolved.body);
    const html = renderMarkdown(resolved.body, locale);
    return {
      id: template.id,
      title: resolved.title.trim() || template.name,
      html,
    };
  })();
  previewCache.set(key, promise);
  return promise;
}

function GalleryRenderedSheet({
  template,
  locale,
  fontStyle,
}: {
  template: GalleryTemplate;
  locale: string;
  fontStyle: React.CSSProperties;
}) {
  const rendered = use(loadRenderedPreview(template, locale));
  return (
    <div style={fontStyle}>
      <div className="mb-3 border-b border-divider pb-2.5">
        <div className="text-title font-semibold text-pn" dir="auto">{rendered.title}</div>
        {!template.titleOnly && template.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1.5 text-meta text-pn-muted">
            {template.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </div>
        )}
      </div>
      <article
        className="prose prose-pn max-w-none overflow-x-auto text-body [&_img]:rounded-lg [&_table]:text-compact [&_.pn-spoiler]:cursor-pointer [&_.pn-columns>*]:min-w-0 [&_.pn-columns>*>:first-child]:mt-0 @max-[460px]:[&_.pn-columns]:!grid-cols-1 @max-[440px]:[&_.pn-callout-matrix>.pn-callout-body]:!grid-cols-1 @max-[440px]:[&_.pn-callout-kanban>.pn-callout-body]:!grid-cols-1"
        onClick={(e) => {
          const sp = (e.target as HTMLElement).closest<HTMLElement>('.pn-spoiler');
          if (sp) sp.dataset.revealed = sp.dataset.revealed === '1' ? '0' : '1';
        }}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    </div>
  );
}

function GalleryPreviewPane({
  template,
  mode,
  atFreeCap,
  onBack,
  onUseNow,
  onSaveCopy,
}: {
  template: GalleryTemplate;
  mode: 'create' | 'insert';
  atFreeCap: boolean;
  onBack?: () => void;
  onUseNow: () => void;
  onSaveCopy?: () => void;
}) {
  const { t } = useTranslation('notes');
  const locale = activeLocale();

  const targetLabel = t(traitsOf(template.targetType).labelKey);
  const fontStyle = useMemo<React.CSSProperties>(() => {
    const style: React.CSSProperties = {};
    if (template.font) style.fontFamily = noteFontStack(template.font, {});
    if (template.headingSizes?.[2]) {
      (style as Record<string, string>)['--pn-h2-scale'] = `${headingScale(template.headingSizes[2])}em`;
    }
    return style;
  }, [template.font, template.headingSizes]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pe-1 space-y-3">
      {onBack && (
        <div>
          <Button action="back" variant="secondary" onClick={onBack} />
        </div>
      )}

      <div className="space-y-2.5 rounded-lg border border-divider bg-surface-2 p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{targetLabel}</Badge>
          {template.bestOf && <Badge tone="info">{t('templates.galleryBestOf')}</Badge>}
          {template.exportHint && <Badge tone="success">{template.exportHint}</Badge>}
        </div>

        <div>
          <h3 className="text-title font-semibold text-pn text-balance" dir="auto">{template.name}</h3>
          <p className="mt-1 text-small text-pn-muted" dir="auto">{template.summary}</p>
        </div>

        <p className="rounded-md bg-track px-2.5 py-1.5 text-small text-pn-soft">
          <span className="font-medium text-pn">{t('templates.galleryPrefillLabel')}</span>{' '}
          {template.prefillNote}
        </p>

        <ButtonRow>
          <Button action="apply" variant="primary" onClick={onUseNow}>
            {mode === 'insert' ? t('templates.insertTemplate') : t('templates.useNow')}
          </Button>
          {onSaveCopy && (
            <Button action="save" variant="secondary" pro={atFreeCap} onClick={onSaveCopy}>
              {t('media:pdfEdit.saveCopy')}
            </Button>
          )}
        </ButtonRow>
      </div>

      <div className="@container rounded-lg border border-divider bg-surface-2 p-4">
        <Suspense
          fallback={(
            <div className="flex items-center justify-center py-12">
              <Spinner />
            </div>
          )}
        >
          <GalleryRenderedSheet template={template} locale={locale} fontStyle={fontStyle} />
        </Suspense>
      </div>
    </div>
  );
}

/**
 * Offline curated Templates Gallery browser inside `TemplatesModal`.
 * Renders every template through the real app Markdown/formula renderer
 * (`markdownRender` + `templateEngine`) with zero external network requests.
 */
export function TemplateGalleryTab({
  mode,
  docked,
  wide,
  embedded,
  isPro,
  atFreeCap,
  onUseGalleryTemplate,
  onSaveGalleryTemplate,
}: {
  mode: 'create' | 'insert';
  docked: boolean;
  wide: boolean;
  embedded: boolean;
  isPro: boolean;
  atFreeCap: boolean;
  onUseGalleryTemplate: (tpl: GalleryTemplate) => void;
  onSaveGalleryTemplate?: (tpl: GalleryTemplate) => void;
}) {
  const { t } = useTranslation('notes');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(GALLERY_TEMPLATES[0]!.id);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const chips = useMemo((): KindChip<GalleryFilter>[] => [
    { key: 'all', label: t('shell:filesList.filterAll'), Icon: null, count: GALLERY_TEMPLATES.length },
    { key: 'best', label: t('templates.galleryBestOf'), Icon: Star, count: GALLERY_TEMPLATES.filter((x) => x.bestOf).length },
    ...GALLERY_CATEGORY_META.map((cat) => ({
      key: cat.id,
      label: cat.label,
      Icon: CATEGORY_ICONS[cat.id],
      count: GALLERY_TEMPLATES.filter((x) => x.category === cat.id).length,
    })),
  ], [t]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const match = q ? textMatcher(q) : null;
    return GALLERY_TEMPLATES.filter((tpl) => {
      if (filter === 'best' && !tpl.bestOf) return false;
      if (filter !== 'all' && filter !== 'best' && tpl.category !== filter) return false;
      if (!match) return true;
      return Boolean(
        match(tpl.name) ||
        match(tpl.summary) ||
        tpl.features.some((f) => match(f)) ||
        tpl.tags.some((tag) => match(tag)),
      );
    });
  }, [filter, query]);

  const selected = useMemo(
    () => filtered.find((x) => x.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const padX = embedded ? 'px-6' : 'px-5';
  const splitLayout = !docked && !mobilePreviewOpen;

  return (
    <>
      <div className={`shrink-0 border-b border-divider ${padX} py-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[11rem] flex-1">
            <ListSearchInput
              value={query}
              onChange={setQuery}
              placeholder={t('templates.searchPlaceholder')}
              inputRef={searchRef}
              ariaLabel={t('templates.searchPlaceholder')}
            />
          </div>
          {!isPro && <p className="text-small text-pn-muted">{t('templates.galleryHint')}</p>}
        </div>
        <div className="mt-2.5">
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

      <div className={`min-h-0 flex-1 overflow-hidden ${padX} py-3.5`}>
        {filtered.length === 0 ? (
          <EmptyState compact title={t('templates.emptySearchTitle')} />
        ) : docked || mobilePreviewOpen ? (
          selected && mobilePreviewOpen ? (
            <div className="flex h-full min-h-0 flex-col">
              <GalleryPreviewPane
                template={selected}
                mode={mode}
                atFreeCap={atFreeCap}
                onBack={() => setMobilePreviewOpen(false)}
                onUseNow={() => onUseGalleryTemplate(selected)}
                onSaveCopy={onSaveGalleryTemplate ? () => onSaveGalleryTemplate(selected) : undefined}
              />
            </div>
          ) : (
            <div className="h-full overflow-y-auto space-y-2 pe-0.5">
              {filtered.map((tpl) => {
                const Glyph = PILLAR_GLYPHS[TEMPLATE_PILLARS[tpl.targetType]];
                return (
                  <div
                    key={tpl.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => { setSelectedId(tpl.id); setMobilePreviewOpen(true); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(tpl.id);
                        setMobilePreviewOpen(true);
                      }
                    }}
                    className="cursor-pointer rounded-lg border border-divider bg-surface-2 p-2.5 transition hover:border-accent/50"
                  >
                    <img
                      src={tpl.cover}
                      alt=""
                      className="mb-2 aspect-[1400/360] w-full rounded-md border border-divider object-cover"
                    />
                    <div className="flex items-start gap-1.5 min-w-0">
                      <Glyph aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
                      <span className="line-clamp-2 text-balance text-row font-medium leading-snug text-pn" dir="auto">{tpl.name}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-small text-pn-muted" dir="auto">{tpl.summary}</p>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className={`grid h-full min-h-0 gap-4 ${wide ? 'grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]' : 'grid-cols-1 md:grid-cols-[minmax(15rem,18.5rem)_minmax(0,1fr)]'}`}>
            <div className={`min-h-0 overflow-y-auto space-y-2 pe-1 ${splitLayout ? '' : 'hidden md:block'}`}>
              {filtered.map((tpl) => {
                const active = selected?.id === tpl.id;
                const Glyph = PILLAR_GLYPHS[TEMPLATE_PILLARS[tpl.targetType]];
                return (
                  <div
                    key={tpl.id}
                    role="button"
                    tabIndex={0}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      setSelectedId(tpl.id);
                      if (typeof window !== 'undefined' && window.innerWidth < 768) {
                        setMobilePreviewOpen(true);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(tpl.id);
                        if (typeof window !== 'undefined' && window.innerWidth < 768) {
                          setMobilePreviewOpen(true);
                        }
                      }
                    }}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      active
                        ? 'border-accent bg-track'
                        : 'border-divider bg-surface-2 hover:border-accent/50'
                    }`}
                  >
                    <img
                      src={tpl.cover}
                      alt=""
                      className="mb-2 aspect-[1400/360] w-full rounded-md border border-divider object-cover"
                    />
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-1.5 min-w-0">
                        <Glyph aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
                        <span className="line-clamp-2 text-balance text-compact font-medium leading-snug text-pn" dir="auto">{tpl.name}</span>
                      </div>
                      {tpl.bestOf && <Star aria-hidden="true" weight="fill" className="mt-0.5 shrink-0 text-accent" />}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-meta text-pn-muted" dir="auto">{tpl.summary}</p>
                  </div>
                );
              })}
            </div>

            <div className="hidden min-h-0 flex-col md:flex">
              {selected && (
                <GalleryPreviewPane
                  template={selected}
                  mode={mode}
                  atFreeCap={atFreeCap}
                  onUseNow={() => onUseGalleryTemplate(selected)}
                  onSaveCopy={onSaveGalleryTemplate ? () => onSaveGalleryTemplate(selected) : undefined}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
