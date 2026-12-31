import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FOLDER_NAME_MAX_LENGTH } from './folders';
import { Check, X } from './icons';
import { isImeComposing } from './imeComposing';
import { useEscapeToClose } from './useEscapeToClose';
import { useRevealOnKeyboard } from './useKeyboardOpen';

/**
 * The inline "name this folder" field. VISIBLE save and cancel buttons: a
 * phone keyboard's return key is not an obvious "save". Both cancel the
 * pointer's default so the field never blurs first; without that the blur
 * commit fires ahead of the click and Cancel saves what it should discard.
 */
export function FolderNameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  scale,
  tabIndex,
}: {
  value: string;
  onChange: (next: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  /** 'rail' is the sidebar's tighter scale, 'dialog' the modal's. */
  scale: 'rail' | 'dialog';
  tabIndex?: number;
}) {
  const { t } = useTranslation('shell');
  const inputRef = useRef<HTMLInputElement>(null);
  // Register on the shared capture-phase Escape stack so pressing Escape
  // inside a popover or modal cancels only this inline field first.
  useEscapeToClose(onCancel, true);
  useRevealOnKeyboard(true, inputRef);
  const rail = scale === 'rail';
  const button =
    'shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md border border-divider bg-surface-1 transition';
  return (
    <>
      <input
        ref={inputRef}
        autoFocus
        dir="auto"
        tabIndex={tabIndex}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            onCommit();
          } else if (e.key === 'Escape') {
            // Escape belongs to the input while it is open - without the
            // stop it reaches useEscapeToClose and shuts the whole dialog.
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        onBlur={onCommit}
        onClick={(e) => e.stopPropagation()}
        maxLength={FOLDER_NAME_MAX_LENGTH + 5}
        placeholder={t('folders.namePlaceholder')}
        enterKeyHint="done"
        className={`min-w-0 flex-1 bg-transparent border-b border-accent/50 focus:border-accent outline-none text-pn placeholder:text-pn-muted ${
          rail ? 'text-row lg:text-compact font-medium' : 'text-body'
        }`}
      />
      <button
        type="button"
        tabIndex={tabIndex}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          onCommit();
        }}
        aria-label={t('folders.saveName')}
        className={`${button} text-accent hover:border-accent`}
      >
        <Check />
      </button>
      <button
        type="button"
        tabIndex={tabIndex}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          onCancel();
        }}
        aria-label={t('common:actions.cancel')}
        className={`${button} text-pn-muted hover:text-accent hover:border-accent`}
      >
        <X />
      </button>
    </>
  );
}
