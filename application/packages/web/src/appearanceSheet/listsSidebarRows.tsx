import type { ReactNode } from 'react';
import { Trans } from 'react-i18next';
import { DotsThreeOutlineVertical, PILLAR_GLYPHS, Stack, type Icon } from '../icons';
import { SETTINGS_HELP } from '../settingsUI';
import { Button, Callout } from '../ui';
import type { View } from '../views';
import type { SheetT, ShellT } from './types';
import { SidebarViewsBody } from './SidebarViewsBody';

/** A glyph welded to the word it labels, for a heading that names a column.
    Trans clones this and replaces only the children, so `icon` survives. */
function IconWord({ icon: Glyph, children }: { icon: Icon; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Glyph className="text-accent shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

/**
 * Settings > Lists > Sidebar and All: the table of sidebar rows and of the
 * item types the All list holds.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
 */
export function listsSidebarRows({ t, tShell, hiddenViews, hiddenInAll, archivedInAll, spacesOn = false, onOpenSpacesTab, onToggleHidden, onViewOrderChange }: {
  t: SheetT;
  tShell: ShellT;
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  spacesOn?: boolean;
  onOpenSpacesTab?: () => void;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  onViewOrderChange: (order: View[]) => void;
}) {
  const sidebarRows = (
    <>
      <div data-setting="appearance.sidebar" className="@container py-3">
        {/* The heading names the two columns using the two glyphs the column
            headers carry, so the words below are already recognisable. Each
            glyph is bound to its word by a Trans tag rather than dropped in
            at a fixed offset: word order moves between languages, and the
            pair has to move with it. */}
        <p className="text-body font-medium flex items-center gap-1.5">
          <Trans
            i18nKey="settings:appearance.sidebarTitle"
            components={{
              sb: <IconWord icon={DotsThreeOutlineVertical} />,
              all: <IconWord icon={PILLAR_GLYPHS.all} />,
            }}
          />
        </p>
        <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.sidebarDesc')}</p>
        {spacesOn && (
          <div className="mt-2.5">
            <Callout
              tone="info"
              action={onOpenSpacesTab ? (
                <Button variant="secondary" icon={<Stack aria-hidden="true" />} onClick={onOpenSpacesTab}>
                  {tShell('spaces.manageSpaces')}
                </Button>
              ) : undefined}
            >
              {tShell('spaces.sidebarManagedInSpaces')}
            </Callout>
          </div>
        )}
        <table className="mt-2.5 w-full border-separate border-spacing-0 text-body">
          <thead>
            {/* Let translated headers size their columns and wrap below lg to fit the pane. */}
            <tr className="align-bottom text-small font-semibold text-accent">
              <th className="sticky top-0 z-10 bg-surface-2 border-b border-divider text-start pt-1.5 pb-1.5 w-full" />
              {/* The dots stay legible at sizes where the sidebar divider disappears. */}
              <th className="sticky top-0 z-10 bg-surface-2 border-b border-divider pt-1.5 pb-1.5 px-1.5 sm:px-2 lg:whitespace-nowrap">
                <span className="inline-flex items-center justify-center gap-1 sm:gap-1.5">
                  <DotsThreeOutlineVertical className="shrink-0" aria-hidden="true" />
                  {t('settings:appearance.custom.seed.sidebar')}
                </span>
              </th>
              <th className="sticky top-0 z-10 bg-surface-2 border-b border-divider pt-1.5 pb-1.5 px-1.5 sm:px-2 lg:whitespace-nowrap">
                <span className="inline-flex items-center justify-center gap-1 sm:gap-1.5">
                  <PILLAR_GLYPHS.all className="shrink-0" aria-hidden="true" />
                  {t('shell:tagsRail.allItems')}
                </span>
              </th>
            </tr>
          </thead>
          <SidebarViewsBody
            hiddenViews={hiddenViews}
            hiddenInAll={hiddenInAll}
            archivedInAll={archivedInAll}
            spacesOn={spacesOn}
            onToggleHidden={onToggleHidden}
            onViewOrderChange={onViewOrderChange}
          />
        </table>
      </div>
    </>
  );
  return sidebarRows;
}
