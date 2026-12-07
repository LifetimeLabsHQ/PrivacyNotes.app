import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth';
import { isDemoMode } from './demo';
import { DMS_PERIODS, fetchDmsStatus, setDms, type DmsPeriod, type DmsStatus } from './dms';
import { CalendarBlank, CloudX, Hourglass } from './icons';
import { formatInstant } from './intlFormat';
import { intlLocale } from './languages';
import { RowTitle, ROW_TITLE, SETTINGS_HELP } from './settingsUI';
import { Switch } from './Switch';
import { Button, Callout, HelpChip, Modal, ModalFooter, Select, StatTile } from './ui';
import { loadLocalSettings, updateLocalSettings } from './userSettings';

/**
 * Settings > ID & Sync > Dead man's switch: the toggle, the period, and the
 * date the server would delete on. Turning it on asks first; turning it off
 * and changing the period do not. The demo keeps everything in local state.
 * Spec: docs/internal/specs/dead-mans-switch.md (section 4)
 */
// Spec: docs/internal/specs/dead-mans-switch.md (section 4, default 12 months)
const DEFAULT_PERIOD: DmsPeriod = 12;

/**
 * `ownFiles`: the account's files are in its own storage (a developer build only; docs/contrib/own-storage.md, O6).
 * `ownNotes`: its notes are too (step 3, S10): turning the switch on then writes `dmsWipesStorage` into the sealed
 * settings, the person's own word that a device may empty the storage when the switch fires, and turning it off clears it.
 * `armStorage`: what to write for the switch's new state, as the file layer's chooser says for this device
 * (ownStorageUse.ts, `storageArmingNow`): true or false, or null to write nothing. A device that cannot reach the
 * storage gets null: its settings are an object in the storage it cannot write, so an arming written here would
 * reach no other device. The panel then says where the switch can be armed for the storage. Without it nothing is
 * written for an account whose notes are in its storage.
 */
