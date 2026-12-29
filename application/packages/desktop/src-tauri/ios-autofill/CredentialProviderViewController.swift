import AuthenticationServices
import CryptoKit
import Foundation
import SwiftUI
import UIKit

/// Security invariants: zero network calls; reads only the sealed `VaultFill/fill-copy.bin` and
/// `VaultFill/pending.bin`, writes new items only to `VaultInbox/<uuid>.json`. Every fill demands user
/// interaction. `inboxPublic` comes only from the `PNKeychainFillGroup` Keychain, never `meta.json`
/// Every local `loginedit` carries an `F`-keyed `phoneProof` binding
/// the full payload. Decrypt and JSON decode run inside `autoreleasepool`, and `F` is zeroized promptly.
final class CredentialProviderViewController: ASCredentialProviderViewController {
  private enum PendingFlow {
    var canBrowse: Bool {
      switch self {
      case .passwordList, .insertText: return true
      case .passkeyList(let services, _): return !services.isEmpty
      default: return false
      }
    }

    case insertText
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
      password: String,
      isAppService: Bool,
      serviceIdentifier: String,
      sessionID: String?,
      eventRaw: Int
    )
  }

  var unlockedRoot: ((AnyView) -> AnyView)?
  private var hostingController: UIHostingController<AnyView>?
  private var pendingFlow: PendingFlow?
  private(set) var store: FillStore?
  private var outboxSession: FileHandle?
  private(set) var meta: FillMeta?
  /// Only a sheet that can seal an edit needs the key. Completion, cancellation
  /// and deinit clear it after the last proof or pending write.
  private(set) var activeFillKey: FillKeyBuffer?
  private var hasViewAppeared: Bool = false
  private var shouldAttemptAutoBiometric: Bool = false
  private var hasAttemptedAutoBiometric: Bool = false
  private let unlockSession = FillUnlockSession()
  private(set) var hasEnded = false

  override func viewDidLoad() {
    super.viewDidLoad()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(cover), name: .NSExtensionHostWillResignActive, object: nil)
    center.addObserver(self, selector: #selector(uncover), name: .NSExtensionHostDidBecomeActive, object: nil)
    center.addObserver(self, selector: #selector(stop), name: .NSExtensionHostDidEnterBackground, object: nil)
    center.addObserver(self, selector: #selector(stop), name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  // A biometric prompt can briefly deactivate the host without backgrounding it.
  @objc private func cover() { view.isHidden = true }
  @objc private func uncover() { if !hasEnded { view.isHidden = false } }

  @objc private func stop() { cancelUserRequest() }

  func endSession() -> Bool {
    guard !hasEnded else { return false }
    hasEnded = true
    clearActiveFillKey()
    pendingFlow = nil
    outboxSession = nil
    hostingController?.rootView = AnyView(EmptyView())
    if isViewLoaded { cover() }
    return true
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    hasViewAppeared = true
    attemptAutoBiometricIfReady()
  }

  private func clearActiveFillKey(ready: Bool = false) {
    shouldAttemptAutoBiometric = false
    unlockedRoot = nil
    unlockSession.reset(ready: ready)
    activeFillKey?.clear()
    activeFillKey = nil
  }

  // MARK: - ASCredentialProviderViewController

  override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
    guard !hasEnded else { return }
    // Never fills without user interaction.
    let err = NSError(
      domain: ASExtensionErrorDomain,
      code: ASExtensionError.userInteractionRequired.rawValue,
      userInfo: nil
    )
    extensionContext.cancelRequest(withError: err)
  }

  @available(iOS 26.2, *)
  override func performWithoutUserInteractionIfPossible(savePasswordRequest: ASSavePasswordRequest) {
    guard !hasEnded else { return }
    switch savePasswordRequest.event {
    case .generatedPasswordFilled:
      loadStoreAndMeta()
      guard let store, let meta, let account = meta.account, FillCrypto.isValidAccount(account),
        meta.wipedByLockout != true, meta.suspendedByPhraseChange != true,
        let inboxPublic = store.keychain.loadInboxPublic(account: account)
      else {
        cancelWithError(.failed)
        return
      }
      let password = savePasswordRequest.credential.password
      guard !password.isEmpty, password.utf16.count <= 1000 else {
        cancelWithError(.failed)
        return
      }
      let target = normalizeSaveTarget(
        from: savePasswordRequest.serviceIdentifier,
        rawTitle: savePasswordRequest.title
      )
      let existingSession = store.readSaveSession(sessionID: savePasswordRequest.sessionID)
      let rowId = (existingSession?.completedInteractively == false ? existingSession?.rowId : nil)
        ?? UUID().uuidString.lowercased()
      do {
        try sealLoginOutboxItem(
          store: store,
          inboxPublic: inboxPublic,
          account: account,
          rowId: rowId,
          name: target.displayName,
          cleanUrl: validatedWebUrl(target.normalizedUrl),
          fallbackUrlLabel: target.rawService,
          username: savePasswordRequest.credential.user,
          password: password
        )
        try store.recordSaveSession(
          sessionID: savePasswordRequest.sessionID,
          rowId: rowId,
          completedInteractively: false
        )
        guard endSession() else { return }
        extensionContext.completeSavePasswordRequest(completionHandler: nil)
      } catch {
        cancelWithError(.failed)
      }

    case .formDidDisappear:
      loadStoreAndMeta()
      if store?.readSaveSession(sessionID: savePasswordRequest.sessionID)?.completedInteractively == true {
        guard endSession() else { return }
        extensionContext.completeSavePasswordRequest(completionHandler: nil)
      } else {
        cancelWithError(.userInteractionRequired)
      }

    case .userInitiated:
      cancelWithError(.userInteractionRequired)

    @unknown default:
      cancelWithError(.userInteractionRequired)
    }
  }

  @available(iOS 26.2, *)
  override func performWithoutUserInteraction(generatePasswordsRequest: ASGeneratePasswordsRequest) {
    guard !hasEnded else { return }
    let rules = [
      generatePasswordsRequest.passwordFieldPasswordRules,
      generatePasswordsRequest.confirmPasswordFieldPasswordRules,
      generatePasswordsRequest.passwordRulesFromQuirks,
    ]
    let strong = ASGeneratedPassword(
      kind: .strong,
      value: FillPasswordGenerator.generate(rules: rules)
    )
    let alphanumeric = ASGeneratedPassword(
      kind: .alphanumeric,
      value: FillPasswordGenerator.generateAlphanumeric(rules: rules)
    )
    guard endSession() else { return }
    extensionContext.completeGeneratePasswordRequest(results: [strong, alphanumeric], completionHandler: nil)
  }

  @available(iOS 26.2, *)
  override func prepareInterface(for generatePasswordsRequest: ASGeneratePasswordsRequest) {
    guard !hasEnded else { return }
    clearActiveFillKey()
    let rules = [
      generatePasswordsRequest.passwordFieldPasswordRules,
      generatePasswordsRequest.confirmPasswordFieldPasswordRules,
      generatePasswordsRequest.passwordRulesFromQuirks,
    ]
    loadStoreAndMeta()
    let id = generatePasswordsRequest.serviceIdentifier
    let serviceLabel = SiteMatcher.matchableHost(id.identifier) ?? id.displayName ?? id.identifier
    showRoot(
      GeneratePasswordView(
        serviceLabel: serviceLabel,
        rules: rules,
        isPro: meta?.isPro == true, passwordRequest: true,
        onUse: { [weak self] password, _, _ in
          let isAlphanumeric = password.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
          let result = ASGeneratedPassword(
            kind: isAlphanumeric ? .alphanumeric : .strong,
            value: password
          )
          guard let self, self.endSession() else { return }
          self.extensionContext.completeGeneratePasswordRequest(results: [result], completionHandler: nil)
        },
        onCancel: { [weak self] in self?.cancelUserRequest() }
      )
    )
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
    startFlow(.oneTimeCodeList(serviceIdentifiers: serviceIdentifiers))
  }

  @available(iOS 26.2, *)
  override func prepareInterface(for savePasswordRequest: ASSavePasswordRequest) {
    guard !hasEnded else { return }
    clearActiveFillKey()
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

    let target = normalizeSaveTarget(
      from: savePasswordRequest.serviceIdentifier,
      rawTitle: savePasswordRequest.title
    )
    startFlow(
      .savePassword(
        title: target.displayName,
        url: target.normalizedUrl,
        username: savePasswordRequest.credential.user,
        password: savePasswordRequest.credential.password,
        isAppService: target.isAppService,
        serviceIdentifier: target.rawService,
        sessionID: savePasswordRequest.sessionID,
        eventRaw: savePasswordRequest.event.rawValue
      )
    )
  }

  override func prepareInterfaceForExtensionConfiguration() {
    guard !hasEnded else { return }
    clearActiveFillKey()
    loadStoreAndMeta()
    let isEnabled = (store?.hasFillCopy() == true) && (meta?.wipedByLockout != true) && (meta?.suspendedByPhraseChange != true)
    let count = isEnabled ? (meta?.itemCount ?? 0) : 0
    showRoot(
      ConfigView(itemCount: count, isEnabled: isEnabled) { [weak self] in
        guard let self, self.endSession() else { return }
        self.extensionContext.completeExtensionConfigurationRequest()
      }
    )
  }

  // MARK: - Store & Unlock Flow

  func beginTextInsertion() { startFlow(.insertText) }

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
    guard !hasEnded else { return }
    clearActiveFillKey()
    pendingFlow = flow
    hasAttemptedAutoBiometric = false
    loadStoreAndMeta()
    // A session must be visible to the app before this extension can hold a fill key.
    let state = currentUnlockState(remainingTries: nil)
    if case .ready = state, outboxSession == nil {
      outboxSession = try? store?.beginOutboxSession()
      guard outboxSession != nil else { return cancelWithError(.failed) }
    }

    if case .ready(_, let hasBiometric, _, _) = state, hasBiometric {
      presentUnlock(state: state, autoBiometricInFlight: true)
      attemptAutoBiometricIfReady()
    } else {
      presentUnlock(state: state, autoBiometricInFlight: false)
    }
  }

  private func attemptAutoBiometricIfReady() {
    guard hasViewAppeared, shouldAttemptAutoBiometric, !hasAttemptedAutoBiometric else { return }
    hasAttemptedAutoBiometric = true
    shouldAttemptAutoBiometric = false
    unlock(unlockSession.generation)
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

  private func presentUnlock(state: UnlockScreenState, autoBiometricInFlight: Bool = false) {
    clearActiveFillKey(ready: state != .lockedOut)
    if state == .lockedOut {
      unlockSession.afterCleanup { [weak self] in self?.showUnlock(state: .lockedOut) }
      return
    }
    shouldAttemptAutoBiometric = autoBiometricInFlight
    showUnlock(state: state, autoBiometricInFlight: autoBiometricInFlight)
  }

  private func showUnlock(state: UnlockScreenState, autoBiometricInFlight: Bool = false) {
    let unlockAttempt = unlockSession.generation
    let bio = biometricButtonAppearance()
    showRoot(
      UnlockView(
        state: state,
        biometricLabel: bio.title,
        biometricIcon: bio.icon,
        unlockAttempt: unlockAttempt,
        isAutoBiometricInFlight: autoBiometricInFlight,
        onBiometric: { [weak self] in self?.unlock(unlockAttempt) },
        onSubmitSecret: { [weak self] secret in self?.unlock(unlockAttempt, secret: secret) },
        onCancel: { [weak self] in
          guard self?.unlockSession.generation == unlockAttempt else { return }
          self?.cancelUserRequest()
        }
      )
    )
  }

  private func unlock(_ ticket: Int, secret: String? = nil) {
    guard !hasEnded, let store, let account = meta?.account, let flow = pendingFlow else { return }
    let reason = AutofillStrings.text(
      "biometricPromptReason",
      fallback: "Unlock PrivacyNotes to fill your credentials"
    )
    let isPro = meta?.isPro ?? false
    let maySeal: Bool
    switch flow {
    case .passwordList, .registerPasskey, .savePassword: maySeal = true
    case .passkeyList(let services, _): maySeal = !services.isEmpty
    case .provideCredential, .oneTimeCodeList, .insertText: maySeal = false
    }

    let vault = FillVaultSession()
    let browse = flow.canBrowse
    unlockSession.run(ticket, secret: secret != nil, work: {
      let key: FillKeyBuffer
      if let secret {
        key = FillKeyBuffer(try store.unlockWithSecret(secret, account: account))
      } else {
        key = FillKeyBuffer(try store.keychain.loadBioFillKey(account: account, prompt: reason, context: nil))
      }
      let logins: [FillLoginEntry]
      do {
        logins = try autoreleasepool {
          try vault.load(store: store, key: key.bytes, account: account, includeExtras: browse)
        }
      } catch {
        throw FillCryptoError.decryptFailed
      }
      let canAddLogin = store.keychain.loadInboxPublic(account: account) != nil
      return .init(key: maySeal && canAddLogin ? key : nil, logins: logins, canAddLogin: canAddLogin)
    }, cleanup: {
      guard let lease = try? await store.beginIdentityUpdate() else { return }
      defer { try? lease.close() }
      guard store.readMeta()?.wipedByLockout == true else { return }
      try? await IdentityUpdates.remove {
        try await ASCredentialIdentityStore.shared.removeAllCredentialIdentities()
      }
    }) { [weak self] result in
      guard let self, !self.hasEnded else {
        if case .success(let unlocked) = result { unlocked.key?.clear() }
        return
      }
      let logins: [FillLoginEntry]
      let canAddLogin: Bool
      switch result {
      case .failure(FillCryptoError.lockedOut):
        self.meta = store.readMeta()
        return self.presentUnlock(state: .lockedOut)
      case .failure(FillCryptoError.wrongSecret(let remaining)):
        return self.presentUnlock(state: self.currentUnlockState(remainingTries: remaining))
      case .failure(FillCryptoError.decryptFailed):
        return self.cancelWithError(.failed)
      case .failure:
        self.meta = store.readMeta()
        return self.presentUnlock(state: self.currentUnlockState(remainingTries: nil))
      case .success(let unlocked):
        self.activeFillKey = unlocked.key
        switch flow {
        case .passwordList, .passkeyList, .savePassword:
          logins = unlocked.logins
        case .provideCredential, .registerPasskey, .oneTimeCodeList, .insertText:
          logins = unlocked.logins.filter { !$0.involvesSharedSpace }
          vault.spaces.removeAll(where: \.shared)
        }
        canAddLogin = unlocked.canAddLogin
        self.attachVault(vault, account: account, isPro: isPro)
      }

      switch flow {
      case .insertText:
        self.showRoot(self.insertFields(logins: logins))

      case .provideCredential(let request):
        self.fulfillQuickTypeRequest(request, logins: logins, isPro: isPro)

      case .passwordList(let serviceIdentifiers):
        self.presentPasswordList(
          serviceIdentifiers: serviceIdentifiers,
          matchingHost: self.firstHost(from: serviceIdentifiers),
          logins: logins,
          isPro: isPro,
          account: account,
          canAddLogin: canAddLogin
        )

      case .passkeyList(let serviceIdentifiers, let parameters):
        let rpId = parameters.relyingPartyIdentifier.lowercased()
        let allowed = Set(parameters.allowedCredentials)
        let passkeyChoices: [PasskeyChoice] = logins.flatMap { entry -> [PasskeyChoice] in
          // A passkey an Android app made is that app's alone (D10).
          if entry.involvesSharedSpace || SiteMatcher.isAppBoundLogin(urls: entry.urls) { return [] }
          return (entry.passkeys ?? []).compactMap { pk in
            guard pk.rpId.lowercased() == rpId else { return nil }
            guard allowed.isEmpty || (FillCrypto.base64UrlDecode(pk.credentialId).map { allowed.contains($0) } ?? false) else {
              return nil
            }
            return PasskeyChoice(entry: entry, passkey: pk)
          }
        }
        let targetHost = self.firstHost(from: serviceIdentifiers) ?? (self.isUnencrypted(serviceIdentifiers) ? nil : rpId)
        if serviceIdentifiers.isEmpty {
          // Pure WebAuthn passkey assertion modal: stay strictly in .passkey mode even
          // when no matching passkey exists (never expose passwords or call completePassword).
          self.showRoot(
            CredentialListView(
              mode: .passkey,
              targetHost: targetHost,
              matchingHost: nil,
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
          self.presentPasswordList(
            serviceIdentifiers: serviceIdentifiers,
            matchingHost: targetHost,
            logins: logins,
            passkeyChoices: passkeyChoices,
            parameters: parameters,
            isPro: isPro,
            account: account,
            canAddLogin: canAddLogin
          )
        }

      case .oneTimeCodeList(let serviceIdentifiers):
        let matchingHost = self.firstHost(from: serviceIdentifiers)
        self.showRoot(
          CredentialListView(
            mode: .oneTimeCode,
            targetHost: matchingHost ?? self.firstHost(from: serviceIdentifiers, matching: false),
            matchingHost: matchingHost,
            allLogins: logins,
            isPro: isPro, unencrypted: self.isUnencrypted(serviceIdentifiers),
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

      case .savePassword(
        let title,
        let url,
        let username,
        let password,
        let isAppService,
        let serviceIdentifier,
        let sessionID,
        let eventRaw
      ):
        self.presentSavePasswordFlow(
          account: account,
          title: title,
          url: url,
          username: username,
          password: password,
          isAppService: isAppService,
          serviceIdentifier: serviceIdentifier,
          sessionID: sessionID,
          eventRaw: eventRaw,
          logins: logins
        )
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
    let service = request.credentialIdentity.serviceIdentifier
    let selected = logins.first(where: { entry in
      entry.item == recordId && (service.type == .domain || service.type == .URL) &&
        matchesQuickType(entry, url: service.identifier)
    })

    if #available(iOS 18.0, *), request.type == .oneTimeCode {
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

  private func completePasskeyAssertion(
    passkey: FillSitePasskey,
    clientDataHash: Data,
    assertionExtensionInput: Any?
  ) {
    guard !hasEnded else { return }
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
        guard endSession() else { return }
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
        guard endSession() else { return }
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
    guard let store, let fillKey = activeFillKey,
      let inboxPublic = store.keychain.loadInboxPublic(account: account)
    else {
      clearActiveFillKey()
      cancelWithError(.failed)
      return
    }
    activeFillKey = nil
    defer { fillKey.clear() }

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
          fillKey: fillKey.bytes,
          account: account,
          rowId: rowId,
          itemId: target.item,
          editObject: editObj
        )
        editObj["phoneProof"] = proof
      }

      try sealOutboxItem(
        store: store, inboxPublic: inboxPublic, account: account, rowId: rowId, kind: "loginedit", payload: editObj
      )

      // Persist optimistic local pending entry so the new passkey works immediately offline.
      let optimistic: FillLoginEntry
      if let target = targetLogin {
        var nextPasskeys = target.passkeys ?? []
        nextPasskeys.append(reg.passkey)
        optimistic = target.replacing(passkeys: nextPasskeys)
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
      try? store.upsertPendingLogin(optimistic, fillKey: fillKey.bytes, account: account)
      let qtIdentity: ASPasskeyCredentialIdentity?
      if self.meta?.quickTypeEnabled == true {
        qtIdentity = ASPasskeyCredentialIdentity(
          relyingPartyIdentifier: rpId,
          userName: identity.userName,
          credentialID: reg.credentialId,
          userHandle: identity.userHandle,
          recordIdentifier: optimistic.item
        )
      } else {
        qtIdentity = nil
      }

      let completeRegistration = { @MainActor [weak self] in
        guard let self else { return }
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
          self.extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
        } else {
          let credential = ASPasskeyRegistrationCredential(
            relyingParty: rpId,
            clientDataHash: request.clientDataHash,
            credentialID: reg.credentialId,
            attestationObject: reg.attestationObject
          )
          self.extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
        }
      }

      saveQuickTypeIdentityAndComplete(qtIdentity, completion: completeRegistration)
    } catch {
      clearActiveFillKey()
      cancelWithError(.failed)
    }
  }

  private func presentPasswordList(
    serviceIdentifiers: [ASCredentialServiceIdentifier],
    matchingHost: String?,
    logins: [FillLoginEntry],
    passkeyChoices: [PasskeyChoice] = [],
    parameters: ASPasskeyCredentialRequestParameters? = nil,
    isPro: Bool,
    account: String,
    canAddLogin: Bool
  ) {
    let targetHost = matchingHost ?? firstHost(from: serviceIdentifiers, matching: false)
    showRoot(
      CredentialListView(
        mode: parameters == nil ? .password : .passkeyAndPassword,
        targetHost: targetHost,
        matchingHost: matchingHost,
        allLogins: logins,
        passkeyChoices: passkeyChoices,
        isPro: isPro, unencrypted: self.isUnencrypted(serviceIdentifiers),
        canAddLogin: canAddLogin,
        onSelectLogin: { [weak self] entry in
          self?.completePassword(entry, isPro: isPro)
        },
        onSelectPasskey: parameters.map { request in
          { [weak self] pk in
            self?.completePasskeyAssertion(
              passkey: pk,
              clientDataHash: request.clientDataHash,
              assertionExtensionInput: self?.extractAssertionExtensionInput(from: request)
            )
          }
        },
        onAddLogin: canAddLogin ? { [weak self] in
          self?.presentAddLogin(
            targetHost: targetHost,
            account: account,
            onRestoreList: { [weak self] in
              self?.presentPasswordList(
                serviceIdentifiers: serviceIdentifiers,
                matchingHost: matchingHost,
                logins: logins,
                passkeyChoices: passkeyChoices,
                parameters: parameters,
                isPro: isPro,
                account: account,
                canAddLogin: canAddLogin
              )
            }
          )
        } : nil,
        onCancel: { [weak self] in self?.cancelUserRequest() }
      )
    )
  }

  private func presentAddLogin(
    targetHost: String?,
    account: String,
    onRestoreList: @escaping () -> Void
  ) {
    showRoot(AddLoginView(targetHost: targetHost, onSave: { [weak self] draft in
      guard let self else { return false }
      do {
        let entry = try self.saveDraft(draft, account: account)
        self.activeFillKey?.clear()
        self.activeFillKey = nil
        let identity = entry.involvesSharedSpace ? nil : self.passwordQuickTypeIdentity(
          cleanUrl: entry.website, username: entry.username, recordIdentifier: entry.item
        )
        self.saveQuickTypeIdentityAndComplete(identity) { [weak self] in
          let credential = ASPasswordCredential(user: entry.username, password: entry.password)
          self?.extensionContext.completeRequest(withSelectedCredential: credential, completionHandler: nil)
        }
        return true
      } catch {
        return false
      }
    }, onCancel: onRestoreList))
  }

  private func presentSavePasswordFlow(
    account: String,
    title: String,
    url: String,
    username: String,
    password: String,
    isAppService: Bool,
    serviceIdentifier: String,
    sessionID: String?,
    eventRaw: Int,
    logins: [FillLoginEntry]
  ) {
    let priorSession = sessionID.flatMap { store?.readSaveSession(sessionID: $0) }
    let isFormDidDisappear: Bool
    let isUserInitiated: Bool
    if #available(iOS 26.2, *) {
      isFormDidDisappear = eventRaw == ASSavePasswordRequest.Event.formDidDisappear.rawValue
      isUserInitiated = eventRaw == ASSavePasswordRequest.Event.userInitiated.rawValue
    } else {
      isFormDidDisappear = false
      isUserInitiated = true
    }

    if isFormDidDisappear, priorSession?.completedInteractively == true {
      if #available(iOS 26.2, *) {
        guard endSession() else { return }
        extensionContext.completeSavePasswordRequest(completionHandler: nil)
      } else {
        cancelWithError(.failed)
      }
      return
    }

    let cleanServiceTarget = serviceIdentifier.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let matches: [FillLoginEntry]
    if isAppService {
      matches = cleanServiceTarget.isEmpty ? [] : logins.filter { entry in
        entry.urls.contains { raw in
          let u = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
          return u == cleanServiceTarget || u == "iosapp://\(cleanServiceTarget)"
        }
      }
    } else {
      let matchHost = SiteMatcher.matchableHost(url) ?? (url.isEmpty ? nil : url)
      matches = matchHost.map { SiteMatcher.matchLogins(logins, for: $0) } ?? []
    }

    if !isUserInitiated,
      let exact = matches.first(where: { entry in
        !entry.involvesSharedSpace && entry.password == password &&
          (username.isEmpty || entry.username.caseInsensitiveCompare(username) == .orderedSame)
      })
    {
      if let prior = priorSession, !prior.completedInteractively {
        try? store?.removeOutboxItem(id: prior.rowId)
      }
      if let sid = sessionID {
        let existingUUID = UUID(uuidString: exact.item) != nil ? exact.item.lowercased() : UUID().uuidString.lowercased()
        try? store?.recordSaveSession(sessionID: sid, rowId: existingUUID, completedInteractively: true)
      }
      clearActiveFillKey()
      let cleanUrl = isAppService ? "" : validatedWebUrl(url)
      let qtIdentity = isAppService || !matchesQuickType(exact, url: cleanUrl) ? nil : passwordQuickTypeIdentity(
        cleanUrl: cleanUrl,
        username: username,
        recordIdentifier: exact.item
      )
      finishSave(qtIdentity)
      return
    }

    let updateTargets = matches.filter(\.canEditLogin)
    showRoot(
      SaveLoginView(
        initialName: title,
        initialUrl: url,
        initialUsername: username,
        initialPassword: password,
        isAppService: isAppService,
        serviceIdentifier: serviceIdentifier,
        matchingLogins: updateTargets,
        onSaveNew: { [weak self] name, editedUrl, editedUser, editedPass, destination in
          self?.sealAndCompleteSavePassword(
            account: account,
            destination: destination,
            name: name,
            url: editedUrl,
            username: editedUser,
            password: editedPass,
            isAppService: isAppService,
            sessionID: sessionID,
            priorSilentRowId: priorSession?.completedInteractively == false ? priorSession?.rowId : nil
          )
        },
        onUpdateExisting: { [weak self] target, name, editedUrl, editedUser, editedPass, destination in
          self?.sealUpdateAndCompleteSavePassword(
            account: account,
            destination: destination,
            target: target,
            name: name,
            url: editedUrl,
            username: editedUser,
            password: editedPass,
            isAppService: isAppService,
            sessionID: sessionID,
            priorSilentRowId: priorSession?.completedInteractively == false ? priorSession?.rowId : nil
          )
        },
        onCancel: { [weak self] in
          // Keep any silent `.generatedPasswordFilled` outbox item untouched on Cancel
          // so a generated password already submitted on the site is never lost.
          self?.cancelUserRequest()
        }
      )
    )
  }

  private func sealAndCompleteSavePassword(
    account: String,
    destination: FillSpace?,
    name: String,
    url: String,
    username: String,
    password: String,
    isAppService: Bool,
    sessionID: String?,
    priorSilentRowId: String?
  ) {
    guard let store, let fillKey = activeFillKey,
      let inboxPublic = store.keychain.loadInboxPublic(account: account),
      (!username.isEmpty || !password.isEmpty),
      password.utf16.count <= 1000
    else {
      clearActiveFillKey()
      cancelWithError(.failed)
      return
    }
    activeFillKey = nil
    defer { fillKey.clear() }

    do {
      let rowId = (priorSilentRowId.flatMap { UUID(uuidString: $0) != nil ? $0.lowercased() : nil })
        ?? UUID().uuidString.lowercased()
      let cleanUrl = isAppService ? "" : validatedWebUrl(url)
      let (_, clampedName, clampedUsername) = try sealLoginOutboxItem(
        store: store,
        inboxPublic: inboxPublic,
        account: account,
        rowId: rowId,
        name: name,
        cleanUrl: cleanUrl,
        fallbackUrlLabel: url,
        username: username,
        password: password,
        destination: destination,
        fillKey: fillKey.bytes
      )

      let pendingItemId = "pending:\(rowId)"
      let optimistic = FillLoginEntry(
        item: pendingItemId,
        name: clampedName,
        pinned: false,
        username: clampedUsername,
        password: password,
        totp: "",
        urls: cleanUrl.isEmpty ? [] : [cleanUrl],
        spaceId: destination?.id
      )
      try? store.upsertPendingLogin(optimistic, fillKey: fillKey.bytes, account: account)

      if let sid = sessionID {
        try? store.recordSaveSession(sessionID: sid, rowId: rowId, completedInteractively: true)
      }

      let qtIdentity = isAppService || optimistic.involvesSharedSpace ? nil : passwordQuickTypeIdentity(
        cleanUrl: cleanUrl,
        username: clampedUsername,
        recordIdentifier: pendingItemId
      )
      finishSave(qtIdentity)
    } catch {
      cancelWithError(.failed)
    }
  }

  private func sealUpdateAndCompleteSavePassword(
    account: String,
    destination: FillSpace?,
    target: FillLoginEntry,
    name: String,
    url: String,
    username: String,
    password: String,
    isAppService: Bool,
    sessionID: String?,
    priorSilentRowId: String?
  ) {
    guard let store, let fillKey = activeFillKey,
      target.canEditLogin,
      let inboxPublic = store.keychain.loadInboxPublic(account: account),
      !password.isEmpty,
      password.utf16.count <= 1000
    else {
      clearActiveFillKey()
      cancelWithError(.failed)
      return
    }
    activeFillKey = nil
    defer { fillKey.clear() }

    do {
      let rowId = UUID().uuidString.lowercased()
      let cleanUrl = isAppService ? "" : validatedWebUrl(url)
      let clampedName = PasskeyAuthenticator.clipUtf16(
        name.isEmpty ? target.name : name,
        maxUnits: 1000
      )
      let clampedUsername = PasskeyAuthenticator.clipUtf16(
        username.isEmpty ? target.username : username,
        maxUnits: 1000
      )
      var setObj: [String: Any] = ["password": password]
      if !clampedName.isEmpty && clampedName != target.name { setObj["name"] = clampedName }
      if !clampedUsername.isEmpty && clampedUsername != target.username { setObj["username"] = clampedUsername }
      let existingWebUrl = target.urls.first(where: {
        $0.lowercased().hasPrefix("https://") || $0.lowercased().hasPrefix("http://")
      }) ?? ""
      if !isAppService && !cleanUrl.isEmpty && existingWebUrl.isEmpty {
        setObj["url"] = cleanUrl
      }
      let baseUrl = validatedWebUrl(existingWebUrl.isEmpty ? cleanUrl : existingWebUrl)
      let baseObj: [String: Any] = [
        "name": PasskeyAuthenticator.clipUtf16(target.name, maxUnits: 1000),
        "username": PasskeyAuthenticator.clipUtf16(target.username, maxUnits: 1000),
        "url": baseUrl,
      ]
      var editObj: [String: Any] = [
        "v": 1,
        "id": rowId,
        "item": target.item,
        "queuedAt": try store.nextEditSequence(),
        "set": setObj,
        "addPasskeys": [] as [Any],
        "base": baseObj,
      ]
      try target.routeEdit(&editObj, to: destination)
      let proof = try FillCrypto.phoneLoginEditProof(
        fillKey: fillKey.bytes,
        account: account,
        rowId: rowId,
        itemId: target.item,
        editObject: editObj
      )
      editObj["phoneProof"] = proof

      try sealOutboxItem(
        store: store, inboxPublic: inboxPublic, account: account, rowId: rowId, kind: "loginedit", payload: editObj
      )

      var updatedUrls = target.urls
      if !cleanUrl.isEmpty && !updatedUrls.contains(cleanUrl) {
        updatedUrls.insert(cleanUrl, at: 0)
      }
      let optimistic = target.replacing(name: clampedName.isEmpty ? target.name : clampedName,
                                        username: clampedUsername, password: password, urls: updatedUrls,
                                        spaceId: destination?.id)
      try? store.upsertPendingLogin(optimistic, fillKey: fillKey.bytes, account: account)

      if let prior = priorSilentRowId {
        try? store.removeOutboxItem(id: prior)
      }
      if let sid = sessionID {
        try? store.recordSaveSession(sessionID: sid, rowId: rowId, completedInteractively: true)
      }

      let qtIdentity = isAppService || optimistic.involvesSharedSpace ? nil : passwordQuickTypeIdentity(
        cleanUrl: cleanUrl.isEmpty ? baseUrl : cleanUrl,
        username: clampedUsername,
        recordIdentifier: target.item
      )
      finishSave(qtIdentity)
    } catch {
      cancelWithError(.failed)
    }
  }

  private func finishSave(_ identity: ASPasswordCredentialIdentity?) {
    guard #available(iOS 26.2, *) else { return cancelWithError(.failed) }
    saveQuickTypeIdentityAndComplete(identity) { @MainActor [weak self] in
      self?.extensionContext.completeSavePasswordRequest(completionHandler: nil)
    }
  }

  private func passwordQuickTypeIdentity(
    cleanUrl: String,
    username: String,
    recordIdentifier: String
  ) -> ASPasswordCredentialIdentity? {
    guard meta?.quickTypeEnabled == true, !cleanUrl.isEmpty, !username.isEmpty else {
      return nil
    }
    guard let host = quickTypeHost(cleanUrl) else { return nil }
    let sid = ASCredentialServiceIdentifier(identifier: host, type: .domain)
    return ASPasswordCredentialIdentity(
      serviceIdentifier: sid,
      user: username,
      recordIdentifier: recordIdentifier
    )
  }

  private func saveQuickTypeIdentityAndComplete<T: ASCredentialIdentity & Sendable>(
    _ identity: T?,
    completion: @escaping @MainActor @Sendable () -> Void
  ) {
    Task { @MainActor [weak self] in
      guard let self, !self.hasEnded else { return }
      if let identity {
        let idStore = ASCredentialIdentityStore.shared
        let state = await idStore.state()
        if state.isEnabled, !self.hasEnded, let store = self.store, let meta = self.meta,
          let lease = try? await store.beginIdentityUpdate() {
          defer { try? lease.close() }
          if !self.hasEnded && store.acceptsIdentityUpdate(meta) {
            try? await idStore.saveCredentialIdentities([identity])
          }
        }
      }
      if self.endSession() { completion() }
    }
  }

  private func completePassword(_ entry: FillLoginEntry, isPro _isPro: Bool) {
    guard endSession() else { return }
    // Built-in 2FA codes are free on every tier.
    if let params = TotpGenerator.parse(entry.totp) {
      let code = TotpGenerator.generateCode(params, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
      _ = pnCopy(code)
    }
    let credential = ASPasswordCredential(user: entry.username, password: entry.password)
    extensionContext.completeRequest(withSelectedCredential: credential, completionHandler: nil)
  }

  private func completeOneTimeCode(_ entry: FillLoginEntry) {
    guard #available(iOS 18.0, *), let params = TotpGenerator.parse(entry.totp) else {
      cancelWithError(.failed)
      return
    }
    guard endSession() else { return }
    let code = TotpGenerator.generateCode(params, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
    let credential = ASOneTimeCodeCredential(code: code)
    extensionContext.completeOneTimeCodeRequest(using: credential, completionHandler: nil)
  }

  func cancelUserRequest() {
    cancelWithError(.userCanceled)
  }

  private func cancelWithError(_ code: ASExtensionError.Code) {
    // iOS can resume an interactive request on the same controller.
    guard !hasEnded, code == .userInteractionRequired || endSession() else { return }
    let err = NSError(domain: ASExtensionErrorDomain, code: code.rawValue, userInfo: nil)
    unlockSession.afterCleanup { [weak self] in
      self?.extensionContext.cancelRequest(withError: err)
    }
  }

  private func showRoot<V: View>(_ view: V) {
    guard !hasEnded else { return }
    let wrapped = unlockedRoot?(AnyView(view)) ?? AnyView(view)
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
