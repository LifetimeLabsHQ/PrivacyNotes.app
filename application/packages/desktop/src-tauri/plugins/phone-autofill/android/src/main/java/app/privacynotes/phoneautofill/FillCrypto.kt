package app.privacynotes.phoneautofill

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import com.google.crypto.tink.aead.internal.InsecureNonceXChaCha20Poly1305
import com.google.crypto.tink.subtle.Hkdf
import com.google.crypto.tink.subtle.X25519
import com.google.crypto.tink.subtle.XChaCha20Poly1305
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.text.Normalizer
import java.util.Arrays
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/**
 * Pure-Kotlin Base64 and Base64Url codec so crypto code runs identically on
 * Android API 24+ and JVM unit tests without android.util.Base64 stubs.
 */
object PnBase64 {
    private const val STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private const val URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    private val stdInv = IntArray(128) { -1 }.apply {
        for (i in STD.indices) this[STD[i].code] = i
    }
    private val urlInv = IntArray(128) { -1 }.apply {
        for (i in URL.indices) this[URL[i].code] = i
    }

    fun encode(data: ByteArray): String = encodeTable(data, STD, pad = true)

    fun encodeUrl(data: ByteArray): String = encodeTable(data, URL, pad = false)

    fun decode(input: String): ByteArray = decodeTable(input, stdInv)

    fun decodeUrl(input: String): ByteArray = decodeTable(input, urlInv)

    private fun encodeTable(data: ByteArray, table: String, pad: Boolean): String {
        val sb = StringBuilder(((data.size + 2) / 3) * 4)
        var i = 0
        while (i < data.size) {
            val b0 = data[i].toInt() and 0xFF
            val has1 = i + 1 < data.size
            val has2 = i + 2 < data.size
            val b1 = if (has1) data[i + 1].toInt() and 0xFF else 0
            val b2 = if (has2) data[i + 2].toInt() and 0xFF else 0
            val triple = (b0 shl 16) or (b1 shl 8) or b2
            sb.append(table[(triple ushr 18) and 0x3F])
            sb.append(table[(triple ushr 12) and 0x3F])
            if (has1) sb.append(table[(triple ushr 6) and 0x3F]) else if (pad) sb.append('=')
            if (has2) sb.append(table[triple and 0x3F]) else if (pad) sb.append('=')
            i += 3
        }
        return sb.toString()
    }

    private fun decodeTable(input: String, inv: IntArray): ByteArray {
        val clean = input.trim().trimEnd('=')
        if (clean.length % 4 == 1) throw IllegalArgumentException("invalid base64 length")
        val out = ByteArray((clean.length * 3) / 4)
        var outPos = 0
        var buf = 0
        var bits = 0
        for (ch in clean) {
            if (ch == '\n' || ch == '\r' || ch == ' ') continue
            val c = ch.code
            val v = if (c in 0..127) inv[c] else -1
            if (v < 0) throw IllegalArgumentException("invalid base64 char")
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out[outPos++] = ((buf ushr bits) and 0xFF).toByte()
            }
        }
        return if (outPos == out.size) out else out.copyOf(outPos)
    }
}

data class FillSitePasskey(
    val v: Int = 1,
    val credentialId: String,
    val rpId: String,
    val userHandle: String,
    val userName: String,
    val displayName: String,
    val key: String,
    val prfSecret: String,
    val created: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("credentialId", credentialId)
        put("rpId", rpId)
        put("userHandle", userHandle)
        put("userName", userName)
        put("displayName", displayName)
        put("key", key)
        put("prfSecret", prfSecret)
        put("created", created)
    }

    companion object {
        fun fromJson(o: JSONObject): FillSitePasskey = FillSitePasskey(
            v = o.optInt("v", 1),
            credentialId = o.getString("credentialId"),
            rpId = o.getString("rpId"),
            userHandle = o.getString("userHandle"),
            userName = o.optString("userName", ""),
            displayName = o.optString("displayName", ""),
            key = o.getString("key"),
            prfSecret = o.getString("prfSecret"),
            created = o.optString("created", ""),
        )
    }
}

