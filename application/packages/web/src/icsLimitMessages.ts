import i18n, { activeLocale } from './i18n';
import { ICS_LIMITS, type IcsLimitError } from './icsLines';

/** A feed keeps only the limit name, so a language change can translate it again. */
export const ICS_LIMIT_MESSAGES = {
  components: () => i18n.t('importLog:googleCalendar.tooManyEntries', { max: ICS_LIMITS.components.toLocaleString(activeLocale()) }),
  propsPerComponent: () => i18n.t('importLog:googleCalendar.tooManyProperties', { max: ICS_LIMITS.propsPerComponent.toLocaleString(activeLocale()) }),
  depth: () => i18n.t('importLog:googleCalendar.tooDeep', { max: ICS_LIMITS.depth }),
  valueBytes: () => i18n.t('importLog:googleCalendar.fieldTooLarge', { max: ICS_LIMITS.valueBytes / 1_000_000 }),
} satisfies Record<IcsLimitError['limit'], () => string>;
