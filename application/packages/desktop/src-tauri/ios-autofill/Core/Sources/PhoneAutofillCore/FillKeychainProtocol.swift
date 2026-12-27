import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// Keychain and Secure Enclave boundary for Phone autofill.
/// Real iOS code uses `SecurityFillKeychain` with the build-time expanded
/// `PNKeychainFillGroup` value from Info.plist. macOS unit tests inject
/// `InMemoryFillKeychain` so every path runs without Keychain entitlements.
public protocol FillKeychainProtocol: AnyObject {
  var keychainGroup: String { get }

  func ensureDeviceKey(account: String) throws
  func createEphemeralPeerPub() throws -> Data
  func deriveDeviceSecret(account: String, peerPub: Data, context: Data) throws -> Data
  func deleteDeviceKey(account: String)

  func saveBioFillKey(_ fillKey: Data, account: String) throws
  func hasBioFillKey(account: String) -> Bool
  func loadBioFillKey(account: String, prompt: String, context: LAContext?) throws -> Data
  func deleteBioFillKey(account: String)

  func saveInboxPublic(_ pub: Data, account: String) throws
  func loadInboxPublic(account: String) -> Data?
  func deleteInboxPublic(account: String)

  func readFailCount(account: String) -> Int?
  func writeFailCount(_ count: Int, account: String) throws
  func deleteFailCount(account: String)

  func readLastCopyAt(account: String) throws -> Int64?
  func writeLastCopyAt(_ timestamp: Int64, account: String) throws
  func deleteLastCopyAt(account: String)

  func deleteAllFillItems()
}

extension FillKeychainProtocol {
  // Only the app's serial store queue advances the floor. Equal timestamps
  // would let two distinct copies pass the same check (PhoneAutofillCoreTests).
  func checkCopyAdvance(_ timestamp: Int64, account: String) throws {
    guard timestamp > (try readLastCopyAt(account: account) ?? -1) else {
      throw FillKeychainError.invalidData
    }
  }
}

public enum FillKeychainError: Error, Equatable {
  case missingAccessGroup
  case unavailable
  case keyMissing
  case cancelled
  case authFailed
  case invalidated
  case keychainStatus(OSStatus)
  case invalidData
}

public final class SecurityFillKeychain: FillKeychainProtocol {
  public static let infoPlistGroupKey = "PNKeychainFillGroup"
  public static let deviceTagPrefix = "app.privacynotes.fill.device."
  public static let bioService = "app.privacynotes.fill.bio"
  public static let inboxPubService = "app.privacynotes.fill.inboxpub"
  public static let failsService = "app.privacynotes.fill.fails"
  public static let lastCopyAtService = "app.privacynotes.fill.copyat"

  public let keychainGroup: String

  public init(keychainGroup: String) {
    self.keychainGroup = keychainGroup
  }

  public static func fromMainBundle() throws -> SecurityFillKeychain {
    guard
      let group = Bundle.main.object(forInfoDictionaryKey: infoPlistGroupKey) as? String,
      !group.isEmpty,
      !group.contains("$(")
    else {
      throw FillKeychainError.missingAccessGroup
    }
    return SecurityFillKeychain(keychainGroup: group)
  }

  private func deviceTag(for account: String) -> Data {
    Data((Self.deviceTagPrefix + account.lowercased()).utf8)
  }

