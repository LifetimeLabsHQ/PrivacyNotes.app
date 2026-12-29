import CryptoKit
import Foundation

extension FillCrypto {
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
    pending: Bool = false
  ) throws -> Data {
    try sealFillCopy(payload, fillKey: fillKey, pending: pending, fixedNonce: nil)
  }

  static func sealFillCopy(
    _ payload: FillCopyPayload,
    fillKey: Data,
    pending: Bool = false,
    fixedNonce: Data?
  ) throws -> Data {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard payload.v == 1 else { throw FillCryptoError.invalidEnvelope }
    guard isValidAccount(payload.account) else { throw FillCryptoError.invalidAccount }
    guard payload.items.count <= maxItems else { throw FillCryptoError.tooManyItems }

    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    var json = try encoder.encode(payload)
    defer { zeroize(&json) }
    var padded = try padJsonBytes(json)
    defer { zeroize(&padded) }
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
    pending: Bool = false
  ) throws -> Data {
    try sealFillCopyRaw(paddedPlaintext: paddedPlaintext, account: account, fillKey: fillKey, pending: pending, fixedNonce: nil)
  }

  static func sealFillCopyRaw(
    paddedPlaintext: Data,
    account: String,
    fillKey: Data,
    pending: Bool = false,
    fixedNonce: Data?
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
    guard bin.prefix(4) == magic, bin[bin.startIndex + 4] == version else { throw FillCryptoError.invalidEnvelope }
    let plainSize = bin.count - 5 - 12 - 16
    guard plainSize <= maxPlaintextBytes else { throw FillCryptoError.payloadTooLarge }

    let nonceBytes = bin.dropFirst(5).prefix(12)
    let ciphertext = bin.dropFirst(17).dropLast(16)
    let tag = bin.suffix(16)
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
    let spaces = payload.spaces ?? []
    let ids = Set(spaces.map(\.id))
    guard ids.count == spaces.count, spaces.allSatisfy(\.valid),
          Set(payload.items.map(\.item)).count == payload.items.count else { throw FillCryptoError.invalidEnvelope }
    for entry in payload.items {
      if entry.involvesSharedSpace {
        guard entry.spaceId != nil, entry.passkeys?.isEmpty != false, pending || entry.canEditLogin
        else { throw FillCryptoError.invalidEnvelope }
      }
      guard pending || entry.effectiveSpaceId == "personal" || ids.contains(entry.effectiveSpaceId)
      else { throw FillCryptoError.invalidEnvelope }
    }
    return payload
  }
}
