package app.privacynotes.phoneautofill

import android.content.Context
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.annotation.RequiresApi
import app.privacynotes.phoneautofill.AutofillUiChrome as Ui
import app.privacynotes.phoneautofill.VaultGeneratorContract as Contract
import kotlin.math.log2

// Stored strings have no generation settings. Mark the alphabet estimate
// separately from the generator's exact output count, and discount repeats.
internal fun savedStrengthMeter(context: Context, value: String): View {
    var size = 0
    if (value.any(Char::isUpperCase)) size += Contract.FULL_UPPERCASE.length
    if (value.any(Char::isLowerCase)) size += Contract.FULL_LOWERCASE.length
    if (value.any(Char::isDigit)) size += Contract.FULL_DIGITS.length
    if (value.any { !it.isLetterOrDigit() }) size += Contract.SYMBOLS.length
    val distinct = value.toSet().size
    val bits = minOf(value.length, distinct * 2) * log2(size.coerceAtLeast(1).toDouble())
    return Ui.buildStrengthMeter(context, bits, estimated = true)
}

internal fun LinearLayout.copyRow(
    label: String, value: String, hidden: Boolean = false, password: Boolean = false, mask: String = "••••••••",
    ink: Int? = null,
) {
    if (value.isEmpty()) return
    val c = context
    val block = Ui.column(c)
    block.addView(Ui.buildFieldLabel(c, label).apply { if (ink != null) setTextColor(ink) })
    val row = Ui.row(c)
    val display = TextView(c).apply {
        text = if (hidden) mask else value
        textSize = 15f
        setTextColor(ink ?: c.getColor(R.color.pn_vault_text))
        if (hidden) typeface = Typeface.MONOSPACE
        setPadding(0, Ui.dp(c, 6), Ui.dp(c, 6), Ui.dp(c, 6))
    }
    row.addView(display, LinearLayout.LayoutParams(0, -2, 1f))
    if (hidden) {
        var visible = false
        val show = c.getString(R.string.pn_af_show_password)
        val hide = c.getString(R.string.pn_af_hide_password)
        val reveal = Ui.buildSecondaryActionPill(c, "") {}.apply {
            val icon = c.getDrawable(android.R.drawable.ic_menu_view)?.mutate()
            icon?.setTint(c.getColor(R.color.pn_vault_accent))
            setCompoundDrawablesRelativeWithIntrinsicBounds(icon, null, null, null)
            contentDescription = "$show · $label"
        }
        reveal.setOnClickListener {
            visible = !visible
            display.text = when {
                !visible -> mask
                password -> Ui.colorizedPassword(c, value)
                else -> value
            }
            reveal.isSelected = visible
            reveal.contentDescription = (if (visible) hide else show) + " · " + label
        }
        row.addView(reveal)
    }
    val copy = { Ui.copySensitiveField(c, c.getString(R.string.pn_af_title), value) }
    row.addView(Ui.buildSecondaryActionPill(c, c.getString(R.string.pn_af_copy_field), copy))
    block.isFocusable = true
    block.setOnClickListener { copy() }
    block.addView(row)
    addView(block)
}

internal fun LinearLayout.showExtras(fields: List<FillCustomField>?, notes: String?) {
    if (!fields.isNullOrEmpty()) {
        addView(Ui.buildSectionHeader(context, context.getString(R.string.pn_af_custom_fields_label)))
        for (field in fields) {
            val label = if (field.type == "question") {
                context.getString(R.string.pn_af_field_type_question) + " · " + field.label
            } else field.label
            copyRow(label, field.value, hidden = field.type != "text")
        }
    }
    copyRow(context.getString(R.string.pn_af_notes_label), notes.orEmpty())
}

internal fun FillLoginEntry.badges(context: UnlockActivity) = buildList {
    context.provenance(this@badges)?.let(::add)
    if (passkeys.isNotEmpty()) add(context.getString(R.string.pn_af_badge_passkey))
    signIn?.let { add(context.getString(R.string.pn_af_sign_in_label) + " " + it) }
}

