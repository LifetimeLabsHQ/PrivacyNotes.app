import CommonCrypto
import CryptoKit
import Foundation

public enum FillCryptoError: Error, Equatable {
  case invalidAccount
  case invalidKeyLength
  case invalidNonceLength
  case invalidEnvelope
  case payloadTooLarge
  case tooManyItems
  case decryptFailed
  case lockedOut
  case wrongSecret(remaining: Int)
  case secretWrapMissing
  case inboxKeyMissing
  case lowOrderPeerKey
  case invalidEncoding
  case ioError(String)
}

public struct FillSitePasskey: Codable, Equatable, Sendable {
  public let v: Int
  public let credentialId: String
  public let rpId: String
  public let userHandle: String
  public let userName: String
  public let displayName: String
  public let key: String
  public let prfSecret: String
  public let created: String

  public init(
    v: Int = 1,
    credentialId: String,
    rpId: String,
    userHandle: String,
    userName: String,
    displayName: String,
    key: String,
    prfSecret: String,
    created: String
  ) {
    self.v = v
    self.credentialId = credentialId
    self.rpId = rpId
    self.userHandle = userHandle
    self.userName = userName
    self.displayName = displayName
    self.key = key
    self.prfSecret = prfSecret
    self.created = created
  }
}

public struct FillLoginEntry: Codable, Equatable, Sendable {
  public let v: Int
  public let kind: String
  public let item: String
  public let name: String
  public let pinned: Bool
  public let username: String
  public let password: String
  public let totp: String
  public let urls: [String]
  public let passkeys: [FillSitePasskey]?

  public init(
    v: Int = 2,
    kind: String = "login",
    item: String,
    name: String,
    pinned: Bool,
    username: String,
    password: String,
    totp: String,
    urls: [String],
    passkeys: [FillSitePasskey]? = nil
  ) {
    self.v = v
    self.kind = kind
    self.item = item
    self.name = name
    self.pinned = pinned
    self.username = username
    self.password = password
    self.totp = totp
    self.urls = urls
    self.passkeys = passkeys
  }
}

public struct FillCopyPayload: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let updatedAt: Int64
  public let items: [FillLoginEntry]

  public init(v: Int = 1, account: String, updatedAt: Int64, items: [FillLoginEntry]) {
    self.v = v
    self.account = account
    self.updatedAt = updatedAt
    self.items = items
  }
}

public struct FillMeta: Codable, Equatable, Sendable {
  public let v: Int
  public var account: String?
  public var updatedAt: Int64?
  public var itemCount: Int?
  public var secretKind: String?
  public var biometricEnabled: Bool?
  public var quickTypeEnabled: Bool?
  public var isPro: Bool?
  public var wipedByLockout: Bool?
  public var suspendedByPhraseChange: Bool?

  public init(
    v: Int = 1,
    account: String? = nil,
    updatedAt: Int64? = nil,
    itemCount: Int? = nil,
    secretKind: String? = nil,
    biometricEnabled: Bool? = nil,
    quickTypeEnabled: Bool? = nil,
    isPro: Bool? = nil,
    wipedByLockout: Bool? = nil,
    suspendedByPhraseChange: Bool? = nil
  ) {
    self.v = v
    self.account = account
    self.updatedAt = updatedAt
    self.itemCount = itemCount
    self.secretKind = secretKind
    self.biometricEnabled = biometricEnabled
    self.quickTypeEnabled = quickTypeEnabled
    self.isPro = isPro
    self.wipedByLockout = wipedByLockout
    self.suspendedByPhraseChange = suspendedByPhraseChange
  }
}

public struct AppWrapEnvelope: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let keyEpoch: Int
  public let hkdfSalt: String
  public let peerPub: String?
  public let nonce: String
  public let ct: String

  public init(
    v: Int = 1,
    account: String,
    keyEpoch: Int,
    hkdfSalt: String,
    peerPub: String? = nil,
    nonce: String,
    ct: String
  ) {
    self.v = v
    self.account = account
    self.keyEpoch = keyEpoch
    self.hkdfSalt = hkdfSalt
    self.peerPub = peerPub
    self.nonce = nonce
    self.ct = ct
  }
}

public struct SecretWrapEnvelope: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let secretKind: String
  public let iterations: Int
  public let pbkdf2Salt: String
  public let hkdfSalt: String
  public let peerPub: String?
  public let nonce: String
  public let ct: String

  public init(
    v: Int = 1,
    account: String,
    secretKind: String,
    iterations: Int,
    pbkdf2Salt: String,
    hkdfSalt: String,
    peerPub: String? = nil,
    nonce: String,
    ct: String
  ) {
    self.v = v
    self.account = account
    self.secretKind = secretKind
    self.iterations = iterations
    self.pbkdf2Salt = pbkdf2Salt
    self.hkdfSalt = hkdfSalt
    self.peerPub = peerPub
    self.nonce = nonce
    self.ct = ct
  }
}

public struct OutboxFile: Codable, Equatable, Sendable {
  public let v: Int
  public let id: String
  public let kind: String
  public let payload: String

  public init(v: Int = 1, id: String, kind: String, payload: String) {
    self.v = v
    self.id = id
    self.kind = kind
    self.payload = payload
  }
}

public enum FillCrypto {
  public static let magic = Data([0x50, 0x4E, 0x46, 0x43])  // "PNFC"
  public static let version: UInt8 = 0x01
  public static let padBlock = 4096
  public static let maxPlaintextBytes = 8 * 1024 * 1024
  public static let maxItems = 5000
  public static let maxLockoutFails = 10
  public static let pbkdf2Iterations = 600_000
  public static let deviceAppContext = Data("privacynotes-phone-fill-device-app-v1".utf8)
  public static let deviceSecretContext = Data("privacynotes-phone-fill-device-secret-v1".utf8)

