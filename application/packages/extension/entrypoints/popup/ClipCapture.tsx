import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { CLIP_MAX_BODY_BYTES, clipHtml, type Clip } from '@notes/clipper';
import { FIELD_CLASS } from '@web/formFields';
import { SETTINGS_HELP } from '@web/settingsUI';
import { EditRow } from '@web/ui/EditRow';
import type { CapturedPage } from '../../src/capture';
import { buildClip, checkedClip } from '../../src/clipping';
import type { PickedClip, ShotSaved } from '../../src/clipStudio';
import { isPopoutWindow } from '../../src/popout';
import { PICKED_CLIP_KEY, SHOT_SAVED_KEY } from '../../src/sessionKeys';

export interface ClipTarget {
  page: CapturedPage;
  tabId: number;
  windowId: number;
  incognito: boolean;
  documentId?: string;
}

/** The address alone cannot distinguish a reload. Firefox versions without
 *  documentId can compare the navigation's time origin. */
export async function currentCapture({ tabId, windowId, incognito, page, documentId }: ClipTarget) {
  try {
    const tab = await browser.tabs.get(tabId);
    if (!tab.active || tab.windowId !== windowId || tab.incognito !== incognito || tab.url !== page.url) return null;
    const [frame] = await browser.scripting.executeScript({
      target: { tabId },
      func: () => ({ url: location.href, stamp: performance.timeOrigin, x: scrollX, y: scrollY }),
    });
    const now = frame?.result;
    if (!now || now.url !== page.url || !page.stamp || now.stamp !== page.stamp) return null;
    if (documentId && frame.documentId !== documentId) return null;
    return now;
  } catch {
    return null;
  }
}

// Reopening an edit must keep the captured numbering. Only the outgoing
// clip is compacted to match the pictures actually used.
export interface ClipEdit { source: Clip; clip: Clip }

/** Consume on-page PickedClip and ShotSaved results from storage.session, both
 *  on toolbar reopen and live inside a popped-out window. */
export function useClipStudioResults(
  target: ClipTarget | null,
  onPicked: (edit: ClipEdit) => void,
  onShot: (state: 'sent' | 'queued') => void,
): void {
  const callbacks = useRef({ onPicked, onShot });
  callbacks.current = { onPicked, onShot };
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const applyPicked = (raw: unknown) => {
      const p = raw as Partial<PickedClip> | undefined;
      if (!p || typeof p.selectionHtml !== 'string' || !p.selectionHtml) return;
      if (p.tabId !== target.tabId || p.url !== target.page.url || (p.incognito ?? false) !== target.incognito) return;
      if (typeof p.at !== 'number' || Date.now() - p.at > 10 * 60_000) return;
      void browser.storage.session.remove(PICKED_CLIP_KEY);
      const builtPicked = buildClip({ ...target.page, selectionHtml: p.selectionHtml }, 'selection', true);
      if (builtPicked.kind !== 'clip') return;
      const checked = checkedClip(builtPicked.clip, target.page.url);
      if (!checked?.clip) return;
      callbacks.current.onPicked({ source: builtPicked.clip, clip: checked.clip });
    };
    const applyShot = (raw: unknown) => {
      const s = raw as Partial<ShotSaved> | undefined;
      if (!s || (s.state !== 'sent' && s.state !== 'queued')) return;
      if (s.tabId !== target.tabId || s.url !== target.page.url || (s.incognito ?? false) !== target.incognito) return;
      if (typeof s.at !== 'number' || Date.now() - s.at > 60_000) return;
      void browser.storage.session.remove(SHOT_SAVED_KEY);
      callbacks.current.onShot(s.state);
    };
    void browser.storage.session.get([PICKED_CLIP_KEY, SHOT_SAVED_KEY]).then((got) => {
      if (cancelled) return;
      applyPicked(got[PICKED_CLIP_KEY]);
      applyShot(got[SHOT_SAVED_KEY]);
    });
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (cancelled || area !== 'session') return;
      if (PICKED_CLIP_KEY in changes && changes[PICKED_CLIP_KEY]?.newValue) applyPicked(changes[PICKED_CLIP_KEY]?.newValue);
      if (SHOT_SAVED_KEY in changes && changes[SHOT_SAVED_KEY]?.newValue) applyShot(changes[SHOT_SAVED_KEY]?.newValue);
    };
    browser.storage.onChanged?.addListener(onChange);
    return () => {
      cancelled = true;
      browser.storage.onChanged?.removeListener(onChange);
    };
  }, [target]);
}

export function ClipText({ page, edit, onApply, onCancel }: {
  page: CapturedPage;
  edit?: Clip;
  onApply: (value: ClipEdit) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('extension');
  const source = useMemo(() => edit ?? clipHtml(page.html, page.url, 'selection', undefined, page.article), [edit, page]);
  const [draft, setDraft] = useState(edit?.markdown ?? '');
  const check = useMemo(() => source && checkedClip({ ...source, markdown: draft }, page.url), [source, draft, page]);
  const left = check?.left ?? CLIP_MAX_BODY_BYTES - new TextEncoder().encode(draft).length;
  const valid = check?.clip;
  return (
    <div className="space-y-2">
      <textarea
        autoFocus aria-label={t('shell:markdown.title')} rows={isPopoutWindow() ? 14 : 8} dir="auto" spellCheck={false}
        className={`${FIELD_CLASS} !bg-surface-2 shadow-xs resize-y font-mono`}
        value={draft} onChange={(e) => setDraft(e.target.value)}
      />
      <p className={SETTINGS_HELP} role="status">
        {left < 0 ? t('clip.bytesOver', { count: -left })
          : draft && !valid ? t('clip.unsafe') : t('clip.bytesLeft', { count: left })}
      </p>
      <EditRow saveLabel={t('shell:repeat.apply')} canSave={!!valid} onCancel={onCancel} onSave={() => valid && onApply({ source: edit ? { ...edit, markdown: draft } : valid, clip: valid })} />
    </div>
  );
}
