import { useTranslation } from 'react-i18next';
import { lazy, Suspense } from 'react';
import type { MobileWidgetsSettingsProps } from './mobileWidgets/MobileWidgetsSettings';
import { mobileWidgetsAvailable } from './mobileWidgets/avail';

const MobileWidgetsSettings = lazy(() =>
  import('./mobileWidgets/MobileWidgetsSettings').then(m => ({ default: m.MobileWidgetsSettings })));
import { AppIconPicker } from './AppIconPicker';
import { DEFAULT_APP_ICON, setAppIcon } from './appIcon';
import { appZoomSupported } from './appZoom';
import { ArrowsInSimple, CaretRight, Desktop, Files, HouseLine, SignIn, Tray } from './icons';
import { DefaultAppSettings } from './markdownFolder/MarkdownDefaultApp';
import { markdownDefaultAppSupported } from './markdownFolder/defaultApp';
import { NinjaKeyRow } from './NinjaKeyRow';
import { setOpenAtLogin, setStartMinimized, useOpenAtLogin, useStartMinimized } from './openAtLogin';
import { ROW_TITLE, ResetDefaultsButton, SETTINGS_GROUP, SectionEyebrow } from './settingsUI';
import { TOUCH_ROW } from './touchTarget';
import { DEFAULT_NINJA_KEY, setNinjaKey } from './ninjaShortcut';
import { Switch } from './Switch';
import { setTrayMinimize, setTrayMode, useTrayMinimize, useTrayMode } from './trayMode';

/**
 * Settings > System keeps its choices on the current device.
 * Every row is a device setting and never syncs; the system keeps the sign-in
 * entry and the file owner, so those two rows read it and store nothing.
 */

/** Open at login, and the sub-row under it while it is on, Start minimized. */
function OpenAtLoginRow() {
  const { t } = useTranslation('settings');
  const on = useOpenAtLogin();
  const minimized = useStartMinimized();
  return (
    <>
      <div className="px-3.5 py-3">
        <Switch
          setting="system.openAtLogin"
          icon={<SignIn className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('system.openAtLoginTitle')}
          description={t('system.openAtLoginDesc')}
          checked={on}
          onChange={setOpenAtLogin}
          className="gap-x-5"
        />
      </div>
      {on && (
        <div className="ps-7 pe-3.5 py-3 bg-track/40">
          <Switch
            setting="system.startMinimized"
            icon={<ArrowsInSimple className="text-accent" />}
            labelClassName={ROW_TITLE}
            label={t('system.startMinimizedTitle')}
            description={t('system.startMinimizedDesc')}
            checked={minimized}
            onChange={setStartMinimized}
            className="gap-x-5"
          />
        </div>
      )}
    </>
  );
}

/** Keep running in the tray, and the sub-row under it while it is on, Minimize to the tray (#1298). */
function TrayRow() {
  const { t } = useTranslation('settings');
  const on = useTrayMode();
  const minimize = useTrayMinimize();
  return (
    <>
      <div className="px-3.5 py-3">
        <Switch
          setting="appearance.tray"
          icon={<Tray className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.trayTitle')}
          description={t('appearance.trayDesc')}
          checked={on}
          onChange={setTrayMode}
          className="gap-x-5"
        />
      </div>
      {on && (
        <div className="ps-7 pe-3.5 py-3 bg-track/40">
          <Switch
            setting="appearance.trayMinimize"
            icon={<ArrowsInSimple className="text-accent" />}
            labelClassName={ROW_TITLE}
            label={t('appearance.trayMinimizeTitle')}
            description={t('appearance.trayMinimizeDesc')}
            checked={minimize}
            onChange={setTrayMinimize}
            className="gap-x-5"
          />
        </div>
      )}
    </>
  );
}

export function SystemPane({ onOpenStartView, ...widgetProps }: MobileWidgetsSettingsProps & { onOpenStartView?: () => void }) {
  const { t } = useTranslation('settings');
  const desktop = appZoomSupported();
  // The rows the app owns. Open with stays: the system holds that choice.
  const reset = () => {
    setOpenAtLogin(false);
    setStartMinimized(false);
    setTrayMode(false);
    setTrayMinimize(true);
    setNinjaKey(DEFAULT_NINJA_KEY);
    void setAppIcon(DEFAULT_APP_ICON);
  };
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="px-6 py-4 space-y-5 text-pn">
        {desktop && (
          <section className="space-y-2">
            <SectionEyebrow icon={Desktop}>{t('system.startupHeading')}</SectionEyebrow>
            <div className={`${SETTINGS_GROUP} bg-surface-2 overflow-hidden`}>
              <NinjaKeyRow />
              <OpenAtLoginRow />
              <TrayRow />
              {onOpenStartView && (
                <button
                  type="button"
                  onClick={onOpenStartView}
                  className={`flex w-full items-center gap-3 px-3.5 py-3 text-start text-body text-pn transition hover:text-accent ${TOUCH_ROW}`}
                >
                  <HouseLine className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-1 font-medium">{t('appearance.startViewTitle')}</span>
                  <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
                </button>
              )}
            </div>
          </section>
        )}

        {/* Which app the system opens a double-clicked file with. */}
        {desktop && markdownDefaultAppSupported() && (
          <section data-setting="appearance.defaultApps" className="space-y-2">
            <SectionEyebrow icon={Files}>{t('appearance.defaultAppsTitle')}</SectionEyebrow>
            <DefaultAppSettings />
          </section>
        )}

        <AppIconPicker />
        {mobileWidgetsAvailable() && (
          <Suspense fallback={null}>
            <MobileWidgetsSettings {...widgetProps} />
          </Suspense>
        )}

        {desktop && <ResetDefaultsButton onReset={reset} className="pt-1" />}
      </div>
    </div>
  );
}