  private func loadDeviceKey(account: String) -> SecKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrApplicationTag as String: deviceTag(for: account),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecReturnRef as String: true,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let ref = item else { return nil }
    return (ref as! SecKey)
  }

  public func ensureDeviceKey(account: String) throws {
    if loadDeviceKey(account: account) != nil {
      return
    }
    var acError: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        .privateKeyUsage,
        &acError
      )
    else {
      throw FillKeychainError.unavailable
    }

    let attributes: [String: Any] = [
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: deviceTag(for: account),
        kSecAttrAccessGroup as String: keychainGroup,
        kSecAttrAccessControl as String: access,
      ] as [String: Any],
    ]

    var keyError: Unmanaged<CFError>?
    guard SecKeyCreateRandomKey(attributes as CFDictionary, &keyError) != nil else {
      let code = (keyError?.takeRetainedValue() as Error? as NSError?)?.code ?? Int(errSecParam)
      throw FillKeychainError.keychainStatus(OSStatus(code))
    }
  }

  public func createEphemeralPeerPub() throws -> Data {
    let key = P256.KeyAgreement.PrivateKey()
    return key.publicKey.x963Representation
  }

  public func deriveDeviceSecret(account: String, peerPub: Data, context: Data) throws -> Data {
    guard peerPub.count == 65, peerPub[0] == 0x04 else {
      throw FillKeychainError.invalidData
    }
    guard let privateKey = loadDeviceKey(account: account) else {
      throw FillKeychainError.keyMissing
    }
    let pubAttrs: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass as String: kSecAttrKeyClassPublic,
      kSecAttrKeySizeInBits as String: 256,
    ]
    var pubError: Unmanaged<CFError>?
    guard let peerKey = SecKeyCreateWithData(peerPub as CFData, pubAttrs as CFDictionary, &pubError) else {
      throw FillKeychainError.invalidData
    }

    let params: [String: Any] = [
      SecKeyKeyExchangeParameter.requestedSize.rawValue as String: 32,
      SecKeyKeyExchangeParameter.sharedInfo.rawValue as String: context,
    ]
    var exchangeError: Unmanaged<CFError>?
    guard
      let derived = SecKeyCopyKeyExchangeResult(
        privateKey,
        .ecdhKeyExchangeStandardX963SHA256,
        peerKey,
        params as CFDictionary,
        &exchangeError
      ) as Data?,
      derived.count == 32
    else {
      let code = (exchangeError?.takeRetainedValue() as Error? as NSError?)?.code ?? Int(errSecInternalError)
      throw FillKeychainError.keychainStatus(OSStatus(code))
    }
    return derived
  }

  public func deleteDeviceKey(account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrApplicationTag as String: deviceTag(for: account),
      kSecAttrAccessGroup as String: keychainGroup,
    ]
    SecItemDelete(query as CFDictionary)
  }

  public func saveBioFillKey(_ fillKey: Data, account: String) throws {
    guard fillKey.count == 32 else { throw FillKeychainError.invalidData }
    deleteBioFillKey(account: account)
    var acError: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
        .biometryCurrentSet,
        &acError
      )
    else {
      throw FillKeychainError.unavailable
    }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.bioService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecAttrAccessControl as String: access,
      kSecValueData as String: fillKey,
    ]
    let status = SecItemAdd(query as CFDictionary, nil)
    if status != errSecSuccess {
      throw FillKeychainError.keychainStatus(status)
    }
  }

  public func hasBioFillKey(account: String) -> Bool {
    let ctx = LAContext()
    ctx.interactionNotAllowed = true
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.bioService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecReturnAttributes as String: kCFBooleanTrue as Any,
      kSecUseAuthenticationContext as String: ctx,
    ]
    let status = SecItemCopyMatching(query as CFDictionary, nil)
    return status == errSecSuccess || status == errSecInteractionNotAllowed
  }

  public func loadBioFillKey(account: String, prompt: String, context: LAContext?) throws -> Data {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.bioService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecReturnData as String: kCFBooleanTrue as Any,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let context {
      context.localizedReason = prompt
      query[kSecUseAuthenticationContext as String] = context
    } else {
      let ctx = LAContext()
      ctx.localizedReason = prompt
      query[kSecUseAuthenticationContext as String] = ctx
    }
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    switch status {
    case errSecSuccess:
      guard let data = item as? Data, data.count == 32 else {
        throw FillKeychainError.invalidData
      }
      return data
    case errSecItemNotFound:
      throw FillKeychainError.keyMissing
    case errSecUserCanceled:
      throw FillKeychainError.cancelled
    case errSecAuthFailed:
      throw FillKeychainError.authFailed
    default:
      throw FillKeychainError.keychainStatus(status)
    }
  }

  public func deleteBioFillKey(account: String) {
    deleteGenericPassword(service: Self.bioService, account: account)
  }

  public func saveInboxPublic(_ pub: Data, account: String) throws {
    guard pub.count == 32 else { throw FillKeychainError.invalidData }
    deleteInboxPublic(account: account)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.inboxPubService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecValueData as String: pub,
    ]
    let status = SecItemAdd(query as CFDictionary, nil)
    if status != errSecSuccess {
      throw FillKeychainError.keychainStatus(status)
    }
  }

  public func loadInboxPublic(account: String) -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.inboxPubService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecReturnData as String: kCFBooleanTrue as Any,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data, data.count == 32 else {
      return nil
    }
    return data
  }

  public func deleteInboxPublic(account: String) {
    deleteGenericPassword(service: Self.inboxPubService, account: account)
  }

  public func readFailCount(account: String) -> Int? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.failsService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecReturnData as String: kCFBooleanTrue as Any,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data, data.count == 4 else {
      return nil
    }
    let val = data.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self).bigEndian }
    return Int(val)
  }

  public func writeFailCount(_ count: Int, account: String) throws {
    let clamped = UInt32(max(0, count)).bigEndian
    let data = withUnsafeBytes(of: clamped) { Data($0) }
    try upsertGenericPassword(service: Self.failsService, account: account.lowercased(), data: data)
  }

  public func deleteFailCount(account: String) {
    deleteGenericPassword(service: Self.failsService, account: account)
  }

  public func readLastCopyAt(account: String) throws -> Int64? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.lastCopyAtService,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      kSecReturnData as String: kCFBooleanTrue as Any,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    return try Self.decodeCopyFloor(status, item: item)
  }

  static func decodeCopyFloor(_ status: OSStatus, item: CFTypeRef?) throws -> Int64? {
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw FillKeychainError.keychainStatus(status) }
    guard let data = item as? Data, data.count == 8 else { throw FillKeychainError.invalidData }
    let value = data.withUnsafeBytes { $0.loadUnaligned(as: Int64.self).bigEndian }
    guard value >= 0 else { throw FillKeychainError.invalidData }
    return value
  }

  public func writeLastCopyAt(_ timestamp: Int64, account: String) throws {
    try checkCopyAdvance(timestamp, account: account)
    let data = withUnsafeBytes(of: timestamp.bigEndian) { Data($0) }
    try upsertGenericPassword(service: Self.lastCopyAtService, account: account.lowercased(), data: data)
  }

  public func deleteLastCopyAt(account: String) {
    deleteGenericPassword(service: Self.lastCopyAtService, account: account)
  }

  private func deleteGenericPassword(service: String, account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account.lowercased(),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
    ]
    SecItemDelete(query as CFDictionary)
  }

  private func upsertGenericPassword(service: String, account: String, data: Data) throws {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: keychainGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
    ]
    let updateStatus = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if updateStatus == errSecSuccess {
      return
    }
    if updateStatus != errSecItemNotFound {
      throw FillKeychainError.keychainStatus(updateStatus)
    }
    var addQuery = query
    addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    addQuery[kSecValueData as String] = data
    let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
    if addStatus != errSecSuccess {
      throw FillKeychainError.keychainStatus(addStatus)
    }
  }

  public func deleteAllFillItems() {
    for service in [Self.bioService, Self.inboxPubService, Self.failsService, Self.lastCopyAtService] {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccessGroup as String: keychainGroup,
        kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
      ]
      SecItemDelete(query as CFDictionary)
    }
    let keyQuery: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrAccessGroup as String: keychainGroup,
    ]
    SecItemDelete(keyQuery as CFDictionary)
  }
}

