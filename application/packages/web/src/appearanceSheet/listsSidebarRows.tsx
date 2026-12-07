import type { ReactNode } from 'react';
import { Trans } from 'react-i18next';
import { DotsThreeOutlineVertical, PILLAR_GLYPHS, type Icon } from '../icons';
import { SETTINGS_HELP } from '../settingsUI';
import type { View } from '../views';
import type { SheetT } from './types';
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
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function listsSidebarRows({ t, hiddenViews, hiddenInAll, archivedInAll, onToggleHidden, onViewOrderChange }: {
  t: SheetT;
  hiddenViews: View[];
  hiddenInAll: View[];
  archivedInAll: boolean;
  onToggleHidden: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  onViewOrderChange: (order: View[]) => void;
}) {
  const sidebarRows = (
    <>
      {/* Sidebar - two settings in one table. "In sidebar" decides which
          rows the rail draws; "In All" decides which item types the All
          list holds. They look like one setting and are not: seeing Vault
          ticked in one column and clear in the other is the whole point,
          and two stacked lists would hide it. Both are also one click away
          in the rail itself (the eye on the Content caption, the funnel in
          the All row) - the same field shown twice, exactly as the
          List/Grid choice already is.
          Spec: docs/internal/specs/sidebar-views.md */}
      <div data-setting="appearance.sidebar" className="py-3">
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
        <table className="mt-2.5 w-full text-body">
          <thead>
            {/* No fixed column widths. `w-full` on the label column means
                "absorb whatever is left", so the two option columns take
                exactly what their own header needs in whatever language it
                is written - de "In der Seitenleiste" is three times the
                English, and a px number here would be right in one
                catalogue and wrong in half the others. From lg the headers
                stay on one line; below it they wrap, because the pane is a
                push stack down there and three nowrap columns would run off
                its edge. `align-bottom` keeps a wrapped header on the same
                baseline as a single-line one. */}
            <tr className="align-bottom text-small font-semibold text-accent">
              <th className="text-start pb-1.5 w-full" />
              {/* Both headers carry a glyph. The All column takes the All
                  pillar's own icon, the same one on its row in the rail, so
                  the picture carries the link faster than the word. The
                  sidebar column has no pillar to borrow from, so it takes
                  the three-dot stack, which reads as a list of rows. The
                  Sidebar glyph itself was tried here and dropped: at 13px
                  its panel-and-divider detail turns to mush. One
                  bare header beside one iconed header looked like a
                  mistake. Neither icon sets its own colour: the header row
                  is accent already. */}
              <th className="pb-1.5 px-2 lg:whitespace-nowrap">
                <span className="inline-flex items-center justify-center gap-1.5">
                  <DotsThreeOutlineVertical className="shrink-0" aria-hidden="true" />
                  {t('settings:appearance.custom.seed.sidebar')}
                </span>
              </th>
              <th className="pb-1.5 px-2 lg:whitespace-nowrap">
                <span className="inline-flex items-center justify-center gap-1.5">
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
            onToggleHidden={onToggleHidden}
            onViewOrderChange={onViewOrderChange}
          />
        </table>
      </div>
    </>
  );
  return sidebarRows;
}
