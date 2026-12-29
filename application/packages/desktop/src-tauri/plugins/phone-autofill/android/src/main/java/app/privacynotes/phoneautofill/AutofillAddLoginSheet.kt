package app.privacynotes.phoneautofill

import android.text.InputFilter
import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import androidx.annotation.RequiresApi
import androidx.core.widget.doAfterTextChanged
import app.privacynotes.phoneautofill.AutofillGeneratorSheet.Mode
import app.privacynotes.phoneautofill.AutofillUiChrome as Ui
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

private val FillLoginEntry.canEditNotes get() = extrasV == 1 && notesOmitted != true
private val FillLoginEntry.canEditFields get() = extrasV == 1 && fieldsOmitted != true &&
    fields.orEmpty().all { it.type in fieldTypes }
private val fieldTypes = listOf("text", "hidden", "question")
internal val FillLoginEntry.website get() = urls.firstOrNull {
    it.startsWith("https://", true) || it.startsWith("http://", true)
}.orEmpty()

internal data class LoginDraft(
    val name: String,
    val website: String,
    val username: String,
    val password: String,
    val notes: String,
    val fields: List<FillCustomField>,
    val destination: FillSpace? = null,
) {
    fun applyTo(old: FillLoginEntry?, rowId: String, appUri: String?): FillLoginEntry {
        require(name.length <= 1000 && username.length <= 1000 && password.length <= 1000)
        require(website.length <= 4096 && notes.length <= 10000 && fields.size <= 50)
        require(fields == old?.fields || fields.all {
            it.type in fieldTypes && it.label.length <= 200 && it.value.length <= 4000 &&
                (it.value.isEmpty() || it.label.isNotBlank())
        })
        val urls = buildList {
            if (old != null && website == old.website) addAll(old.urls)
            else {
                if (website.isNotEmpty()) add(website)
                if (old != null) addAll((old.urls - old.website).filterNot { it == website })
            }
            if (appUri != null && none { it.equals(appUri, ignoreCase = true) }) add(appUri)
        }
        if (old == null) {
            require(password.isNotEmpty() || username.isNotEmpty())
            return FillLoginEntry(item = "pending:$rowId", name = name, pinned = false, username = username,
                password = password, totp = "", urls = urls, extrasV = 1, notes = notes, fields = fields,
                spaceId = destination?.id ?: "personal")
        }
        require(old.canEdit && (destination == null || old.allowsDestination(destination)))
        // Keep Android app-bound logins (unverified RP ID under D10) off web origins (FillVaultGeneratorTest).
        require(website == old.website || !CredManVerifier.isAppBoundLogin(old))
        return old.copy(name = name, username = username, password = password, spaceId = destination?.id ?: old.spaceId,
            urls = urls,
            notes = if (old.canEditNotes && notes != old.notes.orEmpty()) notes else old.notes,
            fields = if (old.canEditFields && fields != old.fields.orEmpty()) fields else old.fields)
    }
}

// Reserve the
// sequence and sign the complete delta under the same lock as the write.
internal fun FillStore.queueLogin(
    meta: FillMeta, key: ByteArray, draft: LoginDraft, old: FillLoginEntry?, appUri: String?,
): FillLoginEntry = synchronized(FillStore.STORE_LOCK) {
    val account = requireNotNull(meta.account)
    val current = requireNotNull(readMeta())
    require(current.account == account && current.inboxPublicB64 == meta.inboxPublicB64 &&
        !current.wipedByLockout && !current.suspendedByPhraseChange && copyFile.isFile)
    val id = UUID.randomUUID().toString()
    if (old != null) require(draft.website == old.website || !CredManVerifier.isAppBoundLogin(old))
    val next = draft.applyTo(old, id, appUri)
    if (next == old) return@synchronized next
    val kind = if (old == null) "login" else "loginedit"
    val json = JSONObject().apply {
        put("v", 1)
        put("id", id)
        if (old == null) {
            put("name", next.name)
            put("url", draft.website)
            put("username", next.username)
            put("password", next.password)
            put("notes", next.notes)
            put("fields", next.fields?.fieldArray())
            if (appUri != null) put("extraUrls", JSONArray().put(appUri))
        } else {
            put("item", old.item)
            put("base", JSONObject().apply {
                put("name", PasskeyAuthenticator.clipUtf16(old.name, 1000))
                put("username", PasskeyAuthenticator.clipUtf16(old.username, 1000))
                put("url", old.website.takeIf { it.length <= 4096 }.orEmpty())
            })
            put("set", JSONObject().apply {
                if (next.name != old.name) put("name", next.name)
                if (next.username != old.username) put("username", next.username)
                if (next.password != old.password) put("password", next.password)
                if (draft.website != old.website) put("url", draft.website)
                if (next.notes != old.notes) put("notes", next.notes)
            })
            if (appUri != null && appUri in next.urls && appUri !in old.urls) put("addExtraUrls", JSONArray().put(appUri))
            if (next.fields != old.fields) put("setFields", next.fields.orEmpty().fieldArray())
            put("addPasskeys", JSONArray())
            put("queuedAt", nextEditSequence())
        }
        if (next.spaceId != (old?.spaceId ?: "personal")) put("spaceId", next.spaceId)
        if (old?.shared == true) put("sourceSpaceId", old.spaceId)
        if (old != null || next.shared) {
            put("phoneProof", FillCrypto.phoneLoginEditProof(key, account, id, old?.item ?: id, this))
        }
    }
    val bytes = json.toString().toByteArray()
    var padded: ByteArray? = null
    try {
        // Leave space for the base64 envelope in FillStore's 512 KiB outbox record.
        padded = FillCrypto.padJsonBytes(bytes, maxBytes = 380 * 1024)
        val wire = FillCrypto.sealInbox(padded, PnBase64.decode(requireNotNull(meta.inboxPublicB64)), account, id, kind)
        writeOutboxItem(id, kind, wire)
    } finally {
        FillCrypto.zeroize(bytes)
        FillCrypto.zeroize(padded)
    }
    // The outbox is authoritative. A cache failure must never queue a duplicate save.
    runCatching { upsertPendingLogin(next, key, account) }
    next
}

