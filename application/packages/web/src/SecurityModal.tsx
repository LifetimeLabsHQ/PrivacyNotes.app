import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, CaretRight, Fingerprint, Globe, Key, Lock, MapPin, Shield } from './icons';
import { canReadPosition } from './currentPosition';
import { useAuth } from './auth';
import { isDemoMode } from './demo';
import { useUnsyncedLocalVault } from './localOnly';
import { DemoAccountTeaser } from './DemoAccountTeaser';
import { LocalOnlyNotice } from './LocalOnlyNotice';
import { LeakChecks, WebsiteIcons } from './PrivacySettings';
import { SETTINGS_GROUP, SectionEyebrow, SettingsTabStrip, settingsTabClass } from './settingsUI';
import { TOUCH_ROW } from './touchTarget';
import { Modal, SettingsTabLabel } from './ui';
import { passkeysReleased } from './passkeysRelease';
import { BiometricTab } from './security/BiometricTab';
import { PhraseTab } from './security/PhraseTab';
import { PasskeysTab } from './security/PasskeysTab';
import { PinTab } from './security/PinTab';
import { TwoFactorTab } from './security/TwoFactorTab';
import type { BindSetting, UserSettings } from './userSettings';
import { usePaneTab } from './settingsPaneTab';

/** `passkeys` is the old tab of its own: a link or a remembered tab that
 *  names it opens the 2FA tab, which holds the passkeys since they merged. */
type Tab = 'vault' | 'pin' | 'phrase' | 'biometric' | 'twoFactor' | 'passkeys';

type Props = {
  phrase: string;
  onClose: () => void;
  onOpenCustody?: () => void;
  /** Opens Settings > ID & Sync from a local-only notice. */
  onOpenSync?: () => void;
  /** Opens Settings > Storage > Images on the photo location row. */
  onOpenPhotoLocation?: () => void;
  /** Opens Settings > Editor > Behavior on automatic location. */
  onOpenAutoLocation?: () => void;
  /** Opens Settings > Calendar on reminder titles. */
  onOpenReminderTitles?: () => void;
  /** Which tab to open on. Defaults to 'pin'. */
  defaultTab?: Tab;
  /** Why the PIN tab was opened, when something else opened it. */
  reason?: 'protect';
  /** Current PIN-unlock timeout from UserSettings. Governs the phrase view
   *  and PIN-protected notes. */
  pinTimeoutMinutes: number;
  /** Persist a new timeout. Parent owns the settings blob + sync. */
  onPinTimeoutChange: (minutes: number) => void;
  /** Current app-lock re-lock window from UserSettings. Separate from the
   *  PIN one: the two gates guard different things. */
  appLockTimeoutMinutes: number;
  /** Persist a new app-lock window. Parent owns the settings blob + sync. */
  onAppLockTimeoutChange: (minutes: number) => void;
  /** Current settings - needed so PIN set/clear can return updated blob. */
  userSettings: UserSettings;
  bind: BindSetting;
  /** Persist updated settings (PIN changes). Parent owns save + sync. */
  /** `base` is the copy this surface was rendered with; the parent applies
   *  only the credential keys that differ between it and `next`. */
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  /** The user's hex pubkey - needed for WebAuthn credential creation. */
  pubkey: string;
  /** Render inline as a settings pane (no overlay, no own header/escape). */
  embedded?: boolean;
};

/**
 * Security modal - dialog for biometric enrollment, PIN, two-factor sign-in
 * management, viewing the recovery phrase, and the sign-in passkeys. The tab bodies live in
 * `./security/`; this file owns the chrome (overlay, tab strip, close
 * handling) and dispatches to the active tab.
 */
