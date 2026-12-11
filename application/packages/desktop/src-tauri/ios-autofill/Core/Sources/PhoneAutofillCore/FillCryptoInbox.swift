import CryptoKit
import Foundation

extension FillCrypto {
  private static let inboxSealInfo = Data("privacynotes-clip-seal-v1".utf8)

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
}
