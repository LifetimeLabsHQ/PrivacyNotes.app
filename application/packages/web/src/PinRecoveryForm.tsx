import { useRef, useState } from 'react';
import { pinChangeSession } from './authStorage';
import { useTranslation } from 'react-i18next';
import { clearPin, phraseMatches, restoreUnsavedClear } from './pinRecovery';
import type { SecretKind } from './secretKind';
import { Button, ButtonRow, PhraseInput } from './ui';
import { isValidPhraseShape } from './PhraseInput';
import { saveCredential, type UserSettings } from './userSettings';

/**
 * The recovery phrase offered where a forgotten PIN would be a dead end: the PIN
 * tab and the protected-note gate, both unlocked, so it checks the phrase in memory.
 * Layout-neutral (no icon or heading). Not on the lock screen: there the phrase is the sign-in.
 */
export function PinRecoveryForm({
  kind = 'pin',
  phrase,
  pubkey,
  userSettings,
  onSettingsChange,
  onCleared,
  onCancel,
}: {
  /** The secret this clears, for the words on screen. */
  kind?: SecretKind;
  /** The account's phrase, held by the signed-in app. */
  phrase: string;
  pubkey?: string;
  userSettings: UserSettings;
  /** `base` is the copy this surface was rendered with; the parent applies
   *  only the credential keys that differ between it and `next`. */
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  /** The PIN is gone. Callers move on to setting a new one. */
  onCleared: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('security');
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submitting = useRef(false);
  const [session] = useState(() => pinChangeSession(phrase, pubkey));

  async function submit() {
    if (submitting.current || !session.isCurrent()) return;
    submitting.current = true;
    try {
      await recover();
    } finally {
      submitting.current = false;
    }
  }

  async function recover() {
    if (!input.trim()) return;
    if (!phraseMatches(input, phrase)) {
      // One message for every failure. Naming the word that was wrong
      // would turn this box into a checker for a phrase somebody found.
      setError(t('pinRecovery.wrongPhrase'));
      return;
    }
    const { account, isCurrent } = session;
    const cleared = await clearPin(userSettings, phrase, isCurrent);
    if (!isCurrent()) return;
    if (!cleared) {
      setError(t('appLock.phraseNotSaved'));
      return;
    }
    // A save the store refused leaves the account's PIN in force, so this
    // device gets its hash and its wrap back.
    if (!saveCredential(cleared.settings, userSettings, onSettingsChange, userSettings)) {
      await restoreUnsavedClear(phrase, cleared);
      setError(t('pinTab.changeNotSaved'));
      return;
    }
    if (account && isCurrent()) {
      void Promise.all([import('./phoneFillCopy'), import('./useFillOutbox')])
        .then(async ([fill, outbox]) => {
          if (!isCurrent()) return;
          const st = await fill.getPhoneFillStatus(account);
          if (!isCurrent() || st?.account !== account) return;
          await fill.clearPhoneAutofill({
            mode: 'all',
            isCurrent,
            drainFirst: () => outbox.drainPhoneFillOutbox({ account, phrase, isCurrent }),
          });
        })
        .catch(() => {});
    }
    onCleared();
  }

  return (
    <div className="space-y-3 text-start">
      <p className="text-small text-pn-soft leading-relaxed">
        {kind === 'passcode' ? t('pinRecovery.introPasscode') : t('pinRecovery.intro')}
      </p>
      <PhraseInput
        value={input}
        onChange={(next) => {
          setInput(next);
          setError(null);
        }}
        placeholder={t('auth:importPhrase.placeholder')}
        autoFocus
      />
      <p className="text-small text-pn-soft leading-relaxed">
        {kind === 'passcode' ? t('pinRecovery.consequencePasscode') : t('pinRecovery.consequence')}
      </p>
      {error && (
        <p className="text-body text-danger">{error}</p>
      )}
      <ButtonRow>
        <Button action="cancel" onClick={onCancel} className="w-full justify-center" />
        <Button
          action="confirm"
          variant="primary"
          onClick={() => void submit()}
          disabled={!isValidPhraseShape(input)}
          className="w-full justify-center"
        >
          {kind === 'passcode' ? t('pinRecovery.clearPasscode') : t('pinRecovery.clearPin')}
        </Button>
      </ButtonRow>
    </div>
  );
}

/** The link into the form. Same wording everywhere a PIN is demanded. */
export function ForgotPinLink({ onClick, kind = 'pin' }: { onClick: () => void; kind?: SecretKind }) {
  const { t } = useTranslation('security');
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-body text-accent hover:underline py-1 transition"
    >
      {kind === 'passcode' ? t('pinRecovery.forgotPasscode') : t('pinRecovery.forgotPin')}
    </button>
  );
}
