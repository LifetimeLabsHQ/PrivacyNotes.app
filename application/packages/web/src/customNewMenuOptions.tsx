/**
 * Shared builders for the searchable Vault > More and Custom item creation
 * subpages used by the global New menu (`useNewMenu.tsx`) and the dedicated
 * Vault New menu (`NotesList.tsx`).
 */
import type { TFunction } from 'i18next';
import {
  CreditCard,
  IdentificationCard,
  Key,
  PlusSquare,
  SquaresFour,
  Terminal,
  UserCircleDashed,
  WifiHigh,
} from './icons';
import type { NewMenuOption } from './NewButton';
import {
  BLANK_CUSTOM_ALIASES,
  CUSTOM_PRESET_GROUPS,
  customPresetById,
  presetPickerHaystack,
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
   *  false for dedicated Vault New > Custom item › (native items appear only when searching). */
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
      searchText: BLANK_CUSTOM_ALIASES.join(' '),
      onSelect: () => onSelectVault('custom'),
    },
    {
      key: 'custom-software-license',
      column: startColumn,
      label: t(software.nameKey),
      icon: <SoftwareIcon />,
      searchText: presetPickerHaystack(software, t),
      onSelect: () => onSelectVault('custom', 'software-license'),
    },
  ];

  const nativeVault: NewMenuOption[] = [];
  if (!includeNativeVault) {
    nativeVault.push(
      // Already in the parent dedicated Vault New menu: surface only on search.
      {
        key: 'vault-login-search',
        column: 0,
        sectionBefore: t('shell:tagsRail.vault'),
        label: t('notes:newMenu.login'),
        icon: <Key />,
        searchOnly: true,
        searchText: 'login password account website 2fa totp passkey',
        onSelect: () => onSelectVault('login'),
      },
      {
        key: 'vault-card-search',
        column: 0,
        label: t('shell:vaultItem.badgeCard'),
        icon: <CreditCard />,
        searchOnly: true,
        searchText: 'card credit debit payment cvv',
        onSelect: () => onSelectVault('card'),
      },
      {
        key: 'vault-identity-search',
        column: 0,
        label: t('shell:vaultItem.badgeIdentity'),
        icon: <IdentificationCard />,
        searchOnly: true,
        searchText: 'identity address profile',
        onSelect: () => onSelectVault('identity'),
      },
    );
  }
  const search = includeNativeVault ? {} : { searchOnly: true };
  nativeVault.push(
    {
      key: includeNativeVault ? 'ssh-key' : 'vault-ssh-search',
      column: 0,
      ...(includeNativeVault ? { sectionBefore: t('shell:tagsRail.vault') } : search),
      label: t('notes:vaultNew.sshKey', exemptOpts('notes:vaultNew.sshKey')),
      icon: <Terminal />,
      searchText: 'ssh key private public host terminal',
      onSelect: () => onSelectVault('ssh-key'),
    },
    {
      key: includeNativeVault ? 'wifi' : 'vault-wifi-search',
      column: 0,
      ...search,
      label: t('shell:vaultItem.badgeWifi'),
      icon: <WifiHigh />,
      searchText: 'wifi wi-fi wireless network ssid password',
      onSelect: () => onSelectVault('wifi'),
    },
  );
  if (PERSONAS_OFFERED) {
    nativeVault.push({
      key: includeNativeVault ? 'persona' : 'vault-persona-search',
      column: 0,
      ...search,
      label: t('shell:vaultItem.badgePersona'),
      icon: <UserCircleDashed />,
      pro: !isPro,
      searchText: 'persona alias identity fake profile',
      onSelect: () => onSelectVault('persona'),
    });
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
        searchText: presetPickerHaystack(p, t),
        onSelect: () => onSelectVault('custom', p.id),
      };
    });
  });

  return [...startHere, ...nativeVault, ...presets];
}

/** Dedicated Vault New menu row that opens the searchable Custom subpage. */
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
      searchable: true,
      options: buildVaultMoreOptions({ t, isPro, includeNativeVault: false, onSelectVault }),
    },
  };
}
