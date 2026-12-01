import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartPieSlice, Database, Flask, HardDrives, Image as ImageIcon } from '../icons';
import { SettingsTabLabel, SettingsTabStrip, settingsTabClass } from '../ui';
import { usePaneTab } from '../settingsPaneTab';
import { ownRecordHere, ownStorageOpen, useOwnStorageOpen } from '../ownStorageRelease';

type Section = 'storage' | 'usage' | 'images' | 'own';

function resolveSection(initialTab?: string): Section {
  if (initialTab === 'images') return 'images';
  if (initialTab === 'usage') return 'usage';
  if ((ownStorageOpen() || ownRecordHere()) && initialTab === 'own') return 'own';
  return 'storage';
}

/**
 * Settings > Storage: plan and add-ons on Storage, the unified local vault
 * breakdown on Usage (same screen for Free, Pro, local-only and own-storage),
 * and image compression settings on Images. `storage` also gets the way to the
 * fourth tab, "Your own storage", for the row under its usage. That tab shows
 * only behind the flag of decision 8 (ownStorageRelease.ts;
 * docs/contrib/own-storage.md, O7), or for an account that already has a
 * record (ownRecordHere, ownStorageRelease.ts): a release that carries the
 * code with the setting hidden (the one the floor is raised to) still lets
 * this device take part in a storage another device set up, enter its
 * secret and see its state.
 * Spec: docs/internal/specs/image-quality-handoff.md (section 9)
 */
export function StoragePane({
  initialTab,
  storage,
  usage,
  images,
  own,
}: {
  initialTab?: string;
  storage: (actions: { openUsage: () => void; openImages: () => void; openOwn?: () => void }) => ReactNode;
  usage: ReactNode;
  images: ReactNode;
  /** The fourth tab, or a function that draws it with the way to Usage (fig 11b's largest files). */
  own?: ReactNode | ((actions: { openUsage: () => void }) => ReactNode);
}) {
  const { t } = useTranslation(['notes', 'settings']);
  const [section, setSection] = usePaneTab<Section>('storage', resolveSection(initialTab));
  useEffect(() => {
    setSection(resolveSection(initialTab));
  }, [initialTab, setSection]);
  const open = useOwnStorageOpen();
  const showOwn = (open || ownRecordHere()) && Boolean(own);
  // The Images and Usage tabs carry search ids so Settings search lands on them.
  const tabs = [
    { id: 'storage', setting: undefined, label: t('notes:settings.storageLabel'), Icon: Database },
    { id: 'usage', setting: 'storage.usage', label: t('settings:storage.usage.tab'), Icon: ChartPieSlice },
    { id: 'images', setting: 'storage.images', label: t('notes:settings.imagesLabel'), Icon: ImageIcon },
    ...(showOwn ? [{ id: 'own', setting: 'storage.own', label: t('settings:ownStorage.title'), shortLabel: t('settings:ownStorage.tabShort'), Icon: HardDrives, beta: true }] as const : []),
  ] as const;
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <SettingsTabStrip className="shrink-0 px-4 sm:px-6">
        {tabs.map((tab) => {
          const { id, setting, label, Icon } = tab;
          const beta = 'beta' in tab && tab.beta;
          const labelNode = 'shortLabel' in tab ? <SettingsTabLabel full={label} short={tab.shortLabel} /> : label;
          return (
            <button
              key={id}
              type="button"
              data-setting={setting}
              aria-pressed={section === id}
              onClick={() => setSection(id)}
              className={settingsTabClass(section === id)}
            >
              <Icon className="shrink-0 text-accent" aria-hidden="true" />
              {beta ? (
                <span className="min-w-0 inline-flex items-center justify-center gap-1">
                  {labelNode}
                  <Flask className="shrink-0 text-success" aria-hidden="true" />
                </span>
              ) : (
                <span className="min-w-0">{labelNode}</span>
              )}
            </button>
          );
        })}
      </SettingsTabStrip>
      {section === 'storage'
        ? storage({ openUsage: () => setSection('usage'), openImages: () => setSection('images'), openOwn: showOwn ? () => setSection('own') : undefined })
        : section === 'usage'
          ? usage
          : section === 'own' && showOwn
            ? typeof own === 'function' ? own({ openUsage: () => setSection('usage') }) : own
            : images}
    </div>
  );
}
