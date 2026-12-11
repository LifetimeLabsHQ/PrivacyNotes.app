// Shared per-pass contracts for packages/web/src/authHandshake.ts and its stages.
// Imported only within authHandshake.
import type { SupabaseClient } from '@notes/shared';
import type { SignInIdentity } from '../identity';
import type { SignInStamp } from '../liveSignIn';
import type { AuthMethod } from '../auth';

export type HandshakeOAuthSession = { accessToken: string; authUid: string };

export type HandshakeLocalOnlyOpts = {
  skipPasswordRemint?: boolean;
  commitGraduation?: { enableSync: boolean };
};

export type HandshakeLinkedUser = { email?: string | null; is_anonymous?: boolean };

export interface HandshakeSessionState {
  mintedThisPass: boolean;
  authUid: string | undefined;
  accessToken: string | undefined;
  linkedUser: HandshakeLinkedUser | undefined;
  createdSession: string | null;
  createdToken: string | null;
}

export interface ResolveHandshakeIdentityArgs {
  supabase: SupabaseClient;
  seed: Uint8Array;
  oauthSession?: HandshakeOAuthSession;
  freshVault: boolean;
  since: SignInStamp;
  authenticatingRef: { current: { stamp: SignInStamp; pubkey: string | null } | null };
  ownRefusalHold: { current: (() => void) | null };
}

export interface ResolvedHandshakeIdentity {
  signingPrivateKey: Uint8Array;
  encryptionKey: Uint8Array;
  fpPepper: Uint8Array;
  signingPubkey: string;
  ownerHint: string | null;
  identity: SignInIdentity;
  holdOwnRefusals: () => void;
  pubkey: string;
  localKey: Uint8Array;
  ringTaken: boolean;
}

export interface BindHandshakeKeyEpochArgs {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  pubkey: string;
  signingPrivateKey: Uint8Array;
  encryptionKey: Uint8Array;
  localKey: Uint8Array;
  identity: SignInIdentity;
  ringTaken: boolean;
  wipePrior: boolean;
  ownerHint: string | null;
  ownRefusalHold: { current: (() => void) | null };
  failHandshake: (err: Error) => Promise<never>;
}

export interface EstablishHandshakeSessionArgs {
  supabase: SupabaseClient;
  AUTH_STORAGE_KEY: string;
  pubkey: string;
  seed: Uint8Array;
  signingPubkey: string;
  signingPrivateKey: Uint8Array;
  identity: SignInIdentity;
  method: AuthMethod;
  oauthSession?: HandshakeOAuthSession;
  freshVault: boolean;
  captchaToken?: string;
  localOnlyOpts?: HandshakeLocalOnlyOpts;
  holdOwnRefusals: () => void;
  sessionState: HandshakeSessionState;
}

export interface HandshakeSessionHelpers {
  verifiedSessionKept: (readError: { name?: string; message?: string } | null) => Error | null;
  remintSession: () => Promise<{ authUid: string; accessToken: string; user: HandshakeLinkedUser | undefined }>;
}

export interface LinkHandshakePubkeyArgs extends HandshakeSessionHelpers {
  supabase: SupabaseClient;
  pubkey: string;
  deviceId: string;
  seed: Uint8Array;
  signingPrivateKey: Uint8Array;
  method: AuthMethod;
  oauthSession?: HandshakeOAuthSession;
  freshVault: boolean;
  captchaToken?: string;
  sessionState: HandshakeSessionState;
  holdOwnRefusals: () => void;
  failHandshake: (err: Error) => Promise<never>;
}
