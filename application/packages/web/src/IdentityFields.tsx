/**
 * Shared Identity field sections for both the web/desktop/mobile app
 * (`IdentityForm.tsx`) and the browser extension (`AddIdentityView.tsx`).
 * Leaf imports only so the extension bundle stays independent of app stores
 * while guaranteeing zero field or label drift between app and extension.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Buildings, Calendar, Envelope, IdentificationCard, Lock, MapPin, Phone, User } from './icons';
import { FIELD_CLASS, FieldLabel, GroupHeading, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { IDENTITY_TITLES, type IdentityData } from './identityBody';
import { Disclosure } from './ui/Disclosure';
import { Select } from './ui/fields';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { DateInputField } from './VaultExpiryDateField';
import type { NumericDateOrder } from './localDate';

export interface IdentityFieldsProps {
  data: IdentityData;
  onChange: (patch: Partial<IdentityData>) => void;
  disabled?: boolean;
  /** Compact spacing and single-column grids for the browser extension popup. */
  compact?: boolean;
  onNameBlur?: () => void;
  onCopy?: (value: string, key: string, secret?: boolean) => void;
  copied?: string | null;
  /** Opens the username generator for the Username field. */
  onGenerateUsername?: () => void;
  /** Active Date format order from Settings > Calendar > Date & Time. */
  dateOrder?: NumericDateOrder;
  /** Locale tag for the Date of birth calendar popover. */
  dateLocaleTag?: string;
  /** Formatter for Date of birth calendar day labels. */
  formatDate?: (day: string) => string;
  /** First day of the week (0 = Sunday) for the Date of birth calendar popover. */
  weekStart?: number;
  /** Collapse Contact, Address, and Identification into Disclosure cards (true in Vault form). */
  collapsible?: boolean;
  /** Extra classes for the Date of birth calendar popover (e.g. z-index in the extension popup). */
  popoverClassName?: string;
}

