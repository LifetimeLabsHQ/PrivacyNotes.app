/**
 * A persona's form: a made-up person to sign up with. The form says the details
 * are made up. Its read view is PersonaView.tsx, its field row PersonaFields.tsx;
 * all three load lazily with VaultItem's persona branch, like IdentityForm.
 */
import { VaultFormActions } from './ui/VaultFormActions';
import { Callout } from './ui/feedback';
import { DashedAddButton, MenuSelect, type MenuSelectOption } from './ui';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { VaultExpiryFields } from './VaultExpiryFields';
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
import { vaultFiles } from './vaultBody';
import { effectiveDateOrder, formatDay } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import { type VaultDayAlert } from './vaultExpiry';
import { useTranslation } from 'react-i18next';
import { ArrowUUpLeft, Briefcase, GenderIntersex, Heart, NotePencil, Palette, Paperclip, PencilSimple, Question, Buildings, Calendar, Envelope, Globe, MapPin, Password, Phone, Quotes, Tag, User, UserCircle } from './icons';
import { HoverLabel } from './HoverLabel';
import { useCopyToClipboard } from './clipboard';
import { FIELD_CLASS, FieldLabel, GroupHeading, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { CustomFieldList } from './CustomFieldEditor';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { newLoginField, type LoginField } from './loginExtras';
import type { UpgradeTrigger } from './UpgradeModal';
import { parsePersonaBody, personaFullName, personaHasContent, serializePersonaBody, type PersonaData } from './personaBody';
import { BIP39_WORDS } from '@notes/shared';
import { Button, ButtonRow } from './ui/Button';
import { loadLocalSettings } from './userSettings';
import { emailAfterAlias, hasAliasForStyle, rollAnswer, rollField, rollPersona, rollSection, type RollContext, type RollField, type RollSection } from './personaGen';
import { COUNTRY_LANGUAGE, COUNTRY_LANGUAGES, GENDERS, LANGUAGES, SECURITY_QUESTIONS } from './persona/usData';
import { ContextMenu, closedMenuJustNow, useContextMenu, type ContextMenuItem } from './ContextMenu';
import { popUndo, pushUndo } from './personaUndo';
import { loadTowns, loadedTowns } from './persona/towns';
import { PERSONA_COUNTRIES, countryOffered, loadCountry, loadedCountry } from './persona/countries';
import { lastPersonaCountry, rememberPersonaCountry } from './persona/lastCountry';
import { phoneRule } from './persona/countryRules';
import { countryName } from './persona/addressFormat';
import { activeLocale } from './i18n';
import { PersonaAvatar } from './PersonaAvatar';
import { PersonaAvatarPicker } from './PersonaAvatarPicker';
import { ChoiceField, TextField, ToolSpacer } from './PersonaFields';
import { MENU_MAX_HEIGHT } from './ui/MenuSelect';
import { CountryFlag } from './persona/flags';
import { writtenRecent } from './persona/recentWritten';
import { usePersonaLinks } from './personaLinksContext';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { neutralSharedPwGen } from './passwordGen';

/** What a roll reads: the generator settings as they are now (an alias set
 *  from the hint counts at once), the word list, and today. Shared Spaces
 *  strip personal email aliases so generated Personas stay neutral. */
function rollContext(country = 'US', shared = false): RollContext {
  const code = (country || 'US').toUpperCase();
  const rawPwGen = loadLocalSettings().pwGen;
  const pwGen = shared ? neutralSharedPwGen(rawPwGen) : rawPwGen;
  return { pwGen, words: BIP39_WORDS, today: new Date(), towns: loadedTowns(), countryCode: code, country: code === 'US' ? null : loadedCountry(code) };
}

/** The countries offered, by name in the app's language (Recent above the list holds the last and the current one). */
function sortedCountries(locale: string): [string, string][] {
  return PERSONA_COUNTRIES.map((c) => [c, countryName(c, locale)] as [string, string]).sort((a, b) => a[1].localeCompare(b[1], locale));
}

/** The Country menu, each country beside its flag: the last one chosen (16.6) and the current one
 *  under Recent, then every country offered, and a saved persona's own country when this build does not offer it. */
function countryOptions(current: string, last: string, locale: string, recent: string, all: string): MenuSelectOption[] {
  const row = (code: string, section: string): MenuSelectOption => ({ value: code, label: countryName(code, locale), icon: <CountryFlag code={code} />, section });
  const codes = sortedCountries(locale).map(([code]) => code);
  if (!countryOffered(current)) codes.push(current);
  return [...new Set([last, current])].map((c) => row(c, recent)).concat(codes.map((c) => row(c, all)));
}

/** Rows under Recent: the values written by hand on saved personas (16.5), as written, not translated. */
const recentRows = (values: readonly string[], recent: string): MenuSelectOption[] => values.map((v) => ({ value: v, label: v.trim(), section: recent }));

/** The Language menu: languages written on saved personas under Recent, the country's own languages under its
 *  name (16.5), then every language by name. `written` is every language of the saved personas, newest first. */
function languageOptions(country: string, locale: string, all: string, written: readonly string[], current: string, recent: string): MenuSelectOption[] {
  const own = (Object.hasOwn(COUNTRY_LANGUAGES, country) ? COUNTRY_LANGUAGES[country] : undefined)
    ?? (Object.hasOwn(COUNTRY_LANGUAGE, country) ? [COUNTRY_LANGUAGE[country]!] : []);
  const name = countryName(country, locale);
  return [
    ...recentRows(writtenRecent(written, [...LANGUAGES, ...own], current, { joined: true }), recent),
    ...own.map((l) => ({ value: l, label: l, section: name })),
    ...[...LANGUAGES].sort((a, b) => a.localeCompare(b, locale)).map((l) => ({ value: l, label: l, section: all })),
  ];
}

/** The Gender menu: genders written on saved personas under Recent, then Woman, Man and Non-binary. */
function genderOptions(written: readonly string[], current: string, recent: string): MenuSelectOption[] {
  return [...recentRows(writtenRecent(written, GENDERS, current), recent), ...GENDERS.map((g) => ({ value: g, label: g }))];
}

/** How long a new persona's first roll waits for the town list before it
 *  rolls from the built-in cities. */
const WAIT_FOR_TOWNS_MS = 1200;
/** What Undo brings back: the body fields a roll replaced, or the security
 *  answer a roll replaced. */
type UndoEntry = { body?: Partial<PersonaData>; field?: { id: string; value: string } };

/** A persona's custom fields: text, date, hidden, and security questions. */
const PERSONA_FIELD_TYPES = ['text', 'date', 'hidden', 'question'] as const;
const NO_PERSONA_FIELDS: LoginField[] = [];

interface PersonaFormProps {
  noteId: string;
  title: string;
  body: string;
  locked: boolean;
  pinControl: ReactNode;
  onTitleChange: (id: string, title: string) => void;
  onBodyChange: (id: string, body: string) => void;
  onSave: () => void;
  onCancel: () => void;
  isNew: boolean;
  saveError?: string;
  /** Custom fields, buffered with the body draft in trackers.persona. */
  fields?: LoginField[];
  onFieldsChange?: (fields: LoginField[]) => void;
  isPro?: boolean | null;
  onOpenUpgrade?: (trigger: UpgradeTrigger) => void;
  files?: ReactNode;
  /** The expiry date and its reminders, as an Identity has them. */
  expiryDay?: string | null;
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  onExpiryDayChange?: (day: string | null) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  /** The body the first roll of a new persona wrote: where its draft starts, so leaving it untouched loses nothing. */
  onBaseline?: (body: string) => void;
  /** True inside a Shared Space: keeps personal aliases and remembered countries out. */
  shared?: boolean;
}

export function PersonaForm({
  noteId,
  body,
  locked,
  pinControl,
  onBodyChange,
  onSave,
  onCancel,
  isNew,
  saveError,
  fields = NO_PERSONA_FIELDS,
  onFieldsChange,
  isPro = null,
  onOpenUpgrade,
  files,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  onExpiryDayChange,
  onExpiryAlertsChange,
  onBaseline,
  shared = false,
}: PersonaFormProps) {
  const { t } = useTranslation('common');
  const { activeSpace } = useSharedSpacesContext();
  const isShared = Boolean(shared || activeSpace !== null);
  const data = parsePersonaBody(body);
  // Everyone can open a new persona and roll freely; saving a new persona is Pro
  // (spec decision 2). VaultItem gates handleSave via proUnlocked; Save shows
  // the rocket when isNew && !isPro so demo still labels what it unlocks.
  const savePro = isNew && !isPro;
  const { copy, copied } = useCopyToClipboard();
  // The Vault's persona index: the values written on saved personas, for Recent (16.5). Absent outside the Vault.
  const choices = usePersonaLinks()?.index.choices;
  const [showPin, setShowPin] = useState(false);
  const [genFieldId, setGenFieldId] = useState<string | null>(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  const update = useCallback(
    // Only the changed fields: the rest of the stored body stays as it is.
    (patch: Partial<PersonaData>) => onBodyChange(noteId, serializePersonaBody(patch, body)),
    [noteId, body, onBodyChange],
  );

  // The title is not written from here. A roll, Cancel or Undo would leave
  // the stored title naming someone else, and a title on an abandoned new
  // persona would keep it as an item; VaultItem's save names the persona
  // from its name instead (spec section 5.5).

  // Rolls (spec section 5.5). Each one writes only the fields it rolled and
  // keeps their values before it for Undo.
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [aliasOpen, setAliasOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Security questions (spec decision 13): a common one or your own, its
  // answer three random words. Custom fields keep their own draft, so these
  // rolls are not in Undo.
  const questionMenu = useContextMenu();
  const fieldsBox = useRef<HTMLDivElement>(null);
  const addQuestion = (label: string) => {
    onFieldsChange?.([...fields, newLoginField('question', label, rollAnswer(rollContext('US', isShared)))]);
    // Your own question: the cursor goes into its empty question box.
    if (!label) setTimeout(() => {
      const boxes = fieldsBox.current?.querySelectorAll<HTMLTextAreaElement>('textarea');
      boxes?.[boxes.length - 1]?.focus();
    }, 0);
  };
  const openQuestions = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (closedMenuJustNow(e.currentTarget)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const left = SECURITY_QUESTIONS.filter((q) => !fields.some((x) => x.type === 'question' && x.label === q));
    const items: ContextMenuItem[] = [
      ...(left.length ? [
        { type: 'header' as const, label: t('personaForm.commonQuestions') },
        ...left.map((q) => ({ label: q, icon: <Question />, wrap: true, onSelect: () => addQuestion(q) })),
        { type: 'separator' as const },
      ] : []),
      { label: t('personaForm.ownQuestion'), icon: <PencilSimple />, onSelect: () => addQuestion('') },
    ];
    // As the dropdowns open: clear of the chip (below it, or above when there is no room), as tall as a dropdown.
    const chip = e.currentTarget;
    const band = () => { const b = chip.getBoundingClientRect(); return { top: b.top - 4, bottom: b.bottom + 4 }; };
    questionMenu.open({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {}, stopPropagation: () => {} }, items, e.detail === 0, band, false, MENU_MAX_HEIGHT);
  };
  // A new answer replaces what was there: it goes on Undo and shows, so the
  // person sees what changed.
  const rollAnswerOf = (id: string) => {
    const prev = fields.find((x) => x.id === id);
    if (!prev) return;
    setUndoStack((st) => pushUndo<UndoEntry>(st, { field: { id, value: prev.value } }));
    onFieldsChange?.(fields.map((x) => (x.id === id ? { ...x, value: rollAnswer(rollContext('US', isShared)) } : x)));
    setFieldRevealSignals((p) => ({ ...p, [id]: (p[id] ?? 0) + 1 }));
  };
  const applyRoll = useCallback((patch: Partial<PersonaData>, undoable = true) => {
    const keys = Object.keys(patch) as (keyof PersonaData)[];
    if (keys.every((k) => JSON.stringify(patch[k]) === JSON.stringify(data[k]))) return;
    if (undoable) {
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, data[k as keyof PersonaData]])) as Partial<PersonaData>;
      setUndoStack((s) => pushUndo<UndoEntry>(s, { body: before }));
    }
    const next = serializePersonaBody(patch, body);
    onBodyChange(noteId, next);
    return next;
  }, [body, data, noteId, onBodyChange]);
  const rollOne = (f: RollField) => applyRoll(rollField(f, data, rollContext(data.country, isShared)));
  const rollSect = (s: RollSection) => applyRoll(rollSection(s, data, rollContext(data.country, isShared)));
  const undo = () => {
    const { stack, body: entry } = popUndo(undoStack);
    if (entry === null) return;
    setUndoStack(stack);
    if (entry.body) {
      onBodyChange(noteId, serializePersonaBody(entry.body, body));
      if (!isShared && isNew && entry.body.country) rememberPersonaCountry(entry.body.country);
    }
    if (entry.field) {
      const { id, value } = entry.field;
      onFieldsChange?.(fields.map((x) => (x.id === id ? { ...x, value } : x)));
    }
  };
  // An alias set from the hint turns a bare handle into a full address.
  const closeAlias = () => {
    setAliasOpen(false);
    if (isShared) return;
    const patch = emailAfterAlias(data, loadLocalSettings().pwGen);
    if (patch) applyRoll(patch);
  };
  // A new, empty persona is rolled once when its form opens. A saved one, or
  // one already filled, is left as it is.
  // The roll waits one task: VaultItem resets its draft to the stored body
  // in its own effect for a newly selected note, which runs after this one,
  // and would wipe a roll made here at once.
  // The country's data: loaded for a form that can roll, so its dice work.
  const [, setCountryReady] = useState(0);
  // A country that did not load: for the first roll (the persona is from the
  // US instead) or for a choice (the persona is unchanged).
  const [countryFailed, setCountryFailed] = useState<{ code: string; choice: boolean } | null>(null);
  // The country being chosen while it loads, and which choice is the latest:
  // an older load that ends last changes nothing.
  const [choosing, setChoosing] = useState<string | null>(null);
  const chooseSeq = useRef(0);
  useEffect(() => () => { chooseSeq.current += 1; }, [noteId]);
  const country = (data.country || 'US').toUpperCase();
  // The remembered country (16.6) reads the settings: once per country shown, not on every keystroke.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a choice, its Undo and its load all change these two.
  const lastCountry = useMemo(() => (isShared ? 'US' : lastPersonaCountry()), [country, choosing, isShared]);
  useEffect(() => {
    if (locked || country === 'US' || !countryOffered(country)) return;
    let live = true;
    void loadCountry(country).then(() => { if (live) setCountryReady((n) => n + 1); });
    return () => { live = false; };
  }, [country, locked]);
  // Name, address and phone roll only in a country this build offers and has
  // loaded; the phone only where a range is reserved (section 16.2).
  const countryRolls = country === 'US' || (countryOffered(country) && loadedCountry(country) !== null);
  const phoneRolls = countryRolls && (country === 'US' || phoneRule(country) !== null);
  /** A new persona from another country: everything but the notes, the
   *  picture and the custom fields, on Undo (section 16.6). */
  const chooseCountry = (code: string) => {
    const seq = ++chooseSeq.current;
    setCountryFailed(null);
    setChoosing(code);
    void (code === 'US' ? loadTowns() : loadCountry(code)).then((loaded) => {
      if (seq !== chooseSeq.current) return;
      setChoosing(null);
      if (code !== 'US' && !loaded) { setCountryFailed({ code, choice: true }); return; }
      if (!isShared) rememberPersonaCountry(code);
      const now = parsePersonaBody(latestBody.current);
      latestApplyRoll.current(rollPersona({ ...now, country: code }, rollContext(code, isShared)));
    });
  };
  const firstRolled = useRef<string | null>(null);
  const latestBody = useRef(body);
  latestBody.current = body;
  const latestApplyRoll = useRef(applyRoll);
  latestApplyRoll.current = applyRoll;
  const latestBaseline = useRef(onBaseline);
  latestBaseline.current = onBaseline;
  // A new persona opens at the top of its form. The pane's scroller keeps the place of the item shown before
  // it, and a persona's view and form are both long, so a new one opened mid-form, past the intro, Country
  // and the picture. A saved persona opened for editing keeps its place.
  const formRoot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!isNew) return;
    for (let el = formRoot.current?.parentElement; el; el = el.parentElement) {
      if (el.scrollTop > 0) { el.scrollTop = 0; return; }
    }
  }, [noteId, isNew]);
  useEffect(() => {
    // The town list (its own chunk) loads when the persona form opens editable.
    if (!locked) void loadTowns();
    if (!isNew || locked || firstRolled.current === noteId) return;
    if (personaHasContent(parsePersonaBody(body))) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    // The country the last new persona was made in (section 16.6). Shared Spaces
    // start neutral instead of reading private history.
    const start = isShared ? 'US' : lastPersonaCountry();
    const roll = () => {
      if (cancelled || firstRolled.current === noteId) return;
      firstRolled.current = noteId;
      // The draft as it is now: anything typed while the list loaded stays.
      const now = parsePersonaBody(latestBody.current);
      if (personaHasContent(now)) return;
      // A country that did not load in time: the US, and a line saying so.
      const country = start === 'US' || loadedCountry(start) ? start : 'US';
      if (country !== start) setCountryFailed({ code: start, choice: false });
      const rolled = latestApplyRoll.current(rollPersona({ ...now, country }, rollContext(country, isShared), { pickStyle: true }), false);
      // Nothing typed yet: the rolled person is where the draft starts, not a change to ask about on leaving.
      if (rolled !== undefined) latestBaseline.current?.(rolled);
    };
    // The list or, after WAIT_FOR_TOWNS_MS, the built-in cities: whichever
    // comes first. A late list still serves the dice after.
    const fallback = setTimeout(() => { timer = setTimeout(roll, 0); }, WAIT_FOR_TOWNS_MS);
    void Promise.all([loadTowns(), start === 'US' ? null : loadCountry(start)]).then(() => {
      clearTimeout(fallback);
      if (!cancelled) timer = setTimeout(roll, 0);
    });
    return () => { cancelled = true; clearTimeout(fallback); if (timer) clearTimeout(timer); };
    // Once per persona opened; the body read here is the one it opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const onCopy = (value: string, key: string) => copy(value, key);
  const field = (k: keyof Omit<PersonaData, 'avatar'>, label: string, icon?: ReactNode, extra: { mono?: boolean; type?: 'text' | 'date'; roll?: RollField; rollLabel?: string } = {}) => (
    <TextField
      label={label}
      icon={icon}
      value={data[k]}
      onChange={(v) => update({ [k]: v })}
      disabled={locked}
      // Every filled field copies, as the view's rows do: a persona is made to be copied into a site's form.
      copyId={data[k].trim() ? k : undefined}
      onCopy={onCopy}
      copied={copied}
      mono={extra.mono}
      type={extra.type}
      onRoll={extra.roll ? () => rollOne(extra.roll!) : undefined}
      rollLabel={extra.rollLabel}
    />
  );
  // A section's heading, with its roll button while the form is editable.
  const sectionHead = (heading: string, section: RollSection, rolls = true) => (
    <div className="flex items-center gap-3">
      <div className="flex-1 min-w-0 [&>div]:mb-0"><GroupHeading>{heading}</GroupHeading></div>
      {!locked && rolls && (
        <Button action="regenerate" aria-label={t('personaForm.rollSectionNamed', { section: heading })} onClick={() => rollSect(section)} className="shrink-0">
          {t('personaForm.rollSection')}
        </Button>
      )}
    </div>
  );
  // Empty optional sections wait behind + Add chips, as the other vault forms keep them (VaultAddBar).
  const hasFiles = vaultFiles(body).length > 0;
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(hasFiles);
  useEffect(() => {
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parsePersonaBody(body).notes));
    setShowFiles(vaultFiles(body).length > 0);
    // Once per persona opened, as IdentityForm does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);
  useEffect(() => { if (expiryDay) setShowExpiry(true); }, [expiryDay]);
  const weekStart = useWeekStart();
  const addChips: VaultAddChip[] = [];
  if (onFieldsChange && fields.length === 0) {
    addChips.push({ key: 'field', label: t('shell:repeat.custom'), icon: <Tag />, onAdd: () => onFieldsChange([...fields, newLoginField('text')]) });
    addChips.push({ key: 'question', label: t('personaForm.addQuestion'), icon: <Question />, onAdd: openQuestions });
  }
  if (onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && !showExpiry && !expiryDay) {
    addChips.push({ key: 'expiry', label: t('shell:vaultItem.fieldExpires'), icon: <Calendar />, onAdd: () => setShowExpiry(true) });
  }
  if (!showNotes && !data.notes) addChips.push({ key: 'notes', label: t('notes:newMenu.note'), icon: <NotePencil />, onAdd: () => setShowNotes(true) });
  if (files && !showFiles && !hasFiles) addChips.push({ key: 'files', label: t('shell:fileTypes.file'), icon: <Paperclip />, onAdd: () => setShowFiles(true) });
  // Read once per render: an alias set elsewhere shows at the next one.
  // Never prompt to configure personal email aliases inside a Shared Space.
  const aliasMissing = !isShared && !hasAliasForStyle(loadLocalSettings().pwGen);
  // Two columns by the form's own width (its @container), not the window's: a narrow pane on a wide window
  // would otherwise squeeze each input to a third of a phone number.
  const grid2 = 'grid grid-cols-1 @lg:grid-cols-2 gap-3';

  return (
    /* Width comes from VAULT_COLUMN on the VaultItem wrapper. */
    <div ref={formRoot} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
      <div className="@container space-y-4">
        {/* Two-band identity card: full-width Picture band above full-width Person band, both using ButtonRow so button widths stay equal and self-stack cleanly for long translations (spec section 7.3). */}
        <div className="rounded-lg border border-divider bg-pn/[0.03] divide-y divide-divider">
          <div className="flex items-center gap-3.5 p-3.5">
            {!locked ? (
              <HoverLabel label={t('notes:drawing.tools.style')} position="above">
                <button
                  type="button"
                  aria-label={t('notes:drawing.tools.style')}
                  onClick={() => setPickerOpen(true)}
                  className="shrink-0 rounded-xl transition hover:opacity-90 hover:ring-2 hover:ring-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <PersonaAvatar style={data.avatar.style} n={data.avatar.n} icon={data.avatar.icon} name={personaFullName(data) || data.displayName} size={64} decorative />
                </button>
              </HoverLabel>
            ) : (
              <PersonaAvatar style={data.avatar.style} n={data.avatar.n} icon={data.avatar.icon} name={personaFullName(data) || data.displayName} size={64} />
            )}
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center gap-1.5 text-meta text-pn-muted">
                <span>{t('personaForm.avatar')}</span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-pn">{t(`personaForm.avatarStyles.${data.avatar.style}`)}</span>
              </div>
              {!locked && (
                <ButtonRow>
                  <Button icon={<Palette aria-hidden="true" />} className="w-full justify-center" onClick={() => setPickerOpen(true)}>
                    {t('notes:drawing.tools.style')}
                  </Button>
                  <Button action="roll" className="w-full justify-center" onClick={() => rollOne('avatar')}>
                    {t('personaForm.generatePicture')}
                  </Button>
                </ButtonRow>
              )}
            </div>
          </div>

          {!locked && (
            <div className="p-3.5 space-y-2">
              {isNew && (
                <MenuSelect
                  ariaLabel={t('shell:contacts.country')}
                  value={choosing ?? country}
                  options={countryOptions(choosing ?? country, lastCountry, activeLocale(), t('quickSwitcher.recent'), t('personaForm.allCountries'))}
                  onChange={chooseCountry}
                />
              )}
              <ButtonRow>
                <Button action="regenerate" variant="primary" className="w-full justify-center" onClick={() => applyRoll(rollPersona(data, rollContext(data.country, isShared)))}>
                  {t('personaForm.newPerson')}
                </Button>
                <Button icon={<ArrowUUpLeft aria-hidden="true" />} className="w-full justify-center" onClick={undo} disabled={undoStack.length === 0}>
                  {t('notes:editor.undo')}
                </Button>
              </ButtonRow>
            </div>
          )}
        </div>
        {countryFailed && <Callout tone="danger">{t(countryFailed.choice ? 'personaForm.countryChoiceFailed' : 'personaForm.countryFailed', { country: countryName(countryFailed.code, activeLocale()) })}</Callout>}
        {pickerOpen && (
          <PersonaAvatarPicker
            style={data.avatar.style}
            n={data.avatar.n}
            icon={data.avatar.icon}
            name={personaFullName(data) || data.displayName}
            onChange={(avatar) => applyRoll({ avatar })}
            onNewPicture={() => rollOne('avatar')}
            onClose={() => setPickerOpen(false)}
          />
        )}

        {/* Account comes first on a narrow screen, where the sign-up form is
            usually open beside it (spec section 8). */}
        <div className="flex flex-col gap-5">
          <section className="space-y-3">
            {sectionHead(t('personaForm.sectionBasics'), 'basics')}
            <div className={grid2}>
              {field('firstName', t('shell:contacts.firstName'), <User />, { roll: countryRolls ? 'name' : undefined, rollLabel: t('personaForm.rollName') })}
              {field('lastName', t('shell:contacts.lastName'), <User />)}
              {field('displayName', t('personaForm.displayName'), <UserCircle />, { roll: 'displayName' })}
              <ChoiceField label={t('personaForm.gender')} icon={<GenderIntersex />} value={data.gender} options={genderOptions(choices?.gender ?? [], data.gender, t('quickSwitcher.recent'))} onChange={(v) => update({ gender: v })} disabled={locked} writeOwn copyId="gender" onCopy={onCopy} copied={copied} />
            </div>
            {field('birthDate', t('identityForm.birthDate'), <Calendar />, { type: 'date', roll: 'birthDate' })}
          </section>

          <section className="space-y-3 order-first sm:order-none">
            {sectionHead(t('personaForm.sectionAccount'), 'account')}
            <div className={grid2}>
              {field('username', t('auth:loginForm.modeUsername'), <User />, { mono: true, roll: 'username' })}
              <div>
                {field('email', t('shell:contacts.groupEmail'), <Envelope />, { mono: true, roll: 'email' })}
                {aliasMissing && !locked && (
                  <p className="mt-1 text-small text-pn-muted">
                    {t('personaForm.aliasHint')}{' '}
                    <button type="button" className="relative [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-x-2 [@media(hover:none)]:before:top-0 [@media(hover:none)]:before:-bottom-5 [@media(hover:none)]:before:content-[''] text-accent hover:underline" onClick={() => setAliasOpen(true)}>
                      {t('personaForm.aliasSetUp')}
                    </button>
                  </p>
                )}
              </div>
              <div>
                <FieldLabel icon={<Password />}>{t('security:modal.tabPin')}</FieldLabel>
                <div className="flex gap-1.5">
                  <input
                    type={showPin ? 'text' : 'password'}
                    value={data.pin}
                    onChange={(e) => update({ pin: e.target.value })}
                    disabled={locked}
                    maxLength={VAULT_MAX.value}
                    autoComplete="off"
                    inputMode="numeric"
                    {...NO_TEXT_ASSIST}
                    className={`${FIELD_CLASS} font-mono`}
                  />
                  <VaultFieldAction
                    kind="reveal"
                    active={showPin}
                    title={showPin ? t('personaForm.hidePin') : t('personaForm.showPin')}
                    onClick={() => setShowPin((v) => !v)}
                  />
                  {!locked && (
                    <VaultFieldAction kind="roll" title={t('personaForm.rollField', { label: t('security:modal.tabPin') })} onClick={() => rollOne('pin')} />
                  )}
                  <VaultFieldAction
                    kind="copy"
                    active={copied === 'pin'}
                    title={t('shell:vaultItem.copyField', { label: t('security:modal.tabPin') })}
                    onClick={() => copy(data.pin, 'pin', { secret: true })}
                  />
                </div>
              </div>
              <div>
                {field('phone', t('shell:contacts.groupPhone'), <Phone />, { mono: true, roll: phoneRolls ? 'phone' : undefined })}
                {countryRolls && !phoneRolls && data.phone === '' && (
                  <p className="mt-1 text-small text-pn-muted">{t('personaForm.phoneNone')}</p>
                )}
              </div>
            </div>
          </section>

          <section className="space-y-3">
            {sectionHead(t('shell:contacts.groupAddress'), 'address', countryRolls)}
            {field('street', t('shell:contacts.street'), <MapPin />, { roll: countryRolls ? 'street' : undefined })}
            <div className={grid2}>
              {/* City, state and ZIP roll together, from the city's die. */}
              {field('city', t('shell:contacts.city'), <MapPin />, { roll: countryRolls ? 'place' : undefined, rollLabel: t('personaForm.rollPlace') })}
              {field('postalCode', t('shell:contacts.postal'), <MapPin />)}
            </div>
            {/* A region's name can be long (Provence-Alpes-Côte d'Azur, Chile's regions): a row of its own. */}
            {field('state', t('shell:contacts.region'), <MapPin />)}
            {/* A saved persona's Country (a new one chooses it at the top); none on a new persona, so State ends the
                section and no empty row adds to the gap below it. */}
            {!isNew && (
            <div className={grid2}>
              <ChoiceField
                label={t('shell:contacts.country')}
                icon={<MapPin />}
                value={country}
                options={countryOptions(country, lastCountry, activeLocale(), t('quickSwitcher.recent'), t('personaForm.allCountries'))}
                onChange={(v) => update({ country: v })}
                disabled={locked}
              />
            </div>
            )}
          </section>

          <section className="space-y-3">
            {sectionHead(t('personaForm.sectionProfile'), 'profile')}
            <div className={grid2}>
              {field('occupation', t('shell:contacts.jobTitle'), <Briefcase />, { roll: 'occupation' })}
              {field('company', t('shell:contacts.company'), <Buildings />, { roll: 'company' })}
              <ChoiceField
                label={t('notes:settings.languageLabel')}
                copyId="language"
                onCopy={onCopy}
                copied={copied}
                icon={<Globe />}
                value={data.language}
                options={languageOptions(country, activeLocale(), t('personaForm.allLanguages'), choices?.language ?? [], data.language, t('quickSwitcher.recent'))}
                onChange={(v) => update({ language: v })}
                disabled={locked}
                onRoll={() => rollOne('language')}
                writeOwn
              />
              {field('favoriteColor', t('personaForm.favoriteColor'), <Palette />, { roll: 'favoriteColor' })}
            </div>
            {field('hobby', t('personaForm.hobby'), <Heart />, { roll: 'hobby' })}
            <div>
              <FieldLabel icon={<Quotes />}>{t('personaForm.bio')}</FieldLabel>
              <div className="flex gap-1.5 items-start">
                <textarea
                  value={data.bio}
                  onChange={(e) => update({ bio: e.target.value })}
                  disabled={locked}
                  maxLength={VAULT_MAX.secret}
                  rows={3}
                  {...NO_TEXT_ASSIST}
                  className={`${FIELD_CLASS} h-auto py-2`}
                />
                {!locked ? (
                  <VaultFieldAction kind="roll" title={t('personaForm.rollField', { label: t('personaForm.bio') })} onClick={() => rollOne('bio')} />
                ) : <ToolSpacer />}
                {data.bio.trim() ? (
                  <VaultFieldAction kind="copy" active={copied === 'bio'} title={t('shell:vaultItem.copyField', { label: t('personaForm.bio') })} onClick={() => onCopy(data.bio, 'bio')} />
                ) : <ToolSpacer />}
              </div>
            </div>
          </section>
        </div>

        {/* Optional expiration date and reminder, as on an Identity, before Notes and files as the chips are. */}
        {onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && (showExpiry || Boolean(expiryDay)) && (
          <VaultExpiryFields
            day={expiryDay}
            alerts={expiryAlerts}
            defaultAlert={defaultVaultAlert}
            locked={locked}
            isPro={isPro}
            onOpenUpgrade={onOpenUpgrade}
            onDayChange={onExpiryDayChange}
            onAlertsChange={onExpiryAlertsChange}
          />
        )}

        {(showNotes || Boolean(data.notes)) && (
          <NotesField
            label={t('cardForm.notes')}
            value={data.notes}
            onChange={(notes) => update({ notes })}
            placeholder={t('cardForm.notesPlaceholder')}
            disabled={locked}
            rows={3}
          />
        )}

        {/* Custom fields - shown only while populated */}
        {onFieldsChange && fields.length > 0 && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <div ref={fieldsBox}>
              <CustomFieldList
                fields={fields}
                types={PERSONA_FIELD_TYPES}
                locked={locked}
                noTextAssist
                nameMax={VAULT_MAX.fieldName}
                valueMax={VAULT_MAX.fieldValue}
                onChange={onFieldsChange}
                // A security answer rolls three new words with the die; any other field opens the generator.
                onGenerate={(f) => (f.type === 'question' ? rollAnswerOf(f.id) : setGenFieldId(f.id))}
                generateLook={(f) => (f.type === 'question' ? { label: t('personaForm.rollAnswer'), kind: 'roll', rocket: false } : {})}
                revealSignals={fieldRevealSignals}
                copy={copy}
                copied={copied}
                dateOrder={effectiveDateOrder()}
                dateLocaleTag={intlLocale()}
                formatDate={(d) => formatDay(d, 'date')}
                weekStart={weekStart}
              />
            </div>
            {genFieldId && onOpenUpgrade && (
              <PasswordGeneratorModal
                isPro={isPro}
                shared={isShared}
                initialMode="password"
                onOpenUpgrade={() => onOpenUpgrade('passphrase')}
                onGenerate={(value) => {
                  onFieldsChange(fields.map((x) => (x.id === genFieldId ? { ...x, value } : x)));
                  setFieldRevealSignals((prev) => ({ ...prev, [genFieldId]: (prev[genFieldId] ?? 0) + 1 }));
                  setGenFieldId(null);
                }}
                onClose={() => setGenFieldId(null)}
              />
            )}
            {!locked && (
              <div className="mt-2 grid grid-cols-1 gap-2 @lg:grid-cols-2">
                <DashedAddButton fullWidth onClick={() => onFieldsChange([...fields, newLoginField('text')])}>
                  {t('shell:contacts.addField')}
                </DashedAddButton>
                <DashedAddButton fullWidth onClick={openQuestions}>
                  {t('personaForm.addQuestion')}
                </DashedAddButton>
              </div>
            )}
            {fields.some((f) => f.type === 'text' || f.type === 'date') && (
              <p className="mt-1 text-meta text-pn-muted">{t('auth:loginForm.textFieldSearchable')}</p>
            )}
          </div>
        )}

        {files && (showFiles || hasFiles) && files}

        {aliasOpen && !isShared && (
          <PasswordGeneratorModal
            isPro={isPro}
            shared={false}
            initialMode="alias"
            onOpenUpgrade={() => onOpenUpgrade?.('passphrase')}
            onClose={closeAlias}
          />
        )}

        {/* The empty optional sections, one + Add chip each. */}
        <VaultAddBar chips={addChips} disabled={locked} />
        {/* The question menu, from Add question in the section or from its chip. */}
        <ContextMenu state={questionMenu.state} onClose={questionMenu.close} />

        {pinControl}

        <VaultFormActions locked={locked} isNew={isNew} savePro={savePro} saveError={saveError} onSave={onSave} onCancel={onCancel} />
        <Callout tone="info">{t('personaForm.madeUpWarning')}</Callout>
      </div>
    </div>
  );
}
