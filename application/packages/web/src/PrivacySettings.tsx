import { useTranslation } from 'react-i18next';
import { faviconUrl } from './favicon';
import { Globe, ShieldCheck } from './icons';
import { HelpChip } from './HelpChip';
import { DeviceOnlyTip, ROW_TITLE, SETTINGS_HELP } from './settingsUI';
import { Switch } from './Switch';
import { useTheme } from './theme';
import type { BindSetting } from './userSettings';

export function WebsiteIcons({ example = false, compact = false }: { example?: boolean; compact?: boolean }) {
  const { t } = useTranslation('settings');
  const { favicons, setFavicons } = useTheme();
  // Only Lists shows a real logo. Browsing Settings or searching makes no request.
  const src = faviconUrl('google.com');
  return (
    <div>
      <Switch
        setting="appearance.favicons"
        icon={!compact && <Globe className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.faviconsTitle')}
        hint={<DeviceOnlyTip />}
        description={
          <>
            {t('appearance.faviconsDesc')}
            {src && <> {t('appearance.faviconsProxy')}</>}
            {example && (
              <span className="flex gap-1.5 items-center mt-1">
                {t('appearance.faviconsExample')}
                {favicons && (src
                  ? <img src={src} alt="" width={14} height={14} className="rounded-[3px]" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                  : <Globe aria-hidden="true" />)}
                <span className="text-accent">google.com</span>
              </span>
            )}
          </>
        }
        checked={favicons}
        onChange={setFavicons}
        className="gap-x-5 py-3"
      />
      {!compact && <HelpChip surface="favicons" className="-mt-1 mb-3" />}
    </div>
  );
}

export function LeakChecks({ bind, prompt = false }: { bind: BindSetting; prompt?: boolean }) {
  const { t } = useTranslation('settings');
  const checks = bind('leakChecks');
  const confirm = bind('confirmLeakCheck');
  return (
    <div className="py-3 space-y-2">
      <Switch
        setting="appearance.leakChecks"
        icon={<ShieldCheck className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('auth:loginForm.leakChecksLabel')}
        description={t('auth:loginForm.leakChecksDesc')}
        checked={checks.value}
        onChange={checks.onChange}
      />
      <HelpChip surface="leakCheck" />
      {checks.value ? (
        <div className="ms-2 border-s-2 border-divider ps-4">
          <Switch
            setting="appearance.confirmLeakCheck"
            labelClassName={ROW_TITLE}
            label={t('appearance.confirmLeakCheckTitle')}
            description={t('appearance.confirmLeakCheckDesc')}
            checked={confirm.value}
            onChange={confirm.onChange}
          />
        </div>
      ) : prompt && <p className={SETTINGS_HELP}>{t('overview.enableChecks')}</p>}
    </div>
  );
}
