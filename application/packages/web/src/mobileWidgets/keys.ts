export const WIDGET_CLEAR_PENDING = 'privacynotes.widgetClearPending';
export const WIDGET_CONTENT_EPOCH = 'privacynotes.widgetContentEpoch';
export const WIDGET_OUTBOX_CLEAR_PENDING = 'privacynotes.widgetOutboxClearPending';

export function markWidgetClearPending() {
  try { localStorage.setItem(WIDGET_CLEAR_PENDING, '1'); } catch { /* retry at locked boot */ }
  try { localStorage.removeItem(WIDGET_CONTENT_EPOCH); } catch { /* locked boot retries */ }
}
