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

private fun <T> JSONArray.objects(parse: (JSONObject) -> T) =
    List(length()) { parse(getJSONObject(it)) }

internal fun List<FillCustomField>.fieldArray() = JSONArray().also { array ->
    forEach { array.put(it.toJson()) }
}

data class FillCustomField(
    val type: String,
    val label: String,
    val value: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("type", type)
        put("label", label)
        put("value", value)
    }

    companion object {
        fun fromJson(o: JSONObject) = FillCustomField(
            type = o.getString("type"),
            label = o.getString("label"),
            value = o.getString("value"),
        )
    }
}

data class FillAliasConfig(
    val style: String = "plus",
    val email: String = "",
    val domain: String = "",
    val useSite: Boolean = true,
    val random: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("style", style)
        put("email", email)
        put("domain", domain)
        put("useSite", useSite)
        put("random", random)
    }

    companion object {
        fun fromJson(o: JSONObject) = FillAliasConfig(
            style = o.optString("style", "plus"),
            email = o.optString("email", ""),
            domain = o.optString("domain", ""),
            useSite = o.optBoolean("useSite", true),
            random = o.optBoolean("random", false),
        )
    }
}

data class FillSpace(val id: String, val name: String, val shared: Boolean) {
    init {
        require(name.isNotBlank())
        require(if (shared) id.startsWith("shared:") && FillCrypto.isValidUuid(id.substringAfter(':'))
            else id in setOf("personal", "work", "s1", "s2", "s3", "s4"))
    }
}

data class FillLoginEntry(
    val v: Int = VaultGeneratorContract.COPY_VERSION,
    val kind: String = "login",
    val item: String,
    val name: String,
    val pinned: Boolean,
    val username: String,
    val password: String,
    val totp: String,
    val urls: List<String>,
    val passkeys: List<FillSitePasskey> = emptyList(),
    val extrasV: Int? = null,
    val notes: String? = null,
    val notesOmitted: Boolean? = null,
    val fields: List<FillCustomField>? = null,
    val fieldsOmitted: Boolean? = null,
    val signIn: String? = null,
    val expires: String? = null,
    val spaceId: String = "personal",
    val moveRestricted: Boolean = false,
) {
    val shared get() = spaceId.startsWith("shared:")
    val touchesShared get() = shared || item.startsWith("shared:")
    val canEdit get() = if (shared) {
        item.startsWith("$spaceId:") && FillCrypto.isValidUuid(item.removePrefix("$spaceId:"))
    } else FillCrypto.isValidUuid(item)

    fun allowsDestination(space: FillSpace): Boolean =
        space.id == spaceId || (!space.shared && !shared) ||
            (!moveRestricted && passkeys.isEmpty() && !(space.shared && shared))

    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("kind", kind)
        put("item", item)
        if (moveRestricted) put("moveRestricted", true)
        if (spaceId != "personal" || touchesShared) put("spaceId", spaceId)
        put("name", name)
        put("pinned", pinned)
        put("username", username)
        put("password", password)
        put("totp", totp)
        put("urls", JSONArray(urls))
        if (passkeys.isNotEmpty()) put("passkeys", JSONArray().apply { passkeys.forEach { put(it.toJson()) } })
        put("extrasV", extrasV)
        put("notes", notes)
        put("notesOmitted", notesOmitted)
        put("fields", fields?.fieldArray())
        put("fieldsOmitted", fieldsOmitted)
        put("signIn", signIn)
        put("expires", expires)
    }

    companion object {
        fun fromJson(o: JSONObject) = FillLoginEntry(
            v = o.optInt("v", VaultGeneratorContract.COPY_VERSION),
            kind = o.optString("kind", "login"),
            item = requireNotNull(o.opt("item") as? String),
            moveRestricted = o.optBoolean("moveRestricted", false),
            spaceId = if (o.has("spaceId") || o.getString("item").startsWith("shared:"))
                requireNotNull(o.opt("spaceId") as? String) else "personal",
            name = o.optString("name", ""),
            pinned = o.optBoolean("pinned", false),
            username = o.optString("username", ""),
            password = o.optString("password", ""),
            totp = o.optString("totp", ""),
            urls = o.optJSONArray("urls")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty(),
            passkeys = o.optJSONArray("passkeys")?.objects(FillSitePasskey::fromJson).orEmpty(),
            extrasV = o.opt("extrasV") as? Int,
            notes = o.opt("notes") as? String,
            notesOmitted = o.opt("notesOmitted") as? Boolean,
            fields = o.optJSONArray("fields")?.objects(FillCustomField::fromJson),
            fieldsOmitted = o.opt("fieldsOmitted") as? Boolean,
            signIn = o.opt("signIn") as? String,
            expires = o.opt("expires") as? String,
        )
    }
}

