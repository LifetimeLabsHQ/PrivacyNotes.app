import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { proUnlocked } from './demo';
import { activeLocale } from './i18n';
import { loadLocalSettings, saveLocalSettings } from './userSettings';
import { Modal } from './ui';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES, PasswordGenerator, initialGeneratorTab, type GeneratorTabs } from './PasswordGeneratorPanel';
import type { GeneratorTab } from './passwordGen';

/** The generator in a centred dialog with a backdrop; Escape and the backdrop close it. */
export function PasswordGeneratorModal({ isPro, onOpenUpgrade, onGenerate, onClose, initialMode, tabs, siteHint }: {
  isPro: boolean | null;
  onOpenUpgrade: () => void;
  onGenerate?: (value: string, kind: 'password' | 'username') => void;
  onClose: () => void;
  initialMode?: GeneratorTab;
  tabs?: GeneratorTabs;
  siteHint?: string;
}) {
  const { t } = useTranslation('auth');
  const initial = loadLocalSettings().pwGen;
  const [tab, setTab] = useState<GeneratorTab>(() => initialGeneratorTab(initialMode, initial, proUnlocked(isPro), tabs));
  const TabIcon = GENERATOR_TAB_ICONS[tab];
  return createPortal(
    <Modal
      onClose={onClose}
      icon={<TabIcon />}
      title={t(GENERATOR_TAB_TITLES[tab])}
      header="bar"
      className="max-w-[26rem] max-h-full flex flex-col overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-1">
        <PasswordGenerator
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          onGenerate={onGenerate}
          initial={initial}
          initialMode={initialMode}
          tabs={tabs}
          siteHint={siteHint}
          locale={activeLocale()}
          onTabChange={setTab}
          onSave={(pwGen) => saveLocalSettings({ ...loadLocalSettings(), pwGen })}
        />
      </div>
    </Modal>,
    document.body,
  );
}
