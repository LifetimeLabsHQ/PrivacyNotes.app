import CommonCrypto
import CryptoKit
import Foundation

extension FillCrypto {
  private static let appSubkeyInfo = Data("privacynotes-phone-fill-app-key-v1".utf8)
  private static let appWrapInfo = Data("privacynotes-phone-fill-app-v1".utf8)
  private static let secretWrapInfo = Data("privacynotes-phone-fill-secret-v1".utf8)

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

  static func appWrapParts(
    _ envelope: AppWrapEnvelope, expectedAccount: String
  ) throws -> (Data, Data, Data) {
    guard envelope.v == 1, envelope.account == expectedAccount, envelope.keyEpoch >= 1, isValidAccount(envelope.account) else {
      throw FillCryptoError.invalidEnvelope
    }
    guard
      let hkdfSalt = Data(base64Encoded: envelope.hkdfSalt),
      let nonceBytes = Data(base64Encoded: envelope.nonce),
      let ctAndTag = Data(base64Encoded: envelope.ct),
      nonceBytes.count == 12,
      hkdfSalt.count == 32,
      ctAndTag.count == 48
    else {
      throw FillCryptoError.invalidEnvelope
    }
    return (hkdfSalt, nonceBytes, ctAndTag)
  }

  public static func openAppWrap(
    _ envelope: AppWrapEnvelope,
    expectedAccount: String,
    fillAppSubkey: Data,
    deviceAppSecret: Data
  ) throws -> Data {
    let (hkdfSalt, nonceBytes, ctAndTag) = try appWrapParts(envelope, expectedAccount: expectedAccount)
    var wrapKey = try deriveFillAppWrapKey(
      fillAppSubkey: fillAppSubkey,
      deviceAppSecret: deviceAppSecret,
      hkdfSalt: hkdfSalt
    )
    defer { zeroize(&wrapKey) }
    let aad = Data("privacynotes-phone-fill-app:v1:\(envelope.account):\(envelope.keyEpoch)".utf8)
    return try openWrappedFillKey(ctAndTag, nonceBytes: nonceBytes, wrapKey: wrapKey, aad: aad)
  }

  private static func openWrappedFillKey(_ ctAndTag: Data, nonceBytes: Data, wrapKey: Data, aad: Data) throws -> Data {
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

  /// Normalization must match packages/web/src/secretKind.ts.
  public static func deriveFillSecretWrapKey(
    secret: String,
    pbkdf2Salt: Data,
    hkdfSalt: Data,
    deviceSecret: Data,
    iterations: Int = pbkdf2Iterations
  ) throws -> Data {
    guard deviceSecret.count == 32, hkdfSalt.count == 32, (16...64).contains(pbkdf2Salt.count), iterations >= 100_000 else {
      throw FillCryptoError.invalidKeyLength
    }
    // Unicode NFC, never trimmed and never NFKC.
    let normalized = secret.precomposedStringWithCanonicalMapping
    var pwBytes = Data(normalized.utf8)
    defer { zeroize(&pwBytes) }

    guard iterations > 0, iterations <= 2_000_000, let iterCount = UInt32(exactly: iterations) else {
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
    expectedAccount: String,
    secret: String,
    deviceSecret: Data
  ) throws -> Data {
    guard envelope.v == 1, envelope.account == expectedAccount, isValidAccount(envelope.account), envelope.iterations >= 100_000 else {
      throw FillCryptoError.invalidEnvelope
    }
    guard
      let pbkdf2Salt = Data(base64Encoded: envelope.pbkdf2Salt),
      let hkdfSalt = Data(base64Encoded: envelope.hkdfSalt),
      let nonceBytes = Data(base64Encoded: envelope.nonce),
      let ctAndTag = Data(base64Encoded: envelope.ct),
      nonceBytes.count == 12,
      hkdfSalt.count == 32,
      ctAndTag.count == 48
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
    return try openWrappedFillKey(ctAndTag, nonceBytes: nonceBytes, wrapKey: wrapKey, aad: aad)
  }
}
