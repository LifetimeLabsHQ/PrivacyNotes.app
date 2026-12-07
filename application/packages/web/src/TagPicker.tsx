import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeTag } from './notesRepo';
import { effectiveNoteTags, type TagBearingNote } from './inlineTags';
import { compareTagNames } from './tagOrder';
import { isSoftKeyboardDevice } from './softKeyboard';
import { textMatcher } from './textMatch';
import { isImeComposing } from './imeComposing';
import { Check, Minus, Plus } from './icons';
import { TagMark } from './looks/LookGlyph';
import { Badge, Button, HoverLabel, PickerModal } from './ui';

export type TagPresence = 'none' | 'some' | 'all';

/** Whether a tag is on none, some, or all of the targeted items. */
export function tagPresence(presentCount: number, totalCount: number): TagPresence {
  if (totalCount <= 0 || presentCount <= 0) return 'none';
  if (presentCount >= totalCount) return 'all';
  return 'some';
}

/** Count how many of `notes` carry each tag (keyed by lowercase tag name).
 *  Respects `isNoteLocked` so inline `#tags` inside PIN-locked note bodies
 *  never leak into the picker. */
export function countSelectedTags<T extends TagBearingNote>(
  notes: readonly T[],
  isNoteLocked: (note: T) => boolean,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    const seen = new Set<string>();
    for (const tag of effectiveNoteTags(note, isNoteLocked(note))) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Pick or toggle tags for one item or for a selection: filter existing tags,
 * or type a new one and create it.
 *
 * When targeting multiple items (`selectedCount > 1`), each tag row shows a
 * tri-state checkbox (checked = all selected have it, minus = some have it,
 * empty = none have it) and a compact `present/total` pill when partial.
 * Clicking adds the tag when none or some have it, removes it when all have
 * it, and keeps the window open so several tags can be toggled in one pass.
 *
 * It is the same centred window the folder picker uses, and deliberately
 * so. The two sit next to each other in the note menu and do the same job
 * (search a list, take one, or make a new one), so one shape serves both.
 * Spec: docs/internal/design/ui-patterns.md
 */
export function TagPicker({
  allTags,
  selectedCount = 1,
  selectedTagCounts,
  onSelect,
  onRemove,
  onClose,
}: {
  allTags: [string, number][];
  selectedCount?: number;
  /** Lowercased tag name -> how many of the targeted items currently carry it. */
  selectedTagCounts?: ReadonlyMap<string, number>;
  onSelect: (tag: string) => void;
  onRemove?: (tag: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('shell');
  const [filter, setFilter] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const isMulti = selectedCount > 1;

  // In multi-select mode, keep tags that were visible when the picker opened
  // (or created during this session) in the list at count 0 if unchecking
  // removes the tag from its last note, so an accidental untick can be undone
  // immediately without the row disappearing under the cursor.
  const [seenTags, setSeenTags] = useState<string[]>(() => allTags.map(([tag]) => tag));

  useEffect(() => {
    if (!isSoftKeyboardDevice()) searchRef.current?.focus({ preventScroll: true });
  }, []);

  const mergedTags = useMemo(() => {
    if (!isMulti) return allTags;
    const byLower = new Map<string, [string, number]>();
    for (const entry of allTags) byLower.set(entry[0].toLowerCase(), entry);
    for (const tag of seenTags) {
      const lower = tag.toLowerCase();
      if (!byLower.has(lower)) byLower.set(lower, [tag, 0]);
    }
    return [...byLower.values()];
  }, [allTags, seenTags, isMulti]);

  const sortedTags = useMemo(() => [...mergedTags].sort((a, b) => compareTagNames(a[0], b[0])), [mergedTags]);
  const needle = filter.replace(/^#/, '').trim();
  const filtered = useMemo(() => {
    if (!needle) return sortedTags;
    const match = textMatcher(needle);
    return sortedTags.filter(([tag]) => match(tag));
  }, [sortedTags, needle]);

  // The create row appears when what was typed is not already a tag.
  const normalizedFilter = normalizeTag(filter);
  const showCreate =
    normalizedFilter &&
    !mergedTags.some(([tag]) => tag.toLowerCase() === normalizedFilter.toLowerCase());

  function toggleTag(tag: string) {
    const present = selectedTagCounts?.get(tag.toLowerCase()) ?? 0;
    const state = tagPresence(present, selectedCount);
    if (state === 'all' && onRemove) onRemove(tag);
    else onSelect(tag);
  }

  function createTag(tag: string) {
    onSelect(tag);
    if (isMulti) {
      setSeenTags((prev) => (prev.some((t) => t.toLowerCase() === tag.toLowerCase()) ? prev : [...prev, tag]));
      setFilter('');
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || isImeComposing(e)) return;
    e.preventDefault();
    const raw = e.currentTarget.value;
    const curNormalized = normalizeTag(raw);
    const curShowCreate =
      curNormalized &&
      !mergedTags.some(([tag]) => tag.toLowerCase() === curNormalized.toLowerCase());
    if (curShowCreate) {
      createTag(curNormalized);
      return;
    }
    const curNeedle = raw.replace(/^#/, '').trim();
    const curMatch = curNeedle ? textMatcher(curNeedle) : null;
    const curFiltered = curMatch ? sortedTags.filter(([tag]) => curMatch(tag)) : sortedTags;
    if (curFiltered.length === 1 && curFiltered[0]) {
      toggleTag(curFiltered[0][0]);
      if (isMulti) setFilter('');
    }
  }

  return (
    <PickerModal
      title={t('selectionToolbar.tag')}
      subtitle={isMulti ? t('contextMenu.selectedCount', { count: selectedCount }) : undefined}
      onClose={onClose}
      maxWidth="max-w-sm"
      maxHeight="max-h-[70vh]"
      footer={isMulti ? <Button action="done" onClick={onClose} /> : undefined}
      search={{
        value: filter,
        onChange: setFilter,
        placeholder: t('selectionToolbar.addTagPlaceholder'),
        onKeyDown: handleKeyDown,
        inputRef: searchRef,
      }}
    >
      {filtered.map(([tag, count]) => {
        const present = selectedTagCounts?.get(tag.toLowerCase()) ?? 0;
        const state = tagPresence(present, selectedCount);
        return (
          <button
            key={tag}
            type="button"
            role={isMulti ? 'checkbox' : undefined}
            aria-checked={isMulti ? (state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false') : undefined}
            aria-pressed={!isMulti && state === 'all' ? 'true' : undefined}
            aria-label={
              isMulti && state === 'some'
                ? t('selectionToolbar.tagPartialLabel', { tag, count: present, total: selectedCount })
                : undefined
            }
            onClick={() => toggleTag(tag)}
            className="group w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-body cursor-pointer hover:bg-pn/5 transition min-h-[36px]"
          >
            {isMulti && (
              <span
                aria-hidden="true"
                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                  state === 'all'
                    ? 'bg-accent-fill border-accent-fill text-white'
                    : state === 'some'
                      ? 'bg-accent/15 border-accent text-accent'
                      : 'bg-surface-2 border-pn/30 group-hover:border-accent'
                }`}
              >
                {state === 'all' && <Check size={11} weight="bold" />}
                {state === 'some' && <Minus size={11} weight="bold" />}
              </span>
            )}
            <span className="text-pn-muted text-small shrink-0 inline-flex">
              <TagMark tag={tag} size={16} />
            </span>
            <span className="min-w-0 truncate text-start">{tag}</span>
            <span className="ms-auto shrink-0 flex items-center gap-2">
              {isMulti && state === 'some' && (
                <HoverLabel
                  label={t('selectionToolbar.tagPartialHint', { count: present, total: selectedCount })}
                  position="above-end"
                >
                  <Badge tone="info">
                    <span className="tabular-nums">{present}/{selectedCount}</span>
                  </Badge>
                </HoverLabel>
              )}
              {!isMulti && state === 'all' && (
                <Check size={14} className="text-accent shrink-0" aria-hidden="true" />
              )}
              <span className="text-small text-pn-muted tabular-nums min-w-[1.25rem] text-end">{count}</span>
            </span>
          </button>
        );
      })}

      {filtered.length === 0 && !showCreate && (
        <div className="px-2.5 py-2 text-body text-pn-muted">
          {t('selectionToolbar.noTagsFound')}
        </div>
      )}

      {showCreate && (
        <button
          type="button"
          onClick={() => createTag(normalizedFilter)}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-body cursor-pointer hover:bg-pn/5 transition text-pn-muted min-h-[36px]"
        >
          <Plus size={13} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate text-start">{t('selectionToolbar.createTag', { tag: normalizedFilter })}</span>
        </button>
      )}
    </PickerModal>
  );
}