private fun copyCode(context: Context, raw: String) {
    TotpGenerator.withParams(raw) {
        Ui.copySensitiveTotp(context, TotpGenerator.generateCode(it, System.currentTimeMillis()))
    }
}

internal fun liveCode(context: Context, raw: String, compact: Boolean): View? {
    val period = TotpGenerator.withParams(raw) { it.period } ?: return null
    val code = TextView(context).apply {
        typeface = Typeface.MONOSPACE
        textSize = if (compact) 13f else 22f
        setTextColor(context.getColor(R.color.pn_vault_accent))
    }
    val bar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = period
        progressTintList = android.content.res.ColorStateList.valueOf(context.getColor(R.color.pn_vault_accent))
    }
    val block = Ui.column(context)
    block.addView(code)
    if (!compact) {
        block.addView(bar)
        block.setOnClickListener { copyCode(context, raw) }
    }
    block.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener, Runnable {
        private val handler = Handler(Looper.getMainLooper())
        private var previous = -1L
        override fun onViewAttachedToWindow(v: View) = run()
        override fun onViewDetachedFromWindow(v: View) = handler.removeCallbacks(this)
        override fun run() {
            val now = System.currentTimeMillis()
            val interval = now / 1000 / period
            if (interval != previous) {
                val current = TotpGenerator.withParams(raw) { TotpGenerator.generateCode(it, now) }
                code.text = context.getString(R.string.pn_af_badge_totp) + "  " + current
                previous = interval
            }
            bar.progress = period - (now / 1000 % period).toInt()
            val delay = if (compact) bar.progress * 1000L else 1000L
            handler.postDelayed(this, delay - now % 1000)
        }
    })
    return block
}

@RequiresApi(26)
internal class AutofillItemDetailSheet(private val host: UnlockActivity, private val back: () -> Unit) {
    fun show(entry: FillLoginEntry, fill: (() -> Unit)?, edit: (() -> Unit)?) {
        val content = Ui.column(host)
        val actions = Ui.row(host)
        fun action(label: String, primary: Boolean = false, click: () -> Unit) {
            val pill = Ui.buildSecondaryActionPill(host, label, click).apply {
                if (primary) {
                    background = Ui.roundedFill(Ui.color(host, R.color.pn_vault_accent_fill), Ui.dp(host, 12))
                    setTextColor(android.graphics.Color.WHITE)
                }
            }
            actions.addView(pill,
                LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = Ui.dp(host, 4) })
        }
        if (fill != null) action(host.getString(R.string.pn_af_fill_login), primary = true, click = fill)
        val otp = liveCode(host, entry.totp, compact = false)
        if (otp != null) action(host.getString(R.string.pn_af_copy_field) + " " + host.getString(R.string.pn_af_badge_totp)) {
            copyCode(host, entry.totp)
        }
        if (edit != null) action(host.getString(R.string.pn_af_edit), click = edit)
        content.addView(actions)
        SiteMatcher.matchableHost(entry.website)?.let { content.addView(Ui.buildFieldLabel(host, it)) }
        entry.badges(host).forEach { content.addView(Ui.buildPill(host, it)) }
        content.copyRow(host.getString(R.string.pn_af_username_label), entry.username)
        content.copyRow(host.getString(R.string.pn_af_password_label), entry.password, hidden = true, password = true)
        if (entry.password.isNotEmpty()) content.addView(savedStrengthMeter(host, entry.password))
        if (otp != null) content.addView(otp)
        entry.urls.forEach { content.copyRow(host.getString(R.string.pn_af_website_label), it) }
        content.copyRow(host.getString(R.string.pn_af_card_expiry_label), entry.expires.orEmpty())
        content.showExtras(entry.fields, entry.notes)
        host.showSheet(entry.name.ifEmpty { host.getString(R.string.pn_af_title) }, content, back)
    }
}
