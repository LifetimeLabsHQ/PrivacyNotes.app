import { cloneElement, isValidElement, type ComponentType, type CSSProperties, type Dispatch, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import { Trans } from 'react-i18next';
import type { LocalNote } from '../db';
import type { IconProps } from '../icons';
import type { AppendTaskPreviews, CommonT, QuickSwitcherProps, Row, ShellT } from './types';
import { LINES_JOIN, SYNTAX } from './types';
import { appendLabel } from './taskCapture';
import { positiveSearchText } from '../search/lazySearch';
import { Highlighted, ResultText } from '../search/Highlights';
import { ACCENT_TONE, FILTER_TONE, GROUP_ICONS, Glyph, ItemIcon, optionId, sentenceOf, toneOf } from './parts';
import { isVaultItemType } from '../vaultExpiry';
import { editedAtOf } from '../notesViewUtils';
import { HELP_PREFIX, quotePart, transformBeforeAppend } from '../switcherQuery';
import { typeGlyph } from '../NoteRow';
import { plainWordsHint, replaceShorthandWithPlain } from '../quickAdd';
import { taskPriorityLabel, taskPriorityToneClass } from '../taskPrioritySyntax';
import { formatTaskReading, formatTaskReminderLabel, formatTaskRepeatLabel } from '../taskReminderText';
import { formatDay, formatRelative, relativeDayName, toLocalIso } from '../intlFormat';
import { dayNumber } from '../schedule';
import { countDays } from '../dayCount';
import { ArrowElbowDownRight, ArrowSquareOut, BellSimple, BookOpenText, CalendarBlank, CalendarDot, CaretRight, Check, Copy, DotsThreeOutlineVertical, Eye, Flag, Globe, MagnifyingGlass, MapPin, NotePencil, Paragraph, PencilSimple, Plus, Prohibit, PushPin, Repeat, Ruler, Sparkle } from '../icons';
import { loremPreview, loremShorthand } from '../loremIpsum';
import { HoverLabel } from '../HoverLabel';
import { keyText, sectionKeyText } from '../shortcutMatch';
import { tabOf } from '../settingsSearch/SettingsSearchResults';
import { FolderGlyph, TagGlyph } from '../looks/LookGlyph';
import { TOUCH_TARGET } from '../touchTarget';
import { Badge, IconButton, Kbd, ProMark } from '../ui';

export type RowRenderContext = {
  at: number;
  /** Mod is held: the first nine rows show the key that opens them (ninjaPickIndex). */
  pickHints?: boolean;
  ranked: boolean;
  currentItemId?: string;
  previewAt: (i: number) => LocalNote | null;
  showPreview: (i: number) => void;
  isTouch: boolean;
  folderPath: (f: { parentId: string | null }) => string;
  action: 0 | 1;
  setAction: (which: 0 | 1) => void;
  hover: (i: number, e: { clientX: number; clientY: number }) => void;
  open: (i: number, inTab: boolean, edit?: boolean) => void;
  t: CommonT;
  tShell: ShellT;
  lookOf: (n: LocalNote) => { toneStyle: CSSProperties | undefined; rowStyle: CSSProperties | undefined };
  moreFor: (i: number) => (() => void) | undefined;
  appendTaskPreviews: AppendTaskPreviews | null;
  quickAdd: QuickSwitcherProps['quickAdd'];
  onClose: QuickSwitcherProps['onClose'];
  setQuery: Dispatch<SetStateAction<string>>;
  sectionOf: QuickSwitcherProps['sectionOf'];
  titleOf: QuickSwitcherProps['titleOf'];
  forceNewTab: boolean;
  linkOf: QuickSwitcherProps['linkOf'];
  daySection: QuickSwitcherProps['daySection'];
  countBoth: boolean;
  webAddress: string | null;
  filesSection: QuickSwitcherProps['filesSection'];
  markdown: QuickSwitcherProps['markdown'];
  sectionIcons: QuickSwitcherProps['sectionIcons'];
  sectionLabels: Map<string, string>;
  settingsReady: boolean;
  q: string;
  searchKeys: string;
  listSearch: QuickSwitcherProps['listSearch'];
};

function renderOption(
  ctx: RowRenderContext,
  i: number,
  key: string,
  RowIcon: ComponentType<IconProps> | ReactNode | undefined,
  title: ReactNode,
  detail: ReactNode,
  opts: { example?: boolean; meta?: string; keys?: string; accent?: boolean; tone?: string; toneStyle?: CSSProperties; rowStyle?: CSSProperties; strong?: boolean; dual?: 'link' | 'help'; more?: () => void; ownText?: 'title' | 'both'; wrapDetail?: boolean } = {},
) {
  const { at, action, setAction, hover, open, t, tShell } = ctx;
  const selected = i === at;
  const compact = opts.ownText === 'title' && !opts.dual;
  const previewItem = (selected || ctx.isTouch) && opts.more ? ctx.previewAt(i) : null;
  const pickHint = ctx.pickHints && i < 9 ? sectionKeyText(i + 1) : '';
  // The "Search everything" row wears an accent title: it is the one row
  // that is not a jump but a search of the text of every item.
  // An item's title is bold, as in the list; a command or a setting is not.
  const { keys, accent, tone = ACCENT_TONE, toneStyle, rowStyle, strong } = opts;
  return (
    <div
      key={key}
      id={optionId(i)}
      data-ninja-row={key}
      role="option"
      aria-selected={selected}
      onMouseMove={(e) => hover(i, e)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => open(i, e.altKey)}
      style={rowStyle}
      className={`relative mx-1.5 flex items-center gap-3 rounded-md px-2 py-1.5 cursor-pointer ${selected ? 'bg-accent/10 before:absolute before:inset-y-1.5 before:start-0 before:w-[3px] before:rounded-full before:bg-accent' : ''}`}
    >
      {opts.example ? title : (
        <>
          <span className={`flex w-7 h-7 shrink-0 items-center justify-center rounded-md ${tone}`} style={toneStyle} aria-hidden="true">
            {/* A component, or a ready-made glyph redrawn at the tile's size. */}
            {isValidElement(RowIcon) ? cloneElement(RowIcon as ReactElement<IconProps>, { size: 16 }) : RowIcon ? <Glyph as={RowIcon as ComponentType<IconProps>} /> : null}
          </span>
          <div className={`min-w-0 flex-1 ${compact ? 'sm:flex sm:items-center sm:gap-3' : ''}`}>
            {/* An item's own words take their own direction, as the list's title
                does: an Arabic title right-aligned under an English interface. */}
            <div dir={opts.ownText ? 'auto' : undefined} className={`sm:truncate max-sm:line-clamp-2 max-sm:[overflow-wrap:anywhere] text-body leading-5 ${accent ? 'font-medium text-accent' : 'text-pn'} ${strong ? 'font-semibold' : ''}`}>{title}</div>
            {detail && <div dir={opts.ownText === 'both' ? 'auto' : undefined} className={`${opts.wrapDetail ? 'whitespace-normal [overflow-wrap:anywhere]' : 'truncate'} text-small leading-4 text-pn-muted ${compact ? 'sm:ms-auto sm:max-w-[45%] sm:shrink-0' : ''}`}>{detail}</div>}
          </div>
        </>
      )}
      {previewItem && (
        <IconButton
          label={t('quickSwitcher.preview')}
          keys={ctx.isTouch ? undefined : document.dir === 'rtl' ? '←' : '→'}
          tabIndex={-1}
          className="!h-7 !w-7 [@media(hover:none)]:-mx-3 [@media(hover:none)]:-my-1.5"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => { e.stopPropagation(); ctx.showPreview(i); }}
        >
          <Eye aria-hidden="true" />
        </IconButton>
      )}
      {opts.meta && <span className="hidden sm:block max-w-[28%] truncate text-small text-pn-muted">{opts.meta}</span>}
      {/* The item's own menu, as Tab lists it: a touch screen has no Tab,
          so every item row shows the button there; a pointer sees it on
          the selected row. */}
      {opts.more && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            opts.more!();
          }}
          aria-label={tShell('selectionToolbar.more')}
          className={`${selected ? 'inline-flex' : 'hidden [@media(hover:none)]:inline-flex'} h-7 w-8 sm:w-auto sm:max-w-[28%] shrink-0 items-center justify-center gap-1.5 rounded-md text-small text-pn-muted hover:text-pn hover:bg-pn/5 ${TOUCH_TARGET} [@media(hover:none)]:-me-2 [@media(hover:none)]:-my-1.5`}
        >
          <DotsThreeOutlineVertical className="sm:[@media(hover:hover)]:hidden" aria-hidden="true" />
          <span className="hidden sm:[@media(hover:hover)]:inline-flex items-center gap-1.5 min-w-0">
            <Kbd variant="keycap">Tab</Kbd><span className="truncate">{t('quickSwitcher.actions')}</span>
          </span>
        </button>
      )}
      {pickHint ? (
        <Kbd variant="keycap" aria-hidden="true" data-ninja-pick="">{pickHint}</Kbd>
      ) : opts.dual ? (
        // A bookmark (Edit + Open) or Help hit (Read + Open), the one Enter
        // runs marked. On narrow mobile screens (< sm) only the icon renders
        // so titles keep room; HoverLabel gives desktop hover and 400ms
        // touch-hold tooltips for the action name.
        <span className={`shrink-0 items-center gap-1 ${selected ? 'flex' : 'hidden [@media(hover:none)]:flex'}`}>
          {([1, 0] as const).map((which) => {
            const actionLabel = which === 1
              ? (opts.dual === 'help' ? t('shell:contacts.open') : t('actions.edit'))
              : (opts.dual === 'help' ? t('quickSwitcher.readHelp') : t('shell:contacts.open'));
            return (
              <HoverLabel key={which} label={actionLabel} position="above-end" className="flex">
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={actionLabel}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => selected && setAction(which)}
                  onClick={(e) => {
                    e.stopPropagation();
                    open(i, false, which === 1);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md border max-sm:h-8 max-sm:w-8 max-sm:px-0 sm:px-1.5 sm:py-0.5 text-small transition cursor-pointer ${
                    selected && action === which ? 'border-accent text-accent-strong bg-accent/10' : 'border-pn-muted/50 text-pn-soft hover:text-pn hover:border-pn-muted'
                  }`}
                >
                  {which === 1
                    ? (opts.dual === 'help' ? <ArrowSquareOut aria-hidden="true" /> : <PencilSimple aria-hidden="true" />)
                    : (opts.dual === 'help' ? <Eye aria-hidden="true" /> : <ArrowSquareOut aria-hidden="true" />)}
                  <span className="max-sm:hidden">{actionLabel}</span>
                  <Kbd variant="keycap" aria-hidden="true" className="[@media(hover:none)]:hidden">{which === 1 ? '⇧↵' : '↵'}</Kbd>
                </button>
              </HoverLabel>
            );
          })}
        </span>
      ) : (keys || selected || opts.example) && (
        <Kbd variant="keycap" aria-hidden="true" className={`[@media(hover:none)]:hidden ${opts.example && !selected ? 'invisible' : ''}`}>{selected || opts.example ? '↵' : keys}</Kbd>
      )}
    </div>
  );
}

function quoteButtons({ tShell, setQuery }: RowRenderContext, parts: AppendTaskPreviews['parts'], append: boolean) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 align-middle">
      {parts.map((part, k) => (
        <button
          key={k}
          type="button"
          title={tShell('quickAdd.keepAsText')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            const quote = (text: string) => quotePart(text, part.text);
            setQuery((cur) => append ? transformBeforeAppend(cur, quote) : quote(cur));
          }}
          className="min-w-0 max-w-full rounded bg-accent/15 px-1 text-start text-meta text-accent-strong hover:bg-accent/25 [overflow-wrap:anywhere]"
        >
          {part.text}
        </button>
      ))}
    </span>
  );
}

function plainHintButton({ tShell, setQuery }: RowRenderContext, words: string, apply: (query: string) => string) {
  return (
    <span className="mt-0.5 block whitespace-normal">
      <button
        type="button"
        title={tShell('quickAdd.plainHintApply')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          setQuery(apply);
        }}
        className="text-start text-meta text-pn-muted hover:text-accent transition"
      >
        {tShell('quickAdd.plainHint', { words })}
      </button>
    </span>
  );
}

function renderAppendTaskDetail(ctx: RowRenderContext, lines: string[], selected: boolean): ReactNode {
  const { appendTaskPreviews, t, quickAdd, onClose } = ctx;
  if (!appendTaskPreviews || !appendTaskPreviews.hasAny) {
    return appendTaskPreviews
      ? appendTaskPreviews.items.map((x) => x.plain).join(LINES_JOIN)
      : lines.join(LINES_JOIN);
  }
  const { items, today, parts, plainHint } = appendTaskPreviews;
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-1 gap-y-1">
        {items.map((item, k) => {
          const p = item.preview;
          const title = p ? p.parsed.title.trim() : item.plain;
          const repeatText = p?.reminder?.repeat ? formatTaskRepeatLabel(p.reminder.repeat, t) : '';
          return (
            <span key={k} className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1">
              {k > 0 && <span aria-hidden="true">{LINES_JOIN.trim()}</span>}
              <span>{title}</span>
              {p?.priority && (
                <span className={`pn-task-priority-chip !cursor-default ${taskPriorityToneClass(p.priority)}`}>
                  <Flag weight="fill" className="pn-task-priority-ico" aria-hidden="true" />
                  <span>{taskPriorityLabel(p.priority)}</span>
                </span>
              )}
              {p?.reminder && (
                <span className={`${p.reminder.time ? 'pn-task-reminder-chip' : 'pn-task-date-chip'} !cursor-default`}>
                  {p.reminder.time
                    ? <BellSimple className="pn-task-reminder-ico" aria-hidden="true" />
                    : <CalendarBlank className="pn-task-reminder-ico" aria-hidden="true" />}
                  <span>{formatTaskReminderLabel(p.reminder, today)}</span>
                  {repeatText && (
                    <>
                      <span className="opacity-60" aria-hidden="true">·</span>
                      <Repeat className="pn-task-reminder-ico" aria-hidden="true" />
                      <span>{repeatText}</span>
                    </>
                  )}
                </span>
              )}
              {!p?.reminder?.time && item.lockedReminder && selected && quickAdd?.onUpgradeAlerts && (
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                    quickAdd.onUpgradeAlerts!();
                  }}
                  className="pn-task-reminder-chip"
                >
                  <BellSimple className="pn-task-reminder-ico" aria-hidden="true" />
                  <span>{formatTaskReminderLabel(item.lockedReminder, today)}</span>
                  <ProMark />
                </button>
              )}
            </span>
          );
        })}
        {selected && parts.length > 0 && quoteButtons(ctx, parts, true)}
      </span>
      {selected && plainHint && plainHintButton(ctx, plainHint, (cur) =>
        transformBeforeAppend(cur, (head) =>
          items.reduce((acc, x) => (x.preview ? replaceShorthandWithPlain(acc, x.preview.parsed) : acc), head),
        ),
      )}
    </>
  );
}

export function renderSwitcherRow(row: Row, i: number, ctx: RowRenderContext): ReactNode {
  const {
    at, t, tShell, quickAdd, lookOf, moreFor, sectionOf, titleOf, forceNewTab, linkOf,
    daySection, countBoth, webAddress, filesSection, markdown, sectionIcons, sectionLabels,
    settingsReady, q, searchKeys, listSearch,
  } = ctx;
  const option = (
    idx: number,
    key: string,
    RowIcon: ComponentType<IconProps> | ReactNode | undefined,
    title: ReactNode,
    detail: ReactNode,
    opts?: Parameters<typeof renderOption>[6],
  ) => renderOption(ctx, idx, key, RowIcon, title, detail, opts);

  if (row.kind === 'item') {
    const view = sectionOf(row.n);
    const folder = row.n.folderId && ctx.folderPath({ parentId: row.n.folderId });
    const icon = isVaultItemType(row.n.type) ? typeGlyph(row.n.type).Icon : view?.icon;
    return option(
      i,
      row.n.id,
      <ItemIcon noteId={row.n.id} fallback={icon} />,
      <>
        {row.n.starred === 1 && <PushPin className="inline me-1 text-accent" aria-label={tShell('tagsRail.pinned')} />}
        <Highlighted text={titleOf(row.n)} mark={row.m} />
      </>,
      <>
        {row.from && (
          <>
            <span className="me-1 inline-flex align-[-2px]" aria-hidden="true">
              {isValidElement(row.from.glyph) ? cloneElement(row.from.glyph as ReactElement<IconProps>, { size: 13 }) : row.from.glyph}
            </span>
            <bdi className="font-medium text-pn-soft">{row.from.name}</bdi>
            {' · '}
          </>
        )}
        {folder ? <bdi>{folder}</bdi> : view?.label}
        {folder || view?.label ? ' · ' : ''}
        {/* An archived item is out of the lists, so its row says so. */}
        {row.n.archived === 1 ? `${t('notes:noteRow.archived')} · ` : ''}
        {row.n.id === ctx.currentItemId ? t('quickSwitcher.current') : formatRelative(editedAtOf(row.n))}
      </>,
      { tone: toneOf(row.n.type), ...lookOf(row.n), strong: true, dual: !forceNewTab && !!linkOf?.(row.n) ? 'link' : undefined, more: moreFor(i), ownText: 'title' },
    );
  }
  if (row.kind === 'text') {
    const view = sectionOf(row.n);
    // The line that holds the query, where the title would show the date.
    return option(
      i,
      `text:${row.n.id}`,
      <ItemIcon noteId={row.n.id} fallback={isVaultItemType(row.n.type) ? typeGlyph(row.n.type).Icon : view?.icon} />,
      <ResultText text={titleOf(row.n)} query={positiveSearchText(row.correctedQuery ?? q, 'title')} />,
      row.meaning !== undefined
        ? <><Badge>{t('notes:search.matchedByMeaning')}</Badge> {row.meaning}</>
        : row.attachment !== undefined && row.snippet
        ? <><Badge><bdi>{row.attachment}</bdi></Badge> <span dir="auto"><Highlighted text={row.snippet.text} mark={row.snippet} /></span></>
        : row.place && row.snippet
        ? <><MapPin className="inline me-1 align-[-2px]" role="img" aria-label={t('notes:location.title')} /><Highlighted text={row.snippet.text} mark={row.snippet} /></>
        : row.snippet
        ? <Highlighted text={row.snippet.text} mark={row.snippet} />
        : <>{view?.label}{view?.label ? ' · ' : ''}{formatRelative(editedAtOf(row.n))}</>,
      { tone: toneOf(row.n.type), ...lookOf(row.n), strong: true, dual: !forceNewTab && !row.blobId && !!linkOf?.(row.n) ? 'link' : undefined, more: moreFor(i), ownText: row.snippet ? 'both' : 'title' },
    );
  }
  if (row.kind === 'day') {
    // How far the day is: "in 35 days", "3 days ago".
    const away = relativeDayName(dayNumber(row.day) - dayNumber(toLocalIso(new Date())));
    return option(i, `day:${row.day}`, CalendarDot, formatDay(row.day, 'weekdayDate'), [daySection?.label, away].filter(Boolean).join(' · '), { tone: toneOf('event') });
  }
  if (row.kind === 'count') {
    const days = countDays(row.from, row.to, countBoth).days;
    return option(
      i,
      `count:${row.from}:${row.to}`,
      Ruler,
      tShell('stats:wellness.week.range', { start: formatDay(row.from, 'weekdayDate'), end: formatDay(row.to, 'weekdayDate') }),
      tShell('stats:wellness.units.days', { count: days }),
      { tone: toneOf('event') },
    );
  }
  if (row.kind === 'formula') {
    return option(i, row.expression, null, (
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 sm:gap-x-3 sm:grid-cols-[2fr_3fr_auto]">
        <span className="text-body font-medium text-pn hyphens-auto [overflow-wrap:anywhere]">{t(row.label)}</span>
        <bdi dir="ltr" className="font-mono text-compact text-pn-soft [text-align:-webkit-match-parent] [text-align:match-parent] [overflow-wrap:anywhere] max-sm:row-start-2">
          {row.expression}
        </bdi>
        <bdi dir="ltr" className="inline-flex items-center gap-1.5 sm:gap-2 max-sm:col-start-2 max-sm:row-start-1 max-sm:row-span-2">
          <span className="text-body text-pn-muted">=</span>
          <span className="min-w-14 sm:min-w-16 rounded-md bg-success/10 px-1.5 py-0.5 text-center text-title font-semibold tabular-nums text-success">{row.result}</span>
        </bdi>
      </div>
    ), null, { example: true });
  }
  if (row.kind === 'calculation') {
    if (row.action === 'insert') return option(i, row.action, Paragraph, t('quickSwitcher.insertResult'), null);
    return option(i, row.action, Copy, <bdi dir="ltr" className="tabular-nums text-title">{row.result}</bdi>,
      t('quickSwitcher.copyResult'), { strong: true, tone: toneOf('journal') });
  }
  if (row.kind === 'lorem') {
    const amount = row.spec.unit === 'words'
      ? t('editor:wordCount.words', { count: row.spec.count, formatted: String(row.spec.count) })
      : t(`ninja.lorem.${row.spec.unit}`, { count: row.spec.count });
    const icon = row.action === 'copy' ? Copy : row.action === 'insert' ? Paragraph : NotePencil;
    const label = row.action === 'copy'
      ? tShell('vaultItem.copyField', { label: amount })
      : t(`ninja.lorem.${row.action}`, { amount });
    return option(
      i,
      `lorem:${row.action}:${row.spec.unit}:${row.spec.count}`,
      icon,
      label,
      loremPreview(row.spec),
      {
        keys: loremShorthand(row.spec),
        strong: true,
        ...(row.action === 'create' ? { tone: toneOf('note') } : {}),
      },
    );
  }
  if (row.kind === 'append') {
    const title = appendLabel(row.n, ctx, quickAdd, tShell);
    const label = row.asTasks
      ? tShell('quickAdd.addTasks', { count: row.lines.length, title })
      : tShell('quickAdd.addLine', { title });
    const richDetail = !(row.n.type === 'taskGroup' && row.readings) && row.asTasks && !!ctx.appendTaskPreviews?.hasAny;
    const detail = row.n.type === 'taskGroup' && row.readings
      ? row.readings.map(r => formatTaskReading(r, tShell)).join(LINES_JOIN)
      : row.asTasks ? renderAppendTaskDetail(ctx, row.lines, i === at) : row.lines.join(LINES_JOIN);
    return option(i, `append:${row.n.id}`, ArrowElbowDownRight, label, detail, { tone: toneOf(row.n.type), strong: true, wrapDetail: richDetail });
  }
  if (row.kind === 'appendHint') {
    return option(
      i,
      'append-hint',
      ArrowElbowDownRight,
      tShell('quickAdd.appendHint', { text: row.text }),
      tShell('quickAdd.appendHintDetail'),
      { keys: '>>' },
    );
  }
  if (row.kind === 'appendNone') {
    return option(i, 'append-none', ArrowElbowDownRight, tShell('quickAdd.appendNone'), tShell('quickAdd.appendNoneDetail'));
  }
  if (row.kind === 'appendBlocked') {
    return option(i, `append-blocked:${row.n.id}`, ArrowElbowDownRight, tShell('quickAdd.cannotAdd', { title: titleOf(row.n) }), tShell(`quickAdd.blocked.${row.why}`));
  }
  if (row.kind === 'appendNew') {
    const richDetail = !row.readings && !!ctx.appendTaskPreviews?.hasAny;
    return option(
      i,
      'append-new',
      typeGlyph('task').Icon,
      tShell('quickAdd.newListWith', { count: row.lines.length, title: row.title }),
      row.readings ? row.readings.map(r => formatTaskReading(r, tShell)).join(LINES_JOIN) : renderAppendTaskDetail(ctx, row.lines, i === at),
      { tone: toneOf('task'), strong: true, wrapDetail: richDetail },
    );
  }
  if (row.kind === 'make') {
    const { maker, text } = row;
    const type = tShell(`quickAdd.types.${maker.id}`);
    // Under "Save this link": the address is in the field, so the row names
    // what it does with it.
    const linkRow = (maker.takes === 'url' && !!text) || (maker.id === 'login' && !!webAddress);
    return option(
      i,
      `make-${maker.id}`,
      maker.glyph,
      linkRow ? type : text ? tShell('quickAdd.createNamed', { type, title: text }) : type,
      linkRow ? tShell(`quickAdd.linkDetail.${maker.id}`) : null,
      { tone: toneOf(maker.tone), strong: true, ...(maker.id === 'writeNote' ? { keys: keyText('newNote') } : {}) },
    );
  }
  if (row.kind === 'action') {
    const { item } = row;
    // The Pro word and the check that says which way a switch is set, as
    // the right-click menu draws them.
    return option(
      i,
      `action:${i}`,
      item.icon,
      <span className="inline-flex items-center gap-2">
        <span className={item.destructive ? 'text-danger' : undefined}>
          {row.label ? <Highlighted text={row.label} mark={row.m} /> : item.label}
        </span>
        {item.submenu && <CaretRight className="text-accent" aria-hidden="true" />}
        {item.pro && <ProMark />}
        {item.checked && <Check className="text-accent" aria-hidden="true" />}
      </span>,
      row.target ? <bdi>{row.target}</bdi> : null,
      { keys: item.shortcut?.startsWith('.') ? undefined : item.shortcut },
    );
  }
  if (row.kind === 'file') {
    const { f } = row;
    // A file inside a note names the note; a file that is its own item
    // needs only the section.
    return option(
      i,
      `file:${f.noteId}:${f.uuid}`,
      filesSection?.icon,
      <Highlighted text={f.name} mark={row.m} />,
      <>
        {[filesSection?.label, f.standalone ? '' : f.noteTitle].filter(Boolean).join(' · ')}
        {' · '}
        {formatRelative(f.editedAt)}
      </>,
      { tone: toneOf('file'), strong: true },
    );
  }
  if (row.kind === 'markdown') {
    // The folder path tells apart the files that share a name, as the
    // Markdown list's chip does.
    return option(
      i,
      `md:${row.e.relPath}`,
      markdown?.section?.icon,
      <Highlighted text={row.title} mark={row.m} />,
      [markdown?.section?.label, row.e.dir.replace(/\/$/, '')].filter(Boolean).join(' · '),
      { strong: true },
    );
  }
  if (row.kind === 'tag') {
    return option(
      i,
      `tag:${row.tag}`,
      <TagGlyph tag={row.tag} favorite={row.favorite} />,
      <Highlighted text={row.tag} mark={row.m} />,
      t('quickSwitcher.tagItems', { count: row.count }),
      { tone: FILTER_TONE },
    );
  }
  if (row.kind === 'untagged') {
    return option(
      i,
      'tag:untagged',
      Prohibit,
      <Highlighted text={row.label} mark={row.m} />,
      t('quickSwitcher.tagItems', { count: row.count }),
      { tone: FILTER_TONE },
    );
  }
  if (row.kind === 'folder') {
    return option(
      i,
      `folder:${row.id}`,
      <FolderGlyph folderId={row.id} />,
      <Highlighted text={row.name} mark={row.m} />,
      row.path || null,
      { tone: FILTER_TONE },
    );
  }
  if (row.kind === 'newFilter') {
    return option(
      i,
      `new:${row.scope}`,
      Plus,
      t(row.scope === 'tags' ? 'quickSwitcher.createTag' : 'quickSwitcher.createFolder', { name: row.name }),
      null,
      { tone: FILTER_TONE },
    );
  }
  if (row.kind === 'command') {
    const { entry } = row;
    // The Pro mark and the check of the right-click menu; a theme's tile is its stripes.
    return option(
      i,
      entry.id,
      entry.glyph ?? entry.icon ?? GROUP_ICONS[entry.group],
      entry.pro || entry.checked ? (
        <span className="inline-flex items-center gap-2">
          {/* One flex child: the mark splits the label into pieces, and the gap would open between them. */}
          <span><Highlighted text={entry.label} mark={row.m} /></span>
          {entry.pro && <ProMark />}
          {entry.checked && <Check className="text-accent" aria-hidden="true" />}
        </span>
      ) : <Highlighted text={entry.label} mark={row.m} />,
      entry.detail ?? null,
      { keys: entry.keys, meta: ctx.ranked && entry.group === 'goTo' ? t('palette.groups.goTo') : undefined, ...(entry.group === 'themes' ? { tone: 'overflow-hidden border border-divider' } : {}) },
    );
  }
  if (row.kind === 'setting') {
    const { hit } = row;
    // A section's own entry names no place but Settings.
    const place = hit.entry.isSection
      ? t('shell:contextMenu.settings')
      : [sectionLabels.get(hit.entry.section), tabOf(hit)].filter(Boolean).join(' · ');
    return option(
      i,
      hit.entry.id,
      sectionIcons[hit.entry.section],
      <>
        <Highlighted text={hit.label} mark={hit.why ? null : hit.mark} />
        {hit.entry.section === 'help' && <ArrowSquareOut className="inline ms-1.5 text-accent" aria-hidden="true" />}
      </>,
      <>
        {place}
        {hit.why && (
          <>
            {' · '}
            {t(hit.english ? 'settingsSearch:matchedInEnglish' : 'settingsSearch:matched')} <bdi><Highlighted text={hit.why} mark={hit.mark} /></bdi>
          </>
        )}
      </>,
    );
  }
  if (row.kind === 'example') {
    const { parsed } = row;
    const type = parsed.type ?? 'event';
    const sentence = sentenceOf(parsed, type, tShell);
    const what = tShell('quickAdd.createNamed', { type: tShell(`quickAdd.types.${type}`), title: parsed.title });
    return option(i, `example-${row.n}`, typeGlyph(type).Icon, row.text, [what, sentence].filter(Boolean).join(' · '), { tone: toneOf(type) });
  }
  if (row.kind === 'syntax') {
    const s = SYNTAX.find((x) => x.id === row.id)!;
    return option(i, `syntax-${row.id}`, s.Icon, tShell(`quickAdd.syntax.${row.id}.label`), tShell(`quickAdd.syntax.${row.id}.examples`));
  }
  if (row.kind === 'syntaxApps') {
    return option(i, 'syntax-apps', Sparkle, tShell('quickAdd.appsHint.label'), tShell('quickAdd.appsHint.detail'));
  }
  if (row.kind === 'create') {
    const { parsed, type } = row;
    const { Icon } = typeGlyph(type);
    const name = row.reading ? tShell('contextMenu.newTask') : tShell(`quickAdd.types.${type}`);
    const label = parsed.title ? tShell('quickAdd.createNamed', { type: name, title: parsed.title }) : name;
    const sentence = row.reading ?
      [tShell('standalone.inbox'), formatTaskReading(row.reading, tShell, false)].filter(Boolean).join(' · ') : sentenceOf(parsed, type, tShell);
    const hasQuotes = parsed.parts.length > 0 && row.lead;
    const plainHint = row.lead ? plainWordsHint(parsed) : null;
    const wrapDetail = hasQuotes || !!plainHint;
    const detail = !sentence && !wrapDetail ? null : wrapDetail ? (
      <>
        {(sentence || hasQuotes) && (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {sentence && <span className="min-w-0">{sentence}</span>}
            {/* What the words were read as. A click keeps that text in the
                title instead, by putting it in quotes. */}
            {hasQuotes && quoteButtons(ctx, parsed.parts, false)}
          </span>
        )}
        {plainHint && plainHintButton(ctx, plainHint, (cur) => replaceShorthandWithPlain(cur, parsed))}
      </>
    ) : sentence;
    return option(
      i,
      `create-${type}`,
      <Icon />,
      label,
      detail,
      { tone: toneOf(type), strong: true, wrapDetail },
    );
  }
  if (row.kind === 'helpHit') {
    const { hit } = row;
    return option(
      i,
      `help:${hit.id}`,
      BookOpenText,
      hit.titleMark ? <Highlighted text={hit.q} mark={hit.titleMark} /> : <ResultText text={hit.q} query={q} />,
      hit.snippet ? (
        <Highlighted text={hit.snippet.text} mark={hit.snippet} />
      ) : (
        <>
          {hit.groupLabel}
          {hit.lead ? ` · ${hit.lead}` : ''}
        </>
      ),
      { strong: true, dual: 'help' },
    );
  }
  if (row.kind === 'helpSwitch') {
    return option(
      i,
      'help-switch',
      BookOpenText,
      t('quickSwitcher.searchHelpFor', { query: row.query }),
      null,
      { keys: HELP_PREFIX },
    );
  }
  if (row.kind === 'webSearch') {
    return option(i, 'web-search', Globe, t('quickSwitcher.searchWebFor', { query: row.query }), null);
  }
  if (row.kind === 'helpExternal') {
    return option(
      i,
      'help-external',
      ArrowSquareOut,
      row.query && settingsReady ? (
        <Trans ns="settingsSearch" i18nKey="searchHelp" values={{ query: row.query }} components={{ q: <bdi /> }} />
      ) : row.query ? (
        t('quickSwitcher.searchHelpFor', { query: row.query })
      ) : (
        t('quickSwitcher.openHelpCenter')
      ),
      null,
      { accent: true },
    );
  }
  if (row.everything) {
    return option(
      i,
      'search-everything',
      MagnifyingGlass,
      t('quickSwitcher.searchAll', { query: q }),
      t('quickSwitcher.searchDetail'),
      { keys: searchKeys, accent: true },
    );
  }
  // The open section's own icon, so the row reads apart from "everything".
  return option(
    i,
    'search-here',
    listSearch!.sectionIcon,
    listSearch!.section
      ? t('quickSwitcher.searchIn', { section: listSearch!.section, query: q })
      : t('quickSwitcher.searchList', { query: q }),
    null,
  );
}
