package app.privacynotes.phoneautofill

import org.json.JSONObject
import java.nio.charset.StandardCharsets

fun FillCrypto.fillCopyAad(account: String, pending: Boolean = false): ByteArray {
    require(isValidAccount(account)) { "invalid account" }
    val prefix = if (pending) "privacynotes-phone-fill-pending:v1:" else "privacynotes-phone-fill:v1:"
    return (prefix + account).toByteArray(StandardCharsets.UTF_8)
}

fun FillCrypto.padJsonBytes(raw: ByteArray, maxBytes: Int = MAX_PLAINTEXT_BYTES): ByteArray {
    val size = ((raw.size + 1 + PAD_BLOCK - 1) / PAD_BLOCK) * PAD_BLOCK
    require(size <= maxBytes) { "payload too large" }
    val out = ByteArray(size) { 0x20.toByte() }
    System.arraycopy(raw, 0, out, 0, raw.size)
    return out
}

fun FillCrypto.sealFillCopy(
    payload: FillCopyPayload,
    fillKey: ByteArray,
    pending: Boolean = false,
    fixedNonce: ByteArray? = null,
): ByteArray {
    require(fillKey.size == 32) { "fill key must be 32 bytes" }
    require(payload.v == 1) { "invalid payload version" }
    require(isValidAccount(payload.account)) { "invalid account" }
    require(payload.items.size <= MAX_ITEMS) { "too many items" }
    val json = payload.toJson().toString().toByteArray(StandardCharsets.UTF_8)
    var padded: ByteArray? = null
    return try {
        padded = padJsonBytes(json)
        sealFillCopyRaw(padded, payload.account, fillKey, pending, fixedNonce)
    } finally {
        zeroize(padded)
        zeroize(json)
    }
}

fun FillCrypto.sealFillCopyRaw(
    paddedPlaintext: ByteArray,
    account: String,
    fillKey: ByteArray,
    pending: Boolean = false,
    fixedNonce: ByteArray? = null,
): ByteArray {
    require(fillKey.size == 32) { "fill key must be 32 bytes" }
    require(paddedPlaintext.size <= MAX_PLAINTEXT_BYTES) { "payload too large" }
    val nonce = fixedNonce ?: randomBytes(12)
    require(nonce.size == 12) { "nonce must be 12 bytes" }
    val aad = fillCopyAad(account, pending)
    val ct = aesGcmEncrypt(fillKey, nonce, paddedPlaintext, aad)
    val out = ByteArray(5 + 12 + ct.size)
    System.arraycopy(MAGIC, 0, out, 0, 4)
    out[4] = VERSION
    System.arraycopy(nonce, 0, out, 5, 12)
    System.arraycopy(ct, 0, out, 17, ct.size)
    return out
}

fun FillCrypto.openFillCopy(
    bin: ByteArray,
    fillKey: ByteArray,
    account: String,
    pending: Boolean = false,
): FillCopyPayload {
    require(fillKey.size == 32) { "fill key must be 32 bytes" }
    require(bin.size >= 5 + 12 + 16) { "envelope too short" }
    require(bin[0] == MAGIC[0] && bin[1] == MAGIC[1] && bin[2] == MAGIC[2] && bin[3] == MAGIC[3]) {
        "bad magic"
    }
    require(bin[4] == VERSION) { "unsupported version" }
    val plainLen = bin.size - 5 - 12 - 16
    require(plainLen <= MAX_PLAINTEXT_BYTES) { "payload too large" }

    val nonce = bin.copyOfRange(5, 17)
    val ct = bin.copyOfRange(17, bin.size)
    val aad = fillCopyAad(account, pending)
    val plain = aesGcmDecrypt(fillKey, nonce, ct, aad)
    try {
        val json = JSONObject(String(plain, StandardCharsets.UTF_8))
        val payload = FillCopyPayload.fromJson(json, pending)
        require(payload.v == 1 && payload.account == account) { "account mismatch" }
        require(payload.items.size <= MAX_ITEMS) { "too many items" }
        return payload
    } finally {
        zeroize(plain)
    }
}
