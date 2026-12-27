package app.privacynotes.phoneautofill

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.charset.StandardCharsets
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

data class PasskeyPrfValues(
    val first: ByteArray,
    val second: ByteArray? = null,
)

data class PasskeyRegistrationResult(
    val passkey: FillSitePasskey,
    val credentialId: ByteArray,
    val clientDataJson: ByteArray?,
    val authData: ByteArray,
    val attestationObject: ByteArray,
    val publicKeySpki: ByteArray,
    val prfEnabled: Boolean,
    val prfResults: PasskeyPrfValues?,
) {
    fun toResponseJson(): String {
        val resp = JSONObject().apply {
            if (clientDataJson != null) {
                put("clientDataJSON", PnBase64.encodeUrl(clientDataJson))
            }
            put("attestationObject", PnBase64.encodeUrl(attestationObject))
            put("authenticatorData", PnBase64.encodeUrl(authData))
            put("publicKey", PnBase64.encodeUrl(publicKeySpki))
            put("publicKeyAlgorithm", -7)
            put("transports", JSONArray().put("internal").put("hybrid"))
        }
        val ext = JSONObject()
        if (prfEnabled) {
            val prfObj = JSONObject().put("enabled", true)
            if (prfResults != null) {
                val res = JSONObject().put("first", PnBase64.encodeUrl(prfResults.first))
                if (prfResults.second != null) {
                    res.put("second", PnBase64.encodeUrl(prfResults.second))
                }
                prfObj.put("results", res)
            }
            ext.put("prf", prfObj)
        }
        return JSONObject().apply {
            put("id", passkey.credentialId)
            put("rawId", passkey.credentialId)
            put("type", "public-key")
            put("authenticatorAttachment", "platform")
            put("response", resp)
            put("clientExtensionResults", ext)
        }.toString()
    }
}

data class PasskeyAssertionResult(
    val credentialId: ByteArray,
    val userHandle: ByteArray,
    val clientDataJson: ByteArray?,
    val authData: ByteArray,
    val signatureDer: ByteArray,
    val prfResults: PasskeyPrfValues?,
) {
    fun toResponseJson(): String {
        val id = PnBase64.encodeUrl(credentialId)
        val resp = JSONObject().apply {
            if (clientDataJson != null) {
                put("clientDataJSON", PnBase64.encodeUrl(clientDataJson))
            }
            put("authenticatorData", PnBase64.encodeUrl(authData))
            put("signature", PnBase64.encodeUrl(signatureDer))
            put("userHandle", PnBase64.encodeUrl(userHandle))
        }
        val ext = JSONObject()
        if (prfResults != null) {
            val res = JSONObject().put("first", PnBase64.encodeUrl(prfResults.first))
            if (prfResults.second != null) {
                res.put("second", PnBase64.encodeUrl(prfResults.second))
            }
            ext.put("prf", JSONObject().put("results", res))
        }
        return JSONObject().apply {
            put("id", id)
            put("rawId", id)
            put("type", "public-key")
            put("authenticatorAttachment", "platform")
            put("response", resp)
            put("clientExtensionResults", ext)
        }.toString()
    }
}

/**
 * WebAuthn ES256 + PRF authenticator matching `packages/shared/src/passkeyAuthenticator.ts`
 * and pinned to `tools/fixtures/phone-fill-kat.json`.
 * A 32-byte `clientDataHash` from the OS is signed as is, never hashed again.
 */
object PasskeyAuthenticator {
    const val FLAG_UP = 0x01
    const val FLAG_UV = 0x04
    const val FLAG_BE = 0x08
    const val FLAG_BS = 0x10
    const val FLAG_AT = 0x40

    private val PKCS8_LONG_PREFIX = hexToBytes(
        "308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420"
    )
    private val PKCS8_SHORT_PREFIX = hexToBytes(
        "3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420"
    )
    private val PKCS8_POINT_INFIX = hexToBytes("a144034200")
    private val SPKI_PREFIX = hexToBytes("3059301306072a8648ce3d020106082a8648ce3d030107034200")
    private val P256_ORDER = hexToBytes("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551")
    private val PRF_PREFIX = "WebAuthn PRF".toByteArray(StandardCharsets.UTF_8) + byteArrayOf(0x00)
    private val RP_ID_REGEX = Regex("^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")

