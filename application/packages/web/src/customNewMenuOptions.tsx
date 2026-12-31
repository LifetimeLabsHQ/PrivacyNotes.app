/**
 * Shared builders for the Vault > More and Custom item creation subpages used
 * by the global New menu (`useNewMenu.tsx`) and the dedicated Vault New menu
 * (`NotesList.tsx`).
 */
import type { TFunction } from 'i18next';
import {
  PlusSquare,
  SquaresFour,
  Terminal,
  UserCircleDashed,
  WifiHigh,
} from './icons';
import type { NewMenuOption } from './NewButton';
import {
  CUSTOM_PRESET_GROUPS,
  customPresetById,
  presetsInGroup,
  type CustomPresetId,
} from './customPresets';
import { customPresetGlyph } from './customPresetIcons';
import { exemptOpts } from './i18nExempt';
import { PERSONAS_OFFERED } from './personaLaunch';
import type { VaultItemType } from './vaultExpiry';

export function buildVaultMoreOptions(args: {
  t: TFunction;
  isPro: boolean;
  onSelectVault: (type: VaultItemType, preset?: CustomPresetId) => void;
  /** True for the global New > Vault > More subpage (shows SSH/Wi-Fi/Persona directly);
   *  false for dedicated Vault New > Custom item › (native items stay in the parent menu). */
  includeNativeVault: boolean;
}): NewMenuOption[] {
  const { t, isPro, onSelectVault, includeNativeVault } = args;
  const software = customPresetById('software-license')!;
  const SoftwareIcon = customPresetGlyph(software.id);

  // Dedicated Custom subpage puts Start here across the top so Technology +
  // Finance (5 rows) and Personal (6 rows) balance cleanly in two columns.
  const startColumn = includeNativeVault ? 0 : ('top' as const);
  const startHere: NewMenuOption[] = [
    {
      key: 'custom-blank',
      column: startColumn,
      sectionBefore: t('common:customForm.groups.startHere'),
      label: t('common:customForm.blankItem'),
      icon: <PlusSquare />,
      onSelect: () => onSelectVault('custom'),
    },
    {
      key: 'custom-software-license',
      column: startColumn,
      label: t(software.nameKey),
      icon: <SoftwareIcon />,
      onSelect: () => onSelectVault('custom', 'software-license'),
    },
  ];

  const nativeVault: NewMenuOption[] = [];
  if (includeNativeVault) {
    nativeVault.push(
      {
        key: 'ssh-key',
        column: 0,
        sectionBefore: t('shell:tagsRail.vault'),
        label: t('notes:vaultNew.sshKey', exemptOpts('notes:vaultNew.sshKey')),
        icon: <Terminal />,
        onSelect: () => onSelectVault('ssh-key'),
      },
      {
        key: 'wifi',
        column: 0,
        label: t('shell:vaultItem.badgeWifi'),
        icon: <WifiHigh />,
        onSelect: () => onSelectVault('wifi'),
      },
    );
    if (PERSONAS_OFFERED) {
      nativeVault.push({
        key: 'persona',
        column: 0,
        label: t('shell:vaultItem.badgePersona'),
        icon: <UserCircleDashed />,
        pro: !isPro,
        onSelect: () => onSelectVault('persona'),
      });
    }
  }

  const presets = CUSTOM_PRESET_GROUPS.flatMap((group) => {
    const column = group === 'personal' || (group === 'finance' && includeNativeVault) ? 1 : 0;
    return presetsInGroup(group).map((p, i): NewMenuOption => {
      const Icon = customPresetGlyph(p.id);
      return {
        key: `custom-${p.id}`,
        column,
        ...(i === 0 ? { sectionBefore: t(`common:customForm.groups.${group}`) } : {}),
        label: t(p.nameKey),
        icon: <Icon />,
        onSelect: () => onSelectVault('custom', p.id),
      };
    });
  });

  return [...startHere, ...nativeVault, ...presets];
}

/** Dedicated Vault New menu row that opens the Custom item subpage. */
export function buildVaultCustomMenuOption(args: {
  t: TFunction;
  isPro: boolean;
  onSelectVault: (type: VaultItemType, preset?: CustomPresetId) => void;
}): NewMenuOption {
  const { t, isPro, onSelectVault } = args;
  const label = t('notes:vaultNew.custom');
  return {
    key: 'custom-item',
    column: 0,
    label,
    icon: <SquaresFour />,
    onSelect: () => {},
    subpage: {
      title: label,
      options: buildVaultMoreOptions({ t, isPro, includeNativeVault: false, onSelectVault }),
    },
  };
}