  private static let appSubkeyInfo = Data("privacynotes-phone-fill-app-key-v1".utf8)
  private static let appWrapInfo = Data("privacynotes-phone-fill-app-v1".utf8)
  private static let secretWrapInfo = Data("privacynotes-phone-fill-secret-v1".utf8)
  private static let inboxSealInfo = Data("privacynotes-clip-seal-v1".utf8)
  private static let phoneProofInfo = Data("privacynotes-phone-loginedit-proof-v1".utf8)

  public static func isValidAccount(_ account: String) -> Bool {
    guard account.count == 64 else { return false }
    return account.utf8.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x61 && $0 <= 0x66) }
  }

  public static func zeroize(_ data: inout Data) {
    let count = data.count
    guard count > 0 else { return }
    data.withUnsafeMutableBytes { raw in
      if let base = raw.baseAddress {
        _ = memset_s(base, count, 0, count)
      }
    }
  }

  public static func randomBytes(_ count: Int) throws -> Data {
    var out = Data(count: count)
    let status = out.withUnsafeMutableBytes { buf -> Int32 in
      guard let base = buf.baseAddress else { return errSecParam }
      return SecRandomCopyBytes(kSecRandomDefault, count, base)
    }
    guard status == errSecSuccess else { throw FillCryptoError.invalidEnvelope }
    return out
  }

  // MARK: - fill-copy.bin / pending.bin

  public static func fillCopyAad(account: String, pending: Bool = false) throws -> Data {
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }
    let prefix = pending ? "privacynotes-phone-fill-pending:v1:" : "privacynotes-phone-fill:v1:"
    return Data((prefix + account).utf8)
  }

  public static func padJsonBytes(_ raw: Data, maxBytes: Int = maxPlaintextBytes) throws -> Data {
    let size = ((raw.count + 1 + padBlock - 1) / padBlock) * padBlock
    guard size <= maxBytes else { throw FillCryptoError.payloadTooLarge }
    var out = Data(repeating: 0x20, count: size)
    out.replaceSubrange(0..<raw.count, with: raw)
    return out
  }

  public static func sealFillCopy(
    _ payload: FillCopyPayload,
    fillKey: Data,
    pending: Bool = false,
    fixedNonce: Data? = nil
  ) throws -> Data {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard payload.v == 1 else { throw FillCryptoError.invalidEnvelope }
    guard isValidAccount(payload.account) else { throw FillCryptoError.invalidAccount }
    guard payload.items.count <= maxItems else { throw FillCryptoError.tooManyItems }

    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let json = try encoder.encode(payload)
    let padded = try padJsonBytes(json)
    return try sealFillCopyRaw(
      paddedPlaintext: padded,
      account: payload.account,
      fillKey: fillKey,
      pending: pending,
      fixedNonce: fixedNonce
    )
  }

  public static func sealFillCopyRaw(
    paddedPlaintext: Data,
    account: String,
    fillKey: Data,
    pending: Bool = false,
    fixedNonce: Data? = nil
  ) throws -> Data {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard paddedPlaintext.count <= maxPlaintextBytes else { throw FillCryptoError.payloadTooLarge }
    let nonceBytes = try fixedNonce ?? randomBytes(12)
    guard nonceBytes.count == 12 else { throw FillCryptoError.invalidNonceLength }
    let aad = try fillCopyAad(account: account, pending: pending)
    let nonce = try AES.GCM.Nonce(data: nonceBytes)
    let sealed = try AES.GCM.seal(
      paddedPlaintext,
      using: SymmetricKey(data: fillKey),
      nonce: nonce,
      authenticating: aad
    )
    var out = Data(capacity: 5 + 12 + sealed.ciphertext.count + 16)
    out.append(magic)
    out.append(version)
    out.append(nonceBytes)
    out.append(sealed.ciphertext)
    out.append(sealed.tag)
    return out
  }

  public static func openFillCopy(
    _ bin: Data,
    fillKey: Data,
    account: String,
    pending: Bool = false
  ) throws -> FillCopyPayload {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard bin.count >= 5 + 12 + 16 else { throw FillCryptoError.invalidEnvelope }
    guard bin.prefix(4) == magic, bin[4] == version else { throw FillCryptoError.invalidEnvelope }
    let plainSize = bin.count - 5 - 12 - 16
    guard plainSize <= maxPlaintextBytes else { throw FillCryptoError.payloadTooLarge }

    let nonceBytes = bin.subdata(in: 5..<17)
    let ciphertext = bin.subdata(in: 17..<(bin.count - 16))
    let tag = bin.subdata(in: (bin.count - 16)..<bin.count)
    let aad = try fillCopyAad(account: account, pending: pending)

    let box: AES.GCM.SealedBox
    var plaintext: Data
    do {
      box = try AES.GCM.SealedBox(nonce: try AES.GCM.Nonce(data: nonceBytes), ciphertext: ciphertext, tag: tag)
      plaintext = try AES.GCM.open(box, using: SymmetricKey(data: fillKey), authenticating: aad)
    } catch {
      throw FillCryptoError.decryptFailed
    }
    defer { zeroize(&plaintext) }

    let payload: FillCopyPayload
    do {
      payload = try JSONDecoder().decode(FillCopyPayload.self, from: plaintext)
    } catch {
      throw FillCryptoError.invalidEnvelope
    }
    guard payload.v == 1, payload.account == account else { throw FillCryptoError.invalidEnvelope }
    guard payload.items.count <= maxItems else { throw FillCryptoError.tooManyItems }
    return payload
  }

  // MARK: - HKDF / PBKDF2 / Wraps

  public static func deriveFillAppSubkey(localDataKey: Data) throws -> Data {
    guard localDataKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    let key = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: localDataKey),
      salt: Data(),
      info: appSubkeyInfo,
      outputByteCount: 32
    )
    return key.withUnsafeBytes { Data($0) }
  }

  public static func deriveFillAppWrapKey(
    fillAppSubkey: Data,
    deviceAppSecret: Data,
    hkdfSalt: Data
  ) throws -> Data {
    guard fillAppSubkey.count == 32, deviceAppSecret.count == 32, hkdfSalt.count == 32 else {
      throw FillCryptoError.invalidKeyLength
    }
    var ikm = Data(capacity: 64)
    ikm.append(fillAppSubkey)
    ikm.append(deviceAppSecret)
    defer { zeroize(&ikm) }
    let key = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: ikm),
      salt: hkdfSalt,
      info: appWrapInfo,
      outputByteCount: 32
    )
    return key.withUnsafeBytes { Data($0) }
  }

  public static func openAppWrap(
    _ envelope: AppWrapEnvelope,
    fillAppSubkey: Data,
    deviceAppSecret: Data
  ) throws -> Data {
    guard envelope.v == 1, envelope.keyEpoch >= 1, isValidAccount(envelope.account) else {
      throw FillCryptoError.invalidEnvelope
    }
    guard
      let hkdfSalt = Data(base64Encoded: envelope.hkdfSalt),
      let nonceBytes = Data(base64Encoded: envelope.nonce),
      let ctAndTag = Data(base64Encoded: envelope.ct),
      nonceBytes.count == 12,
      ctAndTag.count >= 16
    else {
      throw FillCryptoError.invalidEnvelope
    }
    var wrapKey = try deriveFillAppWrapKey(
      fillAppSubkey: fillAppSubkey,
      deviceAppSecret: deviceAppSecret,
      hkdfSalt: hkdfSalt
    )
    defer { zeroize(&wrapKey) }
    let aad = Data("privacynotes-phone-fill-app:v1:\(envelope.account):\(envelope.keyEpoch)".utf8)
    let ct = ctAndTag.prefix(ctAndTag.count - 16)
    let tag = ctAndTag.suffix(16)
    do {
      let box = try AES.GCM.SealedBox(nonce: try AES.GCM.Nonce(data: nonceBytes), ciphertext: ct, tag: tag)
      let fillKey = try AES.GCM.open(box, using: SymmetricKey(data: wrapKey), authenticating: aad)
      guard fillKey.count == 32 else { throw FillCryptoError.decryptFailed }
      return fillKey
    } catch {
      throw FillCryptoError.decryptFailed
    }
  }

  /// Derives the `secret.wrap` key using strict Unicode NFC normalization with
  /// NO trim (matching packages/web/src/secretKind.ts).
  public static func deriveFillSecretWrapKey(
    secret: String,
    pbkdf2Salt: Data,
    hkdfSalt: Data,
    deviceSecret: Data,
    iterations: Int = pbkdf2Iterations
  ) throws -> Data {
    guard deviceSecret.count == 32, hkdfSalt.count == 32, pbkdf2Salt.count >= 16, iterations >= 100_000 else {
      throw FillCryptoError.invalidKeyLength
    }
    // Unicode NFC, never trimmed and never NFKC.
    let normalized = secret.precomposedStringWithCanonicalMapping
    var pwBytes = Data(normalized.utf8)
    defer { zeroize(&pwBytes) }

    guard iterations > 0, iterations <= 10_000_000, let iterCount = UInt32(exactly: iterations) else {
      throw FillCryptoError.invalidEnvelope
    }
    var secretKey = Data(count: 32)
    let status = secretKey.withUnsafeMutableBytes { outBuf in
      pbkdf2Salt.withUnsafeBytes { saltBuf in
        pwBytes.withUnsafeBytes { pwBuf in
          CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            pwBuf.bindMemory(to: Int8.self).baseAddress,
            pwBytes.count,
            saltBuf.bindMemory(to: UInt8.self).baseAddress,
            pbkdf2Salt.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            iterCount,
            outBuf.bindMemory(to: UInt8.self).baseAddress,
            32
          )
        }
      }
    }
    guard status == kCCSuccess else {
      zeroize(&secretKey)
      throw FillCryptoError.decryptFailed
    }
    defer { zeroize(&secretKey) }

    var ikm = Data(capacity: 64)
    ikm.append(secretKey)
    ikm.append(deviceSecret)
    defer { zeroize(&ikm) }

    let key = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: ikm),
      salt: hkdfSalt,
      info: secretWrapInfo,
      outputByteCount: 32
    )
    return key.withUnsafeBytes { Data($0) }
  }

  public static func sealSecretWrap(
    fillKey: Data,
    secret: String,
    secretKind: String,
    account: String,
    deviceSecret: Data,
    peerPub: Data? = nil,
    fixedPbkdf2Salt: Data? = nil,
    fixedHkdfSalt: Data? = nil,
    fixedNonce: Data? = nil
  ) throws -> SecretWrapEnvelope {
    guard fillKey.count == 32, deviceSecret.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }
    guard secretKind == "pin" || secretKind == "passcode" else { throw FillCryptoError.invalidEnvelope }

    let pbkdf2Salt = try fixedPbkdf2Salt ?? randomBytes(secretKind == "passcode" ? 24 : 16)
    let hkdfSalt = try fixedHkdfSalt ?? randomBytes(32)
    let nonceBytes = try fixedNonce ?? randomBytes(12)

    var wrapKey = try deriveFillSecretWrapKey(
      secret: secret,
      pbkdf2Salt: pbkdf2Salt,
      hkdfSalt: hkdfSalt,
      deviceSecret: deviceSecret,
      iterations: pbkdf2Iterations
    )
    defer { zeroize(&wrapKey) }

    let aad = Data("privacynotes-phone-fill-secret:v1:\(account)".utf8)
    let sealed = try AES.GCM.seal(
      fillKey,
      using: SymmetricKey(data: wrapKey),
      nonce: try AES.GCM.Nonce(data: nonceBytes),
      authenticating: aad
    )
    var ctAndTag = Data(capacity: sealed.ciphertext.count + 16)
    ctAndTag.append(sealed.ciphertext)
    ctAndTag.append(sealed.tag)

    return SecretWrapEnvelope(
      v: 1,
      account: account,
      secretKind: secretKind,
      iterations: pbkdf2Iterations,
      pbkdf2Salt: pbkdf2Salt.base64EncodedString(),
      hkdfSalt: hkdfSalt.base64EncodedString(),
      peerPub: peerPub?.base64EncodedString(),
      nonce: nonceBytes.base64EncodedString(),
      ct: ctAndTag.base64EncodedString()
    )
  }

  public static func openSecretWrap(
    _ envelope: SecretWrapEnvelope,
    secret: String,
    deviceSecret: Data
  ) throws -> Data {
    guard envelope.v == 1, isValidAccount(envelope.account), envelope.iterations >= 100_000 else {
      throw FillCryptoError.invalidEnvelope
    }
    guard
      let pbkdf2Salt = Data(base64Encoded: envelope.pbkdf2Salt),
      let hkdfSalt = Data(base64Encoded: envelope.hkdfSalt),
      let nonceBytes = Data(base64Encoded: envelope.nonce),
      let ctAndTag = Data(base64Encoded: envelope.ct),
      nonceBytes.count == 12,
      ctAndTag.count >= 16
    else {
      throw FillCryptoError.invalidEnvelope
    }

    var wrapKey = try deriveFillSecretWrapKey(
      secret: secret,
      pbkdf2Salt: pbkdf2Salt,
      hkdfSalt: hkdfSalt,
      deviceSecret: deviceSecret,
      iterations: envelope.iterations
    )
    defer { zeroize(&wrapKey) }

    let aad = Data("privacynotes-phone-fill-secret:v1:\(envelope.account)".utf8)
    let ct = ctAndTag.prefix(ctAndTag.count - 16)
    let tag = ctAndTag.suffix(16)
    do {
      let box = try AES.GCM.SealedBox(nonce: try AES.GCM.Nonce(data: nonceBytes), ciphertext: ct, tag: tag)
      let fillKey = try AES.GCM.open(box, using: SymmetricKey(data: wrapKey), authenticating: aad)
      guard fillKey.count == 32 else { throw FillCryptoError.decryptFailed }
      return fillKey
    } catch {
      throw FillCryptoError.decryptFailed
    }
  }

  // MARK: - XChaCha20-Poly1305 & sealInbox (exact parity with packages/shared/src/extension.ts)

  @inline(__always)
  private static func rotl32(_ v: UInt32, _ c: UInt32) -> UInt32 {
    (v << c) | (v >> (32 - c))
  }

  @inline(__always)
  private static func quarterRound(_ s: inout [UInt32], _ a: Int, _ b: Int, _ c: Int, _ d: Int) {
    s[a] = s[a] &+ s[b]; s[d] = rotl32(s[d] ^ s[a], 16)
    s[c] = s[c] &+ s[d]; s[b] = rotl32(s[b] ^ s[c], 12)
    s[a] = s[a] &+ s[b]; s[d] = rotl32(s[d] ^ s[a], 8)
    s[c] = s[c] &+ s[d]; s[b] = rotl32(s[b] ^ s[c], 7)
  }

  private static func loadLE32(_ data: Data, offset: Int) -> UInt32 {
    let b0 = UInt32(data[data.startIndex + offset])
    let b1 = UInt32(data[data.startIndex + offset + 1]) << 8
    let b2 = UInt32(data[data.startIndex + offset + 2]) << 16
    let b3 = UInt32(data[data.startIndex + offset + 3]) << 24
    return b0 | b1 | b2 | b3
  }

  public static func hChaCha20(key: Data, nonce16: Data) throws -> Data {
    guard key.count == 32, nonce16.count == 16 else { throw FillCryptoError.invalidKeyLength }
    var s: [UInt32] = [
      0x6170_7865, 0x3320_646e, 0x7962_2d32, 0x6b20_6574,
      loadLE32(key, offset: 0), loadLE32(key, offset: 4),
      loadLE32(key, offset: 8), loadLE32(key, offset: 12),
      loadLE32(key, offset: 16), loadLE32(key, offset: 20),
      loadLE32(key, offset: 24), loadLE32(key, offset: 28),
      loadLE32(nonce16, offset: 0), loadLE32(nonce16, offset: 4),
      loadLE32(nonce16, offset: 8), loadLE32(nonce16, offset: 12),
    ]
    for _ in 0..<10 {
      quarterRound(&s, 0, 4, 8, 12)
      quarterRound(&s, 1, 5, 9, 13)
      quarterRound(&s, 2, 6, 10, 14)
      quarterRound(&s, 3, 7, 11, 15)
      quarterRound(&s, 0, 5, 10, 15)
      quarterRound(&s, 1, 6, 11, 12)
      quarterRound(&s, 2, 7, 8, 13)
      quarterRound(&s, 3, 4, 9, 14)
    }
    var out = Data(capacity: 32)
    for idx in [0, 1, 2, 3, 12, 13, 14, 15] {
      var le = s[idx].littleEndian
      withUnsafeBytes(of: &le) { out.append(contentsOf: $0) }
    }
    return out
  }

  public static func xChaCha20Poly1305Seal(
    key: Data,
    nonce24: Data,
    plaintext: Data,
    aad: Data
  ) throws -> Data {
    guard key.count == 32, nonce24.count == 24 else { throw FillCryptoError.invalidNonceLength }
    var subkey = try hChaCha20(key: key, nonce16: nonce24.prefix(16))
    defer { zeroize(&subkey) }
    var chachaNonce = Data([0, 0, 0, 0])
    chachaNonce.append(nonce24.suffix(8))
    let sealed = try ChaChaPoly.seal(
      plaintext,
      using: SymmetricKey(data: subkey),
      nonce: try ChaChaPoly.Nonce(data: chachaNonce),
      authenticating: aad
    )
    var out = Data(capacity: sealed.ciphertext.count + 16)
    out.append(sealed.ciphertext)
    out.append(sealed.tag)
    return out
  }

  public static func xChaCha20Poly1305Open(
    key: Data,
    nonce24: Data,
    ciphertextAndTag: Data,
    aad: Data
  ) throws -> Data {
    guard key.count == 32, nonce24.count == 24, ciphertextAndTag.count >= 16 else {
      throw FillCryptoError.invalidEnvelope
    }
    var subkey = try hChaCha20(key: key, nonce16: nonce24.prefix(16))
    defer { zeroize(&subkey) }
    var chachaNonce = Data([0, 0, 0, 0])
    chachaNonce.append(nonce24.suffix(8))
    let ct = ciphertextAndTag.prefix(ciphertextAndTag.count - 16)
    let tag = ciphertextAndTag.suffix(16)
    do {
      let box = try ChaChaPoly.SealedBox(
        nonce: try ChaChaPoly.Nonce(data: chachaNonce),
        ciphertext: ct,
        tag: tag
      )
      return try ChaChaPoly.open(box, using: SymmetricKey(data: subkey), authenticating: aad)
    } catch {
      throw FillCryptoError.decryptFailed
    }
  }

  private static func inboxAad(version: UInt8, account: String, kind: String, rowId: String, epk: Data) -> Data {
    var aad = Data("privacynotes-inbox:v\(version):\(account):\(kind):\(rowId):".utf8)
    aad.append(epk)
    return aad
  }

  public static func sealInbox(
    plaintext: Data,
    inboxPublic: Data,
    account: String,
    rowId: String,
    kind: String,
    fixedEphemeralSecret: Data? = nil,
    fixedNonce: Data? = nil
  ) throws -> String {
    guard inboxPublic.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }
    let version: UInt8 = kind == "loginedit" ? 2 : 1

    let ephemeral: Curve25519.KeyAgreement.PrivateKey
    if let fixed = fixedEphemeralSecret {
      ephemeral = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: fixed)
    } else {
      ephemeral = Curve25519.KeyAgreement.PrivateKey()
    }
    let epk = ephemeral.publicKey.rawRepresentation
    let peerPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: inboxPublic)
    let shared: SharedSecret
    do {
      shared = try ephemeral.sharedSecretFromKeyAgreement(with: peerPub)
    } catch {
      throw FillCryptoError.lowOrderPeerKey
    }
    var sharedBytes = shared.withUnsafeBytes { Data($0) }
    defer { zeroize(&sharedBytes) }
    if sharedBytes.allSatisfy({ $0 == 0 }) {
      throw FillCryptoError.lowOrderPeerKey
    }

    var salt = Data(capacity: 64)
    salt.append(epk)
    salt.append(inboxPublic)
    let symKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: sharedBytes),
      salt: salt,
      info: inboxSealInfo,
      outputByteCount: 32
    )
    var sealKeyBytes = symKey.withUnsafeBytes { Data($0) }
    defer { zeroize(&sealKeyBytes) }

    let nonce = try fixedNonce ?? randomBytes(24)
    let aad = inboxAad(version: version, account: account, kind: kind, rowId: rowId, epk: epk)
    let ct = try xChaCha20Poly1305Seal(key: sealKeyBytes, nonce24: nonce, plaintext: plaintext, aad: aad)

    var out = Data(capacity: 1 + 32 + 24 + ct.count)
    out.append(version)
    out.append(epk)
    out.append(nonce)
    out.append(ct)
    return out.base64EncodedString()
  }

  public static func openInbox(
    wireB64: String,
    inboxSecret: Data,
    account: String,
    rowId: String,
    kind: String
  ) throws -> Data {
    guard inboxSecret.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }
    guard let raw = Data(base64Encoded: wireB64), raw.count >= 1 + 32 + 24 + 16 else {
      throw FillCryptoError.invalidEnvelope
    }
    let version = raw[0]
    let validVersion = (version == 1) || (kind == "loginedit" && version == 2)
    guard validVersion else { throw FillCryptoError.invalidEnvelope }

    let epk = raw.subdata(in: 1..<33)
    let nonce = raw.subdata(in: 33..<57)
    let ct = raw.subdata(in: 57..<raw.count)

    let priv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: inboxSecret)
    let inboxPublic = priv.publicKey.rawRepresentation
    let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: epk)
    let shared: SharedSecret
    do {
      shared = try priv.sharedSecretFromKeyAgreement(with: peer)
    } catch {
      throw FillCryptoError.lowOrderPeerKey
    }
    var sharedBytes = shared.withUnsafeBytes { Data($0) }
    defer { zeroize(&sharedBytes) }
    if sharedBytes.allSatisfy({ $0 == 0 }) {
      throw FillCryptoError.lowOrderPeerKey
    }

    var salt = Data(capacity: 64)
    salt.append(epk)
    salt.append(inboxPublic)
    let symKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: sharedBytes),
      salt: salt,
      info: inboxSealInfo,
      outputByteCount: 32
    )
    var sealKeyBytes = symKey.withUnsafeBytes { Data($0) }
    defer { zeroize(&sealKeyBytes) }

    let aad = inboxAad(version: version, account: account, kind: kind, rowId: rowId, epk: epk)
    return try xChaCha20Poly1305Open(key: sealKeyBytes, nonce24: nonce, ciphertextAndTag: ct, aad: aad)
  }

  // MARK: - Canonical JSON & phoneProof

  public static func canonicalJson(_ value: Any) throws -> String {
    if value is NSNull {
      return "null"
    }
    if let num = value as? NSNumber {
      // Check CFBoolean before Bool bridging: NSNumber(1) bridges to Bool(true).
      if CFGetTypeID(num) == CFBooleanGetTypeID() {
        return num.boolValue ? "true" : "false"
      }
      if floor(num.doubleValue) == num.doubleValue, abs(num.doubleValue) < 9_007_199_254_740_992 {
        return String(num.int64Value)
      }
      return num.stringValue
    }
    if let b = value as? Bool {
      return b ? "true" : "false"
    }
    if let s = value as? String {
      return jsonEscape(s)
    }
    if let arr = value as? [Any] {
      let parts = try arr.map { try canonicalJson($0) }
      return "[\(parts.joined(separator: ","))]"
    }
    if let dict = value as? [String: Any] {
      let keys = dict.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
      var parts: [String] = []
      parts.reserveCapacity(keys.count)
      for key in keys {
        guard let v = dict[key] else { continue }
        parts.append("\(jsonEscape(key)):\(try canonicalJson(v))")
      }
      return "{\(parts.joined(separator: ","))}"
    }
    throw FillCryptoError.invalidEncoding
  }

  private static func jsonEscape(_ s: String) -> String {
    var out = "\""
    out.reserveCapacity(s.count + 2)
    for scalar in s.unicodeScalars {
      switch scalar.value {
      case 0x22: out += "\\\""
      case 0x5C: out += "\\\\"
      case 0x08: out += "\\b"
      case 0x0C: out += "\\f"
      case 0x0A: out += "\\n"
      case 0x0D: out += "\\r"
      case 0x09: out += "\\t"
      case 0x00..<0x20:
        out += String(format: "\\u%04x", scalar.value)
      default:
        out.unicodeScalars.append(scalar)
      }
    }
    out += "\""
    return out
  }

  public static func base64UrlEncode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public static func base64UrlDecode(_ string: String) -> Data? {
    var s = string
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let rem = s.count % 4
    if rem == 2 { s += "==" }
    else if rem == 3 { s += "=" }
    else if rem == 1 { return nil }
    return Data(base64Encoded: s)
  }

  public static func phoneLoginEditProof(
    fillKey: Data,
    account: String,
    rowId: String,
    itemId: String,
    editObject: [String: Any]
  ) throws -> String {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }

    var stripped = editObject
    stripped.removeValue(forKey: "phoneProof")
    let canonical = try canonicalJson(stripped)
    let payloadHash = Data(SHA256.hash(data: Data(canonical.utf8)))

    let proofKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: fillKey),
      salt: Data(),
      info: phoneProofInfo,
      outputByteCount: 32
    )
    var msg = Data("\(account)|\(rowId)|\(itemId)|".utf8)
    msg.append(payloadHash)
    let mac = HMAC<SHA256>.authenticationCode(for: msg, using: proofKey)
    return base64UrlEncode(Data(mac))
  }
}