export function DmsPanel({ ownFiles = false, ownNotes = false, armStorage }: { ownFiles?: boolean; ownNotes?: boolean; armStorage?: (switchOn: boolean) => boolean | null }) {
  const { t } = useTranslation('settings');
  const { auth, supabase } = useAuth();
  const pubkey = auth.status === 'authenticated' ? auth.pubkey : null;
  const demo = isDemoMode();
  const [status, setStatus] = useState<DmsStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState<DmsPeriod>(DEFAULT_PERIOD);
  const [confirming, setConfirming] = useState(false);
  /** S10: this device holds the arming for the storage. */
  const [storageArmed, setStorageArmed] = useState(() => (loadLocalSettings().dmsWipesStorage === true));
  /** S10: this device cannot write the arming (its store is closed), whatever the switch is set to. */
  const armElsewhere = ownNotes && (armStorage ? armStorage(true) === null : true);

  useEffect(() => {
    if (!pubkey) return;
    if (demo) {
      setStatus({ months: null, wipeGen: 0, wipedAt: null, deletesOn: null });
      return;
    }
    let cancelled = false;
    fetchDmsStatus(supabase, pubkey)
      .then((s) => {
        if (cancelled) return;
        setStatus(s);
        if (s.months) setPeriod(s.months);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [pubkey, supabase, demo]);

  if (!pubkey) return null;

  const on = status?.months != null;

  async function apply(months: DmsPeriod | null) {
    if (!pubkey) return;
    if (demo) {
      // As dms_check counts it: the period, then the 14-day wait.
      const end = new Date();
      end.setMonth(end.getMonth() + (months ?? 0));
      end.setDate(end.getDate() + 14);
      const deletesOn = months ? end.toISOString() : null;
      setStatus((s) => s && { ...s, months, deletesOn });
      return;
    }
    setBusy(true);
    try {
      const next = await setDms(supabase, pubkey, months);
      // S10: only after our server took the change, only as the person's own act here, and only what the
      // chooser says for this device: one whose store is closed writes nothing.
      const arm = armStorage ? armStorage(next.months !== null) : ownNotes ? null : false;
      if (arm !== null) {
        updateLocalSettings((s) => ((s.dmsWipesStorage ?? false) === arm ? s : { ...s, dmsWipesStorage: arm }));
        setStorageArmed(arm);
      }
      setStatus(next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function choose(p: DmsPeriod) {
    setPeriod(p);
    if (on && p !== status?.months) void apply(p);
  }

  // Whole years read as years, the rest as months, in the reader's language
  // with no catalog keys (the same Intl unit formatting EventCard uses).
  const periodLabel = (p: DmsPeriod) =>
    p % 12 === 0
      ? new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'year', unitDisplay: 'long' }).format(p / 12)
      : new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'month', unitDisplay: 'long' }).format(p);

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-divider bg-pn/[0.02] divide-y divide-divider">
        <Switch
          setting="me.dms"
          icon={<CloudX className="text-accent" />}
          label={t('dms.title')}
          labelClassName={`${ROW_TITLE} text-pn`}
          description={t('dms.bodyOff')}
          className="px-4 py-3"
          checked={on}
          disabled={busy || status === null}
          onChange={(next) => { if (next) setConfirming(true); else void apply(null); }}
        />

        {/* Inline period row from sm up so the dropdown sits beside its label instead of floating below. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4 px-4 py-3">
          <div className="min-w-0">
            <RowTitle icon={CalendarBlank}>{t('dms.after')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('dms.afterHelp')}</p>
          </div>
          {/* Five periods are too wide for a segmented control on a phone, so
              the catalog's Select (a list too long for one). */}
          <Select
            size="sm"
            aria-label={t('dms.after')}
            value={period}
            disabled={busy || status === null}
            onChange={(e) => choose(Number(e.target.value) as DmsPeriod)}
          >
            {DMS_PERIODS.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
          </Select>
        </div>
      </div>

      {/* No ticking counter: the device showing this pane is online, and going
          online restarts the timer, so a countdown would always read the full
          period. The date and the period are what is worth reading. */}
      {on && status?.deletesOn && status.months && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <StatTile
            label={t('dms.deletesOnLabel')}
            value={formatInstant(status.deletesOn, 'date')}
            sub={t('dms.deletesOnSub')}
          />
          <StatTile label={t('dms.timerLabel')} value={periodLabel(status.months)} sub={t('dms.timerSub')} />
        </div>
      )}

      <Callout tone="info" title={t('dms.factsTitle')}>
        <ul className="list-disc ps-4 space-y-1">
          <li>{t('dms.factNoWarning')}</li>
          <li>{t('dms.factDevicesStay')}</li>
          <li>{t('dms.factAccountStays')}</li>
        </ul>
      </Callout>

      {/* O6 (fig 14): the switch runs on our server, which never holds the storage's secret. */}
      {ownFiles && !ownNotes && (
        <Callout tone="warning" title={t('ownStorage:app.dmsTitle')}>{t('ownStorage:app.dmsBody')}</Callout>
      )}
      {/* S10: with the notes in the storage a device of the account empties it, on the person's arming alone. */}
      {ownNotes && (
        <Callout tone="warning" title={t('ownStorage:app.dmsTitleNotes')}>
          <p>{t('ownStorage:app.dmsBodyNotes')}</p>
          {on && !storageArmed && !armElsewhere && <p className="mt-2">{t('ownStorage:app.dmsArmAgain')}</p>}
          {armElsewhere && <p className="mt-2">{t('ownStorage:app.dmsArmElsewhere')}</p>}
        </Callout>
      )}
      {failed && <Callout tone="danger">{t('dms.loadError')}</Callout>}
      <HelpChip surface="dms" />

      {confirming && (
        <Modal
          title={t('dms.confirmTitle')}
          icon={<Hourglass />}
          onClose={() => setConfirming(false)}
          className="max-w-md p-6 space-y-4"
        >
          <p className="text-body text-pn-muted leading-relaxed">
            {t('dms.confirmBody', { period: periodLabel(period) })}
          </p>
          <ModalFooter>
            <Button action="cancel" onClick={() => setConfirming(false)} />
            <Button
              action="confirm"
              onClick={() => { setConfirming(false); void apply(period); }}
            >
              {t('shell:alerts.turnOn')}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
