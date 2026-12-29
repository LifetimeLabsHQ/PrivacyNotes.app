package app.privacynotes.phoneautofill

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.SystemClock
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.TextUtils
import android.text.TextWatcher
import android.text.style.ForegroundColorSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.text.method.HideReturnsTransformationMethod
import android.text.method.PasswordTransformationMethod
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.util.Locale

internal fun obscuredTouch(flags: Int, sdk: Int): Boolean =
    (flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0 ||
        (sdk >= Build.VERSION_CODES.Q && (flags and MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED) != 0)

// Keep FLAG_SECURE unconditional in release builds; lift only when Android marks the APK debuggable for local debugging.
internal fun shouldApplyFlagSecure(appFlags: Int): Boolean =
    (appFlags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) == 0

internal fun applyAutofillFlagSecure(activity: android.app.Activity) {
    if (shouldApplyFlagSecure(activity.applicationInfo.flags)) {
        activity.window.setFlags(
            android.view.WindowManager.LayoutParams.FLAG_SECURE,
            android.view.WindowManager.LayoutParams.FLAG_SECURE,
        )
    }
}

// Backgrounding or locking an autofill prompt must wipe secrets; only config
// changes or a locked-state OEM biometric overlay keep the activity alive
internal fun shouldTearDownOnStop(
    changingConfig: Boolean,
    hasUnlockedState: Boolean,
    hasActiveKey: Boolean,
    biometricInFlight: Boolean,
): Boolean = !changingConfig && (hasUnlockedState || hasActiveKey || !biometricInFlight)

internal inline fun protectPrompt(sdk: Int, filterTouches: () -> Unit, hideOverlays: () -> Unit) {
    filterTouches()
    if (sdk >= Build.VERSION_CODES.S) hideOverlays()
}

internal fun protectPrompt(window: android.view.Window) {
    protectPrompt(Build.VERSION.SDK_INT, { window.decorView.filterTouchesWhenObscured = true }) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true)
    }
}

internal fun androidx.appcompat.app.AlertDialog.Builder.protectedConfirmation() =
    create().also { it.window?.let(::protectPrompt) }

abstract class AutofillActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        protectPrompt(window)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) AutofillUiChrome.clearExpiredClip(this)
    }

    final override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
        obscuredTouch(ev.flags, Build.VERSION.SDK_INT) || super.dispatchTouchEvent(ev)
}

internal fun privateImeOptions(options: Int): Int =
    options or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI

internal fun privateTextType(type: Int): Int = type or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS

/**
 * Shared native Android UI builders for UnlockActivity and PasskeyActivity so
 * both surfaces render the same PrivacyNotes header, high-contrast login tiles,
 * search input, and badges in Dark and Light mode.
 */
internal object AutofillUiChrome {
    private const val BRAND_PREFIX = "Privacy"
    private const val BRAND_NAME = "PrivacyNotes"

    fun color(context: Context, resId: Int): Int = ContextCompat.getColor(context, resId)

    private const val CLEAR_AFTER_MS = 90_000L
    private var clipMarker: String? = null
    private var clipExpiresAt = 0L

