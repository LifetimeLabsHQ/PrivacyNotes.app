package app.privacynotes.phoneautofill

import com.google.crypto.tink.aead.internal.InsecureNonceXChaCha20Poly1305
import com.google.crypto.tink.subtle.Hkdf
import com.google.crypto.tink.subtle.X25519
import com.google.crypto.tink.subtle.XChaCha20Poly1305
import java.nio.charset.StandardCharsets

private val INBOX_SEAL_INFO = "privacynotes-clip-seal-v1".toByteArray(StandardCharsets.UTF_8)

/**
 * Exact wire match to packages/shared/src/extension.ts sealInbox using Tink
 * raw subtle primitives ONLY (zero 5-byte Tink keyset header).
 */
fun FillCrypto.sealInbox(
    plaintext: ByteArray,
    inboxPublic: ByteArray,
    account: String,
    rowId: String,
    kind: String,
    fixedEphemeralSecret: ByteArray? = null,
    fixedNonce: ByteArray? = null,
): String {
    require(inboxPublic.size == 32 && isValidAccount(account)) { "bad inbox args" }
    val version: Byte = if (kind == "loginedit") 2 else 1
    val esk = fixedEphemeralSecret ?: X25519.generatePrivateKey()
    val epk = X25519.publicFromPrivate(esk)
    val shared = X25519.computeSharedSecret(esk, inboxPublic)
    require(shared.any { it != 0.toByte() }) { "low-order peer key" }

    val salt = ByteArray(64)
    System.arraycopy(epk, 0, salt, 0, 32)
    System.arraycopy(inboxPublic, 0, salt, 32, 32)
    val key = try {
        Hkdf.computeHkdf("HMACSHA256", shared, salt, INBOX_SEAL_INFO, 32)
    } finally {
        zeroize(shared)
        if (fixedEphemeralSecret == null) zeroize(esk)
    }

    val aad = inboxAad(version, account, kind, rowId, epk)
    return try {
        val nonce: ByteArray
        val ct: ByteArray
        if (fixedNonce != null) {
            require(fixedNonce.size == 24) { "nonce must be 24 bytes" }
            nonce = fixedNonce
            ct = InsecureNonceXChaCha20Poly1305(key).encrypt(nonce, plaintext, aad)
        } else {
            // Tink's subtle.XChaCha20Poly1305 outputs raw nonce(24) || ct || tag(16) with no keyset header.
            val combined = XChaCha20Poly1305(key).encrypt(plaintext, aad)
            nonce = combined.copyOfRange(0, 24)
            ct = combined.copyOfRange(24, combined.size)
        }
        val out = ByteArray(1 + 32 + 24 + ct.size)
        out[0] = version
        System.arraycopy(epk, 0, out, 1, 32)
        System.arraycopy(nonce, 0, out, 33, 24)
        System.arraycopy(ct, 0, out, 57, ct.size)
        PnBase64.encode(out)
    } finally {
        zeroize(key)
    }
}

fun FillCrypto.openInbox(
    wireB64: String,
    inboxSecret: ByteArray,
    account: String,
    rowId: String,
    kind: String,
): ByteArray {
    require(inboxSecret.size == 32 && isValidAccount(account)) { "bad openInbox args" }
    val raw = PnBase64.decode(wireB64)
    require(raw.size >= 1 + 32 + 24 + 16) { "inbox row too short" }
    val version = raw[0]
    require(version == 1.toByte() || (kind == "loginedit" && version == 2.toByte())) {
        "unknown inbox version"
    }
    val epk = raw.copyOfRange(1, 33)
    val nonceAndCt = raw.copyOfRange(33, raw.size)
    val inboxPublic = X25519.publicFromPrivate(inboxSecret)
    val shared = X25519.computeSharedSecret(inboxSecret, epk)
    require(shared.any { it != 0.toByte() }) { "low-order peer key" }

    val salt = ByteArray(64)
    System.arraycopy(epk, 0, salt, 0, 32)
    System.arraycopy(inboxPublic, 0, salt, 32, 32)
    val key = try {
        Hkdf.computeHkdf("HMACSHA256", shared, salt, INBOX_SEAL_INFO, 32)
    } finally {
        zeroize(shared)
    }
    val aad = inboxAad(version, account, kind, rowId, epk)
    return try {
        XChaCha20Poly1305(key).decrypt(nonceAndCt, aad)
    } finally {
        zeroize(key)
    }
}

private fun FillCrypto.inboxAad(version: Byte, account: String, kind: String, rowId: String, epk: ByteArray): ByteArray {
    val head = "privacynotes-inbox:v${version.toInt()}:$account:$kind:$rowId:".toByteArray(StandardCharsets.UTF_8)
    val out = ByteArray(head.size + epk.size)
    System.arraycopy(head, 0, out, 0, head.size)
    System.arraycopy(epk, 0, out, head.size, epk.size)
    return out
}
