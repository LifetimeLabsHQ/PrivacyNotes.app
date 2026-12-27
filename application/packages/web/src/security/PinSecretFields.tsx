import { Check, Circle } from '../icons';
import { CompareTiles, type CompareTile } from '../ui';
import { useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { PinInput, type PinInputHandle } from '../PinInput';
import { PasscodeInput } from '../PasscodeInput';
import {
  normalizeSecret,
  PASSCODE_MAX_CHARS,
  PASSCODE_MIN_CHARS,
  passcodeRules,
  type SecretKind,
} from '../secretKind';
import { SectionEyebrow } from '../settingsUI';

/** The new and the confirm field side by side once the tab is wide enough for
 *  both rows of PIN boxes, stacked below that. */
const NEW_SECRET_FIELDS = 'grid grid-cols-1 @md:grid-cols-2 items-start gap-x-6 gap-y-3';
/** Two 4-digit PIN groups side by side with a centered vertical divider so
 *  full-width boxes never read as one 8-digit PIN. */
const PIN_PAIR_FIELDS = 'grid grid-cols-1 @md:grid-cols-[1fr_auto_1fr] items-start gap-x-4 gap-y-3';

export function PinPairFields({
  firstRef,
  confirmRef,
  firstLabel,
  confirmLabel,
  firstAriaLabel,
  confirmAriaLabel,
  value,
  confirm,
  busy,
  autoFocus = false,
  onChange,
  onConfirmChange,
  onComplete,
}: {
  firstRef?: RefObject<PinInputHandle | null>;
  confirmRef: RefObject<PinInputHandle | null>;
  firstLabel: string;
  confirmLabel: string;
  firstAriaLabel?: string;
  confirmAriaLabel?: string;
  value: string;
  confirm: string;
  busy: boolean;
  autoFocus?: boolean;
  onChange: (v: string) => void;
  onConfirmChange: (v: string) => void;
  onComplete: (confirmVal: string) => void;
}) {
  return (
    <div className={PIN_PAIR_FIELDS}>
      <div className="space-y-1.5">
        <SectionEyebrow className="text-center">{firstLabel}</SectionEyebrow>
        <PinInput
          ref={firstRef}
          value={value}
          onChange={onChange}
          onComplete={() => confirmRef.current?.focus()}
          ariaLabel={firstAriaLabel ?? firstLabel}
          autoFocus={autoFocus}
          compact
          fill
          disabled={busy}
        />
      </div>
      <div className="hidden @md:flex items-center justify-center self-end h-12 px-1" aria-hidden="true">
        <span className="h-8 w-px bg-divider" />
      </div>
      <div className="space-y-1.5">
        <SectionEyebrow className="text-center">{confirmLabel}</SectionEyebrow>
        <PinInput
          ref={confirmRef}
          value={confirm}
          onChange={onConfirmChange}
          onComplete={onComplete}
          ariaLabel={confirmAriaLabel ?? confirmLabel}
          compact
          fill
          disabled={busy}
        />
      </div>
    </div>
  );
}

/**
 * The new passcode, its confirmation and the live rule checks. The set button
 * below stays disabled until both rules pass and the two fields match; the
 * field never submits itself at a length.
 */
export function NewPasscodeFields({
  value,
  confirm,
  busy,
  onChange,
  onConfirmChange,
  onSubmit,
  autoFocus,
  firstLabel,
  confirmLabel,
}: {
  value: string;
  confirm: string;
  busy: boolean;
  onChange: (v: string) => void;
  onConfirmChange: (v: string) => void;
  onSubmit: () => void;
  autoFocus: boolean;
  firstLabel?: string;
  confirmLabel?: string;
}) {
  const { t } = useTranslation('security');
  const confirmRef = useRef<PinInputHandle>(null);
  const firstText = firstLabel ?? t('pinTab.newPasscode');
  const confirmText = confirmLabel ?? t('pinTab.confirmPasscode');
  const rules = passcodeRules(value);
  const mismatch = confirm.length > 0 && normalizeSecret(confirm) !== normalizeSecret(value);
  const checks = [
    { ok: rules.longEnough, label: t('pinTab.ruleLength', { min: PASSCODE_MIN_CHARS }) },
    { ok: rules.notOnlyDigits, label: t('pinTab.ruleNotDigits') },
  ];
  return (
    <div className={NEW_SECRET_FIELDS}>
      <div className="space-y-1.5">
        <SectionEyebrow className="text-center">{firstText}</SectionEyebrow>
        <PasscodeInput
          value={value}
          onChange={onChange}
          onSubmit={() => confirmRef.current?.focus()}
          ariaLabel={firstText}
          autoFocus={autoFocus}
          compact
          disabled={busy}
        />
        <ul className="space-y-0.5 pt-1">
          {checks.map((c) => (
            <li key={c.label} className={`flex items-center gap-1.5 text-small ${c.ok ? 'text-success' : 'text-pn-soft'}`}>
              {c.ok ? <Check weight="bold" aria-hidden="true" /> : <Circle className="text-pn-muted" aria-hidden="true" />}
              {c.label}
            </li>
          ))}
          {!rules.notTooLong && (
            <li className="text-small text-danger">{t('pinTab.ruleMax', { max: PASSCODE_MAX_CHARS })}</li>
          )}
        </ul>
      </div>
      <div className="space-y-1.5">
        <SectionEyebrow className="text-center">{confirmText}</SectionEyebrow>
        <PasscodeInput
          ref={confirmRef}
          value={confirm}
          onChange={onConfirmChange}
          onSubmit={onSubmit}
          ariaLabel={confirmText}
          compact
          disabled={busy}
        />
        {mismatch && <p className="text-small text-pn-soft">{t('pinTab.passcodesDoNotMatch')}</p>}
      </div>
    </div>
  );
}

/**
 * Two tiles comparing the kinds of secret row by row. The real difference is
 * what someone past the screen lock can do with the stored hash: try all
 * 10,000 PINs, or face a passcode. With the app lock off, that row reads the same.
 * Spec: docs/public/THREAT_MODEL.md (PIN protection)
 */
export function SecretKindTiles({
  value,
  defaultKind,
  appLock,
  onChange,
  disabled,
}: {
  value: SecretKind;
  defaultKind: SecretKind;
  appLock: boolean;
  onChange: (kind: SecretKind) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('security');
  const stolenNoLock = { label: t('pinTab.rowStolen'), mark: 'meh', text: t('pinTab.stolenNoLock') } as const;
  const tiles: CompareTile<SecretKind>[] = [
    {
      value: 'pin',
      title: t('pinTab.kindPin'),
      ...(defaultKind === 'pin' ? { badge: { label: t('pinTab.badgeDefault'), tone: 'info' as const } } : {}),
      rows: [
        { label: t('pinTab.rowTyping'), mark: 'yes', text: t('pinTab.typingPin') },
        { label: t('pinTab.rowNearby'), mark: 'yes', text: t('pinTab.nearby') },
        appLock ? { label: t('pinTab.rowStolen'), mark: 'no', text: t('pinTab.stolenPin') } : stolenNoLock,
        { label: t('pinTab.rowForgot'), mark: 'yes', text: t('pinTab.forgot') },
      ],
    },
    {
      value: 'passcode',
      title: t('pinTab.kindPasscode'),
      badge: { label: t('pinTab.badgeStronger'), tone: 'success' },
      rows: [
        { label: t('pinTab.rowTyping'), mark: 'meh', text: t('pinTab.typingPasscode', { min: PASSCODE_MIN_CHARS }) },
        { label: t('pinTab.rowNearby'), mark: 'yes', text: t('pinTab.nearby') },
        appLock ? { label: t('pinTab.rowStolen'), mark: 'yes', text: t('pinTab.stolenPasscode') } : stolenNoLock,
        { label: t('pinTab.rowForgot'), mark: 'yes', text: t('pinTab.forgot') },
      ],
    },
  ];
  return <CompareTiles label={t('pinTab.kindGroup')} value={value} tiles={tiles} onChange={onChange} disabled={disabled} />;
}
