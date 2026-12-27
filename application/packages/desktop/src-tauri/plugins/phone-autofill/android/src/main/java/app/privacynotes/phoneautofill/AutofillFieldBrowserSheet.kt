package app.privacynotes.phoneautofill

import android.graphics.Color
import android.graphics.Typeface
import android.view.View
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.RequiresApi
import app.privacynotes.phoneautofill.AutofillUiChrome as Ui
import app.privacynotes.phoneautofill.ParsedFieldKind as Kind
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Locale

private fun joined(vararg values: String, separator: String = " ") =
    values.filter(String::isNotBlank).joinToString(separator)

private val FillCardEntry.masked get() = "••••  ••••  ••••  " + number.filter(Char::isDigit).takeLast(4)
private val FillCardEntry.month get() = expMonth.takeIf(String::isNotBlank)?.padStart(2, '0').orEmpty()
private val FillCardEntry.expiry get() = joined(month, expYear.takeLast(2), separator = "/")
private val FillIdentityEntry.fullName get() = joined(title, firstName, middleName, lastName, suffix)
private val FillIdentityEntry.street get() = joined(address1, address2, address3, separator = "\n")
private val FillIdentityEntry.address get() = joined(street, joined(city, state, postalCode), country, separator = "\n")

internal fun FillCardEntry.fieldValue(field: ParsedField): String = when (field.kind) {
    Kind.CARD_NUMBER -> number.filter(Char::isDigit)
    Kind.CARD_HOLDER -> holder
    Kind.CARD_CVV -> cvv
    Kind.CARD_DATE -> when {
        month.isEmpty() || expYear.isEmpty() -> ""
        field.maxLength == 4 -> month + expYear.takeLast(2)
        field.maxLength == 7 -> "$month/" + fullYear(expYear)
        else -> expiry
    }
    Kind.CARD_MONTH -> month
    Kind.CARD_YEAR -> if (field.maxLength == 2) expYear.takeLast(2) else fullYear(expYear)
    Kind.POSTAL_CODE -> billingZip.orEmpty()
    else -> ""
}

private fun fullYear(raw: String) = if (raw.length == 2) "20$raw" else raw

internal fun FillIdentityEntry.fieldValue(field: ParsedField): String = when (field.kind) {
    Kind.NAME -> fullName
    Kind.FIRST_NAME -> firstName
    Kind.LAST_NAME -> lastName
    Kind.EMAIL -> email
    Kind.PHONE -> phone
    Kind.ADDRESS -> address
    Kind.STREET -> street
    Kind.LINE1 -> address1
    Kind.LINE2 -> address2
    Kind.LINE3 -> address3
    Kind.CITY -> city
    Kind.STATE -> state
    Kind.POSTAL_CODE -> postalCode
    Kind.COUNTRY -> country
    Kind.COMPANY -> company
    else -> ""
}

internal fun ParsedField.optionIndex(value: String): Int {
    val choices = mutableSetOf(value)
    if (kind == Kind.CARD_MONTH) {
        val m = value.toIntOrNull()?.takeIf { it in 1..12 } ?: return -1
        choices.add(m.toString())
        for (locale in listOf(Locale.getDefault(), Locale.ENGLISH)) {
            val names = DateFormatSymbols.getInstance(locale)
            choices.add(names.months[m - 1])
            choices.add(names.shortMonths[m - 1])
        }
    }
    if (kind == Kind.CARD_YEAR) choices.add(value.takeLast(2))
    return options.indexOfFirst { option -> choices.any { it.equals(option.trim(), true) } }
}

@RequiresApi(26)
private fun ParsedField.asValue(value: String): AutofillValue? {
    if (value.isBlank()) return null
    return when (autofillType) {
        View.AUTOFILL_TYPE_LIST -> optionIndex(value).takeIf { it >= 0 }?.let(AutofillValue::forList)
        View.AUTOFILL_TYPE_DATE -> {
            if (kind != Kind.CARD_DATE) return null
            val month = value.take(2).toIntOrNull()?.takeIf { it in 1..12 } ?: return null
            val year = fullYear(value.takeLast(2)).toIntOrNull() ?: return null
            val calendar = Calendar.getInstance().apply {
                clear()
                set(year, month - 1, 1, 12, 0)
            }
            AutofillValue.forDate(calendar.timeInMillis)
        }
        View.AUTOFILL_TYPE_TEXT -> AutofillValue.forText(value)
        else -> null
    }
}

