import { useTranslation } from 'react-i18next';
import { ProTip } from '../HoverLabel';
import { IconUpgrade } from '../proMark';
import { PRIMARY_BTN_SKIN } from '../settingsUI';
import { keyText } from '../shortcutMatch';
import { TOUCH_ROW } from '../touchTarget';
import { useIsTouchDevice } from '../useIsMobile';
import { ACTIONS } from './actions';
import { ButtonRow } from './Button';
import { Callout } from './feedback';
import { Kbd } from './misc';

/**
 * @catalog VaultFormActions
 * use: LoginForm, CardForm, SshKeyForm, IdentityForm, WifiForm and PersonaForm actions: Save alone for a new item, Cancel then Save for an existing item, no actions when locked. Pass `savePro` when saving requires Pro (shows the rocket and Pro hover tip on Save). Errors stay above the row. Icons come from ACTIONS; the vault's existing spacing is retained.
 * never: a general modal footer or inline edit; moving validation, draft persistence or Escape handling out of the owning form to reuse this row.
 */
export function VaultFormActions({ locked, isNew, savePro = false, saveError, onSave, onCancel }: {
  locked: boolean;
  isNew: boolean;
  /** Marks the Save button with the Pro rocket and hover tip when saving requires Pro. */
  savePro?: boolean;
  saveError?: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('common');
  const isTouch = useIsTouchDevice();
  const SaveIcon = ACTIONS.save.icon;
  const CancelIcon = ACTIONS.cancel.icon;
  const saveKeys = !isTouch ? keyText('vaultSave') : '';
  const saveBtn = (
    <button type="button" onClick={onSave}
      className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 ${TOUCH_ROW} rounded-md text-body font-semibold ${PRIMARY_BTN_SKIN} transition`}>
      <SaveIcon aria-hidden="true" />
      <span>{t('actions.save')}</span>
      {savePro && <IconUpgrade size={12} />}
      {saveKeys && <Kbd>{saveKeys}</Kbd>}
    </button>
  );
  return <>
    {saveError && <Callout tone="danger">{saveError}</Callout>}
    {!locked && <ButtonRow className="-mt-2">
      {!isNew && <button type="button" onClick={onCancel}
        className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 ${TOUCH_ROW} rounded-md text-body font-medium border border-divider text-pn-muted hover:bg-pn/5 transition`}>
        <CancelIcon aria-hidden="true" />
        {t('actions.cancel')}
      </button>}
      {savePro ? <ProTip pro position="above" className="flex w-full">{saveBtn}</ProTip> : saveBtn}
    </ButtonRow>}
  </>;
}