data class FillLoginEntry(
    val v: Int = 2,
    val kind: String = "login",
    val item: String,
    val name: String,
    val pinned: Boolean,
    val username: String,
    val password: String,
    val totp: String,
    val urls: List<String>,
    val passkeys: List<FillSitePasskey> = emptyList(),
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("kind", kind)
        put("item", item)
        put("name", name)
        put("pinned", pinned)
        put("username", username)
        put("password", password)
        put("totp", totp)
        put("urls", JSONArray(urls))
        if (passkeys.isNotEmpty()) {
            put("passkeys", JSONArray().apply { passkeys.forEach { put(it.toJson()) } })
        }
    }

    companion object {
        fun fromJson(o: JSONObject): FillLoginEntry {
            val urls = mutableListOf<String>()
            val urlsArr = o.optJSONArray("urls")
            if (urlsArr != null) {
                for (i in 0 until urlsArr.length()) {
                    urls.add(urlsArr.getString(i))
                }
            }
            val passkeys = mutableListOf<FillSitePasskey>()
            val pkArr = o.optJSONArray("passkeys")
            if (pkArr != null) {
                for (i in 0 until pkArr.length()) {
                    passkeys.add(FillSitePasskey.fromJson(pkArr.getJSONObject(i)))
                }
            }
            return FillLoginEntry(
                v = o.optInt("v", 2),
                kind = o.optString("kind", "login"),
                item = o.getString("item"),
                name = o.optString("name", ""),
                pinned = o.optBoolean("pinned", false),
                username = o.optString("username", ""),
                password = o.optString("password", ""),
                totp = o.optString("totp", ""),
                urls = urls,
                passkeys = passkeys,
            )
        }
    }
}

data class FillCopyPayload(
    val v: Int = 1,
    val account: String,
    val updatedAt: Long,
    val items: List<FillLoginEntry>,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("account", account)
        put("updatedAt", updatedAt)
        put("items", JSONArray().apply { items.forEach { put(it.toJson()) } })
    }

    companion object {
        fun fromJson(o: JSONObject): FillCopyPayload {
            val items = mutableListOf<FillLoginEntry>()
            val arr = o.getJSONArray("items")
            for (i in 0 until arr.length()) {
                items.add(FillLoginEntry.fromJson(arr.getJSONObject(i)))
            }
            return FillCopyPayload(
                v = o.getInt("v"),
                account = o.getString("account"),
                updatedAt = o.getLong("updatedAt"),
                items = items,
            )
        }
    }
}

data class FillMeta(
    val v: Int = 1,
    val account: String? = null,
    val updatedAt: Long = 0,
    val itemCount: Int = 0,
    val secretKind: String? = null,
    val biometricEnabled: Boolean = false,
    val quickTypeEnabled: Boolean = true,
    val isPro: Boolean = false,
    val wipedByLockout: Boolean = false,
    val suspendedByPhraseChange: Boolean = false,
    val inboxPublicB64: String? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        if (account != null) put("account", account)
        put("updatedAt", updatedAt)
        put("itemCount", itemCount)
        if (secretKind != null) put("secretKind", secretKind)
        put("biometricEnabled", biometricEnabled)
        put("quickTypeEnabled", quickTypeEnabled)
        put("isPro", isPro)
        put("wipedByLockout", wipedByLockout)
        put("suspendedByPhraseChange", suspendedByPhraseChange)
        if (inboxPublicB64 != null) put("inboxPublicB64", inboxPublicB64)
    }

    companion object {
        fun fromJson(o: JSONObject): FillMeta = FillMeta(
            v = o.optInt("v", 1),
            account = o.optString("account", "").ifEmpty { null },
            updatedAt = o.optLong("updatedAt", 0),
            itemCount = o.optInt("itemCount", 0),
            secretKind = o.optString("secretKind", "").ifEmpty { null },
            biometricEnabled = o.optBoolean("biometricEnabled", false),
            quickTypeEnabled = o.optBoolean("quickTypeEnabled", true),
            isPro = o.optBoolean("isPro", false),
            wipedByLockout = o.optBoolean("wipedByLockout", false),
            suspendedByPhraseChange = o.optBoolean("suspendedByPhraseChange", false),
            inboxPublicB64 = o.optString("inboxPublicB64", "").ifEmpty { null },
        )
    }
}

data class AppWrapEnvelope(
    val v: Int = 1,
    val account: String,
    val keyEpoch: Int,
    val hkdfSalt: String,
    val nonce: String,
    val ct: String,
) {
    companion object {
        fun fromJson(o: JSONObject): AppWrapEnvelope = AppWrapEnvelope(
            v = o.getInt("v"),
            account = o.getString("account"),
            keyEpoch = o.getInt("keyEpoch"),
            hkdfSalt = o.getString("hkdfSalt"),
            nonce = o.getString("nonce"),
            ct = o.getString("ct"),
        )
    }
}

