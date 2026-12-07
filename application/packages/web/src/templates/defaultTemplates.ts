/**
 * Per-type default templates: one stamped register per target type
 * (`note`, `task`, `journal`, `event`) kept in synced `UserSettings.defaultTemplates`.
 *
 * Storing the default in a synced `RegisterMap` rather than a boolean on each
 * template note prevents concurrent edits on two devices from producing two
 * simultaneous defaults for the same type.
 * Spec: docs/internal/specs/templates.md (section 2.3)
 */
import {
  mergeRegisterMaps,
  registerMapsEqual,
  stampAfter,
  validateRegisterMap,
  type RegisterMap,
} from '../registers';
import { isTemplateTargetType, type TemplateTargetType } from './templateMeta';

export type DefaultTemplatesSetting = RegisterMap;

const ID_MAX = 64;

export function validateDefaultTemplates(raw: unknown, now = Date.now()): DefaultTemplatesSetting {
  return validateRegisterMap(raw, (k) => isTemplateTargetType(k), ID_MAX, now);
}

export function mergeDefaultTemplates(
  local: DefaultTemplatesSetting,
  remote: DefaultTemplatesSetting,
  now = Date.now(),
): DefaultTemplatesSetting {
  return mergeRegisterMaps(local, remote, now);
}

export const defaultTemplatesEqual = registerMapsEqual;

/** Stored default template id for `targetType`, or `null` when unset. */
export function readDefaultTemplateId(
  setting: DefaultTemplatesSetting | undefined,
  targetType: TemplateTargetType,
): string | null {
  const v = setting?.[targetType]?.v;
  return typeof v === 'string' && v.length > 0 && v.length <= ID_MAX ? v : null;
}

/** Write (or clear with `null`) the default template id for `targetType`. */
export function writeDefaultTemplateId(
  setting: DefaultTemplatesSetting,
  targetType: TemplateTargetType,
  templateId: string | null,
): DefaultTemplatesSetting {
  const clean = templateId && templateId.length <= ID_MAX ? templateId : null;
  const prev = setting[targetType];
  if (prev ? prev.v === clean : clean === null) return setting;
  return { ...setting, [targetType]: { v: clean, at: stampAfter(prev?.at) } };
}
