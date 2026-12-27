import { isVisible } from '../fill/read';
import { classifyFocusedField } from '../fill/rules';
import {
  extractCapturedCredentials,
  extractStageUsername,
  isTrustedInputValue,
  recordTrustedInputValue,
  wasPasswordInput,
} from '../saveCapture';
import { currentTheme, eventTarget, trySend } from './dom';

const CLICK_COALESCE_MS = 150;
const SUBMIT_ACTION_RE =
  /^\s*(log\s*in|sign\s*in|sign\s*up|register|create|continue|next|submit|save|confirm|update|change|reset|set\s+password|get\s+started|join|finish|done|anmelden|einloggen|registrieren|weiter|speichern|ändern|aktualisieren|bestätigen|connexion|se\s+connecter|inscrire|enregistrer|continuer|iniciar\s+sesi[oó]n|registrarse|guardar|actualizar|acceder|continuar)\b/i;

interface CaptureTargetOptions {
  form?: HTMLFormElement | null;
  submitControl?: Element | null;
}

export interface FormCaptureController {
  isSubmitControl: (el: Element | null) => HTMLElement | null;
  trackTrustedEdit: (e: Event) => void;
  onKeydown: (e: KeyboardEvent) => void;
  onClick: (e: MouseEvent) => void;
  onSubmit: (e: SubmitEvent) => void;
  flushOnPagehide: () => void;
  isSubmittedFormStillVisible: () => boolean;
}