@RequiresApi(26)
internal class AutofillAddLoginSheet(
    private val host: UnlockActivity,
    private val old: FillLoginEntry?,
    private val spaces: List<FillSpace>,
    private val back: () -> Unit,
    private val save: (LoginDraft) -> Boolean,
) {
    private val form = Ui.column(host)
    private val fields = Ui.column(host)
    private class FieldEditor(val label: EditText, val read: () -> FillCustomField)
    private val editors = mutableListOf<FieldEditor>()
    private val extras = Ui.column(host)
    private val types = listOf(R.string.pn_af_field_type_text, R.string.pn_af_field_type_hidden, R.string.pn_af_field_type_question)

    private fun input(value: String, max: Int, variation: Int = 0, hint: String? = null) =
        Ui.buildTextInput(host, value, InputType.TYPE_CLASS_TEXT or variation, hint).apply {
            filters = arrayOf(InputFilter.LengthFilter(max))
        }

    private fun labelled(label: Int, button: Int, action: () -> Unit) {
        form.addView(Ui.row(host).apply {
            addView(Ui.buildFieldLabel(host, host.getString(label)), LinearLayout.LayoutParams(0, -2, 1f))
            addView(Ui.buildSecondaryActionPill(host, host.getString(button), action))
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(host, 8) })
    }

    private fun addField(field: FillCustomField) {
        if (editors.size == 50) return
        val group = Ui.column(host)
        var type = field.type
        val label = input(field.label, 200, hint = host.getString(R.string.pn_af_field_label_placeholder))
        val value = input(field.value, 4000, hint = host.getString(R.string.pn_af_field_value_placeholder))
        fun mask() {
            value.inputType = privateTextType(InputType.TYPE_CLASS_TEXT or
                if (type == "text") InputType.TYPE_TEXT_VARIATION_NORMAL else InputType.TYPE_TEXT_VARIATION_PASSWORD)
            value.transformationMethod = if (type == "text") null else PasswordTransformationMethod.getInstance()
        }
        mask()
        val editor = FieldEditor(label) { FillCustomField(type, label.text.toString(), value.text.toString()) }
        editors.add(editor)
        group.addView(Ui.chips(host, types.map(host::getString), setOf(fieldTypes.indexOf(type))) {
            type = fieldTypes[it]
            mask()
        })
        group.addView(label)
        group.addView(value)
        group.addView(Ui.buildSecondaryActionPill(host, host.getString(R.string.pn_af_remove)) {
            editors.remove(editor)
            fields.removeView(group)
        }.apply { setTextColor(host.getColor(R.color.pn_vault_danger)) })
        fields.addView(group)
        if (field.label.isEmpty()) label.requestFocus()
    }

    private fun optionalFields(): EditText? {
        val canNotes = old == null || old.canEditNotes
        val canFields = old == null || old.canEditFields
        if (!canNotes && !canFields) return null
        if (old == null) {
            extras.visibility = View.GONE
            form.addView(Ui.buildSecondaryActionPill(host, host.getString(R.string.pn_af_optional_section)) {
                extras.visibility = if (extras.visibility == View.GONE) View.VISIBLE else View.GONE
            })
        }
        form.addView(extras)
        if (canFields) {
            extras.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_custom_fields_label)))
            extras.addView(fields)
            old?.fields?.forEach(::addField)
            extras.addView(Ui.buildSecondaryActionPill(host, "+ " + host.getString(R.string.pn_af_add_custom_field)) {
                addField(FillCustomField("text", "", ""))
            })
        }
        if (!canNotes) return null
        extras.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_notes_label)))
        return input(old?.notes.orEmpty(), 10000, hint = host.getString(R.string.pn_af_notes_placeholder)).apply {
            isSingleLine = false
            minLines = 3
            maxLines = 8
            extras.addView(this)
        }
    }

    fun show(initialName: String, initialWebsite: String, initialUsername: String, appLabel: String?, initialPassword: String = "") {
        val appBound = old != null && CredManVerifier.isAppBoundLogin(old)
        val lockedAppLabel = appLabel ?: if (appBound) {
            old.urls.firstNotNullOfOrNull { u ->
                u.removePrefix("androidapp://").substringBefore('#').takeIf { u.startsWith("androidapp://") && it.isNotBlank() }
            } ?: old.urls.firstOrNull { it.isNotBlank() }
        } else null
        val name = input(initialName, 1000)
        val url = input(initialWebsite, 4096, InputType.TYPE_TEXT_VARIATION_URI)
        val username = input(initialUsername, 1000, InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        val password = Ui.buildRevealablePasswordInput(host, old?.password ?: initialPassword)
        val destination = Ui.LoginDestination(host, spaces)
        destination.reset(old)
        form.addView(destination.view)
        form.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_field_name)))
        form.addView(name)
        form.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_website_label)))
        if (lockedAppLabel == null) form.addView(url) else form.addView(Ui.buildPill(host, lockedAppLabel))
        labelled(R.string.pn_af_username_label, R.string.pn_af_mode_alias) {
            host.openGenerator(url.text.toString(), Mode.ALIAS) { username.setText(it) }
        }
        form.addView(username)
        labelled(R.string.pn_af_password_label, R.string.pn_af_generator_title) {
            host.openGenerator(url.text.toString(), Mode.PASSWORD) { password.input.setText(it) }
        }
        form.addView(password.container)
        val meter = Ui.column(host)
        form.addView(meter)
        val notes = optionalFields()
        val failure = Ui.buildFieldLabel(host, host.getString(android.R.string.dialog_alert_title) + " · " +
            host.getString(R.string.pn_af_save_button)).apply {
            visibility = View.GONE
            setTextColor(host.getColor(R.color.pn_vault_danger))
        }
        val submit = Ui.buildPrimaryButton(host, host.getString(R.string.pn_af_save)) {
            val rawUrl = if (lockedAppLabel != null) old?.website.orEmpty() else url.text.toString().trim()
            val website = if (old != null && rawUrl == old.website) rawUrl else SaveActivity.normalizeWebUrl(rawUrl)
            if (rawUrl.isNotEmpty() && website.isEmpty()) {
                url.error = host.getString(R.string.pn_af_website_label)
                url.requestFocus()
                return@buildPrimaryButton
            }
            val entered = editors.map { it.read() }
            val bad = entered.indexOfFirst { it.value.isNotEmpty() && it.label.isBlank() }
            if (bad >= 0) {
                extras.visibility = View.VISIBLE
                val label = editors[bad].label
                label.error = host.getString(R.string.pn_af_field_label_placeholder)
                label.requestFocus()
                return@buildPrimaryButton
            }
            val title = if (old == null) name.text.toString().trim().ifEmpty {
                SiteMatcher.matchableHost(website) ?: initialName.ifBlank { username.text.toString() }
            } else name.text.toString()
            val draft = LoginDraft(title, website, username.text.toString(), password.input.text.toString(),
                notes?.text?.toString().orEmpty(), entered)
            destination.submit { if (!save(draft.copy(destination = it))) failure.visibility = View.VISIBLE }
        }
        fun refresh() {
            val value = password.input.text.toString()
            meter.removeAllViews()
            if (value.isNotEmpty()) meter.addView(savedStrengthMeter(host, value))
            submit.setText(if (old == null && host.canFillNewLogin(username.text.toString())) R.string.pn_af_save_and_fill
                else R.string.pn_af_save)
            submit.isEnabled = (old != null || value.isNotEmpty()) && !password.isTooLong()
            submit.alpha = if (submit.isEnabled) 1f else 0.5f
        }
        username.doAfterTextChanged { refresh() }
        password.input.doAfterTextChanged { refresh() }
        refresh()
        val title = if (old == null) R.string.pn_af_add_login else R.string.pn_af_edit_login_title
        host.showSheet(host.getString(title), form, back, footer = Ui.column(host).apply {
            addView(failure)
            addView(submit)
        })
    }
}