data class SecretWrapEnvelope(
    val v: Int = 1,
    val account: String,
    val secretKind: String,
    val iterations: Int,
    val pbkdf2Salt: String,
    val hkdfSalt: String,
    val nonce: String,
    val ct: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("account", account)
        put("secretKind", secretKind)
        put("iterations", iterations)
        put("pbkdf2Salt", pbkdf2Salt)
        put("hkdfSalt", hkdfSalt)
        put("nonce", nonce)
        put("ct", ct)
    }

    companion object {
        fun fromJson(o: JSONObject): SecretWrapEnvelope = SecretWrapEnvelope(
            v = o.getInt("v"),
            account = o.getString("account"),
            secretKind = o.getString("secretKind"),
            iterations = o.getInt("iterations"),
            pbkdf2Salt = o.getString("pbkdf2Salt"),
            hkdfSalt = o.getString("hkdfSalt"),
            nonce = o.getString("nonce"),
            ct = o.getString("ct"),
        )
    }
}

data class BioWrapEnvelope(
    val v: Int = 1,
    val alias: String,
    val sealed: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("alias", alias)
        put("sealed", sealed)
    }

    companion object {
        fun fromJson(o: JSONObject): BioWrapEnvelope = BioWrapEnvelope(
            v = o.getInt("v"),
            alias = o.getString("alias"),
            sealed = o.getString("sealed"),
        )
    }
}

class WrongSecretException(val remaining: Int) : Exception("wrong secret ($remaining remaining)")
class LockedOutException : Exception("locked out after 10 wrong attempts")

