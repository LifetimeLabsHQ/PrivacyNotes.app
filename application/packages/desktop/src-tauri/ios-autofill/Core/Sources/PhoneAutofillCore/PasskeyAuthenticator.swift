import CryptoKit
import Foundation

public enum PasskeyError: Error, Equatable {
  case invalidRpId
  case invalidUserHandle
  case invalidKey
  case invalidClientDataHash
  case invalidPrfSecret
  case signingFailed
}

public struct PasskeyPrfValues: Equatable, Sendable {
  public let first: Data
  public let second: Data?

  public init(first: Data, second: Data? = nil) {
    self.first = first
    self.second = second
  }
}

public struct PasskeyRegistrationResult: Equatable, Sendable {
  public let passkey: FillSitePasskey
  public let credentialId: Data
  public let authData: Data
  public let attestationObject: Data
  public let publicKeySpki: Data
  public let prfResults: PasskeyPrfValues?
}

public struct PasskeyAssertionResult: Equatable, Sendable {
  public let credentialId: Data
  public let userHandle: Data
  public let authData: Data
  public let signatureDer: Data
  public let prfResults: PasskeyPrfValues?
}

/// WebAuthn ES256 + PRF authenticator matching `packages/shared/src/passkeyAuthenticator.ts`
/// and pinned to `tests/fixtures/phone-fill-kat.json`.
///
/// Always signs `authData || clientDataHash` directly (never double-hashing `clientDataHash`).
/// Spec: docs/internal/plans/mobile-password-manager.md (section 4.2, trap 4)
public enum PasskeyAuthenticator {
  public static let flagUP: UInt8 = 0x01
  public static let flagUV: UInt8 = 0x04
  public static let flagBE: UInt8 = 0x08
  public static let flagBS: UInt8 = 0x10
  public static let flagAT: UInt8 = 0x40

  private static let pkcs8LongPrefix = Data([
    0x30, 0x81, 0x87, 0x02, 0x01, 0x00, 0x30, 0x13,
    0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02,
    0x01, 0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D,
    0x03, 0x01, 0x07, 0x04, 0x6D, 0x30, 0x6B, 0x02,
    0x01, 0x01, 0x04, 0x20,
  ])

  private static let pkcs8ShortPrefix = Data([
    0x30, 0x41, 0x02, 0x01, 0x00, 0x30, 0x13, 0x06,
    0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01,
    0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03,
    0x01, 0x07, 0x04, 0x27, 0x30, 0x25, 0x02, 0x01,
    0x01, 0x04, 0x20,
  ])

  private static let pkcs8PointInfix = Data([0xA1, 0x44, 0x03, 0x42, 0x00])

  private static let spkiPrefix = Data([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86,
    0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06, 0x08, 0x2A,
    0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03,
    0x42, 0x00,
  ])

  private static let p256Order = Data([
    0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xBC, 0xE6, 0xFA, 0xAD, 0xA7, 0x17, 0x9E, 0x84,
    0xF3, 0xB9, 0xCA, 0xC2, 0xFC, 0x63, 0x25, 0x51,
  ])

  private static let prfPrefix = Data("WebAuthn PRF".utf8) + Data([0x00])

  // MARK: - Key encoding

  public static func isScalarInRange(_ d: Data) -> Bool {
    guard d.count == 32, !d.allSatisfy({ $0 == 0 }) else { return false }
    for i in 0..<32 {
      let a = d[d.startIndex + i]
      let b = p256Order[i]
      if a != b { return a < b }
    }
    return false
  }

  public static func p256Pkcs8Scalar(_ der: Data) -> Data? {
    if der.count == pkcs8LongPrefix.count + 32 + pkcs8PointInfix.count + 65,
      der.starts(with: pkcs8LongPrefix)
    {
      let infixStart = pkcs8LongPrefix.count + 32
      let infixEnd = infixStart + pkcs8PointInfix.count
      guard der.subdata(in: infixStart..<infixEnd) == pkcs8PointInfix,
        der[infixEnd] == 0x04
      else { return nil }
      let d = der.subdata(in: pkcs8LongPrefix.count..<infixStart)
      return isScalarInRange(d) ? d : nil
    }
    if der.count == pkcs8ShortPrefix.count + 32, der.starts(with: pkcs8ShortPrefix) {
      let d = der.subdata(in: pkcs8ShortPrefix.count..<der.count)
      return isScalarInRange(d) ? d : nil
    }
    return nil
  }