export function SecurityModal({
  phrase,
  onClose,
  onOpenCustody,
  onOpenSync,
  onOpenPhotoLocation,
  onOpenAutoLocation,
  onOpenReminderTitles,
  defaultTab = 'pin',
  reason,
  pinTimeoutMinutes,
  onPinTimeoutChange,
  appLockTimeoutMinutes,
  onAppLockTimeoutChange,
  userSettings,
  bind,
  onSettingsChange,
  pubkey,
  embedded = false,
}: Props) {
  const { t } = useTranslation('security');
  const { auth } = useAuth();
  const unsyncedLocal = useUnsyncedLocalVault();
  const localOnly = (auth.status === 'authenticated' && auth.localOnly) || unsyncedLocal;
  const [paneTab, setTab] = usePaneTab<Tab>('security', defaultTab);
  // Passkeys share the 2FA tab, under it, while their release switch is on:
  // both are what a new device needs to get in.
  const passkeysShown = passkeysReleased();
  const tab: Tab = paneTab === 'passkeys' ? 'twoFactor' : paneTab;
  // The Biometric tab sends a user with no credential off to create a PIN,
  // and this brings them back once it exists, so the round trip ends where it
  // started. A tab the user picks themselves clears it: the intent belongs to
  // that one link, not to the pane it landed on.
  const [returnToBiometric, setReturnToBiometric] = useState(false);

  function pickTab(next: Tab) {
    setReturnToBiometric(false);
    setTab(next);
  }

  // Guard against ghost clicks from the element that opened us (e.g. the
  // mobile drawer "Security" button fires a delayed synthetic click at the
  // same coordinates after the drawer unmounts, landing on our backdrop).
  const [mountReady, setMountReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMountReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Tab strip - underlined, full-width, minimal chrome. Embedded, it sits
  // outside the scroll area, under the pane title, as in every other pane.
  const strip = (
    <SettingsTabStrip className={embedded ? 'shrink-0 px-4 sm:px-6' : '-mx-6 px-4 sm:px-6'}>
      <TabButton setting="security.pin" active={tab === 'pin'} onClick={() => pickTab('pin')}>
        <Lock className="text-accent" aria-hidden="true" />
        <span>{t('modal.tabPin')}</span>
      </TabButton>
      <TabButton setting="security.biometric" active={tab === 'biometric'} onClick={() => pickTab('biometric')}>
        <Fingerprint className="text-accent" aria-hidden="true" />
        <span>{t('modal.tabBiometricShort')}</span>
      </TabButton>
      <TabButton setting="security.phrase" active={tab === 'phrase'} onClick={() => pickTab('phrase')}>
        <Key className="text-accent" aria-hidden="true" />
        <span>{t('modal.tabPhraseShort')}</span>
      </TabButton>
      <TabButton setting="security.twoFactor" active={tab === 'twoFactor'} onClick={() => pickTab('twoFactor')}>
        <Shield className="text-accent" aria-hidden="true" />
        <span>
          {passkeysShown ? (
            <SettingsTabLabel full={t('modal.tabTwoFactorPasskeys')} short={t('modal.tabTwoFactor')} />
          ) : (
            t('modal.tabTwoFactor')
          )}
        </span>
      </TabButton>
      <TabButton setting="security.vault" active={tab === 'vault'} onClick={() => pickTab('vault')}>
        <Globe aria-hidden="true" />
        <span>{t('settings:overview.privacyTab')}</span>
      </TabButton>
    </SettingsTabStrip>
  );
  const body = (
    <>
    {tab === 'vault' && (
      <div className="space-y-4">
        <div className="divide-y divide-divider">
          <WebsiteIcons />
          <LeakChecks bind={bind} />
        </div>
        {embedded && (onOpenPhotoLocation || (onOpenAutoLocation && canReadPosition()) || onOpenReminderTitles) && (
          <section className="space-y-2">
            <SectionEyebrow>{t('settings:overview.personalInfo')}</SectionEyebrow>
            <div className={`${SETTINGS_GROUP} bg-surface-2 overflow-hidden`}>
              {onOpenPhotoLocation && (
                <button
                  type="button"
                  onClick={onOpenPhotoLocation}
                  className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-body text-pn transition hover:text-accent ${TOUCH_ROW}`}
                >
                  <MapPin className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-1 font-medium">{t('settings:images.photoLocationTitle')}</span>
                  <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
                </button>
              )}
              {onOpenAutoLocation && canReadPosition() && (
                <button
                  type="button"
                  onClick={onOpenAutoLocation}
                  className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-body text-pn transition hover:text-accent ${TOUCH_ROW}`}
                >
                  <MapPin className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-1 font-medium">{t('settings:appearance.autoLocationTitle')}</span>
                  <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
                </button>
              )}
              {onOpenReminderTitles && (
                <button
                  type="button"
                  onClick={onOpenReminderTitles}
                  className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-body text-pn transition hover:text-accent ${TOUCH_ROW}`}
                >
                  <Bell className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
                    <span className="font-medium">{t('settings:calendar.reminderTitles')}</span>
                    <span className="text-help text-pn-soft">
                      {t(bind('calendar').value.reminderTitles ? 'settings:appearance.spellCheckOn' : 'settings:appearance.spellCheckOff')}
                    </span>
                  </span>
                  <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    )}
    {tab === 'twoFactor' && (
      localOnly ? (
        <LocalOnlyNotice feature="twoFactorPasskeys" onOpenSync={onOpenSync} />
      ) : isDemoMode() ? (
        <DemoAccountTeaser kind="twoFactor" />
      ) : (
        <TwoFactorTab />
      )
    )}

    {tab === 'twoFactor' && !localOnly && passkeysShown && (
      <div data-setting="security.passkeys" className="pt-4">
        <PasskeysTab
          pubkey={pubkey}
          pinTimeoutMinutes={pinTimeoutMinutes}
          // The synced flag, as for the phrase: the local PIN cache can lag.
          hasPin={Boolean(userSettings.pinHash && userSettings.pinSalt)}
          pinCredential={`${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`}
          recovery={{ phrase, userSettings, onSettingsChange }}
        />
      </div>
    )}

    {tab === 'pin' && (
      <PinTab
        pinTimeoutMinutes={pinTimeoutMinutes}
        phrase={phrase}
        pubkey={pubkey}
        localOnly={localOnly}
        onOpenLockTab={() => pickTab('biometric')}
        userSettings={userSettings}
        onSettingsChange={onSettingsChange}
        reason={reason}
        onPinCreated={() => {
          if (!returnToBiometric) return;
          setReturnToBiometric(false);
          setTab('biometric');
        }}
      />
    )}

    {tab === 'biometric' && (
      <BiometricTab
        phrase={phrase}
        pubkey={pubkey}
        userSettings={userSettings}
        onSettingsChange={onSettingsChange}
        timeoutMinutes={appLockTimeoutMinutes}
        onTimeoutChange={onAppLockTimeoutChange}
        pinTimeoutMinutes={pinTimeoutMinutes}
        onPinTimeoutChange={onPinTimeoutChange}
        onSetUpPin={() => {
          setReturnToBiometric(true);
          setTab('pin');
        }}
      />
    )}

    {tab === 'phrase' && (
      <PhraseTab
        phrase={phrase}
        pubkey={pubkey}
        pinTimeoutMinutes={pinTimeoutMinutes}
        // Derived from synced settings, NOT pin.hasPin() - on a
        // fresh device the localStorage cache lags settings sync.
        hasPin={Boolean(userSettings.pinHash && userSettings.pinSalt)}
        onCancel={onClose}
        pinCredential={`${userSettings.pinHash ?? ''}:${userSettings.pinSalt ?? ''}`}
        onOpenCustody={isDemoMode() || localOnly ? undefined : onOpenCustody}
        onOpenTwoFactor={() => setTab('twoFactor')}
        onOpenSync={onOpenSync}
        recovery={{ phrase, userSettings, onSettingsChange }}
      />
    )}
    </>
  );

  return (
    <Modal
      embedded={embedded}
      embeddedClassName="flex-1 min-h-0 flex flex-col text-pn"
      onClose={onClose}
      closeOnBackdrop={mountReady}
      title={t('notes:settings.securityLabel')}
      className="max-w-md p-6 space-y-5 max-h-[90vh] overflow-y-auto"
    >
        {strip}
        {embedded ? (
          <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-6 pt-4 space-y-5">{body}</div>
        ) : body}
    </Modal>
  );
}

function TabButton({
  active,
  onClick,
  children,
  setting,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  /** The settings search id of this tab. */
  setting: string;
}) {
  return (
    <button
      type="button"
      data-setting={setting}
      onClick={onClick}
      aria-pressed={active}
      className={settingsTabClass(active)}
    >
      {children}
    </button>
  );
}