/**
 * Pure crypto wire primitives for Phone Autofill & Passkeys, matching
 * packages/shared/src/phoneFill.ts and tests/fixtures/phone-fill-kat.json.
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

    private val APP_SUBKEY_INFO = "privacynotes-phone-fill-app-key-v1".toByteArray(StandardCharsets.UTF_8)
    private val APP_WRAP_INFO = "privacynotes-phone-fill-app-v1".toByteArray(StandardCharsets.UTF_8)
    private val SECRET_WRAP_INFO = "privacynotes-phone-fill-secret-v1".toByteArray(StandardCharsets.UTF_8)
    private val INBOX_SEAL_INFO = "privacynotes-clip-seal-v1".toByteArray(StandardCharsets.UTF_8)
    private val PHONE_PROOF_INFO = "privacynotes-phone-loginedit-proof-v1".toByteArray(StandardCharsets.UTF_8)

    private val ACCOUNT_REGEX = Regex("^[0-9a-f]{64}$")
    private val UUID_REGEX = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val rng = SecureRandom()

    fun isValidAccount(account: String): Boolean = ACCOUNT_REGEX.matches(account)
    fun isValidUuid(id: String): Boolean = UUID_REGEX.matches(id.lowercase())

    fun randomBytes(count: Int): ByteArray = ByteArray(count).also { rng.nextBytes(it) }

    fun zeroize(buf: ByteArray?) {
        if (buf != null) Arrays.fill(buf, 0.toByte())
    }

    fun fillCopyAad(account: String, pending: Boolean = false): ByteArray {
        require(isValidAccount(account)) { "invalid account" }
        val prefix = if (pending) "privacynotes-phone-fill-pending:v1:" else "privacynotes-phone-fill:v1:"
        return (prefix + account).toByteArray(StandardCharsets.UTF_8)
    }

    fun padJsonBytes(raw: ByteArray, maxBytes: Int = MAX_PLAINTEXT_BYTES): ByteArray {
        val size = ((raw.size + 1 + PAD_BLOCK - 1) / PAD_BLOCK) * PAD_BLOCK
        require(size <= maxBytes) { "payload too large" }
        val out = ByteArray(size) { 0x20.toByte() }
        System.arraycopy(raw, 0, out, 0, raw.size)
        return out
    }

    fun sealFillCopy(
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
        val padded = padJsonBytes(json)
        return sealFillCopyRaw(padded, payload.account, fillKey, pending, fixedNonce)
    }

    fun sealFillCopyRaw(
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

    fun openFillCopy(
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
            val payload = FillCopyPayload.fromJson(json)
            require(payload.v == 1 && payload.account == account) { "account mismatch" }
            require(payload.items.size <= MAX_ITEMS) { "too many items" }
            return payload
        } finally {
            zeroize(plain)
        }
    }

    fun deriveFillAppSubkey(localDataKey: ByteArray): ByteArray {
        require(localDataKey.size == 32) { "localDataKey must be 32 bytes" }
        return Hkdf.computeHkdf("HMACSHA256", localDataKey, ByteArray(0), APP_SUBKEY_INFO, 32)
    }

    fun deriveFillAppWrapKey(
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

    fun openAppWrap(
        envelope: AppWrapEnvelope,
        fillAppSubkey: ByteArray,
        deviceAppSecret: ByteArray,
    ): ByteArray {
        require(envelope.v == 1 && envelope.keyEpoch >= 1 && isValidAccount(envelope.account)) { "bad app wrap" }
        val hkdfSalt = PnBase64.decode(envelope.hkdfSalt)
        val nonce = PnBase64.decode(envelope.nonce)
        val ct = PnBase64.decode(envelope.ct)
        val wrapKey = deriveFillAppWrapKey(fillAppSubkey, deviceAppSecret, hkdfSalt)
        val aad = "privacynotes-phone-fill-app:v1:${envelope.account}:${envelope.keyEpoch}".toByteArray(StandardCharsets.UTF_8)
        return try {
            val fillKey = aesGcmDecrypt(wrapKey, nonce, ct, aad)
            require(fillKey.size == 32) { "bad fill key" }
            fillKey
        } finally {
            zeroize(wrapKey)
        }
    }

    /**
     * Derives the secret.wrap key using strict Unicode NFC normalization with
     * NO trim and NO NFKC, matching packages/web/src/secretKind.ts.
     */
    fun deriveFillSecretWrapKey(
        secret: String,
        pbkdf2Salt: ByteArray,
        hkdfSalt: ByteArray,
        deviceSecret: ByteArray,
        iterations: Int = PBKDF2_ITERATIONS,
    ): ByteArray {
        require(deviceSecret.size == 32 && hkdfSalt.size == 32 && pbkdf2Salt.size >= 16 && iterations >= 100_000) {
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

    fun sealSecretWrap(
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

    fun openSecretWrap(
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
        val wrapKey = deriveFillSecretWrapKey(secret, pbkdf2Salt, hkdfSalt, deviceSecret, envelope.iterations)
        val aad = "privacynotes-phone-fill-secret:v1:${envelope.account}".toByteArray(StandardCharsets.UTF_8)
        return try {
            val fillKey = aesGcmDecrypt(wrapKey, nonce, ct, aad)
            require(fillKey.size == 32) { "bad fill key" }
            fillKey
        } finally {
            zeroize(wrapKey)
        }
    }

    /**
     * Exact wire match to packages/shared/src/extension.ts sealInbox using Tink
     * raw subtle primitives ONLY (zero 5-byte Tink keyset header).
     */
    fun sealInbox(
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

    fun openInbox(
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

    private fun inboxAad(version: Byte, account: String, kind: String, rowId: String, epk: ByteArray): ByteArray {
        val head = "privacynotes-inbox:v${version.toInt()}:$account:$kind:$rowId:".toByteArray(StandardCharsets.UTF_8)
        val out = ByteArray(head.size + epk.size)
        System.arraycopy(head, 0, out, 0, head.size)
        System.arraycopy(epk, 0, out, head.size, epk.size)
        return out
    }

    /**
     * Deterministic sorted-key JSON serializer matching phoneFill.ts and FillCrypto.swift.
     */
    fun canonicalJson(value: Any?): String {
        return when (value) {
            null, JSONObject.NULL -> "null"
            is Boolean -> if (value) "true" else "false"
            is Number -> {
                val d = value.toDouble()
                if (value is Long || value is Int || value is Short || value is Byte) {
                    value.toString()
                } else if (d == Math.floor(d) && Math.abs(d) < 9_007_199_254_740_992.0) {
                    value.toLong().toString()
                } else {
                    value.toString()
                }
            }
            is String -> jsonEscape(value)
            is JSONArray -> {
                val sb = StringBuilder("[")
                for (i in 0 until value.length()) {
                    if (i > 0) sb.append(',')
                    sb.append(canonicalJson(value.get(i)))
                }
                sb.append(']')
                sb.toString()
            }
            is List<*> -> {
                val sb = StringBuilder("[")
                value.forEachIndexed { idx, elem ->
                    if (idx > 0) sb.append(',')
                    sb.append(canonicalJson(elem))
                }
                sb.append(']')
                sb.toString()
            }
            is JSONObject -> {
                val keys = mutableListOf<String>()
                val it = value.keys()
                while (it.hasNext()) keys.add(it.next())
                keys.sort()
                val sb = StringBuilder("{")
                keys.forEachIndexed { idx, k ->
                    if (idx > 0) sb.append(',')
                    sb.append(jsonEscape(k)).append(':').append(canonicalJson(value.get(k)))
                }
                sb.append('}')
                sb.toString()
            }
            is Map<*, *> -> {
                val keys = value.keys.filterIsInstance<String>().sorted()
                val sb = StringBuilder("{")
                var first = true
                for (k in keys) {
                    val v = value[k] ?: continue
                    if (!first) sb.append(',')
                    first = false
                    sb.append(jsonEscape(k)).append(':').append(canonicalJson(v))
                }
                sb.append('}')
                sb.toString()
            }
            else -> throw IllegalArgumentException("unsupported canonicalJson type: ${value.javaClass}")
        }
    }

    private fun jsonEscape(s: String): String {
        val sb = StringBuilder(s.length + 2).append('"')
        for (ch in s) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> {
                    if (ch.code < 0x20) {
                        sb.append(String.format("\\u%04x", ch.code))
                    } else {
                        sb.append(ch)
                    }
                }
            }
        }
        return sb.append('"').toString()
    }

    fun phoneLoginEditProof(
        fillKey: ByteArray,
        account: String,
        rowId: String,
        itemId: String,
        editObject: JSONObject,
    ): String {
        require(fillKey.size == 32 && isValidAccount(account)) { "bad phoneProof args" }
        val stripped = JSONObject(editObject.toString())
        stripped.remove("phoneProof")
        val canonical = canonicalJson(stripped)
        val payloadHash = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(StandardCharsets.UTF_8))

        val proofKey = Hkdf.computeHkdf("HMACSHA256", fillKey, ByteArray(0), PHONE_PROOF_INFO, 32)
        return try {
            val head = "$account|$rowId|$itemId|".toByteArray(StandardCharsets.UTF_8)
            val msg = ByteArray(head.size + payloadHash.size)
            System.arraycopy(head, 0, msg, 0, head.size)
            System.arraycopy(payloadHash, 0, msg, head.size, payloadHash.size)
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(proofKey, "HmacSHA256"))
            PnBase64.encodeUrl(mac.doFinal(msg))
        } finally {
            zeroize(proofKey)
        }
    }

    fun aesGcmEncrypt(key: ByteArray, nonce: ByteArray, plaintext: ByteArray, aad: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(plaintext)
    }

    fun aesGcmDecrypt(key: ByteArray, nonce: ByteArray, ctAndTag: ByteArray, aad: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(ctAndTag)
    }
}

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

