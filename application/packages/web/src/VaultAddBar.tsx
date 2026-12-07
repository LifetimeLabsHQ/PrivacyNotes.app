import type { ReactNode } from 'react';
import { DashedAddButton } from './ui';

export interface VaultAddChip {
  key: string;
  label: string;
  icon?: ReactNode;
  onAdd: () => void;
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
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {chips.map((chip) => (
        <DashedAddButton
          key={chip.key}
          onClick={chip.onAdd}
          icon={chip.icon}
          className="px-2.5 py-1.5"
        >
          {chip.label}
        </DashedAddButton>
      ))}
    </div>
  );
}