export function createFormCaptureController(
  isOwned: (el: Element) => boolean,
): FormCaptureController {
  // Post-submit capture & decoupled notification bar state.
  let lastTypedUsername = '';
  let lastCapturedPasswordEl: HTMLInputElement | null = null;
  let lastPasswordEditedAt = 0;
  let submittedRecently = false;
  let coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingCoalesced: (() => void) | null = null;

  function isSubmitControl(el: Element | null): HTMLElement | null {
    const btn = el?.closest?.('button, input[type="submit"], input[type="image"], [role="button"]');
    if (!(btn instanceof HTMLElement) || isOwned(btn)) return null;
    if (btn instanceof HTMLInputElement && (btn.type === 'submit' || btn.type === 'image')) return btn;
    if (btn instanceof HTMLButtonElement) {
      const t = btn.getAttribute('type')?.toLowerCase();
      if (t === 'submit' || (!t && btn.closest('form'))) return btn;
      if (t === 'reset') return null;
    }
    const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`.trim();
    const ctrlVisible =
      btn instanceof HTMLInputElement
        ? isVisible(btn).visible
        : btn.getBoundingClientRect().width > 0 &&
          btn.getBoundingClientRect().height > 0 &&
          getComputedStyle(btn).visibility !== 'hidden';
    if (label && SUBMIT_ACTION_RE.test(label) && ctrlVisible) return btn;
    return null;
  }

  function flushCaptureNow(
    trigger: 'submit' | 'click' | 'keydown' | 'pagehide',
    opts?: CaptureTargetOptions,
  ): void {
    const res = extractCapturedCredentials(document, {
      ...opts,
      lastTypedUsername,
      trigger,
    });
    if (res) {
      lastCapturedPasswordEl = res.primaryPasswordEl;
      submittedRecently = true;
      if (coalesceTimer) {
        clearTimeout(coalesceTimer);
        coalesceTimer = undefined;
      }
      pendingCoalesced = null;
      void trySend({
        type: 'notify:capture',
        ...res.captured,
        theme: currentTheme(),
      });
      return;
    }
    const stagedUser = extractStageUsername(document, opts ?? {});
    if (stagedUser) {
      lastTypedUsername = stagedUser;
      void trySend({ type: 'notify:stageUsername', username: stagedUser });
    }
  }

  function scheduleCaptureSnapshot(
    trigger: 'click' | 'keydown',
    opts: CaptureTargetOptions,
  ): void {
    // Read DOM values synchronously BEFORE React/Vue can unmount the form on click/key!
    const res = extractCapturedCredentials(document, {
      ...opts,
      lastTypedUsername,
      trigger,
    });
    const stagedUser = res ? null : extractStageUsername(document, opts);
    if (!res && !stagedUser) return;
    if (res) lastCapturedPasswordEl = res.primaryPasswordEl;
    if (stagedUser) lastTypedUsername = stagedUser;
    if (coalesceTimer) clearTimeout(coalesceTimer);
    const theme = currentTheme();
    const dispatch = () => {
      coalesceTimer = undefined;
      pendingCoalesced = null;
      if (res) {
        submittedRecently = true;
        void trySend({ type: 'notify:capture', ...res.captured, theme });
      } else if (stagedUser) {
        void trySend({ type: 'notify:stageUsername', username: stagedUser });
      }
    };
    pendingCoalesced = dispatch;
    coalesceTimer = setTimeout(dispatch, CLICK_COALESCE_MS);
  }

  function onKeydown(e: KeyboardEvent): void {
    if (!e.isTrusted || (e.key !== 'Enter' && e.key !== ' ')) return;
    const target = eventTarget(e);
    if (!(target instanceof Element)) return;
    const ctrl = isSubmitControl(target);
    if (ctrl) {
      scheduleCaptureSnapshot('keydown', { submitControl: ctrl });
    } else if (e.key === 'Enter' && target instanceof HTMLInputElement && !isOwned(target) &&
        (target.type === 'password' || target.type === 'text' || target.type === 'email' || lastCapturedPasswordEl)) {
      scheduleCaptureSnapshot('keydown', { form: target.form });
    }
  }

  function onClick(e: MouseEvent): void {
    const target = eventTarget(e);
    if (!e.isTrusted || !(target instanceof Element)) return;
    const ctrl = isSubmitControl(target);
    if (ctrl) scheduleCaptureSnapshot('click', { submitControl: ctrl });
  }

  function onSubmit(e: SubmitEvent): void {
    if (!e.isTrusted) return;
    const target = eventTarget(e);
    const form = target instanceof HTMLFormElement ? target : null;
    flushCaptureNow('submit', { form });
  }

  const trackTrustedEdit = (e: Event): void => {
    const target = eventTarget(e);
    if (!e.isTrusted || !(target instanceof HTMLInputElement) || isOwned(target)) return;
    const input = target;
    const text = input.type === 'email' || input.type === 'text';
    const kind = text ? classifyFocusedField(document, input)?.kind : undefined;
    // A trusted input can update a revealed password, while change alone
    // only confirms the recorded value.
    const revealedEdit = input.type === 'text' && e.type === 'input' && wasPasswordInput(input);
    const password = revealedEdit || input.type === 'password' || kind === 'currentPassword' || kind === 'newPassword';
    if (!password && input.type === 'text' && e.type === 'change' && isTrustedInputValue(input, true)) return;
    recordTrustedInputValue(input, password);
    if (password) {
      lastCapturedPasswordEl = input;
      lastPasswordEditedAt = Date.now();
      submittedRecently = false;
    } else if (kind === 'username') {
      const value = input.value.trim();
      if (value) lastTypedUsername = value;
    }
  };

  function flushOnPagehide(): void {
    if (pendingCoalesced) {
      if (coalesceTimer) clearTimeout(coalesceTimer);
      pendingCoalesced();
    } else if (
      !submittedRecently &&
      lastCapturedPasswordEl &&
      Date.now() - lastPasswordEditedAt < 30_000
    ) {
      flushCaptureNow('pagehide', { form: lastCapturedPasswordEl.form });
    }
  }

  function isSubmittedFormStillVisible(): boolean {
    return Boolean(
      lastCapturedPasswordEl &&
        lastCapturedPasswordEl.isConnected &&
        isVisible(lastCapturedPasswordEl).visible,
    );
  }

  return {
    isSubmitControl,
    trackTrustedEdit,
    onKeydown,
    onClick,
    onSubmit,
    flushOnPagehide,
    isSubmittedFormStillVisible,
  };
}
