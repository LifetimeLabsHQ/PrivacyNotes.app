import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, LockKey } from '../icons';
import { Button, IconButton } from './Button';
import { PinInfoModal } from '../PinInfoModal';
import { ProGlyph } from '../proMark';
import { TOUCH_TARGET } from '../touchTarget';
import { Checkbox } from './Checkbox';

/**
 * @catalog PinProtectToggle
 * use: the "Require PIN to view" checkbox with its info button and `PinInfoModal` on item forms. VaultItem passes `onSetPin` to offer PIN setup on every vault form. An already-protected item can still be untoggled while read-only.
 * never: a copy-pasted PIN checkbox block on an item form; disabling the toggle solely because the item is read-only.
 */
export function PinProtectToggle({
  checked,
  pinConfigured,
  onSetPin,
  pro = false,
  onChange,
  bordered = true,
  className = '',
}: {
  checked: boolean;
  pinConfigured: boolean;
  onSetPin?: () => void;
  pro?: boolean;
  onChange: (checked: boolean) => void;
  bordered?: boolean;
  className?: string;
}) {
  const { t } = useTranslation('common');
  const [showInfo, setShowInfo] = useState(false);
  const id = useId();
  const disabled = !pinConfigured && !checked;
  if (onSetPin) {
    return (
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 min-h-16 ${checked ? 'border-accent/35 bg-accent/5' : 'border-divider bg-track/30'}`}>
        <div className="flex items-center min-w-0 gap-1 grow">
          <label htmlFor={disabled ? undefined : id} className={`inline-flex items-center gap-2 text-body font-medium text-pn ${disabled ? '' : 'cursor-pointer'}`}>
            <ProGlyph pro={pro}><LockKey aria-hidden="true" className="shrink-0 text-accent" /></ProGlyph>
            {t('cardForm.requirePin')}
          </label>
          <IconButton label={t('cardForm.whatDoesThisDo')} tone="accent" onClick={() => setShowInfo(true)}>
            <Info aria-hidden="true" />
          </IconButton>
        </div>
        {disabled ? (
          <Button action="next" className="ms-auto" onClick={onSetPin}>{t('cardForm.setUpPin')}</Button>
        ) : (
          <Checkbox id={id} checked={checked} onChange={(e) => onChange(e.target.checked)}
            className="ms-auto justify-center min-w-10 [&>span]:hidden" label={null} />
        )}
        {showInfo && <PinInfoModal onClose={() => setShowInfo(false)} />}
      </div>
    );
  }
  const rootClass = [bordered ? 'border-t border-divider pt-2' : '', className].filter(Boolean).join(' ');

  return (
    <div className={rootClass || undefined}>
      <div className="flex items-center gap-2">
        <Checkbox
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          label={<span className="text-pn-muted">{t('cardForm.requirePin')}</span>}
        />
        <button
          type="button"
          aria-label={t('cardForm.whatDoesThisDo')}
          onClick={() => setShowInfo(true)}
          className={`inline-flex items-center justify-center -m-1 p-1 ${TOUCH_TARGET} [@media(hover:none)]:-my-2.5 [@media(hover:none)]:-ms-2 text-accent/60 transition hover:text-accent`}
        >
          <Info aria-hidden="true" />
        </button>
      </div>
      {showInfo && <PinInfoModal onClose={() => setShowInfo(false)} />}
      {!pinConfigured && !checked && (
        <p className="text-meta text-pn-muted mt-1">{t('cardForm.setUpPinFirst')}</p>
      )}
    </div>
  );
}