    // Android can hide the clipboard while the provider is in the background.
    // Retry on focus without ever clearing an unrelated, newer clipboard item.
    fun clearExpiredClip(context: Context) {
        val marker = clipMarker ?: return
        if (SystemClock.elapsedRealtime() < clipExpiresAt) return
        runCatching {
            val cm = context.getSystemService(ClipboardManager::class.java) ?: return
            val description = cm.primaryClipDescription ?: return
            if (description.extras?.getString("pn.clip") == marker) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) cm.clearPrimaryClip()
                else cm.setPrimaryClip(ClipData.newPlainText("", ""))
            }
            clipMarker = null
        }
    }

    fun copySensitiveTotp(context: Context, code: String) =
        copySensitiveField(context, context.getString(R.string.pn_af_badge_totp), code, R.string.pn_af_totp_copied)

    fun copySensitiveField(context: Context, label: String, value: String, toast: Int = R.string.pn_af_copied) {
        val manager = context.getSystemService(ClipboardManager::class.java) ?: return
        // A unique marker keeps the timer from retaining the secret or clearing
        // a later copy, even if both clips contain the same text.
        val marker = java.util.UUID.randomUUID().toString()
        val clip = ClipData.newPlainText(label, value)
        clip.description.extras = PersistableBundle().apply {
            putString("pn.clip", marker)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
        }
        if (runCatching { manager.setPrimaryClip(clip) }.isFailure) return
        Toast.makeText(context, toast, Toast.LENGTH_SHORT).show()
        val app = context.applicationContext
        clipMarker = marker
        clipExpiresAt = SystemClock.elapsedRealtime() + CLEAR_AFTER_MS
        Handler(Looper.getMainLooper()).postDelayed({ clearExpiredClip(app) }, CLEAR_AFTER_MS)
    }

    fun colorizedPassword(context: Context, password: String): SpannableString {
        val result = SpannableString(password)
        var i = 0
        while (i < password.length) {
            val cp = password.codePointAt(i)
            val end = i + Character.charCount(cp)
            val res = when (Character.getType(cp).toByte()) {
                Character.UPPERCASE_LETTER, Character.TITLECASE_LETTER -> R.color.pn_vault_pw_upper
                Character.DECIMAL_DIGIT_NUMBER -> R.color.pn_vault_pw_digit
                Character.LOWERCASE_LETTER, Character.OTHER_LETTER, Character.MODIFIER_LETTER,
                Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> null
                else -> R.color.pn_vault_pw_symbol
            }
            if (res != null) result.setSpan(ForegroundColorSpan(color(context, res)), i, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            i = end
        }
        return result
    }

    fun buildStrengthMeter(
        context: Context, bits: Double, strength: FillStrength = FillVaultGenerator.strengthOf(bits), estimated: Boolean = false,
    ): View {
        val (label, tint) = when (strength) {
            FillStrength.WEAK -> R.string.pn_af_strength_weak to R.color.pn_vault_danger
            FillStrength.FAIR -> R.string.pn_af_strength_fair to R.color.pn_vault_warning
            FillStrength.STRONG -> R.string.pn_af_strength_strong to R.color.pn_vault_accent
            FillStrength.VERY_STRONG -> R.string.pn_af_strength_very_strong to R.color.pn_vault_success
        }
        val count = bits.toInt()
        val amount = (if (estimated) "≈" else "") + count
        val units = context.getString(if (count == 1) R.string.pn_af_strength_bits_one else R.string.pn_af_strength_bits_other)
        return row(context).apply {
            repeat(4) { i ->
                addView(View(context).apply {
                    background = roundedFill(color(context, if (i <= strength.ordinal) tint else R.color.pn_vault_track), dp(context, 2))
                }, LinearLayout.LayoutParams(0, dp(context, 5), 1f).apply { marginEnd = dp(context, 4) })
            }
            addView(buildFieldLabel(context, context.getString(label) + " · " + units.replace("{{count}}", amount)).apply {
                setPadding(0, dp(context, 8), 0, dp(context, 8))
                setTextColor(color(context, tint))
            })
        }
    }

    fun row(context: Context) = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }

    fun column(context: Context) = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    fun surface(context: Context, matched: Boolean = false): GradientDrawable =
        roundedFill(color(context, R.color.pn_vault_surface2), dp(context, 12)).apply {
            setStroke(dp(context, if (matched) 2 else 1), color(context,
                if (matched) R.color.pn_vault_accent else R.color.pn_vault_divider))
        }

    private fun selectChip(view: TextView, selected: Boolean) {
        view.isSelected = selected
        view.setTextColor(if (selected) Color.WHITE else color(view.context, R.color.pn_vault_text_soft))
        view.background = if (selected) roundedFill(color(view.context, R.color.pn_vault_accent_fill), dp(view.context, 12))
            else surface(view.context)
    }

    fun chips(
        context: Context, labels: List<String>, selected: Set<Int>, multiple: Boolean = false, onChoose: (Int) -> Unit,
    ): HorizontalScrollView {
        val choices = row(context)
        labels.forEachIndexed { i, label ->
            val chip = buildSecondaryActionPill(context, label) {
                if (multiple && choices.getChildAt(i).isSelected &&
                    (0 until choices.childCount).count { choices.getChildAt(it).isSelected } == 1) return@buildSecondaryActionPill
                repeat(choices.childCount) { j ->
                    val view = choices.getChildAt(j) as TextView
                    if (!multiple || i == j) selectChip(view, if (multiple) !view.isSelected else i == j)
                }
                onChoose(i)
            }
            selectChip(chip, i in selected)
            choices.addView(chip, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(context, 5) })
        }
        return HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            setPadding(0, dp(context, 5), 0, dp(context, 8))
            addView(choices)
            selected.singleOrNull()?.let { index ->
                val active = choices.getChildAt(index)
                post { if (active.right > width) scrollTo(active.right - width, 0) }
            }
        }
    }

    enum class Filter(val label: Int) {
        ALL(R.string.pn_af_filter_all), LOGINS(R.string.pn_af_filter_logins),
        CARDS(R.string.pn_af_filter_cards), IDENTITIES(R.string.pn_af_filter_identities)
    }

    fun pickerSpaces(context: Context, spaces: List<FillSpace>) =
        if (spaces.isEmpty() || spaces.any { it.id == "personal" }) spaces
        else listOf(FillSpace("personal", context.getString(R.string.pn_af_personal_space), false)) + spaces

    fun provenance(context: Context, spaces: List<FillSpace>, entry: FillLoginEntry): String? =
        spaces.firstOrNull { it.id == entry.spaceId }?.let { spaceLabel(context, it) }

    private fun spaceLabel(context: Context, space: FillSpace) = if (space.shared)
        context.getString(R.string.pn_af_shared_space_label).replace("{{space}}", space.name) else space.name

    fun spaceChips(context: Context, spaces: List<FillSpace>, selected: String?, filter: Boolean = false, choose: (FillSpace?) -> Unit): View {
        val options = if (filter) listOf(null) + spaces else spaces
        val labels = options.map { if (it == null) context.getString(R.string.pn_af_all_matches) else spaceLabel(context, it) }
        return chips(context, labels, setOf(options.indexOfFirst { it?.id == selected })) { choose(options[it]) }
    }

    class LoginDestination(private val host: AutofillActivity, private val spaces: List<FillSpace>) {
        val view = column(host)
        private var selected: FillSpace? = null

        fun reset(old: FillLoginEntry? = null) {
            selected = spaces.firstOrNull { it.id == (old?.spaceId ?: "personal") }
            view.removeAllViews()
            val options = if (old == null) spaces else spaces.filter(old::allowsDestination)
            if (options.size <= 1 || selected == null) return
            view.addView(buildFieldLabel(host, host.getString(R.string.pn_af_space_label)))
            view.addView(spaceChips(host, options, selected?.id) { selected = it })
        }

        fun submit(save: (FillSpace?) -> Unit) {
            val space = selected
            if (space?.shared != true) return save(space)
            androidx.appcompat.app.AlertDialog.Builder(host)
                .setTitle(R.string.pn_af_confirm_shared_save)
                .setMessage(host.getString(R.string.pn_af_confirm_shared_changes).replace("{{space}}", space.name))
                .setNegativeButton(R.string.pn_af_cancel, null)
                .setPositiveButton(R.string.pn_af_save) { _, _ -> save(space) }
                .protectedConfirmation().show()
        }
    }

    fun filterBar(context: Context, selected: Filter, action: (Filter) -> Unit) =
        chips(context, Filter.entries.map { context.getString(it.label) }, setOf(selected.ordinal)) { action(Filter.entries[it]) }

    fun dp(context: Context, value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()

    fun roundedFill(fillColor: Int, radiusPx: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = radiusPx.toFloat()
        setColor(fillColor)
    }

    fun buildBrandHeader(
        context: Context,
        title: String,
        subtitle: String?,
        isWebTarget: Boolean,
        onCancel: () -> Unit,
        navigationLabel: Int = R.string.pn_af_cancel,
    ): LinearLayout {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val leftStack = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(context, 10)
            }
        }

        val brandRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        brandRow.addView(
            ImageView(context).apply {
                setImageResource(R.drawable.ic_pn_autofill_brand)
                layoutParams = LinearLayout.LayoutParams(dp(context, 22), dp(context, 22)).apply {
                    marginEnd = dp(context, 8)
                }
            },
        )
        brandRow.addView(
            TextView(context).apply {
                text = formatTitle(context, title)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16.5f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(color(context, R.color.pn_vault_text))
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            },
        )
        leftStack.addView(brandRow)

        if (!subtitle.isNullOrBlank()) {
            val domainRow = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(context, 2), dp(context, 5), 0, 0)
            }
            domainRow.addView(
                ImageView(context).apply {
                    setImageResource(if (isWebTarget) R.drawable.ic_pn_af_globe else R.drawable.ic_pn_af_app)
                    layoutParams = LinearLayout.LayoutParams(dp(context, 14), dp(context, 14)).apply {
                        marginEnd = dp(context, 6)
                    }
                },
            )
            domainRow.addView(
                TextView(context).apply {
                    text = subtitle
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTextColor(color(context, R.color.pn_vault_text_muted))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                },
            )
            leftStack.addView(domainRow)
        }

        row.addView(leftStack)

        val cancelBtn = TextView(context).apply {
            text = context.getString(navigationLabel)
            minHeight = dp(context, 40)
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(color(context, R.color.pn_vault_text_soft))
            background = roundedFill(color(context, R.color.pn_vault_track), dp(context, 12))
            setPadding(dp(context, 11), dp(context, 6), dp(context, 11), dp(context, 6))
            isClickable = true
            isFocusable = true
            setOnClickListener { onCancel() }
        }
        row.addView(cancelBtn)
        return row
    }

    private fun formatTitle(context: Context, title: String): CharSequence {
        if (title != BRAND_NAME) return title
        val span = SpannableString(BRAND_NAME)
        span.setSpan(
            ForegroundColorSpan(color(context, R.color.pn_vault_brand_blue)),
            0,
            BRAND_PREFIX.length,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
        )
        return span
    }

    fun buildSearchBox(context: Context, hintText: String): EditText = EditText(context).apply {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        background = surface(context)
        setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_pn_af_search, 0, 0, 0)
        compoundDrawablePadding = dp(context, 8)
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTextColor(color(context, R.color.pn_vault_text))
        setHintTextColor(color(context, R.color.pn_vault_text_muted))
        hint = hintText
        inputType = privateTextType(InputType.TYPE_CLASS_TEXT)
        imeOptions = privateImeOptions(imeOptions)
        isSingleLine = true
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = dp(context, 14)
            bottomMargin = dp(context, 10)
        }
    }

    fun buildSectionHeader(context: Context, label: String, isFirst: Boolean = false): TextView =
        TextView(context).apply {
            text = label.uppercase(Locale.US)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            letterSpacing = 0.06f
            setTextColor(color(context, R.color.pn_vault_text_muted))
            setPadding(dp(context, 3), dp(context, if (isFirst) 2 else 12), dp(context, 3), dp(context, 7))
        }

    fun buildLoginTile(
        context: Context,
        title: String,
        subtitle: String,
        isMatchedSite: Boolean,
        badges: List<String> = emptyList(),
        hostHint: String? = null,
        preview: View? = null,
        onInspect: (() -> Unit)? = null,
        onClick: () -> Unit,
    ): LinearLayout {
        val avatarBg = color(
            context,
            if (isMatchedSite) R.color.pn_vault_track else R.color.pn_vault_surface0,
        )
        val avatarFg = color(
            context,
            if (isMatchedSite) R.color.pn_vault_accent else R.color.pn_vault_text_soft,
        )

        return LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = surface(context, isMatchedSite)
            setPadding(dp(context, 12), dp(context, 11), dp(context, 12), dp(context, 11))
            isClickable = true
            isFocusable = true
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = dp(context, 8) }
            setOnClickListener { onClick() }

            val glyph = title.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()?.toString() ?: "\u2022"
            addView(
                TextView(context).apply {
                    text = glyph
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(avatarFg)
                    background = roundedFill(avatarBg, dp(context, 9))
                    layoutParams = LinearLayout.LayoutParams(dp(context, 34), dp(context, 34)).apply {
                        marginEnd = dp(context, 11)
                    }
                },
            )

            val metaCol = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            metaCol.addView(
                TextView(context).apply {
                    text = title
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(color(context, R.color.pn_vault_text))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                },
            )
            if (subtitle.isNotBlank()) {
                metaCol.addView(
                    TextView(context).apply {
                        text = subtitle
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTextColor(color(context, R.color.pn_vault_text_muted))
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.MIDDLE
                        setPadding(0, dp(context, 1), 0, 0)
                    },
                )
            }
            if (
                !hostHint.isNullOrBlank() &&
                !hostHint.equals(title, ignoreCase = true) &&
                !hostHint.equals(subtitle, ignoreCase = true)
            ) {
                metaCol.addView(
                    TextView(context).apply {
                        text = hostHint
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                        setTextColor(color(context, R.color.pn_vault_text_muted))
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.MIDDLE
                        setPadding(0, dp(context, 1), 0, 0)
                    },
                )
            }
            addView(metaCol)

            for (badge in badges) {
                metaCol.addView(buildPill(context, badge))
            }

            if (preview != null) metaCol.addView(preview)
            if (onInspect != null) {
                addView(buildSecondaryActionPill(context, "i", onInspect).apply {
                    contentDescription = context.getString(R.string.pn_af_filter_logins) + " · " + title
                    gravity = Gravity.CENTER
                    minWidth = dp(context, 42)
                })
            } else if (isMatchedSite) {
                addView(
                    ImageView(context).apply {
                        setImageResource(R.drawable.ic_pn_af_chevron)
                        alpha = 0.6f
                        layoutParams = LinearLayout.LayoutParams(dp(context, 16), dp(context, 16)).apply {
                            marginStart = dp(context, 6)
                        }
                    },
                )
            }
        }
    }

    fun buildPill(context: Context, text: String): TextView = TextView(context).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        setTypeface(null, Typeface.BOLD)
        setTextColor(color(context, R.color.pn_vault_accent))
        background = roundedFill(color(context, R.color.pn_vault_track), dp(context, 12))
        setPadding(dp(context, 7), dp(context, 2), dp(context, 7), dp(context, 2))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { marginStart = dp(context, 6) }
    }

    data class PinBoxesHandle(
        val container: FrameLayout,
        val input: EditText,
    )

    /**
     * Full-width 4-box PIN input matching PrivacyNotes' web & iOS PIN boxes.
     * Uses a hidden numeric EditText underneath so Android IME, backspace, and
     * keyboard focus work cleanly without multi-field focus quirks.
     */
    fun buildPinBoxes(
        context: Context,
        contentDesc: String,
        isBusy: () -> Boolean,
        onComplete: (String) -> Unit,
    ): PinBoxesHandle {
        val slotCount = 4
        val surfaceAlt = color(context, R.color.pn_vault_surface1)
        val tileBg = color(context, R.color.pn_vault_surface2)
        val borderIdle = color(context, R.color.pn_vault_divider)
        val borderActive = color(context, R.color.pn_vault_accent)
        val textColor = color(context, R.color.pn_vault_text)
        val radiusPx = dp(context, 12).toFloat()
        val strokeIdle = dp(context, 1).coerceAtLeast(1)
        val strokeActive = dp(context, 2).coerceAtLeast(2)

        fun slotDrawable(filled: Boolean, focused: Boolean): GradientDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(if (filled) tileBg else surfaceAlt)
            setStroke(
                if (filled || focused) strokeActive else strokeIdle,
                if (filled || focused) borderActive else borderIdle,
            )
        }

        val container = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val input = EditText(context).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            contentDescription = contentDesc
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(InputFilter.LengthFilter(slotCount))
            imeOptions = privateImeOptions(EditorInfo.IME_ACTION_DONE)
            isSingleLine = true
            isCursorVisible = false
            background = null
            setTextColor(Color.TRANSPARENT)
            setHighlightColor(Color.TRANSPARENT)
            alpha = 0.01f
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(context, 54),
            )
        }
        container.addView(input)

        val slots = ArrayList<TextView>(slotCount)
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = false
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(context, 54),
            )
        }
        for (i in 0 until slotCount) {
            val slot = TextView(context).apply {
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(textColor)
                background = slotDrawable(filled = false, focused = false)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                    if (i > 0) marginStart = dp(context, 10)
                }
            }
            slots.add(slot)
            row.addView(slot)
        }

        fun updateSlots(digits: String, hasFocus: Boolean) {
            for (i in 0 until slotCount) {
                val filled = i < digits.length
                val isActive = hasFocus && i == digits.length.coerceAtMost(slotCount - 1)
                slots[i].text = if (filled) "\u2022" else ""
                slots[i].background = slotDrawable(filled = filled, focused = isActive)
            }
        }

        row.setOnClickListener {
            input.requestFocus()
            input.setSelection(input.text?.length ?: 0)
            val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(input, 0)
        }
        input.setOnFocusChangeListener { _, hasFocus ->
            updateSlots(input.text?.toString().orEmpty(), hasFocus)
        }
        var sanitizing = false
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (sanitizing) return
                val raw = s?.toString().orEmpty()
                val digits = raw.filter { it in '0'..'9' }.take(slotCount)
                if (digits != raw) {
                    sanitizing = true
                    input.setText(digits)
                    input.setSelection(digits.length)
                    sanitizing = false
                }
                updateSlots(digits, input.hasFocus())
                if (!isBusy() && digits.length == slotCount) {
                    onComplete(digits)
                }
            }
        })

        container.addView(row)
        return PinBoxesHandle(container = container, input = input)
    }

    fun buildFieldLabel(context: Context, label: String): TextView = TextView(context).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTextColor(color(context, R.color.pn_vault_text_muted))
        setPadding(0, dp(context, 8), 0, dp(context, 4))
    }

    fun buildPasscode(context: Context, label: String, export: Boolean = false): EditText {
        val type = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        val input = if (export) buildTextInput(context, "", type, label) else EditText(context).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            background = surface(context)
            val x = dp(context, 14)
            val y = dp(context, 12)
            setPadding(x, y, x, y)
            setTextColor(color(context, R.color.pn_vault_text))
            setHintTextColor(color(context, R.color.pn_vault_text_muted))
            hint = label
            isSingleLine = true
            inputType = type
        }
        input.imeOptions = privateImeOptions(EditorInfo.IME_ACTION_GO)
        return input
    }

    fun buildTextInput(
        context: Context,
        initial: String,
        inputType: Int,
        hintText: String? = null,
    ): EditText = EditText(context).apply {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        setText(initial)
        this.inputType = privateTextType(inputType)
        imeOptions = privateImeOptions(imeOptions)
        hintText?.let { hint = it }
        isSingleLine = true
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        background = surface(context)
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
        setTextColor(color(context, R.color.pn_vault_text))
        setHintTextColor(color(context, R.color.pn_vault_text_muted))
    }

    fun buildPrimaryButton(
        context: Context,
        label: String,
        topMarginDp: Int = 14,
        onClick: () -> Unit,
    ): Button = Button(context).apply {
        text = label
        isAllCaps = false
        background = roundedFill(color(context, R.color.pn_vault_accent_fill), dp(context, 10))
        setTextColor(color(context, R.color.pn_af_accent_text))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = dp(context, topMarginDp) }
        setOnClickListener { onClick() }
    }

    fun buildSecondaryActionPill(
        context: Context,
        label: String,
        onClick: () -> Unit,
    ): TextView = TextView(context).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        setTypeface(null, Typeface.BOLD)
        setTextColor(color(context, R.color.pn_vault_accent))
        background = roundedFill(color(context, R.color.pn_vault_track), dp(context, 12))
        setPadding(dp(context, 10), dp(context, 6), dp(context, 10), dp(context, 6))
        minHeight = dp(context, 40)
        gravity = Gravity.CENTER
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    data class RevealablePasswordHandle(
        val container: LinearLayout,
        val input: EditText,
        val errorView: TextView,
        val isTooLong: () -> Boolean,
    )

    fun buildRevealablePasswordInput(
        context: Context,
        initialPassword: String,
        showGeneratorButton: Boolean = false,
        onValidationChanged: ((tooLong: Boolean) -> Unit)? = null,
    ): RevealablePasswordHandle {
        val outer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = surface(context)
            setPadding(dp(context, 12), dp(context, 4), dp(context, 8), dp(context, 4))
        }
        var revealed = false
        val input = EditText(context).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            setText(initialPassword)
            hint = context.getString(R.string.pn_af_password_placeholder)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextColor(color(context, R.color.pn_vault_text))
            setHintTextColor(color(context, R.color.pn_vault_text_muted))
            background = null
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            imeOptions = privateImeOptions(imeOptions)
            transformationMethod = PasswordTransformationMethod.getInstance()
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        row.addView(input)

        val toggleBtn = TextView(context).apply {
            text = context.getString(R.string.pn_af_show_password)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(color(context, R.color.pn_vault_accent))
            setPadding(dp(context, 8), dp(context, 6), dp(context, 4), dp(context, 6))
            isClickable = true
            isFocusable = true
            setOnClickListener {
                revealed = !revealed
                val sel = input.selectionEnd.coerceAtLeast(0)
                input.transformationMethod = if (revealed) {
                    HideReturnsTransformationMethod.getInstance()
                } else {
                    PasswordTransformationMethod.getInstance()
                }
                input.typeface = if (revealed) Typeface.MONOSPACE else Typeface.DEFAULT
                input.setSelection(sel.coerceAtMost(input.text?.length ?: 0))
                text = context.getString(
                    if (revealed) R.string.pn_af_hide_password else R.string.pn_af_show_password
                )
            }
        }
        row.addView(toggleBtn)
        outer.addView(row)

        val errorView = TextView(context).apply {
            text = context.getString(R.string.pn_af_password_too_long)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(color(context, R.color.pn_vault_danger))
            setPadding(dp(context, 2), dp(context, 4), 0, 0)
            visibility = if (initialPassword.length > 1000) View.VISIBLE else View.GONE
        }

        if (showGeneratorButton) {
            var generatedOnce = false
            val genBtn = buildSecondaryActionPill(
                context,
                context.getString(R.string.pn_af_generate_password),
            ) {}
            genBtn.layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(context, 8) }
            genBtn.setOnClickListener {
                val pw = FillPasswordGenerator.generate()
                input.setText(pw)
                input.setSelection(pw.length)
                if (!generatedOnce) {
                    generatedOnce = true
                    genBtn.text = context.getString(R.string.pn_af_regenerate)
                }
            }
            outer.addView(genBtn)
        }
        outer.addView(errorView)

        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val tooLong = (s?.length ?: 0) > 1000
                errorView.visibility = if (tooLong) View.VISIBLE else View.GONE
                onValidationChanged?.invoke(tooLong)
            }
        })

        return RevealablePasswordHandle(
            container = outer,
            input = input,
            errorView = errorView,
            isTooLong = { input.text.length > 1000 },
        )
    }

    data class InlineAddLoginHandle(
        val content: LinearLayout,
        val actionButton: Button,
    )

    fun buildInlineAddLoginForm(
        context: Context,
        initialName: String,
        initialUrl: String,
        readOnlyPackageLabel: String?,
        isEditableWebUrl: Boolean,
        initialUsername: String,
        actionLabel: String,
        onSubmit: (name: String, webUrl: String, username: String, password: String) -> Unit,
    ): InlineAddLoginHandle {
        val form = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        form.addView(buildFieldLabel(context, context.getString(R.string.pn_af_field_name)))
        val nameInput = buildTextInput(context, initialName, InputType.TYPE_CLASS_TEXT)
        form.addView(nameInput)

        var urlInput: EditText? = null
        if (isEditableWebUrl) {
            form.addView(buildFieldLabel(context, context.getString(R.string.pn_af_website_label)))
            urlInput = buildTextInput(
                context,
                initialUrl,
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI,
            )
            form.addView(urlInput)
        } else if (!readOnlyPackageLabel.isNullOrBlank()) {
            form.addView(buildFieldLabel(context, context.getString(R.string.pn_af_website_label)))
            form.addView(
                TextView(context).apply {
                    text = readOnlyPackageLabel
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    setTextColor(color(context, R.color.pn_vault_text_muted))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                    setPadding(dp(context, 4), dp(context, 4), dp(context, 4), dp(context, 8))
                }
            )
        }

        form.addView(buildFieldLabel(context, context.getString(R.string.pn_af_username_label)))
        val userInput = buildTextInput(
            context,
            initialUsername,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
        )
        form.addView(userInput)

        form.addView(buildFieldLabel(context, context.getString(R.string.pn_af_password_label)))
        val passHandle = buildRevealablePasswordInput(
            context = context,
            initialPassword = "",
            showGeneratorButton = true,
        )
        form.addView(passHandle.container)

        val submitBtn = buildPrimaryButton(context, actionLabel, topMarginDp = 14) {
            val pw = passHandle.input.text.toString()
            val usr = userInput.text.toString()
            if (pw.isEmpty() || pw.length > 1000) return@buildPrimaryButton
            onSubmit(
                nameInput.text.toString(),
                urlInput?.text?.toString() ?: "",
                usr,
                pw,
            )
        }

        fun refreshEnabled() {
            val pw = passHandle.input.text?.toString().orEmpty()
            val valid = pw.isNotEmpty() && pw.length <= 1000
            submitBtn.isEnabled = valid
            submitBtn.alpha = if (valid) 1f else 0.5f
        }
        val watcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) = refreshEnabled()
        }
        userInput.addTextChangedListener(watcher)
        passHandle.input.addTextChangedListener(watcher)
        refreshEnabled()

        form.addView(submitBtn)
        return InlineAddLoginHandle(content = form, actionButton = submitBtn)
    }
}