/// File and Keychain store for `VaultFill/` and `VaultInbox/`.
public final class FillStore {
  public static let appGroupIdentifier = "group.app.privacynotes"
  public static let fillDirName = "VaultFill"
  public static let inboxDirName = "VaultInbox"

  public let fillDir: URL
  public let inboxDir: URL
  public let keychain: FillKeychainProtocol
  private let fm = FileManager.default

  public init(containerDir: URL, keychain: FillKeychainProtocol) {
    self.fillDir = containerDir.appendingPathComponent(Self.fillDirName, isDirectory: true)
    self.inboxDir = containerDir.appendingPathComponent(Self.inboxDirName, isDirectory: true)
    self.keychain = keychain
  }

  public var copyURL: URL { fillDir.appendingPathComponent("fill-copy.bin") }
  public var pendingURL: URL { fillDir.appendingPathComponent("pending.bin") }
  public var metaURL: URL { fillDir.appendingPathComponent("meta.json") }
  public var appWrapURL: URL { fillDir.appendingPathComponent("app.wrap") }
  public var secretWrapURL: URL { fillDir.appendingPathComponent("secret.wrap") }
  public var installMarkerURL: URL { fillDir.appendingPathComponent("install.marker") }

  public func ensureDirectories() throws {
    for dir in [fillDir, inboxDir] {
      if !fm.fileExists(atPath: dir.path) {
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      }
      protect(dir)
    }
  }

