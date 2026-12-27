import { useTranslation } from 'react-i18next';
import { ArrowSquareOut, Globe, LinkSimple } from './icons';
import { WebsiteIcons } from './PrivacySettings';
import { Switch } from './Switch';
import { DeviceOnlyTip, ROW_TITLE, SETTINGS_HELP } from './settingsUI';
import { useTheme } from './theme';
import { useIsTouchDevice } from './useIsMobile';
import type { SettingBinding } from './userSettings';

type Props = { links: SettingBinding<'showLinks'> };

export function LinkPreferences({ links, compact = false, only }: Props & {
  compact?: boolean;
  only?: string;
}) {
  const { t } = useTranslation('settings');
  const touch = useIsTouchDevice();
  const { linkModifier, setLinkModifier } = useTheme();
  return (
    <>
      {(!only || only === 'appearance.showLinks') && (
        <Switch
          setting="appearance.showLinks"
          label={t('appearance.showLinksTitle')}
          icon={!compact && <LinkSimple className="text-accent" />}
          labelClassName={ROW_TITLE}
          description={!compact && t('appearance.showLinksDesc')}
          checked={links.value}
          onChange={links.onChange}
          className="py-3"
        />
      )}
      {(!only || only === 'appearance.linkModifier') && (
        <Switch
          setting="appearance.linkModifier"
          icon={!compact && <ArrowSquareOut className="text-accent" />}
          label={t(touch ? 'appearance.linkTapTitle' : 'appearance.linkModifierTitle')}
          labelClassName={ROW_TITLE}
          hint={<DeviceOnlyTip />}
          description={!compact && t(!links.value ? 'appearance.linksOffHint' : touch ? 'appearance.linkTapDesc' : 'appearance.linkModifierDesc')}
          disabled={!links.value}
          checked={linkModifier}
          onChange={setLinkModifier}
          className="py-3"
        />
      )}
      {compact && <WebsiteIcons compact />}
    </>
  );
}

export function LinkPreview({ links }: Props) {
  const { t } = useTranslation('settings');
  const { linkModifier, favicons } = useTheme();
  const touch = useIsTouchDevice();
  const example = touch
    ? (linkModifier ? 'overview.previewConfirmTap' : 'overview.previewTap')
    : (linkModifier ? 'overview.previewModifier' : 'overview.previewClick');
  // A visual example must never fetch an icon or navigate out of Settings.
  return (
    <div className="rounded-lg bg-track px-3 py-2.5 text-body" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t('appearance.lineSpacingExample')}</span>
        <bdi className={links.value ? 'inline-flex items-center gap-1 text-accent underline' : ''}>
          {links.value && favicons && <Globe aria-hidden="true" />}example.com
        </bdi>
      </div>
      <p className={`${SETTINGS_HELP} mt-1`}>
        {t(links.value ? example : 'overview.previewPlain')}
      </p>
    </div>
  );
}
