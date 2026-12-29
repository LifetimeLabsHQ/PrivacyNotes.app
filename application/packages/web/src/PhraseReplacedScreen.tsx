import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth, type OAuthProvider } from './auth';
import { NO_TEXT_ASSIST } from './formFields';
import { ConfirmModal } from './ConfirmModal';
import { db } from './db';
import { signInStamp, signedOutSince } from './liveSignIn';
import { BoxArrowUp, Key, QrCode, SignOut, UserCircle } from './icons';
import { listNotes } from './notesRepo';
import { PROVIDER_CONTINUE_KEY, PROVIDER_ICON, PROVIDER_ORDER } from './providerIcons';
import { QrScannerModal } from './QrScannerModal';
import { isTrustedDevice } from './trustStorage';
import { Button, ButtonRow, Callout, Divider, FieldLabel, Modal, PhraseInput, RowTitle, SETTINGS_HELP, SETTINGS_ROW, TextField } from './ui';
import { hasPin } from './pin';
import { InlinePinGate } from './security/PhrasePinGate';
import { loadLocalSettings } from './userSettings';

/**
 * A phrase the account replaced (`auth.status === 'phrase_replaced'`): sync is
 * stopped, nothing wiped. Export is the encrypted full backup under the replaced
 * phrase's sync key, so it passes the note gate; blobs come from the device cache.
 */