  private func protect(_ url: URL) {
    var mutableURL = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? mutableURL.setResourceValues(values)
    #if os(iOS)
    try? fm.setAttributes(
      [.protectionKey: FileProtectionType.complete],
      ofItemAtPath: url.path
    )
    #endif
  }

  public func writeAtomic(_ data: Data, to destination: URL) throws {
    try ensureDirectories()
    let parent = destination.deletingLastPathComponent()
    let tmp = parent.appendingPathComponent(".tmp-\(UUID().uuidString.lowercased())")
    #if os(iOS)
    try data.write(to: tmp, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: tmp, options: [.atomic])
    #endif
    protect(tmp)
    _ = try fm.replaceItemAt(destination, withItemAt: tmp)
    protect(destination)
  }

  /// Detects a fresh reinstall where the app container was wiped but iOS
  /// Keychain items survived, and clears all orphaned fill Keychain items.
  public func ensureInstallMarkerOrCleanupOrphans() throws {
    try ensureDirectories()
    if !fm.fileExists(atPath: installMarkerURL.path) {
      keychain.deleteAllFillItems()
      let marker = try FillCrypto.randomBytes(16)
      try writeAtomic(marker, to: installMarkerURL)
    }
  }

  public func readMeta() -> FillMeta? {
    guard let data = try? Data(contentsOf: metaURL) else { return nil }
    return try? JSONDecoder().decode(FillMeta.self, from: data)
  }