data class FillCardEntry(
    val v: Int = VaultGeneratorContract.COPY_VERSION,
    val kind: String = "card",
    val item: String,
    val name: String,
    val pinned: Boolean,
    val holder: String,
    val number: String,
    val expMonth: String,
    val expYear: String,
    val cvv: String,
    val network: String,
    val billingZip: String? = null,
    val extrasV: Int? = null,
    val notes: String? = null,
    val notesOmitted: Boolean? = null,
    val fields: List<FillCustomField>? = null,
    val fieldsOmitted: Boolean? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("kind", kind)
        put("item", item)
        put("name", name)
        put("pinned", pinned)
        put("holder", holder)
        put("number", number)
        put("expMonth", expMonth)
        put("expYear", expYear)
        put("cvv", cvv)
        put("network", network)
        put("billingZip", billingZip)
        put("extrasV", extrasV)
        put("notes", notes)
        put("notesOmitted", notesOmitted)
        put("fields", fields?.fieldArray())
        put("fieldsOmitted", fieldsOmitted)
    }

    companion object {
        fun fromJson(o: JSONObject) = FillCardEntry(
            v = o.optInt("v", VaultGeneratorContract.COPY_VERSION),
            kind = o.optString("kind", "card"),
            item = o.getString("item"),
            name = o.optString("name", ""),
            pinned = o.optBoolean("pinned", false),
            holder = o.optString("holder", ""),
            number = o.optString("number", ""),
            expMonth = o.optString("expMonth", ""),
            expYear = o.optString("expYear", ""),
            cvv = o.optString("cvv", ""),
            network = o.optString("network", ""),
            billingZip = o.opt("billingZip") as? String,
            extrasV = o.opt("extrasV") as? Int,
            notes = o.opt("notes") as? String,
            notesOmitted = o.opt("notesOmitted") as? Boolean,
            fields = o.optJSONArray("fields")?.objects(FillCustomField::fromJson),
            fieldsOmitted = o.opt("fieldsOmitted") as? Boolean,
        )
    }
}

data class FillIdentityEntry(
    val v: Int = VaultGeneratorContract.COPY_VERSION,
    val kind: String = "identity",
    val item: String,
    val name: String,
    val pinned: Boolean,
    val title: String = "",
    val firstName: String = "",
    val middleName: String = "",
    val lastName: String = "",
    val suffix: String = "",
    val birthDate: String = "",
    val username: String = "",
    val company: String = "",
    val jobTitle: String = "",
    val ssn: String = "",
    val passportNumber: String = "",
    val licenseNumber: String = "",
    val email: String = "",
    val phone: String = "",
    val address1: String = "",
    val address2: String = "",
    val address3: String = "",
    val city: String = "",
    val state: String = "",
    val postalCode: String = "",
    val country: String = "",
    val expires: String? = null,
    val extrasV: Int? = null,
    val notes: String? = null,
    val notesOmitted: Boolean? = null,
    val fields: List<FillCustomField>? = null,
    val fieldsOmitted: Boolean? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("v", v)
        put("kind", kind)
        put("item", item)
        put("name", name)
        put("pinned", pinned)
        put("title", title)
        put("firstName", firstName)
        put("middleName", middleName)
        put("lastName", lastName)
        put("suffix", suffix)
        put("birthDate", birthDate)
        put("username", username)
        put("company", company)
        put("jobTitle", jobTitle)
        put("ssn", ssn)
        put("passportNumber", passportNumber)
        put("licenseNumber", licenseNumber)
        put("email", email)
        put("phone", phone)
        put("address1", address1)
        put("address2", address2)
        put("address3", address3)
        put("city", city)
        put("state", state)
        put("postalCode", postalCode)
        put("country", country)
        put("expires", expires)
        put("extrasV", extrasV)
        put("notes", notes)
        put("notesOmitted", notesOmitted)
        put("fields", fields?.fieldArray())
        put("fieldsOmitted", fieldsOmitted)
    }

    companion object {
        fun fromJson(o: JSONObject) = FillIdentityEntry(
            v = o.optInt("v", VaultGeneratorContract.COPY_VERSION),
            kind = o.optString("kind", "identity"),
            item = o.getString("item"),
            name = o.optString("name", ""),
            pinned = o.optBoolean("pinned", false),
            title = o.optString("title", ""),
            firstName = o.optString("firstName", ""),
            middleName = o.optString("middleName", ""),
            lastName = o.optString("lastName", ""),
            suffix = o.optString("suffix", ""),
            birthDate = o.optString("birthDate", ""),
            username = o.optString("username", ""),
            company = o.optString("company", ""),
            jobTitle = o.optString("jobTitle", ""),
            ssn = o.optString("ssn", ""),
            passportNumber = o.optString("passportNumber", ""),
            licenseNumber = o.optString("licenseNumber", ""),
            email = o.optString("email", ""),
            phone = o.optString("phone", ""),
            address1 = o.optString("address1", ""),
            address2 = o.optString("address2", ""),
            address3 = o.optString("address3", ""),
            city = o.optString("city", ""),
            state = o.optString("state", ""),
            postalCode = o.optString("postalCode", ""),
            country = o.optString("country", ""),
            expires = o.opt("expires") as? String,
            extrasV = o.opt("extrasV") as? Int,
            notes = o.opt("notes") as? String,
            notesOmitted = o.opt("notesOmitted") as? Boolean,
            fields = o.optJSONArray("fields")?.objects(FillCustomField::fromJson),
            fieldsOmitted = o.opt("fieldsOmitted") as? Boolean,
        )
    }
}