export function PhraseReplacedScreen() {
  const { t } = useTranslation(['auth', 'settings']);
  const { auth, adoptNewPhrase, adoptWithProvider, completeDesktopOAuth, signOut } = useAuth();
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // The input owns the only phrase and its idle clock. A late answer belongs to the edit that requested it.
  const edit = useRef(0);
  const idleCheck = useRef<((activity?: 'scan') => boolean) | null>(null);
  const [switchFor, setSwitchFor] = useState<{ confirm: () => boolean } | null>(null);
  // Non-null once a desktop provider sign-in waits for the code the browser shows.
  const [pastedCode, setPastedCode] = useState<string | null>(null);
  const [confirmExport, setConfirmExport] = useState(false);
  const [exported, setExported] = useState<'idle' | 'busy' | 'done' | 'incomplete' | 'failed'>('idle');
  const [askSignOut, setAskSignOut] = useState(false);
  if (auth.status !== 'phrase_replaced') return null;
  const { pubkey, encryptionKey, isCustodial } = auth;

  async function enter(value: string, switchConfirmed?: () => boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const submitted = edit.current;
    const result = await adoptNewPhrase(value, isTrustedDevice(), { switchConfirmed });
    setBusy(false);
    // A success replaces this screen with the vault.
    if (result.ok) return;
    if (result.reason === 'switch') {
      if (edit.current === submitted && !idleCheck.current?.()) setSwitchFor({ confirm: result.confirmSwitch });
      return;
    }
    setError(
      result.reason === 'invalid'
        ? (result.error ?? t('importPhrase.invalidPhrase'))
        : result.reason === 'replaced'
          ? t('phraseReplaced.replacedAgain')
          : t('phraseReplaced.failed'),
    );
  }

  async function withProvider(provider: OAuthProvider) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await adoptWithProvider(provider);
    setBusy(false);
    // On the web the browser leaves for the provider. A desktop stops on our
    // return page and the person carries the code across.
    if (!result.ok) setError(result.error);
    else if (result.awaitPastedCode) setPastedCode('');
  }

  async function finishProvider() {
    if (busy || !pastedCode?.trim()) return;
    setBusy(true);
    setError(null);
    const result = await completeDesktopOAuth(pastedCode);
    setBusy(false);
    if (!result.ok) setError(result.error);
  }

  async function exportNotes() {
    if (!pubkey || !encryptionKey || exported === 'busy') return;
    setExported('busy');
    try {
      const since = signInStamp();
      const { exportEncryptedFullBackup } = await import('./export');
      // What this device holds, opened by its own local key.
      const images = { getImage: async (uuid: string) => (await db.imageCache.get(uuid))?.data ?? null };
      const files = {
        getAttachment: async (uuid: string) => {
          const { readCachedAttachment } = await import('./attachmentStore');
          return readCachedAttachment(uuid, () => signedOutSince(since));
        },
      };
      const res = await exportEncryptedFullBackup(await listNotes(), images, files, encryptionKey, undefined, loadLocalSettings().folders);
      setExported(res.cancelled ? 'idle' : res.missing.length ? 'incomplete' : 'done');
    } catch {
      setExported('failed');
    }
  }

  return (
    <Modal title={t('phraseReplaced.title')} icon={<Key />} className="max-w-lg p-6 space-y-5 max-h-full overflow-y-auto">
      <p className="text-body text-pn-muted leading-relaxed">
        {t('phraseReplaced.body')}
        {pubkey && <> {t('phraseReplaced.kept')}</>}
      </p>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!idleCheck.current?.()) void enter(phrase);
        }}
      >
        <div className="space-y-1.5">
          <FieldLabel icon={<Key aria-hidden="true" />}>{t('phraseReplaced.phraseLabel')}</FieldLabel>
          <PhraseInput
            value={phrase}
            idleCheck={idleCheck}
            onChange={(next) => {
              edit.current++;
              setSwitchFor(null);
              setPhrase(next);
              setError(null);
            }}
            placeholder={t('importPhrase.placeholder')}
            disabled={busy}
            autoFocus
          />
        </div>
        {error && <Callout tone="danger">{error}</Callout>}
        <ButtonRow>
          <Button icon={<QrCode aria-hidden="true" />} disabled={busy} onClick={() => setScanning(true)}>
            {t('importPhrase.scanQr')}
          </Button>
          <Button type="submit" action="next" disabled={busy || !phrase.trim()}>
            {t('continue')}
          </Button>
        </ButtonRow>
      </form>

      {/* Each Divider sits in its own block: its my-1 would otherwise win over
          this stack's gap and put the next heading on the line. */}
      {isCustodial && (
        <div>
          <Divider />
          <div className="space-y-3 pt-4">
            <div>
              <RowTitle icon={UserCircle}>{t('phraseReplaced.providerTitle')}</RowTitle>
              <p className={SETTINGS_HELP}>{t('phraseReplaced.providerBody')}</p>
            </div>
            <div className="flex flex-col gap-2">
              {PROVIDER_ORDER.map((p) => {
                const Icon = PROVIDER_ICON[p];
                return (
                  <Button key={p} icon={<Icon />} disabled={busy} onClick={() => void withProvider(p)}>
                    {t(PROVIDER_CONTINUE_KEY[p])}
                  </Button>
                );
              })}
            </div>
            {pastedCode !== null && (
              <div className="space-y-2">
                <TextField
                  label={t('chooseMode.desktopCodeTitle')}
                  hint={t('chooseMode.desktopCodeHint')}
                  placeholder={t('chooseMode.desktopCodePlaceholder')}
                  value={pastedCode}
                  onChange={(e) => setPastedCode(e.target.value)}
                  autoComplete="off"
                  {...NO_TEXT_ASSIST}
                  disabled={busy}
                />
                <Button action="next" disabled={busy || !pastedCode.trim()} onClick={() => void finishProvider()}>
                  {t('chooseMode.resumeAction')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <div>
        <Divider />
        <div className="divide-y divide-divider pt-1">
          {pubkey && encryptionKey && (
            <div className={SETTINGS_ROW}>
              <div className="min-w-0 flex-1">
                <RowTitle icon={BoxArrowUp}>{t('phraseReplaced.exportTitle')}</RowTitle>
                <p className={SETTINGS_HELP}>{t('phraseReplaced.exportBody')}</p>
              </div>
              <Button action="export" className="self-start lg:self-auto" disabled={exported === 'busy'} onClick={() => hasPin() ? setConfirmExport(true) : void exportNotes()}>
                {t('phraseReplaced.exportAction')}
              </Button>
              {confirmExport && (
                <InlinePinGate
                  key={pubkey}
                  prompt="protectedGate.exportTitle"
                  onCancel={() => setConfirmExport(false)}
                  onSuccess={() => { setConfirmExport(false); void exportNotes(); }}
                />
              )}
              {exported === 'done' && <div className="basis-full"><Callout tone="success">{t('phraseReplaced.exportDone')}</Callout></div>}
              {exported === 'incomplete' && <div className="basis-full"><Callout tone="warning">{t('phraseReplaced.exportIncomplete')}</Callout></div>}
              {exported === 'failed' && <div className="basis-full"><Callout tone="danger">{t('phraseReplaced.exportFailed')}</Callout></div>}
            </div>
          )}
          <div className={SETTINGS_ROW}>
            <div className="min-w-0 flex-1">
              <RowTitle icon={SignOut}>{t('phraseReplaced.signOutRowTitle')}</RowTitle>
              <p className={SETTINGS_HELP}>{t('phraseReplaced.signOutRowHelp')}</p>
            </div>
            <Button icon={<SignOut aria-hidden="true" />} className="self-start lg:self-auto" disabled={busy} onClick={() => setAskSignOut(true)}>
              {t('settings:account.signOut')}
            </Button>
          </div>
        </div>
      </div>

      {scanning && (
        <QrScannerModal
          onScanned={(scanned) => {
            setScanning(false);
            edit.current++;
            idleCheck.current?.('scan');
            setPhrase(scanned);
            void enter(scanned);
          }}
          onClose={() => setScanning(false)}
        />
      )}
      {switchFor !== null && (
        <ConfirmModal
          title={t('signIn.switchTitle')}
          confirmLabel={t('signIn.switchConfirm')}
          variant="info"
          onConfirm={() => {
            setSwitchFor(null);
            if (idleCheck.current?.() === false) void enter(phrase, switchFor.confirm);
          }}
          onClose={() => setSwitchFor(null)}
        >
          {t('signIn.switchBody')}
        </ConfirmModal>
      )}
      {askSignOut && (
        <ConfirmModal
          title={t('phraseReplaced.signOutTitle')}
          confirmLabel={t('settings:account.signOut')}
          onConfirm={() => void signOut({ keepUnsyncedNotes: true })}
          onClose={() => setAskSignOut(false)}
        >
          {t('phraseReplaced.signOutBody')}
        </ConfirmModal>
      )}
    </Modal>
  );
}
