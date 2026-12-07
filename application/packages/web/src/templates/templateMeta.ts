/**
 * Template metadata stored inside a `type: 'template'` note's encrypted
 * `trackers.template` key. Boot-safe leaf with no UI or TipTap imports.
 * Spec: docs/internal/specs/templates.md
 */
import { isRecord } from '../isRecord';

/** Key under `note.trackers` holding template metadata. */
export const TEMPLATE_KEY = 'template';

/** Maximum live (non-trashed) templates allowed on the Free tier.
 *  Spec: docs/internal/specs/templates.md (section 6) */
export const FREE_TEMPLATE_LIMIT = 3;

/** Maximum length of a template's optional new-note title pattern.
 *  Spec: docs/internal/specs/templates.md (section 2.2) */
export const TEMPLATE_DEFAULT_TITLE_MAX = 200;

/** Pillar note types a template can instantiate in v1.
 *  Spec: docs/internal/specs/templates.md (section 3.1) */
export const TEMPLATE_TARGET_TYPES = ['note', 'task', 'journal', 'event'] as const;
export type TemplateTargetType = (typeof TEMPLATE_TARGET_TYPES)[number];

export interface TemplateMeta {
  /** Pillar item type created by "New -> From template". Default: 'note'. */
  targetType: TemplateTargetType;
  /** Optional title pattern for newly created items (supports {{tokens}}). */
  defaultTitle?: string;
}

export function isTemplateTargetType(v: unknown): v is TemplateTargetType {
  return typeof v === 'string' && (TEMPLATE_TARGET_TYPES as readonly string[]).includes(v);
}

/**
 * Single validated reader for `note.trackers.template`.
 * Any missing or invalid shape falls back to `{ targetType: 'note' }`.
 */
export function readTemplateMeta(trackers: Record<string, unknown> | undefined): TemplateMeta {
  const raw = trackers?.[TEMPLATE_KEY];
  if (!isRecord(raw)) return { targetType: 'note' };
  const targetType: TemplateTargetType = isTemplateTargetType(raw.targetType) ? raw.targetType : 'note';
  const rawTitle = typeof raw.defaultTitle === 'string' ? raw.defaultTitle.replace(/[\r\n]+/g, ' ').slice(0, TEMPLATE_DEFAULT_TITLE_MAX) : '';
  return rawTitle.length > 0 ? { targetType, defaultTitle: rawTitle } : { targetType };
}

/** True when a template has a non-blank default title pattern. */
export function hasTemplateDefaultTitle(trackers: Record<string, unknown> | undefined): boolean {
  const meta = readTemplateMeta(trackers);
  return typeof meta.defaultTitle === 'string' && meta.defaultTitle.trim().length > 0;
}

/** Build a clean `trackers` patch carrying updated `TemplateMeta`. */
export function writeTemplateMeta(
  existing: Record<string, unknown> | undefined,
  meta: TemplateMeta,
): Record<string, unknown> {
  const cleanTitle = typeof meta.defaultTitle === 'string'
    ? meta.defaultTitle.replace(/[\r\n]+/g, ' ').slice(0, TEMPLATE_DEFAULT_TITLE_MAX)
    : '';
  const stored: TemplateMeta = cleanTitle.length > 0
    ? { targetType: meta.targetType, defaultTitle: cleanTitle }
    : { targetType: meta.targetType };
  return { ...(existing ?? {}), [TEMPLATE_KEY]: stored };
}
