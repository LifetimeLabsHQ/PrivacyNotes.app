package app.privacynotes.phoneautofill

import com.google.crypto.tink.subtle.Hkdf
import java.nio.charset.StandardCharsets
import java.text.Normalizer
import java.util.Arrays
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

private val APP_SUBKEY_INFO = "privacynotes-phone-fill-app-key-v1".toByteArray(StandardCharsets.UTF_8)
private val APP_WRAP_INFO = "privacynotes-phone-fill-app-v1".toByteArray(StandardCharsets.UTF_8)
private val SECRET_WRAP_INFO = "privacynotes-phone-fill-secret-v1".toByteArray(StandardCharsets.UTF_8)

fun FillCrypto.deriveFillAppSubkey(localDataKey: ByteArray): ByteArray {
    require(localDataKey.size == 32) { "localDataKey must be 32 bytes" }
    return Hkdf.computeHkdf("HMACSHA256", localDataKey, ByteArray(0), APP_SUBKEY_INFO, 32)
}

fun FillCrypto.deriveFillAppWrapKey(
    fillAppSubkey: ByteArray,
    deviceAppSecret: ByteArray,
    hkdfSalt: ByteArray,
): ByteArray {
    require(fillAppSubkey.size == 32 && deviceAppSecret.size == 32 && hkdfSalt.size == 32) { "bad key lengths" }
    val ikm = ByteArray(64)
    System.arraycopy(fillAppSubkey, 0, ikm, 0, 32)
    System.arraycopy(deviceAppSecret, 0, ikm, 32, 32)
    return try {
        Hkdf.computeHkdf("HMACSHA256", ikm, hkdfSalt, APP_WRAP_INFO, 32)
    } finally {
        zeroize(ikm)
    }
}

private fun FillCrypto.checkedFillKey(bytes: ByteArray): ByteArray {
    if (bytes.size == 32) return bytes
    zeroize(bytes)
    throw IllegalArgumentException("bad fill key")
}

fun FillCrypto.openAppWrap(
    envelope: AppWrapEnvelope,
    fillAppSubkey: ByteArray,
    deviceAppSecret: ByteArray,
): ByteArray {
    require(envelope.v == 1 && envelope.keyEpoch >= 1 && isValidAccount(envelope.account)) { "bad app wrap" }
    val hkdfSalt = PnBase64.decode(envelope.hkdfSalt)
    val nonce = PnBase64.decode(envelope.nonce)
    val ct = PnBase64.decode(envelope.ct)
    require(hkdfSalt.size == 32 && nonce.size == 12 && ct.size == 48) { "bad wrap lengths" }
    val wrapKey = deriveFillAppWrapKey(fillAppSubkey, deviceAppSecret, hkdfSalt)
    val aad = "privacynotes-phone-fill-app:v1:${envelope.account}:${envelope.keyEpoch}".toByteArray(StandardCharsets.UTF_8)
    return try {
        val fillKey = aesGcmDecrypt(wrapKey, nonce, ct, aad)
        checkedFillKey(fillKey)
    } finally {
        zeroize(wrapKey)
    }
}

/**
 * Derives the secret.wrap key using strict Unicode NFC normalization with
 * NO trim and NO NFKC, matching packages/web/src/secretKind.ts.
 */
fun FillCrypto.deriveFillSecretWrapKey(
    secret: String,
    pbkdf2Salt: ByteArray,
    hkdfSalt: ByteArray,
    deviceSecret: ByteArray,
    iterations: Int = PBKDF2_ITERATIONS,
): ByteArray {
    require(deviceSecret.size == 32 && hkdfSalt.size == 32 && pbkdf2Salt.size >= 16 && iterations in 100_000..10_000_000) {
        "bad secret wrap params"
    }
    val normalized = Normalizer.normalize(secret, Normalizer.Form.NFC)
    val chars = normalized.toCharArray()
    val spec = PBEKeySpec(chars, pbkdf2Salt, iterations, 256)
    val secretKey = try {
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    } finally {
        spec.clearPassword()
        Arrays.fill(chars, '\u0000')
    }
    val ikm = ByteArray(64)
    System.arraycopy(secretKey, 0, ikm, 0, 32)
    System.arraycopy(deviceSecret, 0, ikm, 32, 32)
    return try {
        Hkdf.computeHkdf("HMACSHA256", ikm, hkdfSalt, SECRET_WRAP_INFO, 32)
    } finally {
        zeroize(secretKey)
        zeroize(ikm)
    }
}

fun FillCrypto.sealSecretWrap(
    fillKey: ByteArray,
    secret: String,
    secretKind: String,
    account: String,
    deviceSecret: ByteArray,
    fixedPbkdf2Salt: ByteArray? = null,
    fixedHkdfSalt: ByteArray? = null,
    fixedNonce: ByteArray? = null,
): SecretWrapEnvelope {
    require(fillKey.size == 32 && deviceSecret.size == 32 && isValidAccount(account)) { "bad args" }
    require(secretKind == "pin" || secretKind == "passcode") { "bad secretKind" }
    val pbkdf2Salt = fixedPbkdf2Salt ?: randomBytes(if (secretKind == "passcode") 24 else 16)
    val hkdfSalt = fixedHkdfSalt ?: randomBytes(32)
    val nonce = fixedNonce ?: randomBytes(12)
    require(nonce.size == 12) { "bad nonce length" }
    val wrapKey = deriveFillSecretWrapKey(secret, pbkdf2Salt, hkdfSalt, deviceSecret, PBKDF2_ITERATIONS)
    val aad = "privacynotes-phone-fill-secret:v1:$account".toByteArray(StandardCharsets.UTF_8)
    val ct = try {
        aesGcmEncrypt(wrapKey, nonce, fillKey, aad)
    } finally {
        zeroize(wrapKey)
    }
    return SecretWrapEnvelope(
        v = 1,
        account = account,
        secretKind = secretKind,
        iterations = PBKDF2_ITERATIONS,
        pbkdf2Salt = PnBase64.encode(pbkdf2Salt),
        hkdfSalt = PnBase64.encode(hkdfSalt),
        nonce = PnBase64.encode(nonce),
        ct = PnBase64.encode(ct),
    )
}

fun FillCrypto.openSecretWrap(
    envelope: SecretWrapEnvelope,
    secret: String,
    deviceSecret: ByteArray,
): ByteArray {
    require(envelope.v == 1 && isValidAccount(envelope.account) && envelope.iterations >= 100_000) {
        "bad secret wrap"
    }
    val pbkdf2Salt = PnBase64.decode(envelope.pbkdf2Salt)
    val hkdfSalt = PnBase64.decode(envelope.hkdfSalt)
    val nonce = PnBase64.decode(envelope.nonce)
    val ct = PnBase64.decode(envelope.ct)
    require(hkdfSalt.size == 32 && nonce.size == 12 && ct.size == 48) { "bad wrap lengths" }
    val wrapKey = deriveFillSecretWrapKey(secret, pbkdf2Salt, hkdfSalt, deviceSecret, envelope.iterations)
    val aad = "privacynotes-phone-fill-secret:v1:${envelope.account}".toByteArray(StandardCharsets.UTF_8)
    return try {
        val fillKey = aesGcmDecrypt(wrapKey, nonce, ct, aad)
        checkedFillKey(fillKey)
    } finally {
        zeroize(wrapKey)
    }
}
