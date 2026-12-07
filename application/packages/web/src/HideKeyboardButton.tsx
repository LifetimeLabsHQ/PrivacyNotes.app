import { useTranslation } from 'react-i18next';
import { CaretLineDown } from './icons';
import { dismissSoftKeyboard, needsInAppKeyboardDismiss } from './softKeyboard';
import { IconButton } from './ui/Button';
import { useKeyboardOpen } from './useKeyboardOpen';

type Props = {
  /** Optional externally-tracked keyboard state (avoids a duplicate visualViewport listener). */
  open?: boolean;
  /** Optional custom handler; defaults to `dismissSoftKeyboard`. */
  onHide?: () => void;
  className?: string;
};

function HideKeyboardButtonLive({ onHide, className }: { onHide?: () => void; className?: string }) {
  const keyboardUp = useKeyboardOpen();
  if (!keyboardUp) return null;
  return <HideKeyboardButtonView onHide={onHide} className={className} />;
}

function HideKeyboardButtonView({ onHide, className = '' }: { onHide?: () => void; className?: string }) {
  const { t } = useTranslation('editor');
  return (
    <IconButton
      data-hide-keyboard=""
      label={t('toolbar.hideKeyboard')}
      position="below-end"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onHide ?? dismissSoftKeyboard}
      className={`[@media(hover:hover)]:hidden [@media(hover:none)]:!min-w-9${className ? ` ${className}` : ''}`}
    >
      <CaretLineDown aria-hidden="true" />
    </IconButton>
  );
}

/**
 * Header hide-keyboard button shared across overlays (`QuickSwitcher`, `Modal`,
 * `SettingsWindow`). Renders ONLY when `needsInAppKeyboardDismiss()` is true
 * (native iOS app, where `keyboard_accessory.rs` strips the system Done bar)
 * and the soft keyboard is open - never duplicating iOS Safari's `^ v Done` bar
 * or Android's system keyboard-dismiss chevron.
 */
export function HideKeyboardButton({ open, onHide, className }: Props) {
  if (!needsInAppKeyboardDismiss()) return null;
  if (open !== undefined) {
    return open ? <HideKeyboardButtonView onHide={onHide} className={className} /> : null;
  }
  return <HideKeyboardButtonLive onHide={onHide} className={className} />;
}