export function IdentityFields({
  data,
  onChange,
  disabled = false,
  compact = false,
  collapsible = false,
  onNameBlur,
  onCopy,
  copied = null,
  onGenerateUsername,
  dateOrder,
  dateLocaleTag,
  formatDate,
  weekStart,
  popoverClassName,
}: IdentityFieldsProps) {
  const { t } = useTranslation('common');
  const [showSsn, setShowSsn] = useState(false);
  const [showPassport, setShowPassport] = useState(false);

  // Preserve an arbitrary imported honorific value even if outside the standard list.
  const titleOptions = data.title && !(IDENTITY_TITLES as readonly string[]).includes(data.title)
    ? [data.title, ...IDENTITY_TITLES]
    : IDENTITY_TITLES;

  const grid2 = compact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 sm:grid-cols-2 gap-3';
  const gridName = compact ? 'grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2' : 'grid grid-cols-1 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)] gap-3';
  const gridLast = 'grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)] gap-3';
  const secGap = compact ? 'space-y-2.5' : 'space-y-3';
  const outerGap = compact ? 'space-y-4' : 'space-y-5';

  const middleNameField = (
    <div>
      <FieldLabel>{t('shell:contacts.middleName')}</FieldLabel>
      <input
        type="text"
        dir="auto"
        value={data.middleName}
        onChange={(e) => onChange({ middleName: e.target.value })}
        onBlur={onNameBlur}
        disabled={disabled}
        maxLength={VAULT_MAX.value}
        autoComplete="off"
        className={FIELD_CLASS}
      />
    </div>
  );

  const suffixField = (
    <div>
      <FieldLabel>{t('shell:contacts.suffix')}</FieldLabel>
      <input
        type="text"
        dir="auto"
        value={data.suffix}
        onChange={(e) => onChange({ suffix: e.target.value })}
        onBlur={onNameBlur}
        disabled={disabled}
        maxLength={VAULT_MAX.value}
        autoComplete="off"
        className={FIELD_CLASS}
      />
    </div>
  );

  const birthDateField = (
    <div>
      <FieldLabel icon={<Calendar />}>{t('identityForm.birthDate')}</FieldLabel>
      <DateInputField
        value={data.birthDate}
        onChange={(birthDate) => onChange({ birthDate })}
        disabled={disabled}
        ariaLabel={t('identityForm.birthDate')}
        dateOrder={dateOrder}
        locale={dateLocaleTag}
        formatDate={formatDate}
        weekStart={weekStart}
        popoverClassName={popoverClassName}
      />
    </div>
  );

  const idFilledNames = [
    data.ssn.trim() ? t('identityForm.ssn') : '',
    data.passportNumber.trim() ? t('identityForm.passportNumber') : '',
    data.licenseNumber.trim() ? t('identityForm.licenseNumber') : '',
  ].filter(Boolean);
  const contactSummary = [data.email.trim(), data.phone.trim()].filter(Boolean).join(' · ');
  const addressSummary = [data.address1.trim(), data.city.trim(), data.country.trim()].filter(Boolean).join(', ');
  const idSummary = idFilledNames.length > 0 ? idFilledNames.join(' · ') : undefined;

  const identificationFields = (
    <div className={secGap}>
      <div>
        <FieldLabel icon={<Lock />}>{t('identityForm.ssn')}</FieldLabel>
        <div className="flex gap-1.5">
          <input
            type={showSsn ? 'text' : 'password'}
            dir="ltr"
            value={data.ssn}
            onChange={(e) => onChange({ ssn: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={`${FIELD_CLASS} font-mono`}
          />
          <VaultFieldAction
            kind="reveal"
            active={showSsn}
            title={showSsn ? t('identityForm.hideSsn') : t('identityForm.showSsn')}
            onClick={() => setShowSsn((v) => !v)}
          />
          {onCopy && (
            <VaultFieldAction
              kind="copy"
              disabled={!data.ssn.trim()}
              active={copied === 'ssn'}
              title={t('shell:vaultItem.copyField', { label: t('identityForm.ssn') })}
              onClick={() => onCopy(data.ssn, 'ssn', true)}
            />
          )}
        </div>
      </div>

      <div>
        <FieldLabel icon={<Lock />}>{t('identityForm.passportNumber')}</FieldLabel>
        <div className="flex gap-1.5">
          <input
            type={showPassport ? 'text' : 'password'}
            dir="ltr"
            value={data.passportNumber}
            onChange={(e) => onChange({ passportNumber: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={`${FIELD_CLASS} font-mono`}
          />
          <VaultFieldAction
            kind="reveal"
            active={showPassport}
            title={showPassport ? t('identityForm.hidePassport') : t('identityForm.showPassport')}
            onClick={() => setShowPassport((v) => !v)}
          />
          {onCopy && (
            <VaultFieldAction
              kind="copy"
              disabled={!data.passportNumber.trim()}
              active={copied === 'passport'}
              title={t('shell:vaultItem.copyField', { label: t('identityForm.passportNumber') })}
              onClick={() => onCopy(data.passportNumber, 'passport', true)}
            />
          )}
        </div>
      </div>

      <div>
        <FieldLabel icon={<IdentificationCard />}>{t('identityForm.licenseNumber')}</FieldLabel>
        <div className="flex gap-1.5">
          <input
            type="text"
            dir="ltr"
            value={data.licenseNumber}
            onChange={(e) => onChange({ licenseNumber: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={`${FIELD_CLASS} font-mono`}
          />
          {onCopy && (
            <VaultFieldAction
              kind="copy"
              disabled={!data.licenseNumber.trim()}
              active={copied === 'license'}
              title={t('shell:vaultItem.copyField', { label: t('identityForm.licenseNumber') })}
              onClick={() => onCopy(data.licenseNumber, 'license', true)}
            />
          )}
        </div>
      </div>
    </div>
  );

  const contactFields = (
    <div className={grid2}>
      <div>
        <FieldLabel icon={<Envelope />}>{t('shell:contacts.groupEmail')}</FieldLabel>
        <input
          type="email"
          dir="ltr"
          value={data.email}
          onChange={(e) => onChange({ email: e.target.value })}
          onBlur={onNameBlur}
          disabled={disabled}
          maxLength={VAULT_MAX.value}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={FIELD_CLASS}
        />
      </div>
      <div>
        <FieldLabel icon={<Phone />}>{t('shell:contacts.groupPhone')}</FieldLabel>
        <input
          type="tel"
          dir="ltr"
          value={data.phone}
          onChange={(e) => onChange({ phone: e.target.value })}
          disabled={disabled}
          maxLength={VAULT_MAX.value}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={FIELD_CLASS}
        />
      </div>
    </div>
  );

  const addressFields = (
    <div className={secGap}>
      <div>
        <FieldLabel icon={<MapPin />}>{t('identityForm.address1')}</FieldLabel>
        <input
          type="text"
          dir="auto"
          value={data.address1}
          onChange={(e) => onChange({ address1: e.target.value })}
          disabled={disabled}
          maxLength={VAULT_MAX.value}
          autoComplete="off"
          className={FIELD_CLASS}
        />
      </div>
      <div className={grid2}>
        <div>
          <FieldLabel>{t('identityForm.address2')}</FieldLabel>
          <input
            type="text"
            dir="auto"
            value={data.address2}
            onChange={(e) => onChange({ address2: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            className={FIELD_CLASS}
          />
        </div>
        <div>
          <FieldLabel>{t('identityForm.address3')}</FieldLabel>
          <input
            type="text"
            dir="auto"
            value={data.address3}
            onChange={(e) => onChange({ address3: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            className={FIELD_CLASS}
          />
        </div>
      </div>
      <div className={grid2}>
        <div>
          <FieldLabel>{t('shell:contacts.city')}</FieldLabel>
          <input
            type="text"
            dir="auto"
            value={data.city}
            onChange={(e) => onChange({ city: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            className={FIELD_CLASS}
          />
        </div>
        <div>
          <FieldLabel>{t('shell:contacts.region')}</FieldLabel>
          <input
            type="text"
            dir="auto"
            value={data.state}
            onChange={(e) => onChange({ state: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            className={FIELD_CLASS}
          />
        </div>
      </div>
      <div className={grid2}>
        <div>
          <FieldLabel>{t('shell:contacts.postal')}</FieldLabel>
          <input
            type="text"
            dir="ltr"
            value={data.postalCode}
            onChange={(e) => onChange({ postalCode: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={FIELD_CLASS}
          />
        </div>
        <div>
          <FieldLabel>{t('shell:contacts.country')}</FieldLabel>
          <input
            type="text"
            dir="auto"
            value={data.country}
            onChange={(e) => onChange({ country: e.target.value })}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            className={FIELD_CLASS}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className={outerGap}>
      {/* Personal details */}
      <section className={secGap}>
        <GroupHeading>{t('identityForm.sectionPersonal')}</GroupHeading>
        <div className={gridName}>
          <div>
            <FieldLabel>{t('identityForm.honorific')}</FieldLabel>
            <Select
              value={data.title}
              onChange={(e) => onChange({ title: e.target.value })}
              onBlur={onNameBlur}
              disabled={disabled}
              className="w-full"
            >
              <option value="">--</option>
              {titleOptions.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel icon={<User />}>{t('shell:contacts.firstName')}</FieldLabel>
            <input
              type="text"
              dir="auto"
              value={data.firstName}
              onChange={(e) => onChange({ firstName: e.target.value })}
              onBlur={onNameBlur}
              disabled={disabled}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </div>
          {!compact && middleNameField}
        </div>

        <div className={compact ? grid2 : gridLast}>
          {compact && middleNameField}
          <div>
            <FieldLabel>{t('shell:contacts.lastName')}</FieldLabel>
            <input
              type="text"
              dir="auto"
              value={data.lastName}
              onChange={(e) => onChange({ lastName: e.target.value })}
              onBlur={onNameBlur}
              disabled={disabled}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </div>
          {!compact && (
            <>
              {suffixField}
              {birthDateField}
            </>
          )}
        </div>

        {compact && (
          <div className={grid2}>
            {suffixField}
            {birthDateField}
          </div>
        )}

        <div>
          <FieldLabel icon={<User />}>{t('auth:loginForm.modeUsername')}</FieldLabel>
          <div className="flex gap-1.5">
            <input
              type="text"
              dir="auto"
              value={data.username}
              onChange={(e) => onChange({ username: e.target.value })}
              onBlur={onNameBlur}
              disabled={disabled}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              className={FIELD_CLASS}
            />
            {!disabled && onGenerateUsername && (
              <VaultFieldAction
                kind="generate"
                title={t('auth:loginForm.generateUsername')}
                onClick={onGenerateUsername}
              />
            )}
          </div>
        </div>

        <div className={grid2}>
          <div>
            <FieldLabel icon={<Buildings />}>{t('shell:contacts.company')}</FieldLabel>
            <input
              type="text"
              dir="auto"
              value={data.company}
              onChange={(e) => onChange({ company: e.target.value })}
              onBlur={onNameBlur}
              disabled={disabled}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <FieldLabel>{t('shell:contacts.jobTitle')}</FieldLabel>
            <input
              type="text"
              dir="auto"
              value={data.jobTitle}
              onChange={(e) => onChange({ jobTitle: e.target.value })}
              disabled={disabled}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              className={FIELD_CLASS}
            />
          </div>
        </div>
      </section>

      {/* Identification, Contact & Address - collapsible cards in Vault form */}
      {collapsible ? (
        <div className="space-y-2">
          <div className="rounded-lg border border-divider bg-surface-1/60 px-3 py-1">
            <Disclosure
              label={<span className="font-medium text-pn">{t('identityForm.sectionContact')}</span>}
              meta={contactSummary ? <span className="truncate max-w-[min(16rem,100%)] inline-block align-bottom">{contactSummary}</span> : undefined}
              panelClassName="pt-2 pb-2.5 border-t border-divider"
            >
              {contactFields}
            </Disclosure>
          </div>
          <div className="rounded-lg border border-divider bg-surface-1/60 px-3 py-1">
            <Disclosure
              label={<span className="font-medium text-pn">{t('shell:contacts.groupAddress')}</span>}
              meta={addressSummary ? <span className="truncate max-w-[min(16rem,100%)] inline-block align-bottom">{addressSummary}</span> : undefined}
              panelClassName="pt-2 pb-2.5 border-t border-divider"
            >
              {addressFields}
            </Disclosure>
          </div>
          <div className="rounded-lg border border-divider bg-surface-1/60 px-3 py-1">
            <Disclosure
              label={<span className="font-medium text-pn">{t('identityForm.sectionIdentification')}</span>}
              meta={idSummary}
              panelClassName="pt-2 pb-2.5 border-t border-divider"
            >
              {identificationFields}
            </Disclosure>
          </div>
        </div>
      ) : (
        <>
          <section className={secGap}>
            <GroupHeading>{t('identityForm.sectionIdentification')}</GroupHeading>
            {identificationFields}
          </section>
          <section className={secGap}>
            <GroupHeading>{t('identityForm.sectionContact')}</GroupHeading>
            {contactFields}
          </section>
          <section className={secGap}>
            <GroupHeading>{t('shell:contacts.groupAddress')}</GroupHeading>
            {addressFields}
          </section>
        </>
      )}
    </div>
  );
}
