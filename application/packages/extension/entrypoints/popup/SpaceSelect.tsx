import { useTranslation } from 'react-i18next';
import type { AutofillSpace } from '@notes/shared/extension';
import { Select } from '@web/ui/fields';
import { spaceLabel } from '../../src/loginSpaces';

export function SpaceSelect({ id, spaces, value, onChange, filter, disabled }: {
  id?: string;
  spaces: AutofillSpace[];
  value: string;
  onChange: (id: string) => void;
  filter?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation('extension');
  return (
    <Select id={id} aria-label={t('shell:spaces.label')} value={value} disabled={disabled} className="w-full !bg-surface-2"
      onChange={e => onChange(e.target.value)}>
      {filter && <option value="">{t('autofill:allMatches')}</option>}
      {[false, true].map(shared => {
        const group = spaces.filter(s => s.shared === shared);
        return group.length > 0 && (
          <optgroup key={String(shared)} label={t(shared ? 'shell:spaces.sharedSpaces' : 'shell:spaces.privateSpaces')}>
            {group.map(s => <option key={s.id} value={s.id}>{spaceLabel(s, t)}</option>)}
          </optgroup>
        );
      })}
    </Select>
  );
}
