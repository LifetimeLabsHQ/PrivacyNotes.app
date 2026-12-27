import AuthenticationServices
import CxpHook
import Foundation
import LocalAuthentication
import PhoneAutofillCore
import SwiftRs
@preconcurrency import Tauri
import UIKit

private struct QuickTypeIdentityArg: Decodable {
  let kind: String
  let item: String
  let host: String
  let username: String
  let rpId: String?
  let userHandle: String?
  let credentialId: String?
}

private struct StatusArgs: Decodable {
  let account: String?
}

private struct AccountArgs: Decodable {
  let account: String
}

private struct DeviceDeriveArgs: Decodable {
  let account: String
  let context: String
  let peerPubB64: String?
  let wrapSaltB64: String?
  let createIfMissing: Bool
}

private struct SetupArgs: Decodable {
  let account: String
  let fillKeyB64: String
  let appWrapJson: String
  let secret: String
  let secretKind: String
  let inboxPublicB64: String
  let useBiometric: Bool
  let quickTypeEnabled: Bool
  let isPro: Bool
  let copyBinB64: String
  let itemCount: UInt32
  let updatedAt: UInt64
  let identities: [QuickTypeIdentityArg]
}

private struct CopyWriteArgs: Decodable {
  let account: String
  let copyBinB64: String
  let itemCount: UInt32
  let updatedAt: UInt64
  let isPro: Bool
  let quickTypeEnabled: Bool
  let inboxPublicB64: String?
  let clearPending: Bool?
  let identities: [QuickTypeIdentityArg]
}

private struct AppWrapWriteArgs: Decodable {
  let account: String
  let appWrapJson: String
  let inboxPublicB64: String?
}

private struct SecretRewrapArgs: Decodable {
  let account: String
  let fillKeyB64: String
  let secret: String
  let secretKind: String
}

private struct BioRebindArgs: Decodable {
  let account: String
  let fillKeyB64: String
  let enabled: Bool
}

private struct ClearArgs: Decodable {
  let keepOutbox: Bool
}

private struct FillStatusResult: Encodable {
  let enabled: Bool
  let hasSecretWrap: Bool
  let hasBiometricWrap: Bool
  let wipedByLockout: Bool
  let suspendedByPhraseChange: Bool
  let itemCount: UInt32
  let updatedAt: UInt64
  let systemEnabled: Bool
  let quickTypeEnabled: Bool
  let biometryType: String?
  let secretKind: String?
  let account: String?
  let appWrapJson: String?
  let outboxWritersIdle: Bool
}

private struct DeviceDeriveResult: Encodable {
  let secretB64: String
  let peerPubB64: String?
}

/// iOS native half of Phone Autofill & Passkeys.
/// Reached from Rust (`src/fill_copy.rs`) only; never receives `localDataKey`
/// or `fillAppSubkey`.
class PhoneAutofillPlugin: Plugin {
  private let queue = DispatchQueue(label: "app.privacynotes.phoneautofill")
  private lazy var identities = IdentityUpdates(queue: queue)