  public func writeMeta(_ meta: FillMeta) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(meta)
    try writeAtomic(data, to: metaURL)
  }

  public func readAppWrap() -> AppWrapEnvelope? {
    guard let data = try? Data(contentsOf: appWrapURL) else { return nil }
    return try? JSONDecoder().decode(AppWrapEnvelope.self, from: data)
  }

  public func readSecretWrap() -> SecretWrapEnvelope? {
    guard let data = try? Data(contentsOf: secretWrapURL) else { return nil }
    return try? JSONDecoder().decode(SecretWrapEnvelope.self, from: data)
  }

  public func hasFillCopy() -> Bool {
    fm.fileExists(atPath: copyURL.path)
  }

  public func hasSecretWrap() -> Bool {
    fm.fileExists(atPath: secretWrapURL.path)
  }

  public func hasAppWrap() -> Bool {
    fm.fileExists(atPath: appWrapURL.path)
  }

  /// Unlocks the Fill Key `F` with the user's PIN/passcode under the strict
  /// 10-try wipe counter (incremented before decrypt; wipes fill copy & wraps
  /// at 10 while preserving VaultInbox/).
  public func unlockWithSecret(
    _ secret: String,
    account: String,
    onLockoutWipe: (() -> Void)? = nil
  ) throws -> Data {
    guard let wrap = readSecretWrap(), wrap.account == account else {
      throw FillCryptoError.secretWrapMissing
    }
    guard let peerPubB64 = wrap.peerPub, let peerPub = Data(base64Encoded: peerPubB64) else {
      throw FillCryptoError.invalidEnvelope
    }

    // Missing or corrupt counter while secret.wrap exists counts as 10.
    let current = keychain.readFailCount(account: account) ?? FillCrypto.maxLockoutFails
    if current >= FillCrypto.maxLockoutFails {
      wipeForLockout(account: account)
      onLockoutWipe?()
      throw FillCryptoError.lockedOut
    }

    let nextCount = current + 1
    try keychain.writeFailCount(nextCount, account: account)

    var deviceSecret: Data
    do {
      deviceSecret = try keychain.deriveDeviceSecret(
        account: account,
        peerPub: peerPub,
        context: FillCrypto.deviceSecretContext
      )
    } catch {
      if nextCount >= FillCrypto.maxLockoutFails {
        wipeForLockout(account: account)
        onLockoutWipe?()
        throw FillCryptoError.lockedOut
      }
      throw FillCryptoError.wrongSecret(remaining: FillCrypto.maxLockoutFails - nextCount)
    }
    defer { FillCrypto.zeroize(&deviceSecret) }

    do {
      let fillKey = try FillCrypto.openSecretWrap(wrap, secret: secret, deviceSecret: deviceSecret)
      try? keychain.writeFailCount(0, account: account)
      return fillKey
    } catch {
      if nextCount >= FillCrypto.maxLockoutFails {
        wipeForLockout(account: account)
        onLockoutWipe?()
        throw FillCryptoError.lockedOut
      }
      throw FillCryptoError.wrongSecret(remaining: FillCrypto.maxLockoutFails - nextCount)
    }
  }

  /// Wipes fill-copy, pending.bin, all wraps, and writes minimal lockout
  /// meta.json while preserving VaultInbox/.
  public func wipeForLockout(account: String) {
    for url in [copyURL, pendingURL, secretWrapURL, appWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteBioFillKey(account: account)
    keychain.deleteDeviceKey(account: account)
    keychain.deleteFailCount(account: account)
    try? writeMeta(FillMeta(v: 1, wipedByLockout: true))
  }

  /// Phrase rotation suspension: drops fill copy, pending.bin, secret.wrap,
  /// bio.wrap, and preserves app.wrap + VaultInbox/.
  public func suspendForPhraseChange(account: String) {
    for url in [copyURL, pendingURL, secretWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteBioFillKey(account: account)
    keychain.deleteFailCount(account: account)
    // Nothing set up for this account (never turned on, or already cleared):
    // leave no meta.json, or Settings would show a pause that never ends.
    let prev = readMeta()
    guard hasAppWrap(), prev?.account.map({ $0 == account }) ?? true else { return }
    var meta = prev ?? FillMeta(v: 1, account: account)
    meta.suspendedByPhraseChange = true
    meta.biometricEnabled = false
    meta.itemCount = 0
    try? writeMeta(meta)
  }

  /// Full clear. `keepOutbox == true` preserves `VaultInbox/`.
  public func clear(keepOutbox: Bool) {
    for url in [copyURL, pendingURL, metaURL, appWrapURL, secretWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteAllFillItems()
    if !keepOutbox {
      if let entries = try? fm.contentsOfDirectory(at: inboxDir, includingPropertiesForKeys: nil) {
        for entry in entries {
          try? fm.removeItem(at: entry)
        }
      }
    }
  }

  public func removePendingCopy() {
    try? fm.removeItem(at: pendingURL)
  }

  public func loadUnlockedLogins(fillKey: Data, account: String) throws -> [FillLoginEntry] {
    guard let copyData = try? Data(contentsOf: copyURL) else {
      return []
    }
    let main = try FillCrypto.openFillCopy(copyData, fillKey: fillKey, account: account, pending: false)
    let floor = keychain.readLastCopyAt(account: account) ?? 0
    if main.updatedAt < floor {
      throw FillCryptoError.decryptFailed
    }
    var merged = main.items
    let pendingFloor = max(main.updatedAt, floor)
    if let pendingData = try? Data(contentsOf: pendingURL),
       let pending = try? FillCrypto.openFillCopy(pendingData, fillKey: fillKey, account: account, pending: true),
       pending.updatedAt >= pendingFloor {
      let existingIds = Set(merged.map(\.item))
      for item in pending.items {
        if existingIds.contains(item.item) {
          merged = merged.map { $0.item == item.item ? item : $0 }
        } else {
          merged.append(item)
        }
      }
    }
    return merged
  }

  public func writeOutboxItem(id: String, kind: String, wirePayload: String) throws {
    let lowerId = id.lowercased()
    guard UUID(uuidString: lowerId) != nil else { throw FillCryptoError.invalidEnvelope }
    let file = OutboxFile(v: 1, id: lowerId, kind: kind, payload: wirePayload)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(file)
    let dest = inboxDir.appendingPathComponent("\(lowerId).json")
    try writeAtomic(data, to: dest)
  }

  public func removeOutboxItem(id: String) throws {
    let lowerId = id.lowercased()
    guard UUID(uuidString: lowerId) != nil else { throw FillCryptoError.invalidEnvelope }
    let dest = inboxDir.appendingPathComponent("\(lowerId).json")
    if fm.fileExists(atPath: dest.path) {
      try fm.removeItem(at: dest)
    }
  }

  public struct SaveSessionRecord: Codable, Equatable, Sendable {
    public let rowId: String
    public let ts: TimeInterval
    public var completedInteractively: Bool

    public init(rowId: String, ts: TimeInterval, completedInteractively: Bool) {
      self.rowId = rowId
      self.ts = ts
      self.completedInteractively = completedInteractively
    }
  }

  private static let saveSessionLock = NSLock()
  private static let saveSessionTtl: TimeInterval = 600

  public var saveSessionsURL: URL { fillDir.appendingPathComponent("save-sessions.json") }

  private func loadPrunedSessionsLocked(now: TimeInterval) -> [String: SaveSessionRecord] {
    guard let data = try? Data(contentsOf: saveSessionsURL),
          let decoded = try? JSONDecoder().decode([String: SaveSessionRecord].self, from: data)
    else {
      return [:]
    }
    var kept: [String: SaveSessionRecord] = [:]
    for (k, v) in decoded where now - v.ts < Self.saveSessionTtl && v.ts <= now + 60 {
      kept[k] = v
    }
    return kept
  }

  public func readSaveSession(
    sessionID: String,
    now: TimeInterval = Date().timeIntervalSince1970
  ) -> SaveSessionRecord? {
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    let pruned = loadPrunedSessionsLocked(now: now)
    if let data = try? JSONEncoder().encode(pruned) {
      try? writeAtomic(data, to: saveSessionsURL)
    }
    return pruned[sessionID]
  }

  public func recordSaveSession(
    sessionID: String,
    rowId: String,
    completedInteractively: Bool,
    now: TimeInterval = Date().timeIntervalSince1970
  ) throws {
    guard !sessionID.isEmpty, UUID(uuidString: rowId.lowercased()) != nil else {
      throw FillCryptoError.invalidEnvelope
    }
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    var pruned = loadPrunedSessionsLocked(now: now)
    pruned[sessionID] = SaveSessionRecord(
      rowId: rowId.lowercased(),
      ts: now,
      completedInteractively: completedInteractively
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(pruned)
    try writeAtomic(data, to: saveSessionsURL)
  }

  public func removeSaveSession(
    sessionID: String,
    now: TimeInterval = Date().timeIntervalSince1970
  ) throws {
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    var pruned = loadPrunedSessionsLocked(now: now)
    pruned.removeValue(forKey: sessionID)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(pruned)
    try writeAtomic(data, to: saveSessionsURL)
  }

  /// Appends or replaces an optimistic entry in `pending.bin` (sealed under `F`
  /// with pending AAD) so newly saved logins or passkeys work offline immediately
  /// before the main app adopts `VaultInbox/`.
  public func upsertPendingLogin(_ entry: FillLoginEntry, fillKey: Data, account: String) throws {
    let floor = keychain.readLastCopyAt(account: account) ?? 0
    var existing: [FillLoginEntry] = []
    // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
    // older pending.bin above the floor would bring back logins a newer copy
    // changed, removed or made PIN-protected.
    if let data = try? Data(contentsOf: pendingURL),
       let opened = try? FillCrypto.openFillCopy(data, fillKey: fillKey, account: account, pending: true),
       opened.updatedAt >= floor {
      existing = opened.items.filter { $0.item != entry.item }
    }
    existing.append(entry)
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
    let payload = FillCopyPayload(
      v: 1,
      account: account,
      updatedAt: max(nowMs, floor),
      items: existing
    )
    let sealed = try FillCrypto.sealFillCopy(payload, fillKey: fillKey, pending: true)
    try writeAtomic(sealed, to: pendingURL)
  }
}
