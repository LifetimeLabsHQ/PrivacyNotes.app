/**
 * The extension's one Settings page, from the header's gear; it scrolls inside
 * the popup's 600 px viewport. Disconnect extension comes last and asks once
 * more. Each display choice stays in this browser.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AutofillSpace } from '@notes/shared/extension';
import { loginSpaces, spaceLabel } from '../../src/loginSpaces';
import { ArrowsClockwise, Browsers, CaretDown, CaretRight, Copy, Fingerprint, FloppyDisk, Hourglass, Image, Key, Keyboard, Lightning, LockKey, MagicWand, Password, Prohibit, SignOut, Timer, Trash } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { Badge, Callout } from '@web/ui/feedback';
import { Switch } from '@web/Switch';
import { ROW_TITLE, SETTINGS_GROUP, SectionEyebrow } from '@web/settingsUI';
import { CLEAR_CLIPBOARD_DEFAULT, type Prefs } from '../../src/prefs';
import { TotpBar, useSecondTick } from './TotpBar';

export type ViewPrefs = Pick<Prefs, 'showTotp' | 'totpBar' | 'favicons' | 'clearClipboard' | 'excludedSpaceIds'>;

const ViewPrefsContext = createContext<ViewPrefs>({ showTotp: true, totpBar: true, favicons: true, clearClipboard: CLEAR_CLIPBOARD_DEFAULT, excludedSpaceIds: [] });
export const ViewPrefsProvider = ViewPrefsContext.Provider;
/** What the rows show, as the settings have it. */
export const useViewPrefs = () => useContext(ViewPrefsContext);

const ROW = 'flex items-center gap-3 px-3.5 py-2.5';
const PICKER_ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5';

function PickerRow({ icon, label, value, onOpen }: { icon: ReactNode; label: string; value: string; onOpen: (el: HTMLElement) => void }) {
  return (
    <div className={PICKER_ROW}>
      <span className="flex items-center gap-3 min-w-0 flex-1 basis-36">
        {icon}
        <span className={`min-w-0 ${ROW_TITLE}`}>{label}</span>
      </span>
      <Button icon={<CaretDown aria-hidden="true" />} aria-haspopup="menu" onClick={(e) => onOpen(e.currentTarget)} className="shrink-0 max-w-full ms-auto">
        <span className="truncate">{value}</span>
      </Button>
    </div>
  );
}

function SampleBar({ off }: { off: boolean }) {
  const now = useSecondTick(!off);
  return <TotpBar period={30} now={now} off={off} className="absolute start-3.5 end-[78px] bottom-[6px]" />;
}