    fun hexToBytes(hex: String): ByteArray {
        require(hex.length % 2 == 0) { "odd hex length" }
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            out[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    fun isValidRpId(rpId: String): Boolean {
        if (rpId.isEmpty() || rpId.length > 253 || !RP_ID_REGEX.matches(rpId)) return false
        val last = rpId.substringAfterLast('.')
        return !last.all { it in '0'..'9' }
    }

    fun isScalarInRange(d: ByteArray): Boolean {
        if (d.size != 32 || d.all { it.toInt() == 0 }) return false
        for (i in 0 until 32) {
            val a = d[i].toInt() and 0xFF
            val b = P256_ORDER[i].toInt() and 0xFF
            if (a != b) return a < b
        }
        return false
    }

    private fun matchesAt(buf: ByteArray, prefix: ByteArray, offset: Int = 0): Boolean {
        if (buf.size < offset + prefix.size) return false
        for (i in prefix.indices) {
            if (buf[offset + i] != prefix[i]) return false
        }
        return true
    }

    fun p256Pkcs8Scalar(der: ByteArray): ByteArray? {
        val scalar: ByteArray = when {
            der.size == PKCS8_LONG_PREFIX.size + 32 + PKCS8_POINT_INFIX.size + 65 &&
                matchesAt(der, PKCS8_LONG_PREFIX, 0) -> {
                val infixAt = PKCS8_LONG_PREFIX.size + 32
                if (!matchesAt(der, PKCS8_POINT_INFIX, infixAt) || der[infixAt + PKCS8_POINT_INFIX.size] != 0x04.toByte()) {
                    return null
                }
                der.copyOfRange(PKCS8_LONG_PREFIX.size, infixAt)
            }
            der.size == PKCS8_SHORT_PREFIX.size + 32 && matchesAt(der, PKCS8_SHORT_PREFIX, 0) -> {
                der.copyOfRange(PKCS8_SHORT_PREFIX.size, der.size)
            }
            else -> return null
        }
        if (isScalarInRange(scalar)) return scalar
        FillCrypto.zeroize(scalar)
        return null
    }

    fun p256PublicKeyFromPkcs8Long(der: ByteArray): ByteArray? {
        val longLen = PKCS8_LONG_PREFIX.size + 32 + PKCS8_POINT_INFIX.size + 65
        if (der.size != longLen || !matchesAt(der, PKCS8_LONG_PREFIX, 0)) return null
        val infixAt = PKCS8_LONG_PREFIX.size + 32
        if (!matchesAt(der, PKCS8_POINT_INFIX, infixAt)) return null
        val pointStart = infixAt + PKCS8_POINT_INFIX.size
        if (der[pointStart] != 0x04.toByte()) return null
        return der.copyOfRange(pointStart, pointStart + 65)
    }

    fun p256Pkcs8(scalar: ByteArray, publicKey: ByteArray): ByteArray {
        require(isScalarInRange(scalar) && publicKey.size == 65 && publicKey[0] == 0x04.toByte()) {
            "p256 key malformed"
        }
        return PKCS8_LONG_PREFIX + scalar + PKCS8_POINT_INFIX + publicKey
    }

    fun p256Spki(publicKey: ByteArray): ByteArray {
        require(publicKey.size == 65 && publicKey[0] == 0x04.toByte()) { "p256 public key malformed" }
        return SPKI_PREFIX + publicKey
    }

    fun clientDataJson(type: String, challenge: ByteArray, origin: String): ByteArray {
        // Keep WebAuthn member order: type, challenge, origin, crossOrigin
        val json = buildString {
            append("{\"type\":")
            append(JSONObject.quote(type))
            append(",\"challenge\":")
            append(JSONObject.quote(PnBase64.encodeUrl(challenge)))
            append(",\"origin\":")
            append(JSONObject.quote(origin))
            append(",\"crossOrigin\":false}")
        }
        return json.toByteArray(StandardCharsets.UTF_8)
    }

    fun coseKeyEs256(publicKey: ByteArray): ByteArray {
        require(publicKey.size == 65 && publicKey[0] == 0x04.toByte()) { "p256 public key malformed" }
        val out = ByteArrayOutputStream(77)
        out.write(byteArrayOf(0xA5.toByte(), 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20))
        out.write(publicKey, 1, 32)
        out.write(byteArrayOf(0x22, 0x58, 0x20))
        out.write(publicKey, 33, 32)
        return out.toByteArray()
    }

    fun authenticatorData(
        rpId: String,
        flags: Int,
        credentialId: ByteArray? = null,
        publicKey: ByteArray? = null,
    ): ByteArray {
        require(isValidRpId(rpId)) { "invalid rpId" }
        val rpHash = sha256(rpId.toByteArray(StandardCharsets.UTF_8))
        val out = ByteArrayOutputStream()
        out.write(rpHash)
        out.write(flags and 0xFF)
        out.write(ByteArray(4)) // signCount = 0
        if (credentialId != null && publicKey != null) {
            require(credentialId.isNotEmpty() && credentialId.size <= 1023) { "credentialId length" }
            out.write(ByteArray(16)) // zero AAGUID
            out.write((credentialId.size ushr 8) and 0xFF)
            out.write(credentialId.size and 0xFF)
            out.write(credentialId)
            out.write(coseKeyEs256(publicKey))
        }
        return out.toByteArray()
    }

    fun noneAttestationObject(authData: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(32 + authData.size)
        out.write(
            byteArrayOf(
                0xA3.toByte(),
                0x63, 0x66, 0x6D, 0x74, // "fmt"
                0x64, 0x6E, 0x6F, 0x6E, 0x65, // "none"
                0x67, 0x61, 0x74, 0x74, 0x53, 0x74, 0x6D, 0x74, // "attStmt"
                0xA0.toByte(), // {}
                0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61, // "authData"
            )
        )
        writeCborBytesHeader(out, authData.size)
        out.write(authData)
        return out.toByteArray()
    }

    private fun writeCborBytesHeader(out: ByteArrayOutputStream, count: Int) {
        when {
            count < 24 -> out.write(0x40 or count)
            count < 256 -> {
                out.write(0x58)
                out.write(count)
            }
            count < 65536 -> {
                out.write(0x59)
                out.write((count ushr 8) and 0xFF)
                out.write(count and 0xFF)
            }
            else -> {
                out.write(0x5A)
                out.write((count ushr 24) and 0xFF)
                out.write((count ushr 16) and 0xFF)
                out.write((count ushr 8) and 0xFF)
                out.write(count and 0xFF)
            }
        }
    }

    fun prfFromSecret(prfSecret: ByteArray, input: ByteArray): ByteArray {
        require(prfSecret.size == 32) { "prfSecret must be 32 bytes" }
        val hashed = sha256(PRF_PREFIX + input)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(prfSecret, "HmacSHA256"))
        return mac.doFinal(hashed)
    }

    fun evaluatePrf(prfSecret: ByteArray, eval: PasskeyPrfValues): PasskeyPrfValues {
        val first = prfFromSecret(prfSecret, eval.first)
        val second = eval.second?.let { prfFromSecret(prfSecret, it) }
        return PasskeyPrfValues(first = first, second = second)
    }

    private fun bigIntToFixed32(n: BigInteger): ByteArray {
        val raw = n.toByteArray()
        val out = ByteArray(32)
        if (raw.size == 32) {
            System.arraycopy(raw, 0, out, 0, 32)
        } else if (raw.size > 32) {
            // Strip leading sign zero byte(s).
            System.arraycopy(raw, raw.size - 32, out, 0, 32)
        } else {
            System.arraycopy(raw, 0, out, 32 - raw.size, raw.size)
        }
        return out
    }

    private fun isoNow(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(Date())
    }

    /** Clamps a string to at most `maxUnits` UTF-16 code units without leaving a lone trailing high surrogate. */
    fun clipUtf16(s: String, maxUnits: Int): String {
        if (maxUnits <= 0 || s.isEmpty()) return ""
        if (s.length <= maxUnits) return s
        val cut = s.substring(0, maxUnits)
        return if (cut.isNotEmpty() && Character.isHighSurrogate(cut.last())) cut.dropLast(1) else cut
    }

    private fun clipName(s: String): String = clipUtf16(s, 256)

    private fun validateClientData(rpId: String, hash: ByteArray?, origin: String?, challenge: ByteArray?) {
        require(isValidRpId(rpId)) { "invalid rpId" }
        if (hash != null) {
            require(hash.size == 32) { "clientDataHash must be 32 bytes" }
        } else {
            require(challenge != null && challenge.isNotEmpty()) { "missing challenge" }
            require(origin != null && CredManVerifier.matchesOrigin(origin, rpId)) { "invalid origin" }
        }
    }

    fun createPasskey(
        rpId: String,
        userHandle: ByteArray,
        userName: String,
        displayName: String,
        origin: String? = null,
        challenge: ByteArray? = null,
        clientDataHash: ByteArray? = null,
        prfRequested: Boolean = false,
        prfEval: PasskeyPrfValues? = null,
    ): PasskeyRegistrationResult {
        val normalizedRpId = rpId.lowercase(Locale.US)
        validateClientData(normalizedRpId, clientDataHash, origin, challenge)
        require(userHandle.isNotEmpty() && userHandle.size <= 64) { "invalid userHandle" }

        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        val kp = kpg.generateKeyPair()
        val priv = kp.private as ECPrivateKey
        val pub = kp.public as ECPublicKey

        val scalar = bigIntToFixed32(priv.s)
        val pub65 = byteArrayOf(0x04) + bigIntToFixed32(pub.w.affineX) + bigIntToFixed32(pub.w.affineY)
        val pkcs8 = p256Pkcs8(scalar, pub65)
        val credId = FillCrypto.randomBytes(16)
        val prfSecret = FillCrypto.randomBytes(32)
        try {
            val passkey = FillSitePasskey(
                v = 1,
                credentialId = PnBase64.encodeUrl(credId),
                rpId = normalizedRpId,
                userHandle = PnBase64.encodeUrl(userHandle),
                userName = clipName(userName),
                displayName = clipName(displayName.ifBlank { userName }),
                key = PnBase64.encodeUrl(pkcs8),
                prfSecret = PnBase64.encodeUrl(prfSecret),
                created = isoNow(),
            )
            val flags = FLAG_UP or FLAG_UV or FLAG_BE or FLAG_BS or FLAG_AT
            val authData = authenticatorData(normalizedRpId, flags, credId, pub65)
            val attObj = noneAttestationObject(authData)
            val spki = p256Spki(pub65)
            val cdj = if (clientDataHash == null && origin != null && challenge != null) {
                clientDataJson("webauthn.create", challenge, origin)
            } else {
                null
            }
            val wantsPrf = prfRequested || prfEval != null
            val prfOut = prfEval?.let { evaluatePrf(prfSecret, it) }
            return PasskeyRegistrationResult(
                passkey = passkey,
                credentialId = credId,
                clientDataJson = cdj,
                authData = authData,
                attestationObject = attObj,
                publicKeySpki = spki,
                prfEnabled = wantsPrf,
                prfResults = prfOut,
            )
        } finally {
            FillCrypto.zeroize(scalar)
            FillCrypto.zeroize(pkcs8)
            FillCrypto.zeroize(prfSecret)
        }
    }

    /**
     * Signs an assertion. When `clientDataHash` (32 bytes) is supplied by the OS,
     * signs `authData || clientDataHash` directly without double-hashing. Otherwise
     * builds `clientDataJSON` from `origin` + `challenge` and hashes it once.
     */
    fun assertPasskey(
        passkey: FillSitePasskey,
        clientDataHash: ByteArray? = null,
        origin: String? = null,
        challenge: ByteArray? = null,
        prfEval: PasskeyPrfValues? = null,
    ): PasskeyAssertionResult {
        val rpId = passkey.rpId.lowercase(Locale.US)
        validateClientData(rpId, clientDataHash, origin, challenge)
        val cdj: ByteArray?
        val effectiveHash: ByteArray
        if (clientDataHash != null) {
            cdj = null
            effectiveHash = clientDataHash
        } else {
            require(!origin.isNullOrBlank() && challenge != null) { "origin and challenge required when clientDataHash absent" }
            cdj = clientDataJson("webauthn.get", challenge, origin)
            effectiveHash = sha256(cdj)
        }

        val credId = PnBase64.decodeUrl(passkey.credentialId)
        val userHandle = PnBase64.decodeUrl(passkey.userHandle)
        val keyDer = PnBase64.decodeUrl(passkey.key)
        var scalar: ByteArray? = null
        var prfSecret: ByteArray? = null
        try {
            if (prfEval != null) prfSecret = PnBase64.decodeUrl(passkey.prfSecret)
            require(credId.isNotEmpty() && userHandle.isNotEmpty()) { "invalid passkey ids" }
            scalar = p256Pkcs8Scalar(keyDer)
            require(scalar != null) { "invalid P-256 PKCS8 key" }

            val privKey = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(keyDer))
            val flags = FLAG_UP or FLAG_UV or FLAG_BE or FLAG_BS
            val authData = authenticatorData(rpId, flags)
            val signedBytes = authData + effectiveHash

            val sig = Signature.getInstance("SHA256withECDSA")
            sig.initSign(privKey)
            sig.update(signedBytes)
            val sigDer = sig.sign()

            val prfOut = if (prfEval != null && prfSecret != null) {
                evaluatePrf(prfSecret, prfEval)
            } else {
                null
            }
            return PasskeyAssertionResult(
                credentialId = credId,
                userHandle = userHandle,
                clientDataJson = cdj,
                authData = authData,
                signatureDer = sigDer,
                prfResults = prfOut,
            )
        } finally {
            FillCrypto.zeroize(scalar)
            FillCrypto.zeroize(keyDer)
            FillCrypto.zeroize(prfSecret)
        }
    }

    fun verifyDerSignature(publicKey65: ByteArray, signedBytes: ByteArray, signatureDer: ByteArray): Boolean {
        return try {
            val pub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(p256Spki(publicKey65)))
            val sig = Signature.getInstance("SHA256withECDSA")
            sig.initVerify(pub)
            sig.update(signedBytes)
            sig.verify(signatureDer)
        } catch (_: Exception) {
            false
        }
    }

    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)
}
