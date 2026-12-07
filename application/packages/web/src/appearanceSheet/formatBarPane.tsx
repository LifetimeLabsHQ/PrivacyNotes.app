import { Suspense } from 'react';
import { lazyPart } from '../chunkLoad';
import type { FormatBarBoardProps } from '../FormatBarBoard';
import { ArrowCounterClockwise, Toolbox, TextT, Scribble } from '../icons';
import { EYEBROW_ICON_ROW, EyebrowGlyph, ResetDefaultsButton, SETTINGS_EYEBROW, SETTINGS_HELP, SettingsTabStrip, settingsTabClass } from '../settingsUI';
import { Button, ButtonRow, IconUpgrade, ProMark } from '../ui';
import type { SheetT } from './types';

const FormatBarBoard = lazyPart(() => import('../FormatBarBoard').then((m) => m.FormatBarBoard));

/**
 * Settings > Toolbar: the board that arranges the note format bar or the
 * drawing toolbar, under the tab that names the bar.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function formatBarPane({ t, isPro, formatBar, barTab, setBarTab }: {
  t: SheetT;
  isPro: boolean;
  formatBar?: FormatBarBoardProps;
  barTab: 'typing' | 'drawing';
  setBarTab: (next: 'typing' | 'drawing') => void;
}) {
  // One board for the bar the tab names; the bar position above it is
  // the same for both, because the drawing toolbar sits where the
  // format bar does.
  const board = formatBar && (barTab === 'drawing' && formatBar.drawing
    ? { ...formatBar.drawing, position: formatBar.position, onPositionChange: formatBar.onPositionChange }
    : formatBar);
  return (
    <div className="flex-1 min-h-0 flex flex-col text-pn">
      {formatBar?.drawing && (
        <SettingsTabStrip role="tablist" aria-label={t('notes:settings.formatBarLabel')} className="shrink-0 px-4 sm:px-6">
          {([
            ['typing', t('appearance.toolbarTabTyping'), <TextT key="i" aria-hidden="true" />],
            ['drawing', t('notes:newMenu.drawing'), <Scribble key="i" aria-hidden="true" />],
          ] as const).map(([id, label, icon]) => (
            <button key={id} type="button" data-setting={`formatBar.${id}`} role="tab" aria-selected={barTab === id}
              onClick={() => setBarTab(id)} className={settingsTabClass(barTab === id)}>
              {icon}
              <span>{label}</span>
            </button>
          ))}
        </SettingsTabStrip>
      )}
    <div className="flex-1 min-h-0 overflow-y-auto">
      {board && (
        <>
          <div data-setting="appearance.formatBar" className="px-6 pt-4">
            <Suspense fallback={null}>
              <FormatBarBoard
                key={barTab}
                {...board}
                // Under the free bar position, so the Pro mark covers
                // only the arranging. Keyed on the plan, not on the
                // unlock, so the demo still labels it.
                heading={
                  // Two columns: the heading and its note, and the
                  // reset for the arrangement it heads. A free draft
                  // shows Discard at the foot instead.
                  <div className="pt-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-[13rem] flex-1">
                      <div className={`${SETTINGS_EYEBROW} ${EYEBROW_ICON_ROW}`}>
                        <EyebrowGlyph icon={Toolbox} />
                        {t('editor:formatBar.arrangeTitle')}
                        {!isPro && <ProMark />}
                      </div>
                      {/* The Markdown view draws a fixed bar this board
                          does not arrange (GitHub #493). */}
                      {board === formatBar && <p className={`${SETTINGS_HELP} mt-1`}>{t('editor:formatBar.markdownViewNote')}</p>}
                    </div>
                    {!board.previewing && (
                      <ResetDefaultsButton key={`formatBar.${barTab}`} className="shrink-0" onReset={() => board.onUpdate(() => null)} />
                    )}
                  </div>
                }
              />
            </Suspense>
          </div>
          {/* A free account's draft: Discard takes the place of Reset, and
              the upgrade door sits in the same row, so the tab does not
              grow. At rest the row carries one quiet invitation.
              Spec: docs/internal/specs/format-bar.md (section 5) */}
          <div className="px-6 pb-4">
            {board.previewing ? (
              <ButtonRow className="pt-4">
                <Button
                  icon={<ArrowCounterClockwise aria-hidden="true" />}
                  onClick={board.onDiscard}
                >
                  {t('editor:formatBar.discard')}
                </Button>
                <Button
                  variant="upgrade"
                  icon={<IconUpgrade size={15} />}
                  onClick={board.onKeep}
                >
                  {t('editor:formatBar.keepLayout')}
                </Button>
              </ButtonRow>
            ) : (
              board.locked && <p className="pt-3 text-small text-pn-muted">{t('editor:formatBar.tryIt')}</p>
            )}
          </div>
        </>
      )}
    </div>
    </div>
  );
}
