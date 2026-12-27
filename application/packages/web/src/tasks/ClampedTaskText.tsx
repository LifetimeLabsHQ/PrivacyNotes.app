import { ResultText } from '../search/Highlights';
import { ITEM_TEXT_ALIGN, tabGestures } from '../listItem';
import { TOUCH_TARGET } from '../touchTarget';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Only visible text participates in layout reads, including on resize. */
const clampMeasures = new Set<() => void>();
const clampTargets = new Map<Element, () => void>();
const runClampMeasures = () => clampMeasures.forEach((m) => m());
let clampObserver: IntersectionObserver | null = null;
function watchClamp(el: Element, measure: () => void): () => void {
  if (clampTargets.size === 0) window.addEventListener('resize', runClampMeasures);
  clampTargets.set(el, measure);
  if (typeof IntersectionObserver === 'undefined') {
    clampMeasures.add(measure);
    measure();
  } else {
    clampObserver ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const read = clampTargets.get(entry.target);
        if (!read) continue;
        if (entry.isIntersecting) { clampMeasures.add(read); read(); }
        else clampMeasures.delete(read);
      }
    });
    clampObserver.observe(el);
  }
  return () => {
    clampMeasures.delete(measure);
    clampTargets.delete(el);
    clampObserver?.unobserve(el);
    if (!clampTargets.size) {
      window.removeEventListener('resize', runClampMeasures);
      clampObserver?.disconnect();
      clampObserver = null;
    }
  };
}

export function ClampedTaskText({ text, plainText, checked, onClick, onOpenTab, inspect = false }: {
  text: string;
  plainText: string;
  inspect?: boolean;
  checked: boolean;
  onClick: () => void;
  onOpenTab?: () => void;
}) {
  const { t: tr } = useTranslation('shell');
  const textRef = useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Detect whether the text overflows the clamp.
  const measure = useCallback(() => {
    const el = textRef.current;
    if (!el || expanded) return;
    setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [expanded]);

  useEffect(() => {
    const el = textRef.current;
    if (el) return watchClamp(el, measure);
  }, [measure, text]);

  // Reset expansion when text changes (e.g. task toggled).
  useEffect(() => setExpanded(false), [text]);

  return (
    <span className={inspect ? 'min-w-0 max-md:basis-full' : 'flex-1 min-w-0'}>
      <button
        onClick={onClick}
        {...tabGestures(() => onOpenTab)}
        className={`w-full text-start text-row leading-snug ${inspect ? TOUCH_TARGET : ''} ${
          checked
            ? 'pn-task-done-row'
            : 'text-pn'
        }`}
        type="button"
        data-tasks-title={inspect ? '' : undefined}
        aria-label={inspect ? undefined : tr('tasksList.openSourceNote')}
      >
        <span
          ref={textRef}
          className={`break-words ${ITEM_TEXT_ALIGN} ${expanded ? '' : 'line-clamp-2'}`}
          dir="auto"
        >
          {plainText ? <ResultText text={plainText} /> : <span className="text-pn-muted italic">{tr('tasksList.empty')}</span>}
        </span>
      </button>
      {clamped && !expanded && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
          className="text-small text-accent hover:underline mt-0.5"
        >
          {tr('tasksList.seeMore')}
        </button>
      )}
      {expanded && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(false); }}
          className="text-small text-accent hover:underline mt-0.5"
        >
          {tr('tasksList.seeLess')}
        </button>
      )}
    </span>
  );
}
