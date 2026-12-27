package app.privacynotes.phoneautofill

import android.content.res.ColorStateList
import android.graphics.Typeface
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.core.widget.doAfterTextChanged
import app.privacynotes.phoneautofill.AutofillUiChrome as Ui
import app.privacynotes.phoneautofill.FillVaultGenerator as Gen
import app.privacynotes.phoneautofill.VaultGeneratorContract as Contract

@RequiresApi(26)
internal class AutofillGeneratorSheet(
    private val host: UnlockActivity,
    private val isPro: Boolean,
    private val site: String?,
    config: FillAliasConfig?,
    private val back: () -> Unit,
    private val use: ((String) -> Unit)?,
) {
    enum class Mode(val label: Int) {
        PASSWORD(R.string.pn_af_mode_password), PASSPHRASE(R.string.pn_af_mode_passphrase),
        USERNAME(R.string.pn_af_mode_username), ALIAS(R.string.pn_af_mode_alias)
    }

    private var mode = Mode.PASSWORD
    private var password = FillPasswordGenerator.Options()
    private var phrase = Gen.Phrase()
    private var username = Gen.Username()
    private var alias = config ?: FillAliasConfig()
    private val controls = Ui.column(host)
    private val meter = Ui.column(host)
    private val actions = Ui.row(host)
    private val output = TextView(host).apply {
        typeface = Typeface.MONOSPACE
        textSize = 19f
        setTextColor(host.getColor(R.color.pn_vault_text))
        background = Ui.surface(host)
        textDirection = View.TEXT_DIRECTION_LTR
        val inset = Ui.dp(host, 14)
        setPadding(inset, inset, inset, inset)
    }
    private var value = ""

    fun show(start: Mode) {
        mode = start
        val content = Ui.column(host)
        content.addView(Ui.chips(host, Mode.entries.map { host.getString(it.label) }, setOf(start.ordinal)) {
            mode = Mode.entries[it]
            configure()
        })
        content.addView(output)
        content.addView(meter)
        content.addView(controls)
        fun action(label: Int, click: () -> Unit) {
            actions.addView(Ui.buildSecondaryActionPill(host, host.getString(label), click),
                LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = Ui.dp(host, 4) })
        }
        action(R.string.pn_af_regenerate) { refresh() }
        action(R.string.pn_af_copy_field) { Ui.copySensitiveField(host, host.getString(mode.label), value) }
        if (use != null) action(R.string.pn_af_use_value) {
            back()
            use.invoke(value)
        }
        configure()
        host.showSheet(host.getString(R.string.pn_af_generator_title), content, back, site, actions)
    }

    private fun refresh() {
        var bits: Double? = null
        val locked = mode == Mode.PASSPHRASE && !isPro
        value = when (mode) {
            Mode.PASSWORD -> {
                bits = Gen.passwordBits(password)
                Gen.generatePassword(password)
            }
            Mode.PASSPHRASE -> if (locked) "" else {
                bits = Gen.passphraseBits(phrase)
                Gen.generatePassphrase(phrase)
            }
            Mode.USERNAME -> Gen.generateUsername(username)
            Mode.ALIAS -> Gen.generateAlias(alias, site)
        }
        output.visibility = if (locked) View.GONE else View.VISIBLE
        output.text = if (bits != null) Ui.colorizedPassword(host, value) else value
        output.hint = if (value.isEmpty()) host.getString(R.string.pn_af_alias_not_set_up) else null
        output.setHintTextColor(host.getColor(R.color.pn_vault_text_muted))
        output.textSize = if (value.isEmpty()) 14f else 19f
        meter.removeAllViews()
        bits?.let { meter.addView(Ui.buildStrengthMeter(host, it)) }
        actions.visibility = if (value.isEmpty()) View.GONE else View.VISIBLE
    }

    private fun configure() {
        controls.removeAllViews()
        when (mode) {
            Mode.PASSWORD -> passwordControls()
            Mode.PASSPHRASE -> phraseControls()
            Mode.USERNAME -> usernameControls()
            Mode.ALIAS -> aliasControls()
        }
        refresh()
    }

    private fun label(id: Int) = Ui.buildFieldLabel(host, host.getString(id)).also { controls.addView(it) }

    private fun choice(labels: List<String>, selected: Int, change: (Int) -> Unit) {
        controls.addView(Ui.chips(host, labels, setOf(selected)) {
            change(it)
            refresh()
        })
    }

    private fun toggle(id: Int, checked: Boolean, change: (Boolean) -> Unit) {
        controls.addView(CheckBox(host).apply {
            text = host.getString(id).replace("{{site}}", Gen.extractSiteTag(site)).replace(" ()", "")
            setTextColor(host.getColor(R.color.pn_vault_text_soft))
            buttonTintList = ColorStateList.valueOf(host.getColor(R.color.pn_vault_accent))
            isChecked = checked
            setOnCheckedChangeListener { _, enabled ->
                change(enabled)
                refresh()
            }
        })
    }

    private fun slider(id: Int, range: IntRange, current: Int, change: (Int) -> Unit) {
        val heading = label(id)
        fun update(n: Int) { heading.text = host.getString(id) + "  " + n }
        update(current)
        controls.addView(SeekBar(host).apply {
            min = range.first
            max = range.last
            progress = current
            val accent = ColorStateList.valueOf(host.getColor(R.color.pn_vault_accent))
            thumbTintList = accent
            progressTintList = accent
            contentDescription = host.getString(id)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) = Unit
                override fun onStopTrackingTouch(bar: SeekBar) = Unit
                override fun onProgressChanged(bar: SeekBar, n: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    update(n)
                    change(n)
                    refresh()
                }
            })
        })
    }

    private fun passwordControls() {
        slider(R.string.pn_af_length_label, Contract.PASSWORD_LENGTH_MIN..Contract.PASSWORD_LENGTH_MAX, password.length) {
            password = password.copy(length = it)
        }
        val lengths = listOf(12, 16, 20)
        val flags = listOf(password.includeUppercase, password.includeLowercase, password.includeDigits, password.includeSymbols)
        val pin = flags == listOf(false, false, true, false)
        controls.addView(Ui.chips(host, lengths.map(Int::toString) + host.getString(R.string.pn_af_pin_preset), emptySet()) {
            password = when {
                it == lengths.size -> FillPasswordGenerator.Options(6, false, false, true, false)
                pin -> FillPasswordGenerator.Options(lengths[it])
                else -> password.copy(length = lengths[it])
            }
            configure()
        })
        val labels = listOf("A-Z", "a-z", "0-9", Contract.SYMBOLS)
        controls.addView(Ui.chips(host, labels, flags.indices.filter { flags[it] }.toSet(), multiple = true) {
            password = when (it) {
                0 -> password.copy(includeUppercase = !password.includeUppercase)
                1 -> password.copy(includeLowercase = !password.includeLowercase)
                2 -> password.copy(includeDigits = !password.includeDigits)
                else -> password.copy(includeSymbols = !password.includeSymbols)
            }
            configure()
        })
        if (!pin) toggle(R.string.pn_af_avoid_ambiguous_label, password.avoidAmbiguous) {
            password = password.copy(avoidAmbiguous = it)
        }
    }

    private fun separators(values: List<String>, current: String, change: (String) -> Unit) {
        label(R.string.pn_af_separator_label)
        val labels = values.map {
            when (it) {
                " " -> host.getString(R.string.pn_af_separator_space)
                "" -> host.getString(R.string.pn_af_separator_none)
                else -> it
            }
        }
        choice(labels, values.indexOf(current)) { change(values[it]) }
    }

    private fun stepper(id: Int, initial: Int, change: (Int) -> Unit) {
        var n = initial
        val row = Ui.row(host)
        val count = Ui.buildFieldLabel(host, n.toString()).apply {
            gravity = Gravity.CENTER
            minWidth = Ui.dp(host, 42)
        }
        fun step(delta: Int) = Ui.buildSecondaryActionPill(host, if (delta > 0) "+" else "-") {
            n = (n + delta).coerceIn(0, Contract.EXACT_COUNT_MAX)
            count.text = n.toString()
            change(n)
            refresh()
        }.apply { minWidth = Ui.dp(host, 42) }
        row.addView(Ui.buildFieldLabel(host, host.getString(id)), LinearLayout.LayoutParams(0, -2, 1f))
        row.addView(step(-1))
        row.addView(count)
        row.addView(step(1))
        controls.addView(row, LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(host, 6) })
    }

    private fun phraseControls() {
        if (!isPro) {
            controls.addView(Ui.column(host).apply {
                background = Ui.surface(host)
                val pad = Ui.dp(host, 16)
                setPadding(pad, pad, pad, pad)
                addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_passphrase_pro_title)).apply {
                    textSize = 17f
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(host.getColor(R.color.pn_vault_pro))
                })
                addView(Ui.buildFieldLabel(host, host.getString(R.string.pn_af_passphrase_pro_offline_hint)))
            })
            return
        }
        slider(R.string.pn_af_words_label, Contract.PASSPHRASE_WORDS_MIN..Contract.PASSPHRASE_WORDS_MAX, phrase.words) {
            phrase = phrase.copy(words = it)
        }
        separators(Contract.PASSPHRASE_SEPARATORS, phrase.separator) { phrase = phrase.copy(separator = it) }
        label(R.string.pn_af_capitalize_label)
        val modes = listOf(R.string.pn_af_capitalize_off, R.string.pn_af_capitalize_one, R.string.pn_af_capitalize_all,
            R.string.pn_af_capitalize_upper, R.string.pn_af_capitalize_random)
        choice(modes.map(host::getString), phrase.capitalize.ordinal) {
            phrase = phrase.copy(capitalize = Gen.Capitalize.entries[it])
        }
        stepper(R.string.pn_af_digits_label, phrase.digits) { phrase = phrase.copy(digits = it) }
        stepper(R.string.pn_af_symbols_label, phrase.symbols) { phrase = phrase.copy(symbols = it) }
    }

    private fun usernameControls() {
        slider(R.string.pn_af_words_label, Contract.USERNAME_WORDS_MIN..Contract.USERNAME_WORDS_MAX, username.words) {
            username = username.copy(words = it)
        }
        separators(Contract.USERNAME_SEPARATORS, username.separator) { username = username.copy(separator = it) }
        toggle(R.string.pn_af_capitalize_words, username.capitalize) { username = username.copy(capitalize = it) }
        toggle(R.string.pn_af_add_number, username.number) { username = username.copy(number = it) }
        toggle(R.string.pn_af_add_symbol, username.symbol) { username = username.copy(symbol = it) }
    }

    private fun aliasControls() {
        val plus = alias.style == "plus"
        val labels = listOf(R.string.pn_af_alias_plus, R.string.pn_af_alias_catch_all)
        controls.addView(Ui.chips(host, labels.map(host::getString), setOf(if (plus) 0 else 1)) {
            alias = alias.copy(style = Gen.AliasStyle.entries[it].name.lowercase())
            configure()
        })
        label(if (plus) R.string.pn_af_alias_email_label else R.string.pn_af_alias_domain_label)
        val hint = if (plus) R.string.pn_af_alias_email_placeholder else R.string.pn_af_alias_domain_placeholder
        controls.addView(Ui.buildTextInput(host, if (plus) alias.email else alias.domain,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, host.getString(hint)).apply {
            filters = arrayOf(InputFilter.LengthFilter(Contract.USERNAME_ALIAS_MAX))
            doAfterTextChanged {
                alias = if (plus) alias.copy(email = it.toString()) else alias.copy(domain = it.toString())
                refresh()
            }
        })
        toggle(R.string.pn_af_alias_use_site, alias.useSite) { alias = alias.copy(useSite = it) }
        toggle(R.string.pn_af_alias_random, alias.random) { alias = alias.copy(random = it) }
    }
}
