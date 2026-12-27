import { PillShell } from './PillShell';
import { TRACKER_ICONS } from './icons';
import { NumberStepper, PanelQuestion, Segmented } from './panelUI';

export type NumberPillProps = {
  value?: number;
  expanded: boolean;
  onToggle: () => void;
  /** `undefined` removes the value. */
  onChange: (v: number | undefined) => void;
  readOnly?: boolean;
};

/**
 * Generic number pill: a stepper with quick picks and a unit. With
 * `unitOptions` the unit becomes a segmented picker. The pill does no
 * converting: it hands the new unit to the caller and shows the `value`
 * that comes back, so the caller that knows the number owns the conversion.
 */
export function NumberInputPill({
  id,
  label,
  prompt,
  filledText,
  value,
  expanded,
  onToggle,
  onChange,
  readOnly,
  unit,
  placeholder,
  min,
  max,
  step,
  quick,
  start,
  unitOptions,
  activeUnit,
  onUnitChange,
}: NumberPillProps & {
  id: string;
  label: string;
  /** The question over the stepper; the label when absent. */
  prompt?: string;
  /** The logged pill's text; the value and the unit when absent. */
  filledText?: string;
  unit: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  quick?: readonly number[];
  start?: number;
  unitOptions?: readonly { key: string; label: string }[];
  activeUnit?: string;
  onUnitChange?: (key: string) => void;
}) {
  return (
    <PillShell
      label={label}
      filled={value != null}
      expanded={expanded}
      onToggle={onToggle}
      filledLabel={value != null ? (filledText ?? `${value} ${unit}`) : undefined}
      icon={TRACKER_ICONS[id]}
      readOnly={readOnly}
    >
      <div className="max-w-[420px]">
        {/* The unit picker sits on the question's line, so the number and
            its plus and minus stay one centred group. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <PanelQuestion className="mb-0">{prompt ?? label}</PanelQuestion>
          {unitOptions && activeUnit && onUnitChange && (
            <Segmented size="sm" options={unitOptions} value={activeUnit} onPick={onUnitChange} ariaLabel={label} />
          )}
        </div>
        <NumberStepper
          value={value}
          onChange={onChange}
          onClear={() => onChange(undefined)}
          min={min}
          max={max}
          step={step}
          quick={quick}
          start={start}
          placeholder={placeholder}
          expanded={expanded}
          unit={unit}
          unitKey={activeUnit}
        />
      </div>
    </PillShell>
  );
}
