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
  let chromeThirdPartyMode: Bool?
  let blockedBrowserPackage: String?
  let quickTypeEnabled: Bool
  let biometryType: String?
  let secretKind: String?
  let account: String?
  let appWrapJson: String?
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
    let meta = store.readMeta()
    let storedAccount = meta?.account
    let accountMatch = expectedAccount == nil || storedAccount == nil || storedAccount == expectedAccount
    let activeAccount = storedAccount ?? expectedAccount

    let hasCopy = accountMatch && store.hasFillCopy()
    let hasAppWrap = accountMatch && store.hasAppWrap()
    let hasSecret = accountMatch && store.hasSecretWrap()
    let hasBio = (accountMatch && activeAccount != nil) ? store.keychain.hasBioFillKey(account: activeAccount!) : false
    let appWrapStr = (hasAppWrap ? (try? String(contentsOf: store.appWrapURL, encoding: .utf8)) : nil)

    let wiped = meta?.wipedByLockout ?? false
    let suspended = meta?.suspendedByPhraseChange ?? false
    let enabled = hasCopy && hasAppWrap && !wiped && !suspended

    return FillStatusResult(
      enabled: enabled,
      hasSecretWrap: hasSecret,
      hasBiometricWrap: hasBio,
      wipedByLockout: wiped,
      suspendedByPhraseChange: suspended,
      itemCount: enabled ? UInt32(max(0, meta?.itemCount ?? 0)) : 0,
      updatedAt: enabled ? UInt64(max(0, meta?.updatedAt ?? 0)) : 0,
      systemEnabled: systemEnabled,
      chromeThirdPartyMode: nil,
      blockedBrowserPackage: nil,
      quickTypeEnabled: meta?.quickTypeEnabled ?? true,
      biometryType: detectBiometryType(),
      secretKind: meta?.secretKind,
      account: storedAccount,
      appWrapJson: appWrapStr
    )
  }

  private func updateCredentialStore(enabled: Bool, identities: [QuickTypeIdentityArg]) async {
    let store = ASCredentialIdentityStore.shared
    let state = await store.state()
    guard state.isEnabled else { return }

    if !enabled || identities.isEmpty {
      try? await store.removeAllCredentialIdentities()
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

    try? await store.replaceCredentialIdentities(built)
  }

  private func clearCredentialStore() async throws {
    let store = ASCredentialIdentityStore.shared
    do {
      try await store.removeAllCredentialIdentities()
    } catch let err as ASCredentialIdentityStoreError where err.code == .storeDisabled {
      // Safe to ignore when the AutoFill extension is not enabled in iOS Settings.
      return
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
        try store.writeAtomic(try encoder.encode(secretWrap), to: store.secretWrapURL)
        try store.writeAtomic(Data(args.appWrapJson.utf8), to: store.appWrapURL)
        try store.writeAtomic(copyBin, to: store.copyURL)
        try store.keychain.saveInboxPublic(inboxPub, account: account)
        try store.keychain.writeFailCount(0, account: account)
        try store.keychain.writeLastCopyAt(Int64(args.updatedAt), account: account)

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
          updatedAt: Int64(args.updatedAt),
          itemCount: Int(args.itemCount),
          secretKind: args.secretKind,
          biometricEnabled: bioStored,
          quickTypeEnabled: args.quickTypeEnabled,
          isPro: args.isPro,
          wipedByLockout: false,
          suspendedByPhraseChange: false
        )
        try store.writeMeta(meta)

        Task {
          await self.updateCredentialStore(enabled: args.quickTypeEnabled, identities: args.identities)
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
          let copyBin = Data(base64Encoded: args.copyBinB64)
        else {
          return invoke.reject("bad-arg", code: "bad-arg")
        }
        let store = try self.openStore()
        // Refuse late writes after fill_clear / lockout removed app.wrap.
        guard store.hasAppWrap() else {
          return invoke.reject("gone", code: "gone")
        }
        try store.writeAtomic(copyBin, to: store.copyURL)
        try store.keychain.writeLastCopyAt(Int64(args.updatedAt), account: account)
        if args.clearPending == true {
          store.removePendingCopy()
        }
        if let pubStr = args.inboxPublicB64, let pub = Data(base64Encoded: pubStr), pub.count == 32 {
          try store.keychain.saveInboxPublic(pub, account: account)
        }
        let hasUnlockWrap = store.hasSecretWrap() || store.keychain.hasBioFillKey(account: account)
        var meta = store.readMeta() ?? FillMeta(v: 1, account: account)
        let prevSuspended = meta.suspendedByPhraseChange == true
        let suspended = prevSuspended && !hasUnlockWrap
        meta.account = account
        meta.itemCount = Int(args.itemCount)
        meta.updatedAt = Int64(args.updatedAt)
        meta.isPro = args.isPro
        meta.quickTypeEnabled = args.quickTypeEnabled
        // Preserve phrase-change suspension until an unlock wrap exists, without turning
        // a remote PIN drop (D3) on a non-biometric device into phrase-change suspension.
        meta.suspendedByPhraseChange = suspended
        try store.writeMeta(meta)

        Task {
          await self.updateCredentialStore(enabled: args.quickTypeEnabled && !suspended, identities: args.identities)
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
        guard store.hasAppWrap() else {
          return invoke.reject("gone", code: "gone")
        }
        try store.writeAtomic(Data(args.appWrapJson.utf8), to: store.appWrapURL)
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
        guard store.hasAppWrap(), store.readMeta()?.account.map({ $0 == account }) ?? true else {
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

        var meta = store.readMeta() ?? FillMeta(v: 1, account: account)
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
        var stored = false
        if args.enabled {
          guard store.hasAppWrap(), store.readMeta()?.account.map({ $0 == account }) ?? true else {
            return invoke.reject("gone", code: "gone")
          }
          let la = LAContext()
          guard la.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            return invoke.reject("unsupported", code: "unsupported")
          }
          try store.keychain.saveBioFillKey(fillKey, account: account)
          stored = true
        } else {
          store.keychain.deleteBioFillKey(account: account)
        }
        if var meta = store.readMeta() {
          meta.biometricEnabled = stored
          try? store.writeMeta(meta)
        }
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
        store.suspendForPhraseChange(account: args.account.lowercased())
        Task {
          do {
            try await self.clearCredentialStore()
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
        Task {
          do {
            try await self.clearCredentialStore()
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