data class FillCopyPayload(
    val v: Int = 1,
    val account: String,
    val updatedAt: Long,
    val items: List<FillLoginEntry>,
    val cards: List<FillCardEntry> = emptyList(),
    val identities: List<FillIdentityEntry> = emptyList(),
    val aliasConfig: FillAliasConfig? = null,
    val spaces: List<FillSpace> = emptyList(),
) {
    private fun checkSize() {
        require(items.size + cards.size + identities.size <= FillCrypto.MAX_ITEMS) { "too many items" }
    }

    fun toJson(): JSONObject = JSONObject().apply {
        checkSize()
        put("v", v)
        put("account", account)
        put("updatedAt", updatedAt)
        put("items", JSONArray().apply { items.forEach { put(it.toJson()) } })
        if (cards.isNotEmpty()) put("cards", JSONArray().apply { cards.forEach { put(it.toJson()) } })
        if (identities.isNotEmpty()) put("identities", JSONArray().apply { identities.forEach { put(it.toJson()) } })
        put("aliasConfig", aliasConfig?.toJson())
        if (spaces.isNotEmpty()) put("spaces", JSONArray().apply {
            spaces.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("shared", it.shared)) }
        })
    }

    companion object {
        fun fromJson(o: JSONObject, pending: Boolean = false) = FillCopyPayload(
            v = o.getInt("v"),
            account = o.getString("account"),
            updatedAt = o.getLong("updatedAt"),
            items = o.getJSONArray("items").objects(FillLoginEntry::fromJson),
            cards = o.optJSONArray("cards")?.objects(FillCardEntry::fromJson).orEmpty(),
            identities = o.optJSONArray("identities")?.objects(FillIdentityEntry::fromJson).orEmpty(),
            aliasConfig = o.optJSONObject("aliasConfig")?.let(FillAliasConfig::fromJson),
            spaces = if (!o.has("spaces")) emptyList() else o.getJSONArray("spaces").objects {
                FillSpace(requireNotNull(it.opt("id") as? String), requireNotNull(it.opt("name") as? String),
                    requireNotNull(it.opt("shared") as? Boolean))
            },
        ).also { payload ->
            payload.checkSize()
            val ids = payload.spaces.map { it.id }.toSet()
            require(ids.size == payload.spaces.size)
            for (entry in payload.items) {
                if (entry.touchesShared) require(entry.passkeys.isEmpty())
                if (!pending) {
                    require(entry.spaceId == "personal" || entry.spaceId in ids)
                    require(!entry.touchesShared || entry.canEdit)
                }
            }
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
