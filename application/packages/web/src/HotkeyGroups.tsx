/**
 * A list of hotkey groups in the printed cheat sheet's layout: one key cap
 * per key, "/" between alternatives, two columns once there is room (a
 * container query, so the copy embedded in Settings follows its own width).
 * Settings > Hotkeys (HotkeysPane.tsx) and the drawing canvas's own list
 * (drawing/DrawingHotkeys.tsx) both draw through it, translating each group
 * and row label while the printable cheat sheet stays in English.
 */
import { useTranslation } from 'react-i18next';
import { Keyboard } from './icons';
import { Kbd } from './ui';
import { EYEBROW_ICON_ROW, EyebrowGlyph, SETTINGS_EYEBROW } from './settingsUI';
import { DESKTOP_APP, KEY_OS } from './shortcutMatch';
import { rowCaps, rowText, type HotkeyGroup } from './hotkeysData';

export function HotkeyGroups({ groups }: { groups: readonly HotkeyGroup[] }) {
  const { t } = useTranslation('common');
  return (
    <div className="@container">
      <div className="@2xl:columns-2 @2xl:gap-8">
        {groups.map((g) => {
          const rows = g.rows.filter((r) => rowCaps(r, KEY_OS, DESKTOP_APP).length > 0);
          if (rows.length === 0) return null;
          return (
            <section key={g.i18nKey} className="break-inside-avoid pb-6">
              <h3 className={`${SETTINGS_EYEBROW} ${EYEBROW_ICON_ROW} mb-2`}>
                <EyebrowGlyph icon={Keyboard} />
                {t(g.titleKey ?? `hotkeys.groups.${g.i18nKey}`)}
              </h3>
              <div className="divide-y divide-divider">
                {rows.map((r) => (
                  <div key={r.i18nKey} className="flex items-center justify-between py-1.5 gap-4">
                    <span className="min-w-0 text-pn-soft">{t(r.labelKey ?? `hotkeys.actions.${r.i18nKey}`)}</span>
                    <span className="inline-flex shrink-0 flex-wrap items-center justify-end gap-1" dir="ltr" aria-label={rowText(r, KEY_OS, DESKTOP_APP)}>
                      {rowCaps(r, KEY_OS, DESKTOP_APP).map((part, j) => (
                        typeof part === 'string'
                          ? <span key={j} className="text-meta text-pn-muted" aria-hidden="true">{part}</span>
                          : <span key={j} className="inline-flex gap-0.5 whitespace-nowrap" aria-hidden="true">{part.map((k, n) => <Kbd key={n}>{k}</Kbd>)}</span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