/// Deterministic in-memory mock for macOS `swift test`.
public final class InMemoryFillKeychain: FillKeychainProtocol {
  public let keychainGroup: String
  public var deviceKeys: [String: P256.KeyAgreement.PrivateKey] = [:]
  public var bioKeys: [String: Data] = [:]
  public var inboxPubs: [String: Data] = [:]
  public var failCounts: [String: Int] = [:]
  public var lastCopyAt: [String: Int64] = [:]
  public var bioShouldFail: FillKeychainError?

  public init(keychainGroup: String = "TESTTEAM.app.privacynotes.fill") {
    self.keychainGroup = keychainGroup
  }

  public func ensureDeviceKey(account: String) throws {
    let key = account.lowercased()
    if deviceKeys[key] == nil {
      deviceKeys[key] = P256.KeyAgreement.PrivateKey()
    }
  }

  public func createEphemeralPeerPub() throws -> Data {
    P256.KeyAgreement.PrivateKey().publicKey.x963Representation
  }

  public func deriveDeviceSecret(account: String, peerPub: Data, context: Data) throws -> Data {
    guard let priv = deviceKeys[account.lowercased()] else {
      throw FillKeychainError.keyMissing
    }
    let peer = try P256.KeyAgreement.PublicKey(x963Representation: peerPub)
    let shared = try priv.sharedSecretFromKeyAgreement(with: peer)
    let derived = shared.x963DerivedSymmetricKey(using: SHA256.self, sharedInfo: context, outputByteCount: 32)
    return derived.withUnsafeBytes { Data($0) }
  }

