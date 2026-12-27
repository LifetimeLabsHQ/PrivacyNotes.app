/**
 * What phraseChange.ts uses of the boot modules, passed in through
 * `registerChangeEnv`: it is lazy, so a static import would split each boot
 * module out of its shared chunk: +2 kB boot path.
 */
import { parseAccountLoginStatus } from './accountLoginsCore';
import {
  PHRASE_CHANGE_KEY,
  PHRASE_STORAGE_KEY,
  ownsLocalData,
  removePendingPhraseChange,
} from './authStorage';
import {
  buildPinWrap,
  commitPreparedBiometric,
  discardPreparedBiometric,
  hasBiometricCredential,
  hasPinWrappedPhrase,
  openPinWrapBlob,
  prepareBiometricForPhrase,
  removeBiometricCredential,
  removePinWrappedPhrase,
  storeBuiltPinWrap,
} from './biometric';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { readFnErrorBody } from './devices';
import { forgetResolveAnswers, resolveRegistered, resolveSigningKey } from './identity';
import { ringKeyCopies } from './keyRing';
import { signInStamp, signedOutSince } from './liveSignIn';
import { ensureLevel2, isMfaRefusal } from './mfaStep';
import { appLockArmed, sealPhraseForDevice, unwrapStoredEnvelope } from './phraseAtRest';
import { clearPinFailures, getPinLockoutState, recordPinFailure } from './pin';
import { isSealedPinWrap, openSealedPinWrap, sealPinCiphertext, sealsPinWrapHere } from './pinWrapSeal';
import { trustAwareStorage } from './trustStorage';
import { readSettingsRowForChange } from './userSettings';

export const phraseChangeEnv = {
  parseAccountLoginStatus,
  PHRASE_CHANGE_KEY,
  PHRASE_STORAGE_KEY,
  ownsLocalData,
  removePendingPhraseChange,
  buildPinWrap,
  commitPreparedBiometric,
  discardPreparedBiometric,
  hasBiometricCredential,
  hasPinWrappedPhrase,
  openPinWrapBlob,
  prepareBiometricForPhrase,
  removeBiometricCredential,
  removePinWrappedPhrase,
  storeBuiltPinWrap,
  isDemoMode,
  isUnsyncedLocalVault,
  readFnErrorBody,
  forgetResolveAnswers,
  resolveRegistered,
  resolveSigningKey,
  ringKeyCopies,
  signInStamp,
  signedOutSince,
  ensureLevel2,
  isMfaRefusal,
  appLockArmed,
  sealPhraseForDevice,
  unwrapStoredEnvelope,
  clearPinFailures,
  getPinLockoutState,
  recordPinFailure,
  isSealedPinWrap,
  openSealedPinWrap,
  sealPinCiphertext,
  sealsPinWrapHere,
  trustAwareStorage,
  readSettingsRowForChange,
};

export type ChangeEnv = typeof phraseChangeEnv;
