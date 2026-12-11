import { useTranslation } from 'react-i18next';
import { ListEntryCard } from './ListEntryCard';
import { FileArrowDown } from './icons';

/**
 * The standing import offer, drawn after a pillar's items: an empty-state door
 * alone closes at the first saved item, yet whoever just used the pillar is
 * the one most likely to want their whole collection imported.
 */

export type ImportPromptKind = 'notes' | 'journal' | 'tasks' | 'vault' | 'bookmarks' | 'contacts';

/**
 * The offer retires at this many items: past it a nudge to fill the pillar is
 * noise. Bookmarks and passwords arrive by the hundred in one file, so 50 is
 * still early; notes, tasks and journals are written one at a time.
 */
const IMPORT_PROMPT_MAX_ITEMS: Record<ImportPromptKind, number> = {
  notes: 25,
  journal: 25,
  tasks: 25,
  vault: 50,
  bookmarks: 50,
  contacts: 50,
};

/**
 * One dismissal hides the offer in every pillar and on every device: it is
 * the synced `importPromptDismissed` flag, never a per-pillar key. A person
 * who closes "Import notes" and then meets "Import journal" reads the second
 * one as the first coming back.
 */
export type ImportOffer = { dismissed: boolean; onDismiss: () => void };

const LEGACY_KINDS: ImportPromptKind[] = ['notes', 'journal', 'tasks', 'vault', 'bookmarks', 'contacts'];
const legacyKey = (kind: ImportPromptKind) => `privacynotes.importPrompt.hidden.${kind}`;

/**
 * True when this device holds a dismissal from the per-pillar keys that came
 * before the synced flag. The keys are removed, so the answer is given once.
 */
export function takeLegacyImportDismissal(): boolean {
  let found = false;
  try {
    for (const kind of LEGACY_KINDS) {
      if (localStorage.getItem(legacyKey(kind)) === '1') found = true;
      localStorage.removeItem(legacyKey(kind));
    }
  } catch {
    /* storage unavailable - nothing to carry over */
  }
  return found;
}

/**
 * `suppressed` covers conditions not about the offer itself: a live search or
 * folder/tag filter (a promo among scoped results reads as a result, and the
 * slot belongs to `ActiveFilterEntry`), and selection mode (it is the one
 * entry that cannot be selected).
 */
export function importPromptFor(
  kind: ImportPromptKind,
  { count, suppressed = false, offer }: { count: number; suppressed?: boolean; offer: ImportOffer },
) {
  return {
    show: !offer.dismissed && !suppressed && count < IMPORT_PROMPT_MAX_ITEMS[kind],
    dismiss: offer.onDismiss,
  };
}

export function ImportPromptEntry({
  kind,
  variant,
  onOpen,
  onDismiss,
}: {
  kind: ImportPromptKind;
  /** 'tile' in a grid pane, 'row' in a list pane. */
  variant: 'row' | 'tile';
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('shell');
  return (
    <ListEntryCard
      variant={variant}
      icon={FileArrowDown}
      label={t(`importPrompt.${kind}`)}
      onClick={onOpen}
      onDismiss={onDismiss}
      dismissLabel={t('importPrompt.dismiss')}
    />
  );
}
