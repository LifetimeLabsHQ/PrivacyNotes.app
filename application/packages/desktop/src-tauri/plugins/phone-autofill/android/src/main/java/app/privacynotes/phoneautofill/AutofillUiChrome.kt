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
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Shared native Android UI builders for UnlockActivity and PasskeyActivity so
 * both surfaces render the same PrivacyNotes header, high-contrast login tiles,
 * search input, and badges in Dark and Light mode.
 */
internal object AutofillUiChrome {
    private const val BRAND_PREFIX = "Privacy"
    private const val BRAND_NAME = "PrivacyNotes"

    fun color(context: Context, resId: Int): Int = ContextCompat.getColor(context, resId)

    /**
     * Copies a 2FA code marked sensitive (API 33+) and clears it after 90
     * seconds while this process still runs. From Android 10 a background app
     * reads an empty clipboard, so when the clip cannot be read it is cleared
     * anyway: a 2FA code is stale by then.
     */
    fun copySensitiveTotp(context: Context, code: String) {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = ClipData.newPlainText(context.getString(R.string.pn_af_badge_totp), code)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            clip.description.extras = PersistableBundle().apply {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
        }
        cm.setPrimaryClip(clip)
        Toast.makeText(context, context.getString(R.string.pn_af_totp_copied), Toast.LENGTH_SHORT).show()
        val appCtx = context.applicationContext
        Handler(Looper.getMainLooper()).postDelayed({
            runCatching {
                val mgr = appCtx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return@runCatching
                val current = runCatching { mgr.primaryClip }.getOrNull()
                    ?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()
                val unreadable = current == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                if (current == code || unreadable) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        mgr.clearPrimaryClip()
                    } else {
                        mgr.setPrimaryClip(ClipData.newPlainText("", ""))
                    }
                }
            }
        }, 90_000L)
    }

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
                setTextColor(color(context, R.color.pn_af_text))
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
                    setTextColor(color(context, R.color.pn_af_text_muted))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                },
            )
            leftStack.addView(domainRow)
        }

        row.addView(leftStack)

        val cancelBtn = TextView(context).apply {
            text = context.getString(R.string.pn_af_cancel)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(color(context, R.color.pn_af_cancel_text))
            background = ContextCompat.getDrawable(context, R.drawable.pn_autofill_cancel_bg)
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
            ForegroundColorSpan(color(context, R.color.pn_af_brand_blue)),
            0,
            BRAND_PREFIX.length,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
        )
        return span
    }

    fun buildSearchBox(context: Context, hintText: String): EditText = EditText(context).apply {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        background = ContextCompat.getDrawable(context, R.drawable.pn_autofill_input_bg)
        setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_pn_af_search, 0, 0, 0)
        compoundDrawablePadding = dp(context, 8)
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTextColor(color(context, R.color.pn_af_text))
        setHintTextColor(color(context, R.color.pn_af_text_muted))
        hint = hintText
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
            setTextColor(color(context, R.color.pn_af_text_muted))
            setPadding(dp(context, 3), dp(context, if (isFirst) 2 else 12), dp(context, 3), dp(context, 7))
        }

    fun buildLoginTile(
        context: Context,
        title: String,
        subtitle: String,
        isMatchedSite: Boolean,
        badges: List<String> = emptyList(),
        onClick: () -> Unit,
    ): LinearLayout {
        val bgRes = if (isMatchedSite) R.drawable.pn_autofill_tile_match_bg else R.drawable.pn_autofill_tile_bg
        val avatarBg = color(
            context,
            if (isMatchedSite) R.color.pn_af_avatar_match_bg else R.color.pn_af_avatar_bg,
        )
        val avatarFg = color(
            context,
            if (isMatchedSite) R.color.pn_af_avatar_match_text else R.color.pn_af_avatar_text,
        )

        return LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = ContextCompat.getDrawable(context, bgRes)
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
                    setTextColor(color(context, R.color.pn_af_text))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                },
            )
            if (subtitle.isNotBlank()) {
                metaCol.addView(
                    TextView(context).apply {
                        text = subtitle
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTextColor(color(context, R.color.pn_af_text_muted))
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.MIDDLE
                        setPadding(0, dp(context, 1), 0, 0)
                    },
                )
            }
            addView(metaCol)

            for (badge in badges) {
                addView(buildPill(context, badge))
            }

            if (isMatchedSite) {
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
        setTextColor(color(context, R.color.pn_af_pill_text))
        background = ContextCompat.getDrawable(context, R.drawable.pn_autofill_pill_bg)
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
        val surfaceAlt = color(context, R.color.pn_af_surface_alt)
        val tileBg = color(context, R.color.pn_af_tile_bg)
        val borderIdle = color(context, R.color.pn_af_input_border)
        val borderActive = color(context, R.color.pn_af_accent)
        val textColor = color(context, R.color.pn_af_text)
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
            imeOptions = EditorInfo.IME_ACTION_DONE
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
}