/**
 * On-disk store in `filesDir/fill/` managing wraps, fill-copy, pending.bin,
 * outbox items, and the 10-try lockout counter.
 */
class FillStore(
    val fillDir: File,
    val keystore: FillKeystoreProtocol,
) {
    val outboxDir: File get() = File(fillDir, "outbox")
    val copyFile: File get() = File(fillDir, "fill-copy.bin")
    val pendingFile: File get() = File(fillDir, "pending.bin")
    val metaFile: File get() = File(fillDir, "meta.json")
    val appWrapFile: File get() = File(fillDir, "app.wrap")
    val secretWrapFile: File get() = File(fillDir, "secret.wrap")
    val bioWrapFile: File get() = File(fillDir, "bio.wrap")
    val counterFile: File get() = File(fillDir, "counter.wrap")
    val passkeyRpIdsFile: File get() = File(fillDir, "passkey-rpids.json")

    fun ensureDirs() {
        fillDir.mkdirs()
        outboxDir.mkdirs()
    }

    fun writeAtomic(file: File, bytes: ByteArray) {
        ensureDirs()
        val parent = file.parentFile ?: fillDir
        val tmp = File(parent, ".tmp-${UUID.randomUUID()}")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(file)) {
            file.delete()
            if (!tmp.renameTo(file)) {
                tmp.delete()
                throw IllegalStateException("atomic rename failed for ${file.name}")
            }
        }
    }

    fun readMeta(): FillMeta? = runCatching {
        if (!metaFile.isFile) return null
        FillMeta.fromJson(JSONObject(metaFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    fun writeMeta(meta: FillMeta) {
        writeAtomic(metaFile, meta.toJson().toString().toByteArray(StandardCharsets.UTF_8))
    }

    fun readSecretWrap(): SecretWrapEnvelope? = runCatching {
        if (!secretWrapFile.isFile) return null
        SecretWrapEnvelope.fromJson(JSONObject(secretWrapFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    fun readBioWrap(): BioWrapEnvelope? = runCatching {
        if (!bioWrapFile.isFile) return null
        BioWrapEnvelope.fromJson(JSONObject(bioWrapFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    /**
     * Initializes the Keystore biometric decrypt cipher, cleaning up `bio.wrap`
     * if the underlying Keystore key was missing or invalidated by a new
     * biometric enrollment so Settings accurately prompts PIN re-bind.
     */
    fun openBioDecryptCipher(): Pair<BioWrapEnvelope, Cipher>? {
        val wrap = readBioWrap() ?: return null
        val cipher = keystore.initBioDecryptCipher(wrap.alias)
        if (cipher != null) return wrap to cipher
        runCatching { bioWrapFile.delete() }
        readMeta()?.let { meta ->
            if (meta.biometricEnabled) {
                runCatching { writeMeta(meta.copy(biometricEnabled = false)) }
            }
        }
        return null
    }

    fun removePendingCopy() {
        runCatching { pendingFile.delete() }
    }

    fun readFailCount(account: String): Int? {
        if (!counterFile.isFile) return null
        return keystore.openFailCount(counterFile.readBytes(), account)
    }

    fun writeFailCount(count: Int, account: String) {
        val sealed = keystore.sealFailCount(count, account)
        writeAtomic(counterFile, sealed)
    }

    fun unlockWithSecret(secret: String, account: String): ByteArray {
        val wrap = readSecretWrap()
            ?: throw IllegalStateException("secret wrap missing")
        require(wrap.account == account) { "account mismatch" }

        val current = readFailCount(account) ?: FillCrypto.MAX_LOCKOUT_FAILS
        if (current >= FillCrypto.MAX_LOCKOUT_FAILS) {
            wipeForLockout()
            throw LockedOutException()
        }

        val next = current + 1
        writeFailCount(next, account)

        val hkdfSalt = PnBase64.decode(wrap.hkdfSalt)
        val dSec = try {
            keystore.deriveDeviceSecret(hkdfSalt, FillCrypto.DEVICE_SECRET_CONTEXT)
        } catch (e: Exception) {
            if (next >= FillCrypto.MAX_LOCKOUT_FAILS) {
                wipeForLockout()
                throw LockedOutException()
            }
            throw WrongSecretException(FillCrypto.MAX_LOCKOUT_FAILS - next)
        }

        return try {
            val fillKey = FillCrypto.openSecretWrap(wrap, secret, dSec)
            writeFailCount(0, account)
            fillKey
        } catch (e: Exception) {
            if (next >= FillCrypto.MAX_LOCKOUT_FAILS) {
                wipeForLockout()
                throw LockedOutException()
            }
            throw WrongSecretException(FillCrypto.MAX_LOCKOUT_FAILS - next)
        } finally {
            FillCrypto.zeroize(dSec)
        }
    }

    fun wipeForLockout() {
        listOf(copyFile, pendingFile, secretWrapFile, appWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteDeviceHmacKey()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        writeMeta(FillMeta(v = 1, wipedByLockout = true))
    }

    fun suspendForPhraseChange(account: String) {
        listOf(copyFile, pendingFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        // Nothing set up for this account (never turned on, or already cleared):
        // leave no meta.json, or Settings would show a pause that never ends.
        val stored = readMeta()
        if (!appWrapFile.isFile || stored?.account?.let { it != account } == true) return
        val prev = stored ?: FillMeta(v = 1, account = account)
        writeMeta(
            prev.copy(
                account = account,
                biometricEnabled = false,
                itemCount = 0,
                suspendedByPhraseChange = true,
            )
        )
    }

    fun clear(keepOutbox: Boolean) {
        listOf(copyFile, pendingFile, metaFile, appWrapFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteDeviceHmacKey()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        if (!keepOutbox && outboxDir.isDirectory) {
            outboxDir.listFiles()?.forEach { runCatching { it.delete() } }
        }
    }

    private fun blindRpIdTag(account: String, rpId: String): String {
        val clean = rpId.trim().lowercase(java.util.Locale.US)
        val label = "privacynotes-phone-fill-passkey-rpid-v1\u0000".toByteArray(StandardCharsets.UTF_8)
        val payload = "$account|${clean.length}|$clean".toByteArray(StandardCharsets.UTF_8)
        val tag = keystore.deriveDeviceSecret(label, payload)
        return PnBase64.encode(tag)
    }

    fun hasPasskeyRpIdTagsFor(account: String, copyUpdatedAt: Long): Boolean {
        if (!passkeyRpIdsFile.isFile || passkeyRpIdsFile.length() > 256L * 1024L) return false
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            obj.optInt("v", -1) == 1 &&
                obj.optString("account", "") == account &&
                obj.optLong("updatedAt", -1L) == copyUpdatedAt
        }.getOrDefault(false)
    }

    /**
     * Persists hardware-keyed (Keystore HMAC-SHA256) blind tags of the passkey
     * RP IDs in the current copy generation so CredentialProviderService can
     * skip prompting on sites with zero passkeys even across process kills and
     * reboots, without ever writing plaintext domain names to disk.
     */
    fun writePasskeyRpIdTags(account: String, copyUpdatedAt: Long, items: List<FillLoginEntry>) {
        runCatching {
            val tags = LinkedHashSet<String>()
            for (entry in items) {
                // The tags serve browser tabs only, which never get an app's own passkeys.
                if (CredManVerifier.isAppBoundLogin(entry)) continue
                for (pk in entry.passkeys) {
                    val rp = pk.rpId.trim().lowercase(java.util.Locale.US)
                    if (rp.isNotEmpty()) tags.add(blindRpIdTag(account, rp))
                }
            }
            val arr = JSONArray()
            for (t in tags.sorted()) arr.put(t)
            val obj = JSONObject().apply {
                put("v", 1)
                put("account", account)
                put("updatedAt", copyUpdatedAt)
                put("tags", arr)
            }
            writeAtomic(passkeyRpIdsFile, obj.toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    fun addPasskeyRpIdTag(account: String, rpId: String) {
        runCatching {
            val clean = rpId.trim().lowercase(java.util.Locale.US)
            if (clean.isEmpty() || !passkeyRpIdsFile.isFile) return
            if (passkeyRpIdsFile.length() > 256L * 1024L) return
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1 || obj.optString("account", "") != account) return
            val existing = obj.optJSONArray("tags") ?: JSONArray()
            val newTag = blindRpIdTag(account, clean)
            val sorted = sortedSetOf<String>()
            for (i in 0 until existing.length()) {
                val t = existing.optString(i, "")
                if (t.isNotEmpty()) sorted.add(t)
            }
            if (!sorted.add(newTag)) return
            val nextArr = JSONArray()
            for (t in sorted) nextArr.put(t)
            obj.put("tags", nextArr)
            writeAtomic(passkeyRpIdsFile, obj.toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    /**
     * Returns `true` if any requested RP ID matches a hardware-keyed blind tag
     * on disk for `(account, copyUpdatedAt)`, `false` if none match, or `null`
     * if no fresh tag index exists yet.
     */
    fun hasPasskeyForAnyRpId(account: String, copyUpdatedAt: Long, requestedRpIds: Set<String>): Boolean? {
        if (requestedRpIds.isEmpty() || !passkeyRpIdsFile.isFile) return null
        if (passkeyRpIdsFile.length() > 256L * 1024L) return null
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1) return null
            if (obj.optString("account", "") != account) return null
            if (obj.optLong("updatedAt", -1L) != copyUpdatedAt) return null
            val arr = obj.optJSONArray("tags") ?: return null
            val tags = HashSet<String>(arr.length())
            for (i in 0 until arr.length()) {
                val t = arr.optString(i, "")
                if (t.isNotEmpty()) tags.add(t)
            }
            requestedRpIds.any { rp -> tags.contains(blindRpIdTag(account, rp)) }
        }.getOrNull()
    }

    fun loadUnlockedLogins(fillKey: ByteArray, account: String): List<FillLoginEntry> {
        if (!copyFile.isFile) return emptyList()
        val main = FillCrypto.openFillCopy(copyFile.readBytes(), fillKey, account, pending = false)
        val merged = main.items.toMutableList()
        if (pendingFile.isFile) {
            val pending = runCatching {
                FillCrypto.openFillCopy(pendingFile.readBytes(), fillKey, account, pending = true)
            }.getOrNull()
            if (pending != null && pending.updatedAt >= main.updatedAt) {
                for (item in pending.items) {
                    val idx = merged.indexOfFirst { it.item == item.item }
                    if (idx >= 0) merged[idx] = item else merged.add(item)
                }
            }
        }
        // Bind both the RAM cache and the blind tag file to the authenticated
        // `main.updatedAt` from the decrypted copy so a concurrent copyWrite
        // cannot stamp stale tags onto a newer copy generation; skip rewriting
        // disk tags when this exact generation is already persisted.
        AutofillRequestVault.recordPasskeyRpIds(account, main.updatedAt, merged)
        if (!hasPasskeyRpIdTagsFor(account, main.updatedAt)) {
            writePasskeyRpIdTags(account, main.updatedAt, merged)
        }
        return merged
    }

    fun writeOutboxItem(id: String, kind: String, wirePayload: String) {
        val lowerId = id.lowercase()
        require(FillCrypto.isValidUuid(lowerId)) { "invalid outbox uuid" }
        val json = JSONObject().apply {
            put("v", 1)
            put("id", lowerId)
            put("kind", kind)
            put("payload", wirePayload)
        }
        writeAtomic(File(outboxDir, "$lowerId.json"), json.toString().toByteArray(StandardCharsets.UTF_8))
    }

    data class OutboxSummary(val id: String, val kind: String, val bytes: Long)
    data class OutboxEntry(val id: String, val kind: String, val payload: String)

    private fun isSafeRegularOutboxFile(file: File, canonicalDir: String): Boolean {
        if (!file.isFile) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val isLink = runCatching { java.nio.file.Files.isSymbolicLink(file.toPath()) }.getOrDefault(true)
            if (isLink) return false
        }
        val len = file.length()
        if (len <= 0L || len > 512L * 1024L) return false
        // Reject symlinks or path escapes by requiring exact canonical placement inside outboxDir.
        val canonicalPath = runCatching { file.canonicalPath }.getOrNull() ?: return false
        return canonicalPath == "$canonicalDir${File.separator}${file.name}"
    }

    private fun parseOutboxBytes(expectedId: String, bytes: ByteArray): OutboxEntry? {
        return runCatching {
            val obj = JSONObject(String(bytes, StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1) return null
            val id = obj.optString("id", "").lowercase()
            if (id != expectedId.lowercase()) return null
            val kind = obj.optString("kind", "")
            if (kind != "login" && kind != "loginedit") return null
            val payload = obj.optString("payload", "")
            if (payload.isEmpty()) return null
            OutboxEntry(id = id, kind = kind, payload = payload)
        }.getOrNull()
    }

    fun listOutbox(maxFiles: Int = 500): List<OutboxSummary> {
        if (!outboxDir.isDirectory) return emptyList()
        val canonicalDir = runCatching { outboxDir.canonicalPath }.getOrNull() ?: return emptyList()
        val files = outboxDir.listFiles() ?: return emptyList()
        val now = System.currentTimeMillis()
        val out = mutableListOf<OutboxSummary>()
        for (f in files) {
            val name = f.name
            if (name.startsWith(".tmp-")) {
                if (f.isFile && now - f.lastModified() > 3600_000L) {
                    runCatching { f.delete() }
                }
                continue
            }
            if (!name.endsWith(".json")) continue
            val stem = name.removeSuffix(".json").lowercase()
            if (!FillCrypto.isValidUuid(stem)) continue
            if (!isSafeRegularOutboxFile(f, canonicalDir)) continue
            val bytes = runCatching { f.readBytes() }.getOrNull() ?: continue
            if (bytes.size > 512 * 1024) continue
            val parsed = parseOutboxBytes(stem, bytes) ?: continue
            out.add(OutboxSummary(id = parsed.id, kind = parsed.kind, bytes = bytes.size.toLong()))
            if (out.size >= maxFiles) break
        }
        return out.sortedBy { it.id }
    }

    fun readOutbox(id: String): OutboxEntry? {
        val lower = id.lowercase()
        if (!FillCrypto.isValidUuid(lower) || !outboxDir.isDirectory) return null
        val canonicalDir = runCatching { outboxDir.canonicalPath }.getOrNull() ?: return null
        val file = File(outboxDir, "$lower.json")
        if (!isSafeRegularOutboxFile(file, canonicalDir)) return null
        val bytes = runCatching { file.readBytes() }.getOrNull() ?: return null
        if (bytes.size > 512 * 1024) return null
        return parseOutboxBytes(lower, bytes)
    }

    fun removeOutbox(id: String, clearPending: Boolean): Boolean {
        val lower = id.lowercase()
        if (!FillCrypto.isValidUuid(lower)) return false
        val file = File(outboxDir, "$lower.json")
        if (file.exists()) {
            runCatching { file.delete() }
        }
        if (clearPending) {
            removePendingCopy()
        }
        return true
    }

    fun upsertPendingLogin(entry: FillLoginEntry, fillKey: ByteArray, account: String) {
        val floor = readMeta()?.updatedAt ?: 0L
        // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
        // older pending.bin above the floor would bring back logins a newer copy
        // changed, removed or made PIN-protected.
        val existing = if (pendingFile.isFile) {
            runCatching {
                FillCrypto.openFillCopy(pendingFile.readBytes(), fillKey, account, pending = true)
                    .takeIf { it.updatedAt >= floor }?.items ?: emptyList()
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }.filter { it.item != entry.item }.toMutableList()
        existing.add(entry)
        val payload = FillCopyPayload(
            v = 1,
            account = account,
            updatedAt = maxOf(System.currentTimeMillis(), floor),
            items = existing,
        )
        val sealed = FillCrypto.sealFillCopy(payload, fillKey, pending = true)
        writeAtomic(pendingFile, sealed)
    }
}
