package app.privacynotes.phoneautofill

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/**
 * Hardware Keystore boundary so JVM unit tests inject InMemoryFillKeystore
 * while Android runs against AndroidKeyStore TEE keys.
 */
interface FillKeystoreProtocol {
    fun ensureDeviceHmacKey()
    fun deriveDeviceSecret(wrapSalt: ByteArray, context: ByteArray): ByteArray
    fun deleteDeviceHmacKey()

    fun createBioWrap(fillKey: ByteArray): BioWrapEnvelope
    fun initBioDecryptCipher(alias: String): Cipher?
    fun deleteBioKey(alias: String)
    fun deleteAllBioKeys()

    fun sealFailCount(count: Int, account: String): ByteArray
    fun openFailCount(sealed: ByteArray, account: String): Int?
    fun deleteCounterKey()
}

class AndroidFillKeystore : FillKeystoreProtocol {
    companion object {
        const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        const val HMAC_ALIAS = "pn_fill_hmac_v1"
        const val COUNTER_ALIAS = "pn_fill_counter_v1"
        const val BIO_ALIAS_PREFIX = "pn_fill_bio_"
        private const val RSA_OAEP = "RSA/ECB/OAEPPadding"
        private val OAEP_SPEC = OAEPParameterSpec(
            "SHA-256",
            "MGF1",
            MGF1ParameterSpec.SHA1,
            PSource.PSpecified.DEFAULT,
        )
    }