  public static func p256Pkcs8(scalar: Data, publicKey: Data) throws -> Data {
    guard isScalarInRange(scalar), publicKey.count == 65, publicKey[publicKey.startIndex] == 0x04 else {
      throw PasskeyError.invalidKey
    }
    var out = Data(capacity: 138)
    out.append(pkcs8LongPrefix)
    out.append(scalar)
    out.append(pkcs8PointInfix)
    out.append(publicKey)
    return out
  }

  public static func p256PublicKey(fromPkcs8 der: Data) throws -> Data {
    guard var scalar = p256Pkcs8Scalar(der) else { throw PasskeyError.invalidKey }
    defer { FillCrypto.zeroize(&scalar) }
    guard let priv = try? P256.Signing.PrivateKey(rawRepresentation: scalar) else {
      throw PasskeyError.invalidKey
    }
    return priv.publicKey.x963Representation
  }

  public static func p256Spki(publicKey: Data) throws -> Data {
    guard publicKey.count == 65, publicKey[publicKey.startIndex] == 0x04 else {
      throw PasskeyError.invalidKey
    }
    var out = Data(capacity: spkiPrefix.count + 65)
    out.append(spkiPrefix)
    out.append(publicKey)
    return out
  }

  // MARK: - Canonical CBOR & WebAuthn structures

  public static func coseKeyEs256(publicKey: Data) throws -> Data {
    guard publicKey.count == 65, publicKey[publicKey.startIndex] == 0x04 else {
      throw PasskeyError.invalidKey
    }
    let x = publicKey.subdata(in: 1..<33)
    let y = publicKey.subdata(in: 33..<65)
    var out = Data(capacity: 77)
    out.append(contentsOf: [0xA5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20])
    out.append(x)
    out.append(contentsOf: [0x22, 0x58, 0x20])
    out.append(y)
    return out
  }

  public static func authenticatorData(
    rpId: String,
    flags: UInt8,
    attested: (credentialId: Data, publicKey: Data)? = nil
  ) throws -> Data {
    guard isValidRpId(rpId) else { throw PasskeyError.invalidRpId }
    let rpHash = Data(SHA256.hash(data: Data(rpId.utf8)))
    var out = Data(capacity: 37 + (attested == nil ? 0 : 18 + (attested?.credentialId.count ?? 0) + 77))
    out.append(rpHash)
    out.append(flags)
    out.append(contentsOf: [0, 0, 0, 0])  // signCount = 0
    if let attested {
      guard !attested.credentialId.isEmpty, attested.credentialId.count <= 1023 else {
        throw PasskeyError.invalidKey
      }
      out.append(Data(count: 16))  // zero AAGUID
      let len = UInt16(attested.credentialId.count)
      out.append(UInt8(len >> 8))
      out.append(UInt8(len & 0xFF))
      out.append(attested.credentialId)
      out.append(try coseKeyEs256(publicKey: attested.publicKey))
    }
    return out
  }

  public static func noneAttestationObject(authData: Data) -> Data {
    // Canonical RFC 8949 map: {"fmt": "none", "attStmt": {}, "authData": <bstr>}
    var out = Data(capacity: 32 + authData.count)
    out.append(contentsOf: [
      0xA3,
      0x63, 0x66, 0x6D, 0x74,  // "fmt"
      0x64, 0x6E, 0x6F, 0x6E, 0x65,  // "none"
      0x67, 0x61, 0x74, 0x74, 0x53, 0x74, 0x6D, 0x74,  // "attStmt"
      0xA0,  // {}
      0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61,  // "authData"
    ])
    appendCborBytesHeader(&out, count: authData.count)
    out.append(authData)
    return out
  }

