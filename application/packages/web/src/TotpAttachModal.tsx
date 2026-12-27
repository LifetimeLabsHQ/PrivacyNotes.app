import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generateTotpCode, totpSecondsRemaining, type ParsedTotpUri } from '@notes/shared';
import type { LocalNote } from './db';
import { Check, Lock, Plus, Shield, Sparkle } from './icons';
import { Badge, Button, Callout, ListSearchInput, Modal, ModalFooter, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SectionEyebrow, TotpRing } from './ui';
import { groupTotpCode } from './TotpRing';
import { textMatcher } from './textMatch';
import { rankLoginsForTotp, type TotpLoginCandidate } from './totpMatch';

const CREATE_NEW_CHOICE = '__new__';

/**
 * Attach a scanned or OS-delivered `otpauth://totp/` code to an existing
 * Vault login or create a new login holding it.
 *
 */
export function TotpAttachModal({
  scanned,
  notes,
  isNoteLocked,
  onUnlockGated,
  onAttachExisting,
  onCreateNew,
  onClose,
}: {
  scanned: ParsedTotpUri;
  notes: readonly LocalNote[];
  isNoteLocked: (note: LocalNote) => boolean;
  onUnlockGated?: (noteId: string) => void;
  onAttachExisting: (noteId: string, scanned: ParsedTotpUri) => Promise<boolean | void> | boolean | void;
  onCreateNew: (scanned: ParsedTotpUri) => Promise<void> | void;
  onClose: () => void;
}) {
  const { t } = useTranslation('notes');
  const { t: tShell } = useTranslation('shell');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const ranked = useMemo(
    () => rankLoginsForTotp(notes, scanned, isNoteLocked),
    [notes, scanned, isNoteLocked],
  );
  const totalLogins = ranked.suggested.length + ranked.others.length;

  const [choice, setChoice] = useState<string>(() => ranked.defaultTargetId ?? (totalLogins === 0 ? CREATE_NEW_CHOICE : ''));

  // Live 2FA preview code so the user can visually confirm the scanned key right away.
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setTick(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const preview = useMemo(() => {
    const now = tick * 1000;
    return {
      code: generateTotpCode(scanned.params, now),
      secondsLeft: totpSecondsRemaining(scanned.params.period, now),
    };
  }, [scanned.params, tick]);

  const matchQuery = useMemo(() => (query.trim() ? textMatcher(query) : null), [query]);
  const filterCandidate = (c: TotpLoginCandidate) => {
    if (!matchQuery) return true;
    return matchQuery(c.title) || matchQuery(c.username) || matchQuery(c.domain);
  };
  const visibleSuggested = useMemo(() => ranked.suggested.filter(filterCandidate), [ranked.suggested, matchQuery]);
  const visibleOthers = useMemo(() => ranked.others.filter(filterCandidate), [ranked.others, matchQuery]);

  const selectedCandidate = useMemo(
    () => [...ranked.suggested, ...ranked.others].find((c) => c.id === choice) ?? null,
    [ranked.suggested, ranked.others, choice],
  );

  const handleConfirm = async () => {
    if (!choice || saving) return;
    // Unlock gated logins before writing so the modal reveals identity and any replace warning first.
    if (choice !== CREATE_NEW_CHOICE && selectedCandidate?.gated) {
      onUnlockGated?.(choice);
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (choice === CREATE_NEW_CHOICE) {
        await onCreateNew(scanned);
        onClose();
      } else {
        const attached = await onAttachExisting(choice, scanned);
        if (attached !== false) onClose();
        else setSaving(false);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : tShell('vaultItem.saveFailed'));
      setSaving(false);
    }
  };

  const labelTitle = scanned.issuer || scanned.account || t('totpAttach.defaultTitle');
  const labelSubtitle = scanned.issuer && scanned.account ? scanned.account : '';
  const replacing = Boolean(selectedCandidate?.hasTotp);

  const renderRow = (c: TotpLoginCandidate) => {
    const selected = choice === c.id;
    const displayName = c.gated
      ? tShell('files.pinProtected')
      : c.title || tShell('vaultItem.untitledLogin');
    const meta = c.gated
      ? t('totpAttach.pinLockedHint')
      : [c.username, c.domain].filter(Boolean).join(' · ');

    return (
      <button
        key={c.id}
        type="button"
        onClick={() => {
          setChoice(c.id);
          if (c.gated) onUnlockGated?.(c.id);
        }}
        aria-pressed={selected}
        className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-start transition ${
          selected ? SETTINGS_CARD_ON : SETTINGS_CARD_REST
        }`}
      >
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
            selected ? 'border-accent bg-accent-fill text-white' : 'border-divider bg-track'
          }`}
          aria-hidden="true"
        >
          {selected && <Check size={12} weight="bold" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            {c.gated && <Lock size={13} className="shrink-0 text-pn-muted" aria-hidden="true" />}
            <span className="truncate text-row font-medium text-pn">{displayName}</span>
            {!c.gated && c.hasTotp && (
              <Badge tone="warning">{t('totpAttach.hasTotpBadge')}</Badge>
            )}
          </div>
          {meta && <p className="truncate text-meta text-pn-muted">{meta}</p>}
        </div>
      </button>
    );
  };

  return (
    <Modal
      onClose={onClose}
      escape={!saving}
      closeOnBackdrop={!saving}
      title={t('totpAttach.title')}
      icon={<Shield size={18} />}
      header="bar"
      className="max-w-md flex flex-col max-h-[85vh]"
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
        {/* Live scanned key preview */}
        <div className="flex items-center justify-between gap-3 rounded-md border border-divider bg-track px-3.5 py-3">
          <div className="min-w-0">
            <p className="truncate text-body font-semibold text-pn">{labelTitle}</p>
            {labelSubtitle && <p className="truncate text-small text-pn-muted">{labelSubtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-heading font-semibold tracking-wider text-pn tabular-nums" dir="ltr">
              {groupTotpCode(preview.code)}
            </span>
            <TotpRing
              secondsLeft={preview.secondsLeft}
              period={scanned.params.period}
              danger={preview.secondsLeft <= 5}
            />
          </div>
        </div>

        {/* Search filter when the vault has more than a handful of logins */}
        {totalLogins > 4 && (
          <ListSearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('totpAttach.searchPlaceholder')}
            ariaLabel={t('totpAttach.searchPlaceholder')}
          />
        )}

        {/* Suggested matches */}
        {visibleSuggested.length > 0 && (
          <div className="space-y-1.5">
            <SectionEyebrow icon={Sparkle}>{t('totpAttach.suggestedHeading')}</SectionEyebrow>
            <div className="space-y-1.5">{visibleSuggested.map(renderRow)}</div>
          </div>
        )}

        {/* Other logins */}
        {visibleOthers.length > 0 && (
          <div className="space-y-1.5">
            <SectionEyebrow icon={Lock}>
              {visibleSuggested.length > 0 ? t('totpAttach.otherLoginsHeading') : t('totpAttach.allLoginsHeading')}
            </SectionEyebrow>
            <div className="space-y-1.5">{visibleOthers.map(renderRow)}</div>
          </div>
        )}

        {matchQuery && visibleSuggested.length === 0 && visibleOthers.length === 0 && (
          <p className="py-2 text-center text-small text-pn-muted">{t('totpAttach.noMatchingLogins')}</p>
        )}

        {/* Create new login option */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setChoice(CREATE_NEW_CHOICE)}
            aria-pressed={choice === CREATE_NEW_CHOICE}
            className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-start transition ${
              choice === CREATE_NEW_CHOICE ? SETTINGS_CARD_ON : SETTINGS_CARD_REST
            }`}
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                choice === CREATE_NEW_CHOICE ? 'border-accent bg-accent-fill text-white' : 'border-divider bg-track text-pn-muted'
              }`}
              aria-hidden="true"
            >
              <Plus size={12} weight="bold" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-row font-medium text-pn">{t('totpAttach.createNewLogin')}</p>
              <p className="truncate text-meta text-pn-muted">
                {t('totpAttach.createNewHint', { title: labelTitle })}
              </p>
            </div>
          </button>
        </div>

        {replacing && (
          <Callout tone="warning">{t('totpAttach.replaceNotice')}</Callout>
        )}

        {error && <Callout tone="danger">{error}</Callout>}
      </div>

      <ModalFooter bar>
        <Button action="cancel" onClick={onClose} disabled={saving} />
        <Button
          action="save"
          variant={replacing ? 'danger' : 'primary'}
          disabled={!choice || saving}
          onClick={() => void handleConfirm()}
        >
          {replacing ? t('auth:loginForm.replaceTotpAction') : t('totpAttach.saveAction')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
