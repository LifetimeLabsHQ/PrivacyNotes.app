import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomFieldEditor, CustomFieldList } from './CustomFieldEditor';
import { ListSearchInput } from './ListSearchInput';
import { customFieldGlyph, customPresetGlyph } from './customPresetIcons';
import {
  BLANK_CUSTOM_ALIASES, CUSTOM_PRESET_GROUPS, customPresetById, presetPickerHaystack,
  presetsInGroup, splitPresetFields, type CustomPresetId,
} from './customPresets';
import { CaretDown, Check, PlusSquare } from './icons';
import { newLoginField, type LoginField } from './loginExtras';
import { SectionEyebrow } from './settingsUI';
import { TOUCH_ROW } from './touchTarget';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';
import { Popover } from './ui/misc';
import { RowChip } from './ui/RowChip';

export function PresetPickerButton({ preset, locked, onSelect, inTagRow = false }: {
  inTagRow?: boolean;
  preset?: string;
  locked: boolean;
  onSelect: (next: CustomPresetId | undefined) => void;
}) {
  const { t } = useTranslation(['common', 'shell', 'auth', 'security', 'notes']);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) searchRef.current?.focus();
    else setQuery('');
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  const current = customPresetById(preset);
  const Glyph = customPresetGlyph(preset);
  const label = t(current?.nameKey ?? (preset ? 'shell:vaultItem.badgeCustom' : 'common:customForm.blankItem'));
  const terms = query.trim().toLowerCase().split(/\s+/);
  const groups = open ? [
    { group: 'startHere', items: [null, customPresetById('software-license')!] },
    ...CUSTOM_PRESET_GROUPS.map((group) => ({ group, items: presetsInGroup(group) })),
  ].map(({ group, items }) => ({
    group,
    items: items.filter((item) => {
      const text = item ? presetPickerHaystack(item, t)
        : [t('common:customForm.blankItem'), ...BLANK_CUSTOM_ALIASES].join(' ').toLowerCase();
      return terms.every((term) => text.includes(term));
    }),
  })).filter(({ items }) => items.length) : [];

  return (
    <>
      {inTagRow ? (
        <RowChip
          ref={triggerRef}
          icon={<Glyph aria-hidden="true" className="shrink-0" />}
          empty={!preset}
          expanded={open}
          onClick={locked ? undefined : () => setOpen(!open)}
          trailing={!locked && <CaretDown size={9} aria-hidden="true" className="shrink-0 opacity-70" />}
        >
          {label}
        </RowChip>
      ) : (
        <Button
          ref={triggerRef}
          icon={<Glyph aria-hidden="true" />}
          disabled={locked}
          aria-expanded={open}
          aria-haspopup="dialog"
          title={t('common:customForm.choosePreset')}
          onClick={() => setOpen(!open)}
          className="max-w-full !px-2.5 !py-1 !bg-accent/10 hover:!bg-accent/15 !text-accent-strong !border-transparent"
        >
          <span className="truncate">{label}</span>
          <CaretDown aria-hidden="true" className="shrink-0" />
        </Button>
      )}
      <Popover open={open && !locked} anchorRef={triggerRef} onClose={close}
        label={t('common:customForm.choosePreset')} className="z-[70] w-72 max-w-[calc(100vw-2rem)] p-2">
        <ListSearchInput compact inputRef={searchRef} value={query} onChange={setQuery}
          placeholder={t('common:customForm.searchItems')} ariaLabel={t('common:customForm.searchItems')} />
        <div className="mt-1.5 max-h-[min(18rem,55dvh)] overflow-y-auto space-y-1">
          {!groups.length && (
            <p className="p-3 text-center text-small text-pn-muted">{t('common:customForm.noMatchingItems')}</p>
          )}
          {groups.map(({ group, items }) => (
            <div key={group}>
              <SectionEyebrow className="px-2 pt-1.5 pb-0.5">{t(`common:customForm.groups.${group}`)}</SectionEyebrow>
              {items.map((item) => {
                const Icon = item ? customPresetGlyph(item.id) : PlusSquare;
                const active = (preset || undefined) === item?.id;
                return (
                  <button
                    type="button"
                    key={item?.id ?? 'blank'}
                    aria-pressed={active}
                    onClick={() => { onSelect(item?.id); close(); }}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 ${TOUCH_ROW} rounded-md text-small text-start hover:bg-pn/5 cursor-pointer ${active ? 'bg-accent/10 text-accent-strong font-medium' : 'text-pn'}`}
                  >
                    <Icon size={15} className="shrink-0 text-accent" aria-hidden="true" />
                    <span className="flex-1">{t(item?.nameKey ?? 'common:customForm.blankItem')}</span>
                    {active && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

// Use the available pane width, including in a narrow desktop split or popup.
const FIELD_GRID = 'grid grid-cols-1 @[32rem]:grid-cols-2 gap-3';

export function CustomItemFields({
  preset, fields, onChange, keyMax, children, revealSignals, onGenerate, ...controls
}: ComponentProps<typeof CustomFieldList> & {
  preset?: string;
  valueMax: number;
  keyMax: number;
  children?: ReactNode;
}) {
  const { t } = useTranslation(['common', 'shell', 'auth', 'security']);
  const { primary, details, extra } = splitPresetFields(preset, fields);
  const [blank, setBlank] = useState<LoginField | null>(() => newLoginField('hidden'));
  const blankPrompt = !preset && !fields.length ? blank : null;
  const custom = blankPrompt ? [blankPrompt] : extra;
  const stackPrimary = primary.some(({ def }) => def.multiline);
  const stackDetails = details.length === 1 || details.some(({ def }) => def.multiline);

  function renderSlot({ def, field }: typeof primary[number]) {
    const Icon = customFieldGlyph(def.slot, def.type);
    const label = field?.label ?? t(def.labelKey);
    const create = () => newLoginField(def.type, label, '', def.slot);
    return (
      <CustomFieldEditor
        {...controls}
        key={def.slot}
        fixedIcon={<Icon />}
        field={field ?? { id: '', label, type: def.type, value: '', slot: def.slot }}
        multiline={def.multiline}
        valueMax={def.multiline ? keyMax : controls.valueMax}
        revealSignal={field && revealSignals?.[field.id]}
        onGenerate={onGenerate && def.slot === 'password' ? () => onGenerate(field ?? create()) : undefined}
        onChange={(patch) => onChange(field
          ? fields.map((f) => f === field ? { ...field, ...patch } : f)
          : [...fields, { ...create(), ...patch }])}
      />
    );
  }

  function changeExtra(next: LoginField[]) {
    if (blankPrompt) {
      setBlank(null);
      onChange(next);
      return;
    }
    // Reordering custom rows must leave fixed rows in their original storage positions.
    const customRows = new Set(extra);
    if (next.length < extra.length) {
      const kept = new Set(next.map((field) => field.id));
      onChange(fields.filter((field) => !customRows.has(field) || kept.has(field.id)));
      return;
    }
    let index = 0;
    onChange(fields.map((field) => customRows.has(field) ? next[index++]! : field));
  }

  return (
    <>
      {primary.length > 0 && (
        <div className="@container" key={preset}>
          <div className={FIELD_GRID}>
            {primary.map((row, i) => (
              <div key={row.def.slot} className={stackPrimary || (i === 0 && primary.length % 2 === 1) ? 'col-span-full' : 'min-w-0'}>
                {renderSlot(row)}
              </div>
            ))}
          </div>
        </div>
      )}
      {children}
      {details.length > 0 && (
        <Disclosure
          key={'details-' + preset}
          className="@container border-t border-divider pt-3"
          label={
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-start">
              {t(preset === 'software-license' ? 'common:customForm.purchaseDetails' : 'shell:noteOptionsMenu.details')}
              <span className="text-small text-pn-muted [button[aria-expanded=true]_&]:hidden">
                {details.map(({ def }) => t(def.summaryKey ?? def.labelKey)).join(' · ')}
              </span>
            </span>
          }
          defaultOpen={details.some(({ field }) => !!field?.value)}
          panelClassName={stackDetails ? 'mt-3 space-y-3' : `mt-3 ${FIELD_GRID}`}
        >
          {details.map(renderSlot)}
        </Disclosure>
      )}
      {custom.length > 0 && (
        <div className="border-t border-divider pt-3 space-y-2">
          <SectionEyebrow>{t('auth:loginForm.customFieldsLabel')}</SectionEyebrow>
          <CustomFieldList
            key={preset}
            {...controls}
            compact={!blankPrompt}
            fields={custom}
            onChange={changeExtra}
            onGenerate={onGenerate}
            revealSignals={revealSignals}
            valueMaxFor={(f) => f.value.includes('\n') ? keyMax : controls.valueMax}
          />
        </div>
      )}
      {extra.some((f) => f.type === 'text' || f.type === 'date') && (
        <p className="text-meta text-pn-muted">{t('auth:loginForm.textFieldSearchable')}</p>
      )}
    </>
  );
}