  private static func appendCborBytesHeader(_ out: inout Data, count: Int) {
    if count < 24 {
      out.append(0x40 | UInt8(count))
    } else if count < 256 {
      out.append(0x58)
      out.append(UInt8(count))
    } else if count < 65536 {
      out.append(0x59)
      out.append(UInt8((count >> 8) & 0xFF))
      out.append(UInt8(count & 0xFF))
    } else {
      out.append(0x5A)
      out.append(UInt8((count >> 24) & 0xFF))
      out.append(UInt8((count >> 16) & 0xFF))
      out.append(UInt8((count >> 8) & 0xFF))
      out.append(UInt8(count & 0xFF))
    }
  }

  // MARK: - PRF (hmac-secret)

  public static func prfFromSecret(prfSecret: Data, input: Data) throws -> Data {
    guard prfSecret.count == 32 else { throw PasskeyError.invalidPrfSecret }
    var preimage = Data(capacity: prfPrefix.count + input.count)
    preimage.append(prfPrefix)
    preimage.append(input)
    let hashedInput = Data(SHA256.hash(data: preimage))
    let mac = HMAC<SHA256>.authenticationCode(for: hashedInput, using: SymmetricKey(data: prfSecret))
    return Data(mac)
  }

  public static func evaluatePrf(prfSecret: Data, eval: PasskeyPrfValues) throws -> PasskeyPrfValues {
    let first = try prfFromSecret(prfSecret: prfSecret, input: eval.first)
    let second = try eval.second.map { try prfFromSecret(prfSecret: prfSecret, input: $0) }
    return PasskeyPrfValues(first: first, second: second)
  }

  // MARK: - Registration & Assertion

  public static func isValidRpId(_ rpId: String) -> Bool {
    guard !rpId.isEmpty, rpId.count <= 253 else { return false }
    let labels = rpId.split(separator: ".", omittingEmptySubsequences: false)
    guard !labels.isEmpty else { return false }
    for label in labels {
      guard !label.isEmpty, label.count <= 63 else { return false }
      guard let first = label.first, let last = label.last, first != "-", last != "-" else { return false }
      for scalar in label.unicodeScalars {
        let v = scalar.value
        let ok = (v >= 0x61 && v <= 0x7A) || (v >= 0x30 && v <= 0x39) || v == 0x2D
        if !ok { return false }
      }
    }
    if let last = labels.last, last.allSatisfy({ $0 >= "0" && $0 <= "9" }) {
      return false
    }
    return true
  }

  /// Truncates `text` to at most `maxUnits` UTF-16 code units without splitting
  /// a Character (grapheme cluster), matching JavaScript `String.length` caps.
  public static func clipUtf16(_ text: String, maxUnits: Int) -> String {
    guard text.utf16.count > maxUnits else { return text }
    var out = ""
    var units = 0
    for ch in text {
      let len = ch.utf16.count
      if units + len > maxUnits { break }
      out.append(ch)
      units += len
    }
    return out
  }

  private static func clipName(_ name: String) -> String {
    clipUtf16(name, maxUnits: 256)
  }

  private static func isoTimestampNow() -> String {
    let fmt = ISO8601DateFormatter()
    fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fmt.string(from: Date())
  }

