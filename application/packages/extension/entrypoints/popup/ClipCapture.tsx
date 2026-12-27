import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { CLIP_MAX_BODY_BYTES, clipHtml, clipSections, type Clip } from '@notes/clipper';
import { FIELD_CLASS } from '@web/formFields';
import { SETTINGS_HELP } from '@web/settingsUI';
import { Checkbox } from '@web/ui/Checkbox';
import { StatusLine } from '@web/ui/feedback';
import { EditRow } from '@web/ui/EditRow';
import { SESSION_KEY } from '../../src/accountStore';
import type { CapturedPage } from '../../src/capture';
import { checkedClip } from '../../src/clipping';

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

export function ClipText({ page, edit, onApply, onCancel }: {
  page: CapturedPage;
  edit?: Clip;
  onApply: (value: ClipEdit) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('extension');
  const source = useMemo(() => edit ?? clipHtml(page.html, page.url, 'selection', undefined, page.article), [edit, page]);
  const parts = useMemo(() => edit || !source ? [] : clipSections(source.markdown), [edit, source]);
  const [checked, setChecked] = useState(new Set<number>());
  const [draft, setDraft] = useState(edit?.markdown ?? '');
  const markdown = edit ? draft : parts.filter((_, i) => checked.has(i)).join('\n\n');
  const check = useMemo(() => source && checkedClip({ ...source, markdown }, page.url), [source, markdown, page]);
  const left = check?.left ?? CLIP_MAX_BODY_BYTES - new TextEncoder().encode(markdown).length;
  const valid = check?.clip;
  return (
    <div className="space-y-2">
      {edit ? (
        <textarea
          autoFocus aria-label={t('shell:markdown.title')} rows={8} dir="auto" spellCheck={false}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs resize-y font-mono`}
          value={draft} onChange={(e) => setDraft(e.target.value)}
        />
      ) : (
        <>
          <p className={SETTINGS_HELP}>{parts.length ? t('clip.pickHelp') : t('clip.shortText')}</p>
          <fieldset aria-label={t('clip.pickParts')} className="space-y-2 max-h-56 overflow-auto">
            {parts.map((part, i) => (
              <Checkbox key={i} checked={checked.has(i)} align="start" label={
                <span className="block max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere" dir="auto">{i + 1}. {part}</span>
              } onChange={(e) => {
                const next = new Set(checked);
                if (e.target.checked) next.add(i);
                else next.delete(i);
                setChecked(next);
              }} />
            ))}
          </fieldset>
        </>
      )}
      <p className={SETTINGS_HELP} role="status">
        {left < 0 ? t('clip.bytesOver', { count: -left })
          : markdown && !valid ? t('clip.unsafe') : t('clip.bytesLeft', { count: left })}
      </p>
      <EditRow saveLabel={t('shell:repeat.apply')} canSave={!!valid} onCancel={onCancel} onSave={() => valid && onApply({ source: edit ? { ...edit, markdown } : valid, clip: valid })} />
    </div>
  );
}

interface Point { x: number; y: number }
export interface ClipCropSelection { data: string; viewport: Point; valid: () => boolean }

function pixel(e: PointerEvent<HTMLCanvasElement>): Point {
  const canvas = e.currentTarget;
  const box = canvas.getBoundingClientRect();
  const axis = (position: number, length: number, pixels: number) =>
    Math.max(0, Math.min(pixels, Math.round(position / length * pixels)));
  return { x: axis(e.clientX - box.left, box.width, canvas.width), y: axis(e.clientY - box.top, box.height, canvas.height) };
}

export function ClipCrop({ target, onExit, onSave }: {
  target: ClipTarget;
  onExit: (reason?: 'changed' | 'failed') => void;
  onSave: (crop: ClipCropSelection) => void;
}) {
  const { t } = useTranslation('extension');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Point | null>(null);
  const [viewport, setViewport] = useState<Point | null>(null);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const deadline = useRef(0);
  const exit = (reason?: 'changed' | 'failed') => {
    if (!deadline.current) return;
    deadline.current = 0;
    onExit(reason);
  };
  const stop = useEffectEvent(exit);

  useLayoutEffect(() => {
    let closed = false;
    const surface = canvas.current!;
    const image = new Image();
    deadline.current = Date.now() + 60_000;
    const timer = window.setTimeout(() => stop('failed'), 60_000);
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && SESSION_KEY in changes && !changes[SESSION_KEY]?.newValue) stop();
    };
    browser.storage.onChanged.addListener(onChange);
    void (async () => {
      const before = await currentCapture(target);
      if (closed) return;
      if (!before) return stop('changed');
      const data = await browser.tabs.captureVisibleTab(target.windowId, { format: 'png' });
      if (closed) return;
      const after = await currentCapture(target);
      if (closed) return;
      if (!after || before.x !== after.x || before.y !== after.y) return stop('changed');
      image.src = data;
      await image.decode();
      if (closed) return;
      surface.width = image.naturalWidth;
      surface.height = image.naturalHeight;
      const context = surface.getContext('2d');
      if (!context || !surface.width || !surface.height) return stop('failed');
      context.drawImage(image, 0, 0);
      image.src = '';
      setViewport(before);
    })().catch(() => { if (!closed) stop('failed'); });
    return () => {
      closed = true;
      deadline.current = 0;
      browser.storage.onChanged.removeListener(onChange);
      window.clearTimeout(timer);
      image.src = '';
      surface.width = surface.height = 0;
    };
  }, [target]);

  const select = (e: PointerEvent<HTMLCanvasElement>) => {
    const start = drag.current;
    if (!start || saving) return;
    const end = pixel(e);
    setRect({
      x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y),
    });
  };
  const valid = () => {
    if (Date.now() < deadline.current) return true;
    exit('failed');
    return false;
  };
  const confirm = () => {
    const source = canvas.current;
    if (!source || !rect?.w || !rect.h || !viewport || saving || !valid()) return;
    setSaving(true);
    const crop = document.createElement('canvas');
    const { x, y, w, h } = rect;
    crop.width = w;
    crop.height = h;
    try {
      const context = crop.getContext('2d');
      if (!context) return exit('failed');
      context.drawImage(source, x, y, w, h, 0, 0, w, h);
      onSave({ data: crop.toDataURL('image/png'), viewport, valid });
    } catch {
      exit('failed');
    } finally {
      crop.width = crop.height = 0;
    }
  };
  const surface = canvas.current;
  const cropped = !!surface && !!rect?.w && !!rect.h && (rect.w < surface.width || rect.h < surface.height);
  return (
    <div className="space-y-2">
      {viewport ? <p className={SETTINGS_HELP}>{t('clip.cropHelp')}</p> : <StatusLine busy>{t('clip.reading')}</StatusLine>}
      <div className="relative overflow-hidden rounded-lg">
        <canvas ref={canvas} aria-label={t('clip.screenshot')} hidden={!viewport} className="w-full cursor-crosshair touch-none"
          onPointerDown={(e) => {
            if (saving || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = pixel(e);
            setRect(null);
          }}
          onPointerMove={select}
          onPointerUp={(e) => { select(e); drag.current = null; }}
          onPointerCancel={() => { drag.current = null; setRect(null); }}
        />
        {surface && rect && (
          <div className="absolute pointer-events-none border-2 border-accent" style={{
            left: `${100 * rect.x / surface.width}%`, top: `${100 * rect.y / surface.height}%`,
            width: `${100 * rect.w / surface.width}%`, height: `${100 * rect.h / surface.height}%`,
          }} />
        )}
      </div>
      <EditRow canSave={cropped && !saving} onCancel={() => exit()} onSave={confirm} />
    </div>
  );
}
