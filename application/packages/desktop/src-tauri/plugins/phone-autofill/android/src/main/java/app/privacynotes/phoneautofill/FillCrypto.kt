package app.privacynotes.phoneautofill

import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.Arrays
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Pure crypto wire primitives for Phone Autofill & Passkeys, matching
 * packages/shared/src/phoneFill.ts and tools/fixtures/phone-fill-kat.json.
 */
object FillCrypto {
    val MAGIC = byteArrayOf(0x50, 0x4E, 0x46, 0x43) // "PNFC"
    const val VERSION: Byte = 0x01
    const val PAD_BLOCK = 4096
    const val MAX_PLAINTEXT_BYTES = 8 * 1024 * 1024
    const val MAX_ITEMS = 5000
    const val MAX_LOCKOUT_FAILS = 10
    const val PBKDF2_ITERATIONS = 600_000

    val DEVICE_APP_CONTEXT = "privacynotes-phone-fill-device-app-v1".toByteArray(StandardCharsets.UTF_8)
    val DEVICE_SECRET_CONTEXT = "privacynotes-phone-fill-device-secret-v1".toByteArray(StandardCharsets.UTF_8)

    private val ACCOUNT_REGEX = Regex("^[0-9a-f]{64}$")
    private val UUID_REGEX = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val rng = SecureRandom()

    fun isValidAccount(account: String): Boolean = ACCOUNT_REGEX.matches(account)
    fun isValidUuid(id: String): Boolean = UUID_REGEX.matches(id.lowercase())

    fun randomBytes(count: Int): ByteArray = ByteArray(count).also { rng.nextBytes(it) }

    fun zeroize(buf: ByteArray?) {
        if (buf != null) Arrays.fill(buf, 0.toByte())
    }

    fun aesGcmEncrypt(key: ByteArray, nonce: ByteArray, plaintext: ByteArray, aad: ByteArray): ByteArray {
        require(key.size == 32 && nonce.size == 12) { "invalid AES-GCM parameters" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(plaintext)
    }

    fun aesGcmDecrypt(key: ByteArray, nonce: ByteArray, ctAndTag: ByteArray, aad: ByteArray): ByteArray {
        require(key.size == 32 && nonce.size == 12) { "invalid AES-GCM parameters" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(ctAndTag)
    }
}