  public static func createPasskey(
    rpId: String,
    userHandle: Data,
    userName: String,
    displayName: String,
    prfEval: PasskeyPrfValues? = nil
  ) throws -> PasskeyRegistrationResult {
    let normalizedRpId = rpId.lowercased()
    guard isValidRpId(normalizedRpId) else { throw PasskeyError.invalidRpId }
    guard !userHandle.isEmpty, userHandle.count <= 64 else { throw PasskeyError.invalidUserHandle }

    let privateKey = P256.Signing.PrivateKey()
    var scalar = privateKey.rawRepresentation
    defer { FillCrypto.zeroize(&scalar) }
    let pub65 = privateKey.publicKey.x963Representation
    var pkcs8 = try p256Pkcs8(scalar: scalar, publicKey: pub65)
    defer { FillCrypto.zeroize(&pkcs8) }

    let credId = try FillCrypto.randomBytes(16)
    var prfSecret = try FillCrypto.randomBytes(32)
    defer { FillCrypto.zeroize(&prfSecret) }

    let passkey = FillSitePasskey(
      v: 1,
      credentialId: FillCrypto.base64UrlEncode(credId),
      rpId: normalizedRpId,
      userHandle: FillCrypto.base64UrlEncode(userHandle),
      userName: clipName(userName),
      displayName: clipName(displayName.isEmpty ? userName : displayName),
      key: FillCrypto.base64UrlEncode(pkcs8),
      prfSecret: FillCrypto.base64UrlEncode(prfSecret),
      created: isoTimestampNow()
    )

    let flags = flagUP | flagUV | flagBE | flagBS | flagAT
    let authData = try authenticatorData(rpId: normalizedRpId, flags: flags, attested: (credId, pub65))
    let attObj = noneAttestationObject(authData: authData)
    let spki = try p256Spki(publicKey: pub65)
    let prfOut = try prfEval.map { try evaluatePrf(prfSecret: prfSecret, eval: $0) }

    return PasskeyRegistrationResult(
      passkey: passkey,
      credentialId: credId,
      authData: authData,
      attestationObject: attObj,
      publicKeySpki: spki,
      prfResults: prfOut
    )
  }

  /// Signs `authData || clientDataHash` directly (NEVER double-hashing `clientDataHash`).
  public static func assertPasskey(
    passkey: FillSitePasskey,
    clientDataHash: Data,
    prfEval: PasskeyPrfValues? = nil
  ) throws -> PasskeyAssertionResult {
    guard clientDataHash.count == 32 else { throw PasskeyError.invalidClientDataHash }
    guard
      let credId = FillCrypto.base64UrlDecode(passkey.credentialId), !credId.isEmpty,
      let userHandle = FillCrypto.base64UrlDecode(passkey.userHandle), !userHandle.isEmpty,
      var keyDer = FillCrypto.base64UrlDecode(passkey.key)
    else {
      throw PasskeyError.invalidKey
    }
    defer { FillCrypto.zeroize(&keyDer) }

    guard var scalar = p256Pkcs8Scalar(keyDer) else { throw PasskeyError.invalidKey }
    defer { FillCrypto.zeroize(&scalar) }

    let signer: P256.Signing.PrivateKey
    do {
      signer = try P256.Signing.PrivateKey(rawRepresentation: scalar)
    } catch {
      throw PasskeyError.invalidKey
    }

    let flags = flagUP | flagUV | flagBE | flagBS
    let authData = try authenticatorData(rpId: passkey.rpId, flags: flags, attested: nil)

    // WebAuthn ES256: ECDSA-SHA256 over (authData || clientDataHash).
    // CryptoKit's `signature(for: Data)` hashes the input once with SHA-256 and signs it.
    var signedBytes = Data(capacity: authData.count + 32)
    signedBytes.append(authData)
    signedBytes.append(clientDataHash)

    let sigDer: Data
    do {
      sigDer = try signer.signature(for: signedBytes).derRepresentation
    } catch {
      throw PasskeyError.signingFailed
    }

    let prfOut: PasskeyPrfValues?
    if let eval = prfEval {
      guard var prfSecret = FillCrypto.base64UrlDecode(passkey.prfSecret), prfSecret.count == 32 else {
        throw PasskeyError.invalidPrfSecret
      }
      defer { FillCrypto.zeroize(&prfSecret) }
      prfOut = try evaluatePrf(prfSecret: prfSecret, eval: eval)
    } else {
      prfOut = nil
    }

    return PasskeyAssertionResult(
      credentialId: credId,
      userHandle: userHandle,
      authData: authData,
      signatureDer: sigDer,
      prfResults: prfOut
    )
  }

  /// Verifies a DER ECDSA-P256-SHA256 signature over `signedBytes` (`authData || clientDataHash`).
  public static func verifyDerSignature(
    publicKey65: Data,
    signedBytes: Data,
    signatureDer: Data
  ) -> Bool {
    guard
      let pub = try? P256.Signing.PublicKey(x963Representation: publicKey65),
      let sig = try? P256.Signing.ECDSASignature(derRepresentation: signatureDer)
    else { return false }
    return pub.isValidSignature(sig, for: signedBytes)
  }
}
