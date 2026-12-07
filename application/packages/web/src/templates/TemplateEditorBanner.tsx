import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardText, PILLAR_GLYPHS, Play } from '../icons';
import { Button, Select, Switch, TextField } from '../ui';
import { PathGlyph, useNoteIconPaths } from '../looks/LookGlyph';
import { HoverLabel } from '../HoverLabel';
import { ProGlyph } from '../proMark';
import {
  TEMPLATE_DEFAULT_TITLE_MAX,
  TEMPLATE_TARGET_TYPES,
  type TemplateMeta,
  type TemplateTargetType,
} from './templateMeta';
import { TemplateTokenPopover } from './TemplateTokenPopover';

const TARGET_LABEL_KEYS: Record<TemplateTargetType, string> = {
  note: 'newMenu.note',
  task: 'newMenu.task',
  journal: 'newMenu.journal',
  event: 'newMenu.event',
};

const TARGET_GLYPHS: Record<TemplateTargetType, typeof PILLAR_GLYPHS.notes> = {
  note: PILLAR_GLYPHS.notes,
  task: PILLAR_GLYPHS.tasks,
  journal: PILLAR_GLYPHS.journals,
  event: PILLAR_GLYPHS.calendar,
};

export interface TemplateEditorBannerProps {
  noteId: string;
  meta: TemplateMeta;
  isDefaultForType: boolean;
  isPro: boolean;
  split?: boolean;
  onChangeMeta: (next: TemplateMeta) => void;
  onToggleDefault: (on: boolean) => void;
  onPickIcon: () => void;
  onOpenTemplates: () => void;
  onUseTemplate: () => void;
  onInsertBodyToken: (token: string) => void;
}

/**
 * Slim top banner + optional "New item title" pattern input shown inside
 * `NoteEditorPane` when editing a `type: 'template'` item.
 *
 * Aligns inside `.pn-content-col` so its controls track Default, Wide, and Full
 * editor widths identically to the title row above and toolbar/body below.
 * Lazy-loaded so it adds zero bytes to the boot chunk.
 * Spec: docs/internal/specs/templates.md (section 5.3)
 */
export function TemplateEditorBanner({
  noteId,
  meta,
  isDefaultForType,
  isPro,
  split = false,
  onChangeMeta,
  onToggleDefault,
  onPickIcon,
  onOpenTemplates,
  onUseTemplate,
  onInsertBodyToken,
}: TemplateEditorBannerProps) {
  const { t } = useTranslation('notes');
  const [titleDraft, setTitleDraft] = useState(meta.defaultTitle ?? '');
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleFocusedRef = useRef(false);

  // Sync draft when switching between templates.
  useEffect(() => {
    setTitleDraft(meta.defaultTitle ?? '');
  }, [noteId, meta.defaultTitle]);

  const customIcon = useNoteIconPaths(noteId);
  const FallbackGlyph = TARGET_GLYPHS[meta.targetType];

  const commitDefaultTitle = (nextValue: string) => {
    const clean = nextValue.replace(/[\r\n]+/g, ' ').slice(0, TEMPLATE_DEFAULT_TITLE_MAX);
    if (clean === (meta.defaultTitle ?? '')) return;
    onChangeMeta({
      targetType: meta.targetType,
      ...(clean.length > 0 ? { defaultTitle: clean } : {}),
    });
  };

  const handleInsertToken = (token: string) => {
    const input = titleInputRef.current;
    if (titleFocusedRef.current && input) {
      const start = input.selectionStart ?? titleDraft.length;
      const end = input.selectionEnd ?? titleDraft.length;
      const next = (titleDraft.slice(0, start) + token + titleDraft.slice(end)).slice(0, TEMPLATE_DEFAULT_TITLE_MAX);
      setTitleDraft(next);
      commitDefaultTitle(next);
      requestAnimationFrame(() => {
        input.focus();
        const pos = Math.min(next.length, start + token.length);
        input.setSelectionRange(pos, pos);
      });
      return;
    }
    onInsertBodyToken(token);
  };

  const targetName = t(TARGET_LABEL_KEYS[meta.targetType]);

  return (
    <div className="shrink-0 border-b border-divider bg-surface-2">
      <div
        className="pn-content-col min-w-0 px-4 sm:px-6 py-2.5"
        data-split={split ? '' : undefined}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          <HoverLabel label={t('templates.bannerHint')} position="below-start">
            <Button
              variant="secondary"
              icon={<ClipboardText aria-hidden="true" />}
              onClick={onOpenTemplates}
            >
              {t('templates.label')}
            </Button>
          </HoverLabel>

          <HoverLabel label={t('templates.chooseIcon')} position="below">
            <button
              type="button"
              onClick={onPickIcon}
              aria-label={t('templates.chooseIcon')}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-divider bg-surface-2 text-pn transition hover:border-accent/50"
            >
              <ProGlyph pro={!isPro}>
                {customIcon ? (
                  <PathGlyph paths={customIcon} size={16} />
                ) : (
                  <FallbackGlyph aria-hidden="true" />
                )}
              </ProGlyph>
            </button>
          </HoverLabel>

          <label className="inline-flex items-center gap-1.5 text-small text-pn-muted">
            <span>{t('templates.createsLabel')}</span>
            <Select
              size="sm"
              aria-label={t('templates.createsLabel')}
              value={meta.targetType}
              onChange={(e) => {
                const nextType = e.target.value as TemplateTargetType;
                if (nextType !== meta.targetType) {
                  onChangeMeta({
                    targetType: nextType,
                    ...(titleDraft ? { defaultTitle: titleDraft } : {}),
                  });
                }
              }}
            >
              {TEMPLATE_TARGET_TYPES.map((kind) => (
                <option key={kind} value={kind}>{t(TARGET_LABEL_KEYS[kind])}</option>
              ))}
            </Select>
          </label>

          <Switch
            label={t('templates.defaultForType', { type: targetName })}
            labelClassName="text-small text-pn-soft"
            className="gap-2"
            checked={isDefaultForType}
            onChange={onToggleDefault}
          />

          <div className="ms-auto flex flex-wrap items-center gap-1.5">
            <TemplateTokenPopover onInsertToken={handleInsertToken} />
            <Button
              variant="primary"
              icon={<Play aria-hidden="true" />}
              onClick={onUseTemplate}
            >
              {t('templates.useTemplate')}
            </Button>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-2 min-w-0">
          <span className="shrink-0 text-small text-pn-muted">{t('templates.defaultTitleLabel')}</span>
          <div className="min-w-0 flex-1">
            <TextField
              ref={titleInputRef}
              size="sm"
              value={titleDraft}
              maxLength={TEMPLATE_DEFAULT_TITLE_MAX}
              placeholder={t('templates.defaultTitlePlaceholder')}
              aria-label={t('templates.defaultTitleLabel')}
              onFocus={() => { titleFocusedRef.current = true; }}
              onBlur={() => {
                titleFocusedRef.current = false;
                commitDefaultTitle(titleDraft);
              }}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="w-full font-mono !text-small"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
