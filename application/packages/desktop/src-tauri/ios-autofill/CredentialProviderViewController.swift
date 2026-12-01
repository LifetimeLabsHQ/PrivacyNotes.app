import AuthenticationServices
import CryptoKit
import Foundation
import LocalAuthentication
import SwiftUI
import UIKit

/// PrivacyNotes iOS AutoFill Credential Provider extension:
/// passwords, Pro 2FA one-time codes (iOS 18+), passkey assertion & registration
/// (with iOS 18+ PRF extension support), and iOS 26.2+ save-password outbox sealing.
///
/// Security invariants:
/// - Zero network calls; reads only the locally sealed `VaultFill/fill-copy.bin`
///   and `VaultFill/pending.bin`, and writes new items only to `VaultInbox/<uuid>.json`.
/// - `provideCredentialWithoutUserInteraction` ALWAYS demands user interaction (D2).
/// - `inboxPublic` is read strictly from `PNKeychainFillGroup` Keychain (never `meta.json`).
/// - Every local `loginedit` carries an `F`-keyed `phoneProof` binding the full payload.
/// - Decrypt and JSON decode run inside `autoreleasepool` and zeroize `F` promptly.
/// Spec: docs/internal/plans/mobile-password-manager.md (section 4.2)
final class CredentialProviderViewController: ASCredentialProviderViewController {
  private enum PendingFlow {
    case passwordList(serviceIdentifiers: [ASCredentialServiceIdentifier])
    case passkeyList(
      serviceIdentifiers: [ASCredentialServiceIdentifier],
      parameters: ASPasskeyCredentialRequestParameters
    )
    case oneTimeCodeList(serviceIdentifiers: [ASCredentialServiceIdentifier])
    case provideCredential(request: any ASCredentialRequest)
    case registerPasskey(request: ASPasskeyCredentialRequest)
    case savePassword(
      title: String,
      url: String,
      username: String,
      password: String
    )
  }

  private var hostingController: UIHostingController<AnyView>?
  private var pendingFlow: PendingFlow?
  private var store: FillStore?
  private var meta: FillMeta?
  /// Held transiently ONLY while a passkey registration confirmation sheet is visible
  /// so we can compute `phoneProof` and seal `pending.bin` on confirm; zeroized on
  /// completion, cancel, and `deinit`.
  private var activeFillKey: Data?
  private var hasViewAppeared: Bool = false
  private var shouldAttemptAutoBiometric: Bool = false
  private var hasAttemptedAutoBiometric: Bool = false
  private var unlockAttempt: Int = 0

  deinit {
    clearActiveFillKey()
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    hasViewAppeared = true
    attemptAutoBiometricIfReady()
  }

  private func clearActiveFillKey() {
    if activeFillKey != nil {
      FillCrypto.zeroize(&activeFillKey!)
      activeFillKey = nil
    }
  }

  // MARK: - ASCredentialProviderViewController

