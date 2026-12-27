import type { MouseEventHandler, ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { Calendar, NotePencil, Paperclip, Tag } from './icons';
import { DashedAddButton } from './ui/DashedAddButton';

export interface VaultAddChip {
  key: string;
  label: string;
  icon?: ReactNode;
  onAdd: MouseEventHandler<HTMLButtonElement>;
}

export function vaultSectionChips(t: TFunction, add: {
  field?: () => void;
  expiry?: () => void;
  notes?: () => void;
  files?: () => void;
}): VaultAddChip[] {
  const chips: VaultAddChip[] = [];
  if (add.field) chips.push({ key: 'field', label: t('shell:repeat.custom'), icon: <Tag />, onAdd: add.field });
  if (add.expiry) chips.push({ key: 'expiry', label: t('shell:vaultItem.fieldExpires'), icon: <Calendar />, onAdd: add.expiry });
  if (add.notes) chips.push({ key: 'notes', label: t('notes:newMenu.note'), icon: <NotePencil />, onAdd: add.notes });
  if (add.files) chips.push({ key: 'files', label: t('shell:fileTypes.file'), icon: <Paperclip />, onAdd: add.files });
  return chips;
}

/**
 * Progressive disclosure `+ Add` bar for Vault edit forms: keeps empty optional
 * sections collapsed until needed while keeping every section one tap away.
 * Built on `DashedAddButton` (`TOUCH_ROW` >= 44px touch targets).
 */
export function VaultAddBar({
  chips,
  disabled = false,
}: {
  chips: readonly VaultAddChip[];
  disabled?: boolean;
}) {
  if (disabled || chips.length === 0) return null;
  const fill = chips.length > 1 ? ' flex-auto' : '';
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {chips.map((chip) => (
        <DashedAddButton
          key={chip.key}
          onClick={chip.onAdd}
          icon={chip.icon}
          className={`!px-2.5 !py-1.5${fill}`}
        >
          {chip.label}
        </DashedAddButton>
      ))}
    </div>
  );
}