function NavRow({ icon, label, badge, onClick }: { icon: ReactNode; label: string; badge?: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${ROW} w-full text-start transition hover:bg-pn/5`}>
      {icon}
      <span className={`flex-1 min-w-0 ${ROW_TITLE}`}>{label}</span>
      {badge != null && badge > 0 && <Badge>{badge}</Badge>}
      <CaretRight className="shrink-0 text-pn-muted rtl:-scale-x-100" aria-hidden="true" />
    </button>
  );
}

export function SettingsView({ prefs, onChange, vault, locked, onShortcuts, onDisconnect, disconnectLoses }: {
  prefs: ViewPrefs;
  onChange: (patch: Partial<ViewPrefs>) => void;
  locked?: boolean;
  /** The vault's lock time, its menu, and Change PIN while unlocked; none without the vault. */
  vault?: {
    spaces?: AutofillSpace[];
    lockLabel: string;
    openLock: (el: HTMLElement) => void;
    clearLabel: string;
    openClear: (el: HTMLElement) => void;
    inlineMenu?: { label: string; open: (el: HTMLElement) => void };
    autofillOnPageLoad?: { on: boolean; set: (on: boolean) => void };
    changeSecret?: { label: string; open: () => void };
    /** Fingerprint or face, where this computer has it: on opens the PIN step, off forgets it. */
    biometric?: { on: boolean; set: (on: boolean) => void; autoPrompt: boolean; setAutoPrompt: (on: boolean) => void };
    /** "Offer passkeys"; none while the release switch is off. */
    passkeys?: { on: boolean; set: (on: boolean) => void };
    /** Post-submit save & update prompts and auto-copy TOTP preference. */
    askToSave?: { on: boolean; set: (on: boolean) => void };
    askToUpdate?: { on: boolean; set: (on: boolean) => void };
    copyTotp?: { on: boolean; set: (on: boolean) => void };
    /** Domains excluded from post-submit save/update prompts. */
    neverSave?: { domains: readonly string[]; remove: (domain: string) => void };
    /** Opens the dedicated Excluded sites screen, with a count badge when non-empty. */
    excluded?: { count: number; open: () => void };
  };
  onShortcuts: () => void;
  /** None before the browser is connected: then the row is not shown. */
  onDisconnect?: () => Promise<void>;
  /** A passkey saved here is not in the Vault yet: Disconnect would lose it. */
  disconnectLoses?: boolean;
}) {
  const { t } = useTranslation('extension');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const spaces = loginSpaces(vault?.spaces, t('shell:spaces.personal'));
  const excluded = prefs.excludedSpaceIds;
  return (
    <div className="flex flex-col gap-3.5 p-3">
      {vault && (
        <section className="flex flex-col gap-2">
          <SectionEyebrow className="px-1">{t('notes:settings.securityLabel')}</SectionEyebrow>
          <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
            <PickerRow
              icon={<Timer className="shrink-0 text-accent" aria-hidden="true" />}
              label={t('vault.autoLock')}
              value={vault.lockLabel}
              onOpen={vault.openLock}
            />
            <PickerRow
              icon={<Copy className="shrink-0 text-accent" aria-hidden="true" />}
              label={t('vault.clearClipboard')}
              value={vault.clearLabel}
              onOpen={vault.openClear}
            />
            {vault.biometric && (
              <>
                <div className="px-3.5 py-2.5">
                  <Switch labelClassName={ROW_TITLE} icon={<Fingerprint className="text-accent" />} label={t('settings.biometric')} checked={vault.biometric.on} onChange={vault.biometric.set} />
                </div>
                {vault.biometric.on && (
                  <div className="ps-7 pe-3.5 py-2.5 bg-track/40">
                    <Switch
                      labelClassName={ROW_TITLE}
                      icon={<Lightning className="text-accent" />}
                      label={t('settings.biometricAuto')}
                      description={t('settings.biometricAutoHelp')}
                      checked={vault.biometric.autoPrompt}
                      onChange={vault.biometric.setAutoPrompt}
                    />
                  </div>
                )}
              </>
            )}
            {vault.inlineMenu && (
              <PickerRow
                icon={<Browsers className="shrink-0 text-accent" aria-hidden="true" />}
                label={t('settings.inlineMenu')}
                value={vault.inlineMenu.label}
                onOpen={vault.inlineMenu.open}
              />
            )}
            {vault.autofillOnPageLoad && (
              <div className="px-3.5 py-2.5">
                <Switch
                  labelClassName={ROW_TITLE}
                  icon={<MagicWand className="text-accent" />}
                  label={t('settings.autofillOnPageLoad')}
                  checked={vault.autofillOnPageLoad.on}
                  onChange={vault.autofillOnPageLoad.set}
                />
              </div>
            )}
            {vault.excluded && (
              <NavRow
                icon={<Prohibit className="shrink-0 text-accent" aria-hidden="true" />}
                label={t('settings.excludedDomains')}
                badge={vault.excluded.count}
                onClick={vault.excluded.open}
              />
            )}
            {vault.passkeys && (
              <div className="px-3.5 py-2.5">
                <Switch labelClassName={ROW_TITLE} icon={<Key className="text-accent" />} label={t('passkey.offer')} checked={vault.passkeys.on} onChange={vault.passkeys.set} />
              </div>
            )}
            {vault.askToSave && (
              <div className="px-3.5 py-2.5">
                <Switch labelClassName={ROW_TITLE} icon={<FloppyDisk className="text-accent" />} label={t('settings.askToSaveLogins')} checked={vault.askToSave.on} onChange={vault.askToSave.set} />
              </div>
            )}
            {vault.askToUpdate && (
              <div className="px-3.5 py-2.5">
                <Switch labelClassName={ROW_TITLE} icon={<ArrowsClockwise className="text-accent" />} label={t('settings.askToUpdatePasswords')} checked={vault.askToUpdate.on} onChange={vault.askToUpdate.set} />
              </div>
            )}
            {vault.copyTotp && (
              <div className="px-3.5 py-2.5">
                <Switch labelClassName={ROW_TITLE} icon={<Copy className="text-accent" />} label={t('settings.copyTotpOnFill')} checked={vault.copyTotp.on} onChange={vault.copyTotp.set} />
              </div>
            )}
            {vault.changeSecret && <NavRow icon={<LockKey className="shrink-0 text-accent" aria-hidden="true" />} label={vault.changeSecret.label} onClick={vault.changeSecret.open} />}
          </div>
          {(spaces.length > 1 || excluded?.length > 0) && (
            <>
              <SectionEyebrow className="px-1">{t('settings.autofillSpaces')}</SectionEyebrow>
              <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
                {spaces.map(s => (
                  <div key={s.id} className="px-3.5 py-2.5">
                    <Switch labelClassName={ROW_TITLE} label={spaceLabel(s, t)} checked={!excluded.includes(s.id)}
                      onChange={on => onChange({ excludedSpaceIds: on ? excluded.filter(id => id !== s.id) : [...excluded, s.id] })} />
                  </div>
                ))}
              </div>
            </>
          )}
          <p className="px-1 text-help text-pn-muted">{t('settings.sharedSpacesHelp')}</p>
          {vault.neverSave && vault.neverSave.domains.length > 0 && (
            <div className="mt-1">
              <SectionEyebrow className="px-1 pb-1.5 flex items-center gap-1.5">
                <Prohibit className="text-pn-muted" aria-hidden="true" />
                {t('settings.neverSaveDomains')}
              </SectionEyebrow>
              <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
                {vault.neverSave.domains.map((domain) => (
                  <div key={domain} className={ROW}>
                    <span className={`flex-1 min-w-0 truncate ${ROW_TITLE}`} dir="ltr">{domain}</span>
                    <IconButton
                      label={t('common:actions.remove')}
                      aria-description={domain}
                      position="start"
                      onClick={() => vault.neverSave!.remove(domain)}
                      className="shrink-0"
                    >
                      <Trash aria-hidden="true" />
                    </IconButton>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
      <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
          <NavRow icon={<Keyboard className="shrink-0 text-accent" aria-hidden="true" />} label={t('common:palette.commands.help')} onClick={onShortcuts} />
      </div>
      {!locked && (
        <section className="flex flex-col gap-2">
          <SectionEyebrow className="px-1">{t('settings:appearance.editorTabDisplay')}</SectionEyebrow>
          <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
            {vault && (
              <>
                <div className="px-3.5 py-2.5">
                  <Switch labelClassName={ROW_TITLE} icon={<Password className="text-accent" />} label={t('notes:vaultFilter.totp')} description={t('settings.codesHelp')} checked={prefs.showTotp} onChange={(on) => onChange({ showTotp: on })} />
                </div>
                <div className="relative px-3.5 pt-2.5 pb-4">
                  <Switch labelClassName={ROW_TITLE} icon={<Hourglass className="text-accent" />} label={t('settings.bar')} checked={prefs.totpBar} disabled={!prefs.showTotp} onChange={(on) => onChange({ totpBar: on })} />
                  {/* A live sample of the bar: a 30-second code's, still and dim while off. */}
                  <SampleBar off={!prefs.totpBar || !prefs.showTotp} />
                </div>
              </>
            )}
            <div className="px-3.5 py-2.5">
              <Switch labelClassName={ROW_TITLE} icon={<Image className="text-accent" />} label={t('settings:appearance.faviconsTitle')} description={t('settings:appearance.faviconsProxy')} checked={prefs.favicons} onChange={(on) => onChange({ favicons: on })} />
            </div>
          </div>
        </section>
      )}
      {onDisconnect && (
      <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
        {asking && disconnectLoses && (
          <div className="px-3.5 pt-2.5">
            <Callout look="card" tone="warning">{t('account.pendingPasskey')}</Callout>
          </div>
        )}
        {asking ? (
          <div className={PICKER_ROW}>
            <span className="flex items-center gap-3 min-w-0 flex-1 basis-36">
              <SignOut className="shrink-0 text-danger" aria-hidden="true" />
              <span className={`min-w-0 ${ROW_TITLE}`}>{t('account.confirmDisconnect')}</span>
            </span>
            <div className="ms-auto flex items-center gap-2 shrink-0">
              <Button action="cancel" onClick={() => setAsking(false)} disabled={busy} className="shrink-0" />
              <Button
                variant="danger"
                icon={<SignOut aria-hidden="true" />}
                autoFocus
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void onDisconnect?.().finally(() => setBusy(false));
                }}
                className="shrink-0"
              >
                {t('security:connectedAccounts.disconnect')}
              </Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className={`${ROW} w-full text-start text-danger transition hover:bg-danger/5`}>
            <SignOut className="shrink-0" aria-hidden="true" />
            <span className={`flex-1 min-w-0 ${ROW_TITLE} text-danger`}>{t('settings.disconnect')}</span>
          </button>
        )}
      </div>
      )}
    </div>
  );
}