  private func openStore() throws -> FillStore {
    guard
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: FillStore.appGroupIdentifier
      )
    else {
      throw FillCryptoError.ioError("app group container unavailable")
    }
    let keychain = try SecurityFillKeychain.fromMainBundle()
    return FillStore(containerDir: container, keychain: keychain)
  }

  private func detectBiometryType() -> String {
    let ctx = LAContext()
    _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    switch ctx.biometryType {
    case .faceID: return "faceId"
    case .touchID: return "touchId"
    default: return "none"
    }
  }

  private func buildStatus(store: FillStore, expectedAccount: String?, systemEnabled: Bool) -> FillStatusResult {
    let wrap = store.ownedAppWrap(for: expectedAccount)
    let meta = wrap?.meta ?? store.readMeta()
    let storedAccount = meta?.account ?? wrap?.owner ?? store.readAppWrap()?.account
    let hasCopy = wrap != nil && store.hasFillCopy()
    let hasSecret = wrap != nil && store.hasSecretWrap()
    let hasBio = wrap.map { store.keychain.hasBioFillKey(account: $0.owner) } ?? false

    let wiped = meta?.wipedByLockout ?? false
    let suspended = meta?.suspendedByPhraseChange ?? false
    let enabled = hasCopy && !wiped && !suspended

    // A pause or lockout can remove the copy while the account's floor survives.
    // A write checks the Keychain again before publishing, even if this hint failed.
    let floor = (expectedAccount ?? storedAccount).flatMap { try? store.keychain.readLastCopyAt(account: $0) }
    return FillStatusResult(
      enabled: enabled,
      hasSecretWrap: hasSecret,
      hasBiometricWrap: hasBio,
      wipedByLockout: wiped,
      suspendedByPhraseChange: suspended,
      itemCount: enabled ? UInt32(clamping: meta?.itemCount ?? 0) : 0,
      updatedAt: UInt64(max(0, floor ?? (wrap != nil ? meta?.updatedAt : nil) ?? 0)),
      systemEnabled: systemEnabled,
      quickTypeEnabled: meta?.quickTypeEnabled ?? (storedAccount == nil),
      biometryType: detectBiometryType(),
      secretKind: meta?.secretKind,
      account: storedAccount,
      appWrapJson: wrap?.json,
      outboxWritersIdle: store.outboxWritersIdle()
    )
  }

  private func updateCredentialStore(
    enabled: Bool, identities: [QuickTypeIdentityArg], current: () -> Bool
  ) async throws {
    let store = ASCredentialIdentityStore.shared
    let state = await store.state()
    guard state.isEnabled else { return }

    if !enabled || identities.isEmpty {
      try await clearCredentialStore(current: current)
      return
    }

    var built: [ASCredentialIdentity] = []
    built.reserveCapacity(identities.count)

    for entry in identities {
      switch entry.kind {
      case "password":
        let serviceId = ASCredentialServiceIdentifier(identifier: entry.host, type: .domain)
        built.append(
          ASPasswordCredentialIdentity(
            serviceIdentifier: serviceId,
            user: entry.username,
            recordIdentifier: entry.item
          )
        )
      case "passkey":
        guard
          let rpId = entry.rpId, !rpId.isEmpty,
          let userHandleStr = entry.userHandle,
          let userHandle = FillCrypto.base64UrlDecode(userHandleStr),
          let credIdStr = entry.credentialId,
          let credId = FillCrypto.base64UrlDecode(credIdStr)
        else { continue }
        built.append(
          ASPasskeyCredentialIdentity(
            relyingPartyIdentifier: rpId,
            userName: entry.username,
            credentialID: credId,
            userHandle: userHandle,
            recordIdentifier: entry.item
          )
        )
      case "totp":
        if #available(iOS 18.0, *) {
          let serviceId = ASCredentialServiceIdentifier(identifier: entry.host, type: .domain)
          built.append(
            ASOneTimeCodeCredentialIdentity(
              serviceIdentifier: serviceId,
              label: entry.username.isEmpty ? entry.host : entry.username,
              recordIdentifier: entry.item
            )
          )
        }
      default:
        continue
      }
    }

    let lease = try await openStore().beginIdentityUpdate()
    defer { try? lease.close() }
    guard current() else { return }
    do {
      try await store.replaceCredentialIdentities(built)
    } catch let error as ASCredentialIdentityStoreError where error.code == .storeDisabled {
      return
    }
  }

  private func clearCredentialStore(current: () -> Bool) async throws {
    let lease = try await openStore().beginIdentityUpdate()
    defer { try? lease.close() }
    try await IdentityUpdates.remove(ifCurrent: current) {
      try await ASCredentialIdentityStore.shared.removeAllCredentialIdentities()
    }
  }

  private func mapError(_ error: Error) -> String {
    if let kc = error as? FillKeychainError {
      switch kc {
      case .missingAccessGroup, .unavailable: return "unavailable"
      case .keyMissing: return "key-missing"
      case .cancelled: return "cancelled"
      case .authFailed, .invalidated: return "gone"
      case .invalidData: return "bad-arg"
      case .keychainStatus: return "io"
      }
    }
    if let fc = error as? FillCryptoError {
      switch fc {
      case .invalidAccount, .invalidKeyLength, .invalidNonceLength, .invalidEnvelope, .invalidEncoding:
        return "bad-arg"
      case .lockedOut:
        return "locked-out"
      default:
        return "io"
      }
    }
    return "io"
  }

  @objc public func status(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(StatusArgs.self)
    Task {
      let state = await ASCredentialIdentityStore.shared.state()
      self.queue.async {
        do {
          let store = try self.openStore()
          let result = self.buildStatus(
            store: store,
            expectedAccount: args?.account?.lowercased(),
            systemEnabled: state.isEnabled
          )
          invoke.resolve(result)
        } catch {
          invoke.reject(self.mapError(error), code: self.mapError(error))
        }
      }
    }
  }

  @objc public func deviceDerive(_ invoke: Invoke) {
    let args: DeviceDeriveArgs
    do {
      args = try invoke.parseArgs(DeviceDeriveArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard FillCrypto.isValidAccount(account), args.context == "app" else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        let ctxData = FillCrypto.deviceAppContext

        let store = try self.openStore()
        if args.createIfMissing {
          try store.ensureInstallMarkerOrCleanupOrphans()
          try store.keychain.ensureDeviceKey(account: account)
        }

        let peerPub: Data
        if let provided = args.peerPubB64 {
          guard let decoded = Data(base64Encoded: provided), decoded.count == 65 else {
            return invoke.reject("bad-arg", code: "bad-arg")
          }
          peerPub = decoded
        } else {
          peerPub = try store.keychain.createEphemeralPeerPub()
        }

        var secret = try store.keychain.deriveDeviceSecret(account: account, peerPub: peerPub, context: ctxData)
        defer { FillCrypto.zeroize(&secret) }
        invoke.resolve(
          DeviceDeriveResult(
            secretB64: secret.base64EncodedString(),
            peerPubB64: peerPub.base64EncodedString()
          )
        )
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func setup(_ invoke: Invoke) {
    let args: SetupArgs
    do {
      args = try invoke.parseArgs(SetupArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard
          FillCrypto.isValidAccount(account),
          var fillKey = Data(base64Encoded: args.fillKeyB64), fillKey.count == 32,
          let inboxPub = Data(base64Encoded: args.inboxPublicB64), inboxPub.count == 32,
          let updatedAt = Int64(exactly: args.updatedAt),
          let copyBin = Data(base64Encoded: args.copyBinB64),
          args.secretKind == "pin" || args.secretKind == "passcode"
        else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        defer { FillCrypto.zeroize(&fillKey) }

        let store = try self.openStore()
        try store.ensureInstallMarkerOrCleanupOrphans()
        try store.keychain.ensureDeviceKey(account: account)

        // Wrap secret.wrap using Secure Enclave D_sec
        let peerPub = try store.keychain.createEphemeralPeerPub()
        var dSec = try store.keychain.deriveDeviceSecret(
          account: account,
          peerPub: peerPub,
          context: FillCrypto.deviceSecretContext
        )
        defer { FillCrypto.zeroize(&dSec) }

        let secretWrap = try FillCrypto.sealSecretWrap(
          fillKey: fillKey,
          secret: args.secret,
          secretKind: args.secretKind,
          account: account,
          deviceSecret: dSec,
          peerPub: peerPub
        )

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try store.keychain.writeLastCopyAt(updatedAt, account: account)
        try store.writeAtomic(try encoder.encode(secretWrap), to: store.secretWrapURL)
        try store.writeAtomic(Data(args.appWrapJson.utf8), to: store.appWrapURL)
        try store.writeAtomic(copyBin, to: store.copyURL)
        try store.keychain.saveInboxPublic(inboxPub, account: account)
        try store.keychain.writeFailCount(0, account: account)

        var bioStored = false
        if args.useBiometric {
          let la = LAContext()
          if la.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) {
            try store.keychain.saveBioFillKey(fillKey, account: account)
            bioStored = true
          } else {
            store.keychain.deleteBioFillKey(account: account)
          }
        } else {
          store.keychain.deleteBioFillKey(account: account)
        }

        let meta = FillMeta(
          v: 1,
          account: account,
          updatedAt: updatedAt,
          itemCount: Int(args.itemCount),
          secretKind: args.secretKind,
          biometricEnabled: bioStored,
          quickTypeEnabled: args.quickTypeEnabled,
          isPro: args.isPro,
          wipedByLockout: false,
          suspendedByPhraseChange: false
        )
        try store.writeMeta(meta)

        self.identities.enqueue { current in
          do {
            try await self.updateCredentialStore(enabled: args.quickTypeEnabled, identities: args.identities) {
              current { store.ownedMeta(account: account) != nil }
            }
          } catch {
            return invoke.reject("io", code: "io")
          }
          let state = await ASCredentialIdentityStore.shared.state()
          self.queue.async {
            invoke.resolve(self.buildStatus(store: store, expectedAccount: account, systemEnabled: state.isEnabled))
          }
        }
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func copyWrite(_ invoke: Invoke) {
    let args: CopyWriteArgs
    do {
      args = try invoke.parseArgs(CopyWriteArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard
          FillCrypto.isValidAccount(account),
          let updatedAt = Int64(exactly: args.updatedAt),
          let copyBin = Data(base64Encoded: args.copyBinB64)
        else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        let store = try self.openStore()
        guard var meta = store.ownedMeta(account: account) else {
          return invoke.reject("gone", code: "gone")
        }
        try store.keychain.writeLastCopyAt(updatedAt, account: account)
        try store.writeAtomic(copyBin, to: store.copyURL)
        if args.clearPending == true {
          store.removePendingCopy()
        }
        if let pubStr = args.inboxPublicB64, let pub = Data(base64Encoded: pubStr), pub.count == 32 {
          try store.keychain.saveInboxPublic(pub, account: account)
        }
        let hasUnlockWrap = store.hasSecretWrap() || store.keychain.hasBioFillKey(account: account)
        let prevSuspended = meta.suspendedByPhraseChange == true
        let suspended = prevSuspended && !hasUnlockWrap
        meta.account = account
        meta.itemCount = Int(args.itemCount)
        meta.updatedAt = updatedAt
        meta.isPro = args.isPro
        meta.quickTypeEnabled = args.quickTypeEnabled
        // Preserve phrase-change suspension until an unlock wrap exists, without turning
        // a remote PIN drop (D3) on a non-biometric device into phrase-change suspension.
        meta.suspendedByPhraseChange = suspended
        try store.writeMeta(meta)

        self.identities.enqueue { current in
          do {
            try await self.updateCredentialStore(enabled: args.quickTypeEnabled && !suspended, identities: args.identities) {
              current { store.ownedMeta(account: account) != nil }
            }
          } catch {
            return invoke.reject("io", code: "io")
          }
          invoke.resolve()
        }
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func appWrapWrite(_ invoke: Invoke) {
    let args: AppWrapWriteArgs
    do {
      args = try invoke.parseArgs(AppWrapWriteArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard FillCrypto.isValidAccount(account) else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        let store = try self.openStore()
        guard store.ownedMeta(account: account) != nil else {
          return invoke.reject("gone", code: "gone")
        }
        let data = Data(args.appWrapJson.utf8)
        guard (try? JSONDecoder().decode(AppWrapEnvelope.self, from: data))?.account == account else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        try store.writeAtomic(data, to: store.appWrapURL)
        if let pubStr = args.inboxPublicB64, let pub = Data(base64Encoded: pubStr), pub.count == 32 {
          try store.keychain.saveInboxPublic(pub, account: account)
        }
        invoke.resolve()
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func secretRewrap(_ invoke: Invoke) {
    let args: SecretRewrapArgs
    do {
      args = try invoke.parseArgs(SecretRewrapArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard
          FillCrypto.isValidAccount(account),
          var fillKey = Data(base64Encoded: args.fillKeyB64), fillKey.count == 32,
          args.secretKind == "pin" || args.secretKind == "passcode"
        else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        defer { FillCrypto.zeroize(&fillKey) }

        let store = try self.openStore()
        // Refuse a late re-wrap after fill_clear / lockout removed app.wrap, or
        // for another account, so it cannot put a door back on wiped files.
        guard var meta = store.ownedMeta(account: account) else {
          return invoke.reject("gone", code: "gone")
        }
        try store.keychain.ensureDeviceKey(account: account)
        let peerPub = try store.keychain.createEphemeralPeerPub()
        var dSec = try store.keychain.deriveDeviceSecret(
          account: account,
          peerPub: peerPub,
          context: FillCrypto.deviceSecretContext
        )
        defer { FillCrypto.zeroize(&dSec) }

        let secretWrap = try FillCrypto.sealSecretWrap(
          fillKey: fillKey,
          secret: args.secret,
          secretKind: args.secretKind,
          account: account,
          deviceSecret: dSec,
          peerPub: peerPub
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        try store.writeAtomic(try encoder.encode(secretWrap), to: store.secretWrapURL)
        try store.keychain.writeFailCount(0, account: account)

        meta.account = account
        meta.secretKind = args.secretKind
        meta.wipedByLockout = false
        // A phrase-change pause ends when the copy lands (copyWrite), not here:
        // a re-wrap that is not followed by a copy must leave it paused.
        meta.suspendedByPhraseChange = (meta.suspendedByPhraseChange == true) && !store.hasFillCopy()
        try store.writeMeta(meta)
        invoke.resolve()
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func bioRebind(_ invoke: Invoke) {
    let args: BioRebindArgs
    do {
      args = try invoke.parseArgs(BioRebindArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        guard
          FillCrypto.isValidAccount(account),
          var fillKey = Data(base64Encoded: args.fillKeyB64), fillKey.count == 32
        else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        defer { FillCrypto.zeroize(&fillKey) }

        let store = try self.openStore()
        guard var meta = store.ownedMeta(account: account) else {
          return invoke.reject("gone", code: "gone")
        }
        var stored = false
        if args.enabled {
          let la = LAContext()
          guard la.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            return invoke.reject("unsupported", code: "unsupported")
          }
          try store.keychain.saveBioFillKey(fillKey, account: account)
          stored = true
        } else {
          store.keychain.deleteBioFillKey(account: account)
        }
        meta.biometricEnabled = stored
        try? store.writeMeta(meta)
        invoke.resolve(["value": stored])
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func secretDrop(_ invoke: Invoke) {
    let args: AccountArgs
    do {
      args = try invoke.parseArgs(AccountArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let account = args.account.lowercased()
        let store = try self.openStore()
        guard store.ownedMeta(account: account) != nil else {
          return invoke.reject("gone", code: "gone")
        }
        try? FileManager.default.removeItem(at: store.secretWrapURL)
        store.keychain.deleteFailCount(account: account)
        invoke.resolve()
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func suspend(_ invoke: Invoke) {
    let args: AccountArgs
    do {
      args = try invoke.parseArgs(AccountArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    queue.async {
      do {
        let store = try self.openStore()
        let account = args.account.lowercased()
        guard store.suspendForPhraseChange(account: account) else {
          return invoke.resolve()
        }
        self.identities.enqueue { current in
          do {
            try await self.clearCredentialStore { current { store.ownedMeta(account: account) != nil } }
            invoke.resolve()
          } catch {
            invoke.reject("io", code: "io")
          }
        }
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func clear(_ invoke: Invoke) {
    let args = try? invoke.parseArgs(ClearArgs.self)
    let keepOutbox = args?.keepOutbox ?? false
    queue.async {
      do {
        let store = try self.openStore()
        store.clear(keepOutbox: keepOutbox)
        self.identities.enqueue { current in
          do {
            try await self.clearCredentialStore { current { !store.hasAppWrap() } }
            invoke.resolve()
          } catch {
            invoke.reject("io", code: "io")
          }
        }
      } catch {
        let code = self.mapError(error)
        invoke.reject(code, code: code)
      }
    }
  }

  @objc public func openOsSettings(_ invoke: Invoke) {
    Task { @MainActor in
      if #available(iOS 18.0, *) {
        let enabled = await ASSettingsHelper.requestToTurnOnCredentialProviderExtension()
        if enabled {
          invoke.resolve()
          return
        }
      }
      try? await ASSettingsHelper.openCredentialProviderAppSettings()
      invoke.resolve()
    }
  }
}

@_cdecl("init_plugin_phone_autofill")
func initPlugin() -> Plugin {
  // Also from `+load`; calling it here keeps the hook's object file linked.
  pn_cxp_install_hook()
  return PhoneAutofillPlugin()
}