  public func deleteDeviceKey(account: String) {
    deviceKeys.removeValue(forKey: account.lowercased())
  }

  public func saveBioFillKey(_ fillKey: Data, account: String) throws {
    guard fillKey.count == 32 else { throw FillKeychainError.invalidData }
    bioKeys[account.lowercased()] = fillKey
  }

  public func hasBioFillKey(account: String) -> Bool {
    bioKeys[account.lowercased()] != nil
  }

  public func loadBioFillKey(account: String, prompt: String, context: LAContext?) throws -> Data {
    if let err = bioShouldFail { throw err }
    guard let data = bioKeys[account.lowercased()] else { throw FillKeychainError.keyMissing }
    return data
  }

  public func deleteBioFillKey(account: String) {
    bioKeys.removeValue(forKey: account.lowercased())
  }

  public func saveInboxPublic(_ pub: Data, account: String) throws {
    guard pub.count == 32 else { throw FillKeychainError.invalidData }
    inboxPubs[account.lowercased()] = pub
  }

  public func loadInboxPublic(account: String) -> Data? {
    inboxPubs[account.lowercased()]
  }

  public func deleteInboxPublic(account: String) {
    inboxPubs.removeValue(forKey: account.lowercased())
  }

  public func readFailCount(account: String) -> Int? {
    failCounts[account.lowercased()]
  }

  public func writeFailCount(_ count: Int, account: String) throws {
    failCounts[account.lowercased()] = count
  }

  public func deleteFailCount(account: String) {
    failCounts.removeValue(forKey: account.lowercased())
  }

  public func readLastCopyAt(account: String) throws -> Int64? {
    guard let value = lastCopyAt[account.lowercased()] else { return nil }
    guard value >= 0 else { throw FillKeychainError.invalidData }
    return value
  }

  public func writeLastCopyAt(_ timestamp: Int64, account: String) throws {
    try checkCopyAdvance(timestamp, account: account)
    lastCopyAt[account.lowercased()] = timestamp
  }

  public func deleteLastCopyAt(account: String) {
    lastCopyAt.removeValue(forKey: account.lowercased())
  }

  public func deleteAllFillItems() {
    deviceKeys.removeAll()
    bioKeys.removeAll()
    inboxPubs.removeAll()
    failCounts.removeAll()
    lastCopyAt.removeAll()
  }
}
