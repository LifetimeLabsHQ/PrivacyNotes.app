import type { TFunction } from 'i18next';

export class TaskError extends Error {
  constructor(
    readonly reason: 'stale' | 'steps' | 'destination' | 'quota' | 'access' | 'alert' | 'invalid',
    readonly limit?: 'items' | 'size' | 'storage',
  ) {
    super(reason);
  }
}

export function taskFailure(error: unknown, t: TFunction, fallback: 'task' | 'list' | 'draft' = 'task') {
  if (error instanceof TaskError) {
    if (error.limit === 'items') return t('shell:standalone.itemLimit');
    if (error.limit === 'size') return t('shell:standalone.sizeLimit');
    if (error.limit === 'storage') return t('shell:standalone.storageLimit');
    if (fallback === 'list') {
      if (error.reason === 'stale') return t('shell:standalone.listChanged');
      if (error.reason === 'destination') return t('shell:standalone.listNameTaken');
    } else if (error.reason === 'stale' || error.reason === 'access') fallback = 'task';
  }
  const failure = error as { name?: unknown } | null;
  if (failure?.name === 'QuotaExceededError') return t('importExport:upload.deviceFull');
  if (fallback === 'list') return t('shell:standalone.listFailed');
  return t(fallback === 'draft' ? 'shell:standalone.keepDraft' : 'shell:standalone.changed');
}
