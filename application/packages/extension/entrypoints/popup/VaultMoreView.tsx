/**
 * Native "Vault items" creation picker opened from the popup's Add > More row.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CUSTOM_PRESET_GROUPS,
  customPresetById,
  presetsInGroup,
  type CustomPresetGroup,
  type CustomPresetId,
} from '@web/customPresets';
import { customPresetGlyph } from '@web/customPresetIcons';
import { IdentificationCard, PlusSquare, Terminal } from '@web/icons';
import { SectionEyebrow } from '@web/settingsUI';
import { SheetHeader } from './Sheet';

export interface VaultMoreState {
  scrollTop: number;
  focusKey: string | null;
}

const GROUP_LABEL_KEYS: ReadonlyMap<CustomPresetGroup, string> = new Map([
  ['technology', 'common:customForm.groups.technology'],
  ['finance', 'common:customForm.groups.finance'],
  ['personal', 'common:customForm.groups.personal'],
]);

const CHOICE_CHIP =
  'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border border-divider/70 bg-surface-2 px-2.5 py-1.5 text-start text-compact font-medium text-pn transition-colors hover:border-accent/60 hover:bg-track/60 focus-visible:outline-2 focus-visible:outline-accent cursor-pointer';

function ChoiceChip({
  moreKey,
  icon,
  label,
  onClick,
}: {
  moreKey: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" data-more-key={moreKey} onClick={onClick} className={CHOICE_CHIP}>
      <span className="shrink-0 text-accent" aria-hidden="true">{icon}</span>
      <span className="min-w-0 leading-tight break-words">{label}</span>
    </button>
  );
}

export function VaultMoreView({
  state,
  onStateChange,
  onPickIdentity,
  onPickSsh,
  onPickCustom,
  onBack,
}: {
  state: VaultMoreState;
  onStateChange: (next: VaultMoreState) => void;
  onPickIdentity: () => void;
  onPickSsh: () => void;
  onPickCustom: (preset?: CustomPresetId) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('extension');
  const bodyRef = useRef<HTMLDivElement>(null);
  const didRestore = useRef(false);

  useEffect(() => {
    if (didRestore.current) return;
    didRestore.current = true;
    if (bodyRef.current && state.scrollTop > 0) {
      bodyRef.current.scrollTop = state.scrollTop;
    }
    if (state.focusKey) {
      const target = bodyRef.current?.querySelector<HTMLButtonElement>(`[data-more-key="${CSS.escape(state.focusKey)}"]`);
      target?.focus({ preventScroll: true });
    }
  }, [state.focusKey, state.scrollTop]);

  const licenseDef = customPresetById('software-license')!;
  const LicenseGlyph = customPresetGlyph('software-license');
  const grouped = CUSTOM_PRESET_GROUPS.map((group) => ({
    group,
    label: t(GROUP_LABEL_KEYS.get(group)!),
    items: presetsInGroup(group),
  }));

  const rememberAndRun = (key: string, action: () => void) => {
    onStateChange({
      scrollTop: bodyRef.current?.scrollTop ?? 0,
      focusKey: key,
    });
    action();
  };

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <SheetHeader title={t('notes:newMenu.vaultItemsTitle')} onBack={onBack} />
      <div ref={bodyRef} className="flex-1 overflow-y-auto px-3 py-2.5 divide-y divide-divider/60">
        <div className="pb-2.5 flex flex-wrap gap-1.5">
          <ChoiceChip
            moreKey="identity"
            icon={<IdentificationCard size={15} />}
            label={t('shell:vaultItem.badgeIdentity')}
            onClick={() => rememberAndRun('identity', onPickIdentity)}
          />
          <ChoiceChip
            moreKey="ssh"
            icon={<Terminal size={15} />}
            label={t('shell:vaultItem.badgeSshKey')}
            onClick={() => rememberAndRun('ssh', onPickSsh)}
          />
        </div>

        <section className="py-2 first:pt-0 last:pb-0 space-y-1.5">
          <SectionEyebrow>{t('common:customForm.groups.startHere')}</SectionEyebrow>
          <div className="flex flex-wrap gap-1.5">
            <ChoiceChip
              moreKey="blank"
              icon={<PlusSquare size={15} />}
              label={t('common:customForm.blankItem')}
              onClick={() => rememberAndRun('blank', () => onPickCustom(undefined))}
            />
            <ChoiceChip
              moreKey="software-license"
              icon={<LicenseGlyph size={15} />}
              label={t(licenseDef.nameKey)}
              onClick={() => rememberAndRun('software-license', () => onPickCustom('software-license'))}
            />
          </div>
        </section>

        {grouped.map((section) => (
          <section key={section.group} className="py-2 first:pt-0 last:pb-0 space-y-1.5">
            <SectionEyebrow>{section.label}</SectionEyebrow>
            <div className="flex flex-wrap gap-1.5">
              {section.items.map((preset) => {
                const Glyph = customPresetGlyph(preset.id);
                return (
                  <ChoiceChip
                    key={preset.id}
                    moreKey={preset.id}
                    icon={<Glyph size={15} />}
                    label={t(preset.nameKey)}
                    onClick={() => rememberAndRun(preset.id, () => onPickCustom(preset.id))}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