  override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
    // D2: Never fill silently; biometrics or app PIN/passcode is required on every fill.
    let err = NSError(
      domain: ASExtensionErrorDomain,
      code: ASExtensionError.userInteractionRequired.rawValue,
      userInfo: nil
    )
    extensionContext.cancelRequest(withError: err)
  }

  @available(iOS 26.2, *)
  override func performWithoutUserInteractionIfPossible(savePasswordRequest: ASSavePasswordRequest) {
    // Always present SaveLoginView so the user reviews title/URL/username before saving.
    let err = NSError(
      domain: ASExtensionErrorDomain,
      code: ASExtensionError.userInteractionRequired.rawValue,
      userInfo: nil
    )
    extensionContext.cancelRequest(withError: err)
  }

  override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
    startFlow(.passwordList(serviceIdentifiers: serviceIdentifiers))
  }

  override func prepareCredentialList(
    for serviceIdentifiers: [ASCredentialServiceIdentifier],
    requestParameters: ASPasskeyCredentialRequestParameters
  ) {
    startFlow(.passkeyList(serviceIdentifiers: serviceIdentifiers, parameters: requestParameters))
  }

  override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
    startFlow(.provideCredential(request: credentialRequest))
  }

  override func prepareInterface(forPasskeyRegistration registrationRequest: any ASCredentialRequest) {
    guard let req = registrationRequest as? ASPasskeyCredentialRequest else {
      cancelWithError(.failed)
      return
    }
    startFlow(.registerPasskey(request: req))
  }

  @available(iOS 18.0, *)
  override func prepareOneTimeCodeCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
    loadStoreAndMeta()
    if let meta, meta.isPro == false, store?.hasFillCopy() == true {
      showRoot(
        FreeOtpNoticeView { [weak self] in
          self?.cancelUserRequest()
        }
      )
      return
    }
    startFlow(.oneTimeCodeList(serviceIdentifiers: serviceIdentifiers))
  }

  @available(iOS 26.2, *)
  override func prepareInterface(for savePasswordRequest: ASSavePasswordRequest) {
    loadStoreAndMeta()
    guard let store, let meta, let account = meta.account, FillCrypto.isValidAccount(account),
      meta.wipedByLockout != true, meta.suspendedByPhraseChange != true,
      store.keychain.loadInboxPublic(account: account) != nil
    else {
      // With no inbox key there is no save to finish after an unlock, which
      // would leave the sheet hanging: ask the person to open the app once.
      let state = currentUnlockState(remainingTries: nil)
      if case .ready = state {
        presentUnlock(state: .notSetUp)
      } else {
        presentUnlock(state: state)
      }
      return
    }

    let rawService = savePasswordRequest.serviceIdentifier.identifier
    let isAppService = savePasswordRequest.serviceIdentifier.type == .app
    let normalizedUrl: String
    if isAppService {
      // Never convert a reverse-DNS native App ID into an https:// web URL.
      normalizedUrl = ""
    } else if rawService.lowercased().hasPrefix("http://") || rawService.lowercased().hasPrefix("https://") {
      normalizedUrl = rawService
    } else if !rawService.isEmpty {
      normalizedUrl = "https://\(rawService)"
    } else {
      normalizedUrl = ""
    }
    let defaultName = savePasswordRequest.title?.trimmingCharacters(in: .whitespacesAndNewlines)
    let displayName = (defaultName?.isEmpty == false ? defaultName! : nil)
      ?? (isAppService ? nil : SiteMatcher.matchableHost(rawService))
      ?? rawService

    let flow = PendingFlow.savePassword(
      title: displayName,
      url: normalizedUrl,
      username: savePasswordRequest.credential.user,
      password: savePasswordRequest.credential.password
    )
    pendingFlow = flow
    showRoot(
      SaveLoginView(
        initialName: displayName,
        initialUrl: normalizedUrl,
        initialUsername: savePasswordRequest.credential.user,
        password: savePasswordRequest.credential.password,
        onSave: { [weak self] name, url, username in
          self?.sealAndCompleteSavePassword(
            account: account,
            name: name,
            url: url,
            username: username,
            password: savePasswordRequest.credential.password
          )
        },
        onCancel: { [weak self] in self?.cancelUserRequest() }
      )
    )
  }

  override func prepareInterfaceForExtensionConfiguration() {
    loadStoreAndMeta()
    let isEnabled = (store?.hasFillCopy() == true) && (meta?.wipedByLockout != true) && (meta?.suspendedByPhraseChange != true)
    let count = isEnabled ? (meta?.itemCount ?? 0) : 0
    showRoot(
      ConfigView(itemCount: count, isEnabled: isEnabled) { [weak self] in
        self?.extensionContext.completeExtensionConfigurationRequest()
      }
    )
  }

  // MARK: - Store & Unlock Flow

  private func loadStoreAndMeta() {
    if store == nil,
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: FillStore.appGroupIdentifier
      ),
      let keychain = try? SecurityFillKeychain.fromMainBundle()
    {
      store = FillStore(containerDir: container, keychain: keychain)
    }
    meta = store?.readMeta()
  }

  private func startFlow(_ flow: PendingFlow) {
    clearActiveFillKey()
    pendingFlow = flow
    hasAttemptedAutoBiometric = false
    loadStoreAndMeta()
    let state = currentUnlockState(remainingTries: nil)

    if case .ready(_, let hasBiometric, _, _) = state, hasBiometric {
      shouldAttemptAutoBiometric = true
      presentUnlock(state: state, autoBiometricInFlight: true)
      attemptAutoBiometricIfReady()
    } else {
      shouldAttemptAutoBiometric = false
      presentUnlock(state: state, autoBiometricInFlight: false)
    }
  }

  private func attemptAutoBiometricIfReady() {
    guard hasViewAppeared, shouldAttemptAutoBiometric, !hasAttemptedAutoBiometric else { return }
    hasAttemptedAutoBiometric = true
    shouldAttemptAutoBiometric = false
    triggerBiometricUnlock()
  }

  private func currentUnlockState(remainingTries: Int?) -> UnlockScreenState {
    guard let store, let meta else { return .notSetUp }
    if meta.wipedByLockout == true { return .lockedOut }
    if meta.suspendedByPhraseChange == true { return .phraseSuspended }
    guard let account = meta.account, FillCrypto.isValidAccount(account), store.hasFillCopy() else {
      return .notSetUp
    }
    let isPasscode = meta.secretKind == "passcode"
    let hasBio = store.keychain.hasBioFillKey(account: account)
    let hasSecret = store.hasSecretWrap()
    if !hasBio && !hasSecret {
      return .remotePinDroppedNoBio(isPasscode: isPasscode)
    }
    return .ready(
      isPasscode: isPasscode,
      hasBiometric: hasBio,
      hasSecretWrap: hasSecret,
      remainingTries: remainingTries
    )
  }

  private func biometricButtonAppearance() -> (title: String, icon: String) {
    let ctx = LAContext()
    _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    if ctx.biometryType == .touchID {
      return (AutofillStrings.text("unlockWithTouchId", fallback: "Unlock with Touch ID"), "touchid")
    }
    return (AutofillStrings.text("unlockWithFaceId", fallback: "Unlock with Face ID"), "faceid")
  }

  private func presentUnlock(state: UnlockScreenState, autoBiometricInFlight: Bool = false) {
    unlockAttempt &+= 1
    let bio = biometricButtonAppearance()
    showRoot(
      UnlockView(
        state: state,
        biometricLabel: bio.title,
        biometricIcon: bio.icon,
        unlockAttempt: unlockAttempt,
        isAutoBiometricInFlight: autoBiometricInFlight,
        onBiometric: { [weak self] in self?.triggerBiometricUnlock() },
        onSubmitSecret: { [weak self] secret in self?.unlockWithSecret(secret) },
        onCancel: { [weak self] in self?.cancelUserRequest() }
      )
    )
  }

  private func triggerBiometricUnlock() {
    guard let store, let account = meta?.account else { return }
    let reason = AutofillStrings.text(
      "biometricPromptReason",
      fallback: "Unlock PrivacyNotes to fill your credentials"
    )
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      do {
        var fillKey = try store.keychain.loadBioFillKey(account: account, prompt: reason, context: nil)
        defer { FillCrypto.zeroize(&fillKey) }
        self.handleUnlocked(fillKey: fillKey, account: account)
      } catch {
        DispatchQueue.main.async {
          let fallbackState = self.currentUnlockState(remainingTries: nil)
          self.presentUnlock(state: fallbackState, autoBiometricInFlight: false)
        }
      }
    }
  }

  private func unlockWithSecret(_ secret: String) {
    guard let store, let account = meta?.account else { return }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      do {
        var fillKey = try store.unlockWithSecret(secret, account: account) {
          Task {
            let idStore = ASCredentialIdentityStore.shared
            let state = await idStore.state()
            if state.isEnabled {
              try? await idStore.removeAllCredentialIdentities()
            }
          }
        }
        defer { FillCrypto.zeroize(&fillKey) }
        self.handleUnlocked(fillKey: fillKey, account: account)
      } catch FillCryptoError.wrongSecret(let remaining) {
        DispatchQueue.main.async {
          self.presentUnlock(state: self.currentUnlockState(remainingTries: remaining))
        }
      } catch FillCryptoError.lockedOut {
        DispatchQueue.main.async {
          self.meta = store.readMeta()
          self.presentUnlock(state: .lockedOut)
        }
      } catch {
        DispatchQueue.main.async {
          self.meta = store.readMeta()
          self.presentUnlock(state: self.currentUnlockState(remainingTries: nil))
        }
      }
    }
  }

  /// Decrypts `fill-copy.bin` inside an `autoreleasepool` so plaintext buffers
  /// are released immediately before rendering the picker or completing.
  private func handleUnlocked(fillKey: Data, account: String) {
    guard let store, let flow = pendingFlow else { return }
    let logins: [FillLoginEntry]
    do {
      logins = try autoreleasepool {
        try store.loadUnlockedLogins(fillKey: fillKey, account: account)
      }
    } catch {
      DispatchQueue.main.async { [weak self] in
        self?.cancelWithError(.failed)
      }
      return
    }

    let isPro = meta?.isPro ?? false
    // Retain a copy of fillKey ONLY when passkey registration needs it on user confirm.
    let keyCopyForReg: Data?
    if case .registerPasskey = flow {
      keyCopyForReg = Data(fillKey)
    } else {
      keyCopyForReg = nil
    }

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let keyCopyForReg {
        self.clearActiveFillKey()
        self.activeFillKey = keyCopyForReg
      }

      switch flow {
      case .provideCredential(let request):
        self.fulfillQuickTypeRequest(request, logins: logins, isPro: isPro)

      case .passwordList(let serviceIdentifiers):
        let targetHost = self.firstHost(from: serviceIdentifiers)
        let matches = targetHost.map { SiteMatcher.matchLogins(logins, for: $0) } ?? []
        self.showRoot(
          CredentialListView(
            mode: .password,
            targetHost: targetHost,
            matches: matches,
            allLogins: logins,
            isPro: isPro,
            onSelectLogin: { [weak self] entry in
              self?.completePassword(entry, isPro: isPro)
            },
            onCancel: { [weak self] in self?.cancelUserRequest() }
          )
        )

      case .passkeyList(let serviceIdentifiers, let parameters):
        let rpId = parameters.relyingPartyIdentifier.lowercased()
        let allowed = Set(parameters.allowedCredentials)
        let passkeyChoices: [PasskeyChoice] = logins.flatMap { entry -> [PasskeyChoice] in
          // A passkey an Android app made is that app's alone (D10).
          if SiteMatcher.isAppBoundLogin(urls: entry.urls) { return [] }
          return (entry.passkeys ?? []).compactMap { pk in
            guard pk.rpId.lowercased() == rpId else { return nil }
            guard allowed.isEmpty || (FillCrypto.base64UrlDecode(pk.credentialId).map { allowed.contains($0) } ?? false) else {
              return nil
            }
            return PasskeyChoice(entry: entry, passkey: pk)
          }
        }
        let targetHost = self.firstHost(from: serviceIdentifiers) ?? rpId
        if serviceIdentifiers.isEmpty {
          // Pure WebAuthn passkey assertion modal: stay strictly in .passkey mode even
          // when no matching passkey exists (never expose passwords or call completePassword).
          self.showRoot(
            CredentialListView(
              mode: .passkey,
              targetHost: targetHost,
              matches: [],
              allLogins: [],
              passkeyChoices: passkeyChoices,
              isPro: isPro,
              onSelectLogin: { [weak self] _ in
                self?.cancelWithError(.credentialIdentityNotFound)
              },
              onSelectPasskey: { [weak self] pk in
                self?.completePasskeyAssertion(
                  passkey: pk,
                  clientDataHash: parameters.clientDataHash,
                  assertionExtensionInput: self?.extractAssertionExtensionInput(from: parameters)
                )
              },
              onCancel: { [weak self] in self?.cancelUserRequest() }
            )
          )
        } else {
          // Combined Conditional UI request: show matching passkeys alongside site
          // password matches and searchable logins, completing each with the right type.
          let passwordMatches = SiteMatcher.matchLogins(logins, for: targetHost)
          self.showRoot(
            CredentialListView(
              mode: .passkeyAndPassword,
              targetHost: targetHost,
              matches: passwordMatches,
              allLogins: logins,
              passkeyChoices: passkeyChoices,
              isPro: isPro,
              onSelectLogin: { [weak self] entry in
                self?.completePassword(entry, isPro: isPro)
              },
              onSelectPasskey: { [weak self] pk in
                self?.completePasskeyAssertion(
                  passkey: pk,
                  clientDataHash: parameters.clientDataHash,
                  assertionExtensionInput: self?.extractAssertionExtensionInput(from: parameters)
                )
              },
              onCancel: { [weak self] in self?.cancelUserRequest() }
            )
          )
        }

      case .oneTimeCodeList(let serviceIdentifiers):
        if !isPro {
          self.showRoot(FreeOtpNoticeView { [weak self] in self?.cancelUserRequest() })
          return
        }
        let targetHost = self.firstHost(from: serviceIdentifiers)
        let matches = targetHost.map { SiteMatcher.matchLogins(logins, for: $0) } ?? []
        self.showRoot(
          CredentialListView(
            mode: .oneTimeCode,
            targetHost: targetHost,
            matches: matches,
            allLogins: logins,
            isPro: isPro,
            onSelectLogin: { [weak self] entry in
              self?.completeOneTimeCode(entry)
            },
            onCancel: { [weak self] in self?.cancelUserRequest() }
          )
        )

      case .registerPasskey(let regRequest):
        guard let identity = regRequest.credentialIdentity as? ASPasskeyCredentialIdentity else {
          self.cancelWithError(.failed)
          return
        }
        let rpId = identity.relyingPartyIdentifier.lowercased()
        // Never offer unmerged `pending:<uuid>` items as attach targets;
        // `parseInboxLoginEdit` requires a real synced vault UUID.
        let matches = SiteMatcher.matchLogins(logins, for: rpId)
          .filter { UUID(uuidString: $0.item) != nil }
        self.showRoot(
          SavePasskeyView(
            rpId: rpId,
            userName: identity.userName,
            displayName: identity.userName,
            matchingLogins: matches,
            onConfirm: { [weak self] targetLogin in
              self?.performPasskeyRegistration(
                request: regRequest,
                identity: identity,
                account: account,
                targetLogin: targetLogin
              )
            },
            onCancel: { [weak self] in self?.cancelUserRequest() }
          )
        )

      case .savePassword:
        break
      }
    }
  }

  // MARK: - QuickType & Credential Fulfillment

  private func fulfillQuickTypeRequest(
    _ request: any ASCredentialRequest,
    logins: [FillLoginEntry],
    isPro: Bool
  ) {
    if let passkeyReq = request as? ASPasskeyCredentialRequest,
      let pkIdentity = passkeyReq.credentialIdentity as? ASPasskeyCredentialIdentity
    {
      let rpId = pkIdentity.relyingPartyIdentifier.lowercased()
      let targetCredId = pkIdentity.credentialID
      let found = logins.lazy.compactMap { entry -> FillSitePasskey? in
        // A passkey an Android app made is that app's alone (D10).
        if SiteMatcher.isAppBoundLogin(urls: entry.urls) { return nil }
        return (entry.passkeys ?? []).first { pk in
          pk.rpId.lowercased() == rpId &&
            FillCrypto.base64UrlDecode(pk.credentialId) == targetCredId
        }
      }.first
      guard let passkey = found else {
        cancelWithError(.credentialIdentityNotFound)
        return
      }
      completePasskeyAssertion(
        passkey: passkey,
        clientDataHash: passkeyReq.clientDataHash,
        assertionExtensionInput: extractAssertionExtensionInput(from: passkeyReq)
      )
      return
    }

    let recordId = request.credentialIdentity.recordIdentifier
    let selected = logins.first(where: { $0.item == recordId })

    if #available(iOS 18.0, *), request.type == .oneTimeCode {
      if !isPro {
        showRoot(FreeOtpNoticeView { [weak self] in self?.cancelUserRequest() })
        return
      }
      guard let entry = selected else {
        cancelWithError(.credentialIdentityNotFound)
        return
      }
      completeOneTimeCode(entry)
      return
    }

    guard let entry = selected else {
      cancelWithError(.credentialIdentityNotFound)
      return
    }
    completePassword(entry, isPro: isPro)
  }

  private func extractAssertionExtensionInput(
    from parameters: ASPasskeyCredentialRequestParameters
  ) -> Any? {
    if #available(iOS 18.0, *) {
      return parameters.extensionInput
    }
    return nil
  }

  private func extractAssertionExtensionInput(
    from request: ASPasskeyCredentialRequest
  ) -> Any? {
    if #available(iOS 18.0, *) {
      if case .assertion(let ext) = request.extensionInput {
        return ext
      }
    }
    return nil
  }

  private func completePasskeyAssertion(
    passkey: FillSitePasskey,
    clientDataHash: Data,
    assertionExtensionInput: Any?
  ) {
    var prfEval: PasskeyPrfValues?
    if #available(iOS 18.0, *),
      let ext = assertionExtensionInput as? ASPasskeyAssertionCredentialExtensionInput,
      let prf = ext.prf
    {
      let credId = FillCrypto.base64UrlDecode(passkey.credentialId)
      let chosen = credId.flatMap { prf.perCredentialInputValues?[$0] } ?? prf.inputValues
      if let chosen {
        prfEval = PasskeyPrfValues(first: chosen.saltInput1, second: chosen.saltInput2)
      }
    }

    do {
      let result = try PasskeyAuthenticator.assertPasskey(
        passkey: passkey,
        clientDataHash: clientDataHash,
        prfEval: prfEval
      )
      clearActiveFillKey()

      if #available(iOS 18.0, *), let prfOut = result.prfResults {
        let extOut = ASPasskeyAssertionCredentialExtensionOutput(
          prf: .init(
            first: SymmetricKey(data: prfOut.first),
            second: prfOut.second.map { SymmetricKey(data: $0) }
          )
        )
        let credential = ASPasskeyAssertionCredential(
          userHandle: result.userHandle,
          relyingParty: passkey.rpId,
          signature: result.signatureDer,
          clientDataHash: clientDataHash,
          authenticatorData: result.authData,
          credentialID: result.credentialId,
          extensionOutput: extOut
        )
        extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
      } else {
        let credential = ASPasskeyAssertionCredential(
          userHandle: result.userHandle,
          relyingParty: passkey.rpId,
          signature: result.signatureDer,
          clientDataHash: clientDataHash,
          authenticatorData: result.authData,
          credentialID: result.credentialId
        )
        extensionContext.completeAssertionRequest(using: credential, completionHandler: nil)
      }
    } catch {
      clearActiveFillKey()
      cancelWithError(.failed)
    }
  }

  private func performPasskeyRegistration(
    request: ASPasskeyCredentialRequest,
    identity: ASPasskeyCredentialIdentity,
    account: String,
    targetLogin: FillLoginEntry?
  ) {
    guard let store, var fillKey = activeFillKey,
      let inboxPublic = store.keychain.loadInboxPublic(account: account)
    else {
      clearActiveFillKey()
      cancelWithError(.failed)
      return
    }
    // Transfer sole ownership before zeroizing so Data copy-on-write never
    // leaves an unzeroed backing buffer behind.
    activeFillKey = nil
    defer { FillCrypto.zeroize(&fillKey) }

    var wantsPrf = false
    var prfEval: PasskeyPrfValues?
    if #available(iOS 18.0, *),
      case .registration(let regExt) = request.extensionInput,
      let prf = regExt.prf
    {
      wantsPrf = prf.shouldCheckForSupport || prf.inputValues != nil
      if let vals = prf.inputValues {
        prfEval = PasskeyPrfValues(first: vals.saltInput1, second: vals.saltInput2)
      }
    }

    do {
      let rpId = identity.relyingPartyIdentifier.lowercased()
      let reg = try PasskeyAuthenticator.createPasskey(
        rpId: rpId,
        userHandle: identity.userHandle,
        userName: identity.userName,
        displayName: identity.userName,
        prfEval: prfEval
      )

      let rowId = UUID().uuidString.lowercased()
      let passkeyDict: [String: Any] = [
        "v": reg.passkey.v,
        "credentialId": reg.passkey.credentialId,
        "rpId": reg.passkey.rpId,
        "userHandle": reg.passkey.userHandle,
        "userName": reg.passkey.userName,
        "displayName": reg.passkey.displayName,
        "key": reg.passkey.key,
        "prfSecret": reg.passkey.prfSecret,
        "created": reg.passkey.created,
      ]

      let attachTarget = targetLogin.flatMap { UUID(uuidString: $0.item) != nil ? $0 : nil }
      let rawBaseUrl = attachTarget?.urls.first(where: { $0.hasPrefix("https://") || $0.hasPrefix("http://") })
        ?? "https://\(rpId)"
      let baseUrl = rawBaseUrl.utf16.count <= 4096 ? rawBaseUrl : ""
      let baseObj: [String: Any] = [
        "name": PasskeyAuthenticator.clipUtf16(attachTarget?.name ?? rpId, maxUnits: 1000),
        "username": PasskeyAuthenticator.clipUtf16(attachTarget?.username ?? identity.userName, maxUnits: 1000),
        "url": baseUrl,
      ]

      var editObj: [String: Any] = [
        "v": 1,
        "id": rowId,
        "set": [:] as [String: Any],
        "addPasskeys": [passkeyDict],
        "base": baseObj,
      ]
      if let target = attachTarget {
        editObj["item"] = target.item
        let proof = try FillCrypto.phoneLoginEditProof(
          fillKey: fillKey,
          account: account,
          rowId: rowId,
          itemId: target.item,
          editObject: editObj
        )
        editObj["phoneProof"] = proof
      }

      let rawJson = try JSONSerialization.data(withJSONObject: editObj, options: [.withoutEscapingSlashes])
      let padded = try FillCrypto.padJsonBytes(rawJson, maxBytes: 1_572_864)
      let wire = try FillCrypto.sealInbox(
        plaintext: padded,
        inboxPublic: inboxPublic,
        account: account,
        rowId: rowId,
        kind: "loginedit"
      )
      try store.writeOutboxItem(id: rowId, kind: "loginedit", wirePayload: wire)

      // Persist optimistic local pending entry so the new passkey works immediately offline.
      let optimistic: FillLoginEntry
      if let target = targetLogin {
        var nextPasskeys = target.passkeys ?? []
        nextPasskeys.append(reg.passkey)
        optimistic = FillLoginEntry(
          item: target.item,
          name: target.name,
          pinned: target.pinned,
          username: target.username,
          password: target.password,
          totp: target.totp,
          urls: target.urls,
          passkeys: nextPasskeys
        )
      } else {
        optimistic = FillLoginEntry(
          item: "pending:\(rowId)",
          name: rpId,
          pinned: false,
          username: identity.userName,
          password: "",
          totp: "",
          urls: ["https://\(rpId)"],
          passkeys: [reg.passkey]
        )
      }
      try? store.upsertPendingLogin(optimistic, fillKey: fillKey, account: account)
      if self.meta?.quickTypeEnabled == true {
        let qtIdentity = ASPasskeyCredentialIdentity(
          relyingPartyIdentifier: rpId,
          userName: identity.userName,
          credentialID: reg.credentialId,
          userHandle: identity.userHandle,
          recordIdentifier: optimistic.item
        )
        Task {
          let idStore = ASCredentialIdentityStore.shared
          let state = await idStore.state()
          if state.isEnabled {
            try? await idStore.saveCredentialIdentities([qtIdentity])
          }
        }
      }

      if #available(iOS 18.0, *), wantsPrf {
        let regExtOut: ASPasskeyRegistrationCredentialExtensionOutput
        if let prfOut = reg.prfResults {
          regExtOut = ASPasskeyRegistrationCredentialExtensionOutput(
            prf: .init(
              first: SymmetricKey(data: prfOut.first),
              second: prfOut.second.map { SymmetricKey(data: $0) }
            )
          )
        } else {
          regExtOut = ASPasskeyRegistrationCredentialExtensionOutput(prf: .supported)
        }
        let credential = ASPasskeyRegistrationCredential(
          relyingParty: rpId,
          clientDataHash: request.clientDataHash,
          credentialID: reg.credentialId,
          attestationObject: reg.attestationObject,
          extensionOutput: regExtOut
        )
        extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
      } else {
        let credential = ASPasskeyRegistrationCredential(
          relyingParty: rpId,
          clientDataHash: request.clientDataHash,
          credentialID: reg.credentialId,
          attestationObject: reg.attestationObject
        )
        extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
      }
    } catch {
      clearActiveFillKey()
      cancelWithError(.failed)
    }
  }

  @available(iOS 26.2, *)
  private func sealAndCompleteSavePassword(
    account: String,
    name: String,
    url: String,
    username: String,
    password: String
  ) {
    guard let store, let inboxPublic = store.keychain.loadInboxPublic(account: account) else {
      cancelWithError(.failed)
      return
    }
    do {
      let rowId = UUID().uuidString.lowercased()
      let trimmedUrl = url.trimmingCharacters(in: .whitespacesAndNewlines)
      let candidateUrl: String
      if trimmedUrl.isEmpty {
        candidateUrl = ""
      } else if trimmedUrl.lowercased().hasPrefix("http://") || trimmedUrl.lowercased().hasPrefix("https://") {
        candidateUrl = trimmedUrl
      } else {
        candidateUrl = "https://\(trimmedUrl)"
      }
      let cleanUrl: String
      if let comps = URLComponents(string: candidateUrl),
         let scheme = comps.scheme?.lowercased(),
         (scheme == "http" || scheme == "https"),
         let host = comps.host, !host.isEmpty,
         candidateUrl.utf16.count <= 4096 {
        cleanUrl = candidateUrl
      } else {
        cleanUrl = ""
      }
      let fallbackName = SiteMatcher.matchableHost(cleanUrl) ?? (trimmedUrl.isEmpty ? username : trimmedUrl)
      let clampedName = PasskeyAuthenticator.clipUtf16(name.isEmpty ? fallbackName : name, maxUnits: 1000)
      let loginObj: [String: Any] = [
        "v": 1,
        "id": rowId,
        "name": clampedName,
        "url": cleanUrl,
        "username": PasskeyAuthenticator.clipUtf16(username, maxUnits: 1000),
        "password": PasskeyAuthenticator.clipUtf16(password, maxUnits: 1000),
      ]
      let rawJson = try JSONSerialization.data(withJSONObject: loginObj, options: [.withoutEscapingSlashes])
      let padded = try FillCrypto.padJsonBytes(rawJson, maxBytes: 1_572_864)
      let wire = try FillCrypto.sealInbox(
        plaintext: padded,
        inboxPublic: inboxPublic,
        account: account,
        rowId: rowId,
        kind: "login"
      )
      try store.writeOutboxItem(id: rowId, kind: "login", wirePayload: wire)
      extensionContext.completeSavePasswordRequest(completionHandler: nil)
    } catch {
      cancelWithError(.failed)
    }
  }

  private func completePassword(_ entry: FillLoginEntry, isPro: Bool) {
    clearActiveFillKey()
    if isPro, let params = TotpGenerator.parse(entry.totp) {
      let code = TotpGenerator.generateCode(params, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
      UIPasteboard.general.setItems(
        [[UIPasteboard.typeAutomatic: code]],
        options: [
          .localOnly: true,
          .expirationDate: Date().addingTimeInterval(90),
        ]
      )
    }
    let credential = ASPasswordCredential(user: entry.username, password: entry.password)
    extensionContext.completeRequest(withSelectedCredential: credential, completionHandler: nil)
  }

  private func completeOneTimeCode(_ entry: FillLoginEntry) {
    clearActiveFillKey()
    guard #available(iOS 18.0, *), let params = TotpGenerator.parse(entry.totp) else {
      cancelWithError(.failed)
      return
    }
    let code = TotpGenerator.generateCode(params, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
    let credential = ASOneTimeCodeCredential(code: code)
    extensionContext.completeOneTimeCodeRequest(using: credential, completionHandler: nil)
  }

  /// The website a list request is for. Only a domain or URL identifier names
  /// one: an app's bundle ID (iOS 26.2+ `.app`) is not a host, so a request
  /// carrying only that matches nothing and the list shows search alone.
  private func firstHost(from identifiers: [ASCredentialServiceIdentifier]) -> String? {
    for id in identifiers where id.type == .domain || id.type == .URL {
      if let host = SiteMatcher.matchableHost(id.identifier) {
        return host
      }
    }
    return nil
  }

  private func cancelUserRequest() {
    clearActiveFillKey()
    cancelWithError(.userCanceled)
  }

  private func cancelWithError(_ code: ASExtensionError.Code) {
    clearActiveFillKey()
    let err = NSError(domain: ASExtensionErrorDomain, code: code.rawValue, userInfo: nil)
    extensionContext.cancelRequest(withError: err)
  }

  private func showRoot<V: View>(_ view: V) {
    let wrapped = AnyView(view)
    if let existing = hostingController {
      existing.rootView = wrapped
      return
    }
    let host = UIHostingController(rootView: wrapped)
    addChild(host)
    host.view.translatesAutoresizingMaskIntoConstraints = false
    self.view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.topAnchor.constraint(equalTo: self.view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: self.view.bottomAnchor),
      host.view.leadingAnchor.constraint(equalTo: self.view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: self.view.trailingAnchor),
    ])
    host.didMove(toParent: self)
    hostingController = host
  }
}
