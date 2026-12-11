package app.privacynotes.phoneautofill

import org.json.JSONArray
import org.json.JSONObject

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
    /** The id of the Credential Exchange entry this store registers (16 random
     *  bytes as hex): new on setup, kept by every other write, gone on a wipe. */
    val cxpEntryId: String? = null,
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
        if (cxpEntryId != null) put("cxpEntryId", cxpEntryId)
    }

    companion object {
        fun newCxpEntryId(): String = FillCrypto.randomBytes(16).joinToString("") { "%02x".format(it) }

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
            cxpEntryId = o.optString("cxpEntryId", "").ifEmpty { null },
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