@RequiresApi(26)
internal class AutofillFieldBrowserSheet(
    private val host: UnlockActivity,
    private val targets: List<ParsedField>,
    private val back: () -> Unit,
) {
    private fun LinearLayout.fillAction(label: Int, lookup: (ParsedField) -> String) {
        val values = linkedMapOf<AutofillId, AutofillValue>()
        for (field in targets) {
            val id = field.autofillId ?: continue
            values[id] = field.asValue(lookup(field)) ?: continue
        }
        if (values.isNotEmpty()) addView(Ui.buildPrimaryButton(host, host.getString(label)) {
            host.completeFields(values)
        })
    }

    fun cards(list: LinearLayout, entries: List<FillCardEntry>, query: String, only: Boolean) {
        val matches = entries.asSequence().filter {
            joined(it.name, it.holder, it.network, it.number.takeLast(4)).contains(query, true)
        }.take(80).toList()
        if (matches.isEmpty() && !only) return
        list.addView(Ui.buildSectionHeader(host, host.getString(R.string.pn_af_filter_cards)))
        if (matches.isEmpty()) list.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_no_cards)))
        matches.forEach { card ->
            list.addView(Ui.buildLoginTile(host, card.name.ifBlank { card.network }, card.masked, false) { showCard(card) })
        }
    }

    fun identities(list: LinearLayout, entries: List<FillIdentityEntry>, query: String, only: Boolean) {
        val matches = entries.asSequence().filter {
            joined(it.name, it.fullName, it.email, it.phone, it.company, it.city).contains(query, true)
        }.take(80).toList()
        if (matches.isEmpty() && !only) return
        list.addView(Ui.buildSectionHeader(host, host.getString(R.string.pn_af_filter_identities)))
        if (matches.isEmpty()) list.addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_no_identities)))
        matches.forEach { person ->
            list.addView(Ui.buildLoginTile(host, person.name.ifBlank { person.fullName }, person.email.ifBlank { person.phone }, false) {
                showIdentity(person)
            })
        }
    }

    private fun LinearLayout.parts(label: Int, vararg values: String) {
        val parts = values.filter(String::isNotBlank)
        if (parts.size < 2) return
        val row = Ui.row(host)
        for (part in parts) {
            row.addView(Ui.buildSecondaryActionPill(host, part) {
                Ui.copySensitiveField(host, host.getString(label), part)
            }, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = Ui.dp(host, 4) })
        }
        addView(HorizontalScrollView(host).apply { addView(row) })
    }

    private fun showCard(card: FillCardEntry) {
        val content = Ui.column(host)
        val header = Ui.column(host).apply {
            background = Ui.roundedFill(VaultPaletteTokens.DEFAULT_DARK.surface2, Ui.dp(host, 16)).apply {
                setStroke(Ui.dp(host, 2), host.getColor(R.color.pn_vault_brand_blue))
            }
            val inset = Ui.dp(host, 16)
            setPadding(inset, inset, inset, inset)
        }
        fun line(text: String, size: Float) {
            if (text.isBlank()) return
            header.addView(TextView(host).apply {
                this.text = text
                textSize = size
                setTextColor(Color.WHITE)
                typeface = Typeface.MONOSPACE
                setPadding(0, Ui.dp(host, 4), 0, Ui.dp(host, 4))
                setOnClickListener { Ui.copySensitiveField(host, host.getString(R.string.pn_af_filter_cards), text) }
            })
        }
        line(card.network, 14f)
        header.copyRow(host.getString(R.string.pn_af_card_number_label), card.number, hidden = true,
            mask = card.masked, ink = Color.WHITE)
        line(card.holder, 14f)
        line(card.expiry, 14f)
        content.addView(header)
        if (targets.any { it.kind.isCard && card.fieldValue(it).isNotEmpty() }) {
            content.fillAction(R.string.pn_af_fill_card, card::fieldValue)
        }
        content.copyRow(host.getString(R.string.pn_af_card_holder_label), card.holder)
        content.copyRow(host.getString(R.string.pn_af_card_expiry_label), card.expiry)
        content.parts(R.string.pn_af_card_expiry_label, card.month, card.expYear)
        content.copyRow(host.getString(R.string.pn_af_card_cvv_label), card.cvv, hidden = true)
        content.copyRow(host.getString(R.string.pn_af_card_billing_zip_label), card.billingZip.orEmpty())
        content.showExtras(card.fields, card.notes)
        host.showSheet(card.name.ifBlank { card.network }, content, back)
    }

    private fun showIdentity(person: FillIdentityEntry) {
        val content = Ui.column(host)
        content.fillAction(R.string.pn_af_fill_address, person::fieldValue)
        fun field(label: Int, value: String, hidden: Boolean = false) {
            content.copyRow(host.getString(label), value, hidden)
        }
        field(R.string.pn_af_field_name, person.fullName)
        content.parts(R.string.pn_af_field_name, person.title, person.firstName, person.middleName, person.lastName, person.suffix)
        field(R.string.pn_af_identity_email_label, person.email)
        field(R.string.pn_af_identity_phone_label, person.phone)
        field(R.string.pn_af_identity_address_label, person.address)
        content.parts(R.string.pn_af_identity_address_label, person.address1, person.address2, person.address3,
            person.city, person.state, person.postalCode, person.country)
        field(R.string.pn_af_identity_company_label, person.company)
        if (person.jobTitle.isNotEmpty()) field(R.string.pn_af_identity_company_label, person.jobTitle)
        field(R.string.pn_af_identity_birth_date_label, person.birthDate)
        field(R.string.pn_af_username_label, person.username)
        field(R.string.pn_af_identity_ssn_label, person.ssn, true)
        field(R.string.pn_af_identity_passport_label, person.passportNumber, true)
        field(R.string.pn_af_identity_license_label, person.licenseNumber, true)
        field(R.string.pn_af_card_expiry_label, person.expires.orEmpty())
        content.showExtras(person.fields, person.notes)
        host.showSheet(person.name.ifBlank { person.fullName }, content, back)
    }
}