    private fun ks(): KeyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }

    override fun ensureDeviceHmacKey() {
        val store = ks()
        if (store.containsAlias(HMAC_ALIAS)) return
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(HMAC_ALIAS, KeyProperties.PURPOSE_SIGN)
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build()
        gen.init(spec)
        gen.generateKey()
    }

    override fun deriveDeviceSecret(wrapSalt: ByteArray, context: ByteArray): ByteArray {
        val store = ks()
        val key = store.getKey(HMAC_ALIAS, null) as? SecretKey
            ?: throw IllegalStateException("device hmac key missing")
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(key)
        mac.update(wrapSalt)
        mac.update(context)
        return mac.doFinal()
    }

    override fun deleteDeviceHmacKey() {
        runCatching { ks().deleteEntry(HMAC_ALIAS) }
    }

    override fun createBioWrap(fillKey: ByteArray): BioWrapEnvelope {
        require(fillKey.size == 32) { "fill key must be 32 bytes" }
        val alias = BIO_ALIAS_PREFIX + UUID.randomUUID().toString().replace("-", "").take(16)
        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE_PROVIDER)
        val builder = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        } else {
            @Suppress("DEPRECATION")
            builder.setUserAuthenticationValidityDurationSeconds(-1)
        }

        kpg.initialize(builder.build())
        kpg.generateKeyPair()

        // Copy public key through standard KeyFactory to avoid Keystore OEM encrypt quirks.
        val cert = ks().getCertificate(alias) ?: throw IllegalStateException("missing bio cert")
        val pubKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(cert.publicKey.encoded))
        val cipher = Cipher.getInstance(RSA_OAEP)
        cipher.init(Cipher.ENCRYPT_MODE, pubKey, OAEP_SPEC)
        val sealed = cipher.doFinal(fillKey)
        return BioWrapEnvelope(v = 1, alias = alias, sealed = PnBase64.encode(sealed))
    }

    override fun initBioDecryptCipher(alias: String): Cipher? {
        if (!alias.startsWith(BIO_ALIAS_PREFIX)) return null
        return try {
            val key = ks().getKey(alias, null) as? PrivateKey ?: return null
            Cipher.getInstance(RSA_OAEP).apply {
                init(Cipher.DECRYPT_MODE, key, OAEP_SPEC)
            }
        } catch (e: KeyPermanentlyInvalidatedException) {
            deleteBioKey(alias)
            null
        } catch (e: java.security.UnrecoverableKeyException) {
            deleteBioKey(alias)
            null
        } catch (_: Exception) {
            null
        }
    }

    override fun deleteBioKey(alias: String) {
        if (!alias.startsWith(BIO_ALIAS_PREFIX)) return
        runCatching { ks().deleteEntry(alias) }
    }

    override fun deleteAllBioKeys() {
        runCatching {
            val store = ks()
            val aliases = store.aliases()
            val toDelete = mutableListOf<String>()
            while (aliases.hasMoreElements()) {
                val a = aliases.nextElement()
                if (a.startsWith(BIO_ALIAS_PREFIX)) toDelete.add(a)
            }
            for (a in toDelete) runCatching { store.deleteEntry(a) }
        }
    }

    private fun ensureCounterKey(): SecretKey {
        val store = ks()
        (store.getKey(COUNTER_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            COUNTER_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        gen.init(spec)
        return gen.generateKey()
    }

    override fun sealFailCount(count: Int, account: String): ByteArray {
        val key = ensureCounterKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val aad = "privacynotes-phone-fill-fails:v1:$account".toByteArray(StandardCharsets.UTF_8)
        cipher.updateAAD(aad)
        val plain = ByteBuffer.allocate(4).putInt(count.coerceAtLeast(0)).array()
        val ct = cipher.doFinal(plain)
        val iv = cipher.iv
        val out = ByteArray(1 + iv.size + ct.size)
        out[0] = iv.size.toByte()
        System.arraycopy(iv, 0, out, 1, iv.size)
        System.arraycopy(ct, 0, out, 1 + iv.size, ct.size)
        return out
    }

    override fun openFailCount(sealed: ByteArray, account: String): Int? {
        return runCatching {
            if (sealed.size < 1 + 12 + 4 + 16) return null
            val ivLen = sealed[0].toInt() and 0xFF
            if (ivLen != 12 || sealed.size < 1 + ivLen + 4 + 16) return null
            val iv = sealed.copyOfRange(1, 1 + ivLen)
            val ct = sealed.copyOfRange(1 + ivLen, sealed.size)
            val key = ks().getKey(COUNTER_ALIAS, null) as? SecretKey ?: return null
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            val aad = "privacynotes-phone-fill-fails:v1:$account".toByteArray(StandardCharsets.UTF_8)
            cipher.updateAAD(aad)
            val plain = cipher.doFinal(ct)
            if (plain.size != 4) return null
            ByteBuffer.wrap(plain).int
        }.getOrNull()
    }

    override fun deleteCounterKey() {
        runCatching { ks().deleteEntry(COUNTER_ALIAS) }
    }
}

/**
 * In-memory Keystore mock for JVM unit tests.
 */
class InMemoryFillKeystore : FillKeystoreProtocol {
    private var hmacSecret: ByteArray? = null
    private var counterKey: ByteArray? = null
    private val bioSecrets = mutableMapOf<String, ByteArray>()

    override fun ensureDeviceHmacKey() {
        if (hmacSecret == null) hmacSecret = FillCrypto.randomBytes(32)
    }

    override fun deriveDeviceSecret(wrapSalt: ByteArray, context: ByteArray): ByteArray {
        val key = hmacSecret ?: throw IllegalStateException("hmac key missing")
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        mac.update(wrapSalt)
        mac.update(context)
        return mac.doFinal()
    }

    override fun deleteDeviceHmacKey() {
        FillCrypto.zeroize(hmacSecret)
        hmacSecret = null
    }

    override fun createBioWrap(fillKey: ByteArray): BioWrapEnvelope {
        val alias = "pn_fill_bio_" + UUID.randomUUID().toString().replace("-", "").take(16)
        bioSecrets[alias] = fillKey.copyOf()
        return BioWrapEnvelope(v = 1, alias = alias, sealed = PnBase64.encode(fillKey))
    }

    override fun initBioDecryptCipher(alias: String): Cipher? = null

    override fun deleteBioKey(alias: String) {
        bioSecrets.remove(alias)?.let { FillCrypto.zeroize(it) }
    }

    override fun deleteAllBioKeys() {
        bioSecrets.values.forEach { FillCrypto.zeroize(it) }
        bioSecrets.clear()
    }

    override fun sealFailCount(count: Int, account: String): ByteArray {
        if (counterKey == null) counterKey = FillCrypto.randomBytes(32)
        val nonce = FillCrypto.randomBytes(12)
        val aad = "privacynotes-phone-fill-fails:v1:$account".toByteArray(StandardCharsets.UTF_8)
        val plain = ByteBuffer.allocate(4).putInt(count.coerceAtLeast(0)).array()
        val ct = FillCrypto.aesGcmEncrypt(counterKey!!, nonce, plain, aad)
        val out = ByteArray(1 + 12 + ct.size)
        out[0] = 12
        System.arraycopy(nonce, 0, out, 1, 12)
        System.arraycopy(ct, 0, out, 13, ct.size)
        return out
    }

    override fun openFailCount(sealed: ByteArray, account: String): Int? {
        return runCatching {
            val key = counterKey ?: return null
            if (sealed.size < 1 + 12 + 4 + 16 || sealed[0].toInt() != 12) return null
            val nonce = sealed.copyOfRange(1, 13)
            val ct = sealed.copyOfRange(13, sealed.size)
            val aad = "privacynotes-phone-fill-fails:v1:$account".toByteArray(StandardCharsets.UTF_8)
            val plain = FillCrypto.aesGcmDecrypt(key, nonce, ct, aad)
            if (plain.size != 4) return null
            ByteBuffer.wrap(plain).int
        }.getOrNull()
    }

    override fun deleteCounterKey() {
        FillCrypto.zeroize(counterKey)
        counterKey = null
    }
}
