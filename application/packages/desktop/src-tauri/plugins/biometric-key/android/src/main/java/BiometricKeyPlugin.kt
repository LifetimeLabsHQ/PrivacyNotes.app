package app.privacynotes.biometrickey

import android.app.Activity
import android.app.Dialog
import android.app.KeyguardManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource

@InvokeArg
class KeyArgs {
    var handle: String? = null
    var reason: String = ""
    var cancelTitle: String? = null
}

/** The device key's purpose, `wrap` (the stored phrase) or `own-storage`. */
@InvokeArg
class DeviceArgs {
    var purpose: String = "wrap"
    var handle: String? = null
}

@InvokeArg
class DeleteArgs {
    var handle: String = ""
}

/**
 * Whether the prompt for a storage secret is open. The app's chrome client
 * (MainActivity) refuses the web view's `alert` and `confirm` while it is
 * (own-storage.md, PR 4, rule 13).
 */
object SecretPromptState {
    @Volatile
    @JvmStatic
    var open: Boolean = false

    /** The app's own theme as its page last painted it (MainActivity's bars bridge); null until then. */
    @Volatile
    @JvmStatic
    var appDark: Boolean? = null
}

/**
 * The words of the own storage prompt, in the parts the sheet lays out: the
 * heading, one line, a warning (empty for none), the storage as labelled rows,
 * the field's label, the line under it and the button; `confirm` asks Yes or
 * No, with no field.
 */
@InvokeArg
class SecretPromptArgs {
    var title: String = ""
    var lead: String = ""
    var warning: String = ""
    var labels: Array<String> = arrayOf()
    var values: Array<String> = arrayOf()
    var field: String = ""
    var note: String = ""
    var action: String = "Confirm"
    var confirm: Boolean = false
}

// Keep warning, destination and previous storage in separate viewports.
// Spend spare height on the warning first, then share it between the rows.
internal fun storageSections(height: Int, buttons: Int, editor: Int, wanted: List<Int>): List<Int> {
    var left = (height - buttons - editor).coerceAtLeast(0)
    val shown = MutableList(wanted.size) { 0 }
    fun grant(i: Int, limit: Int) {
        val extra = minOf(wanted[i] - shown[i], left, limit)
        shown[i] += extra
        left -= extra
    }
    val important = (1..3).filter { wanted[it] > 0 }
    val minimum = minOf(buttons, left / important.size.coerceAtLeast(1))
    for (i in important) grant(i, minimum)
    grant(1, left)
    grant(0, buttons)
    val rows = listOf(2, 3).sortedBy { wanted[it] }
    grant(rows.first(), left / 2)
    grant(rows.last(), left)
    grant(0, left)
    return shown
}

internal fun storageRows(labels: Array<String>) = labels.indices.partition {
    labels[it] == "Server" || labels[it] == "Replaces" || labels[it] == "This device used"
}

/** The app's colours (packages/web/src/index.css), dark and light. */
private class SheetColours(dark: Boolean) {
    val sheet = if (dark) 0xFF2A2725.toInt() else 0xFFFFFFFF.toInt()
    val text = if (dark) 0xFFD9D4CC.toInt() else 0xFF0A0A0A.toInt()
    val soft = if (dark) 0xFFBDB6AC.toInt() else 0xFF404040.toInt()
    val muted = if (dark) 0xFF958E84.toInt() else 0xFF6A6A6A.toInt()
    val line = if (dark) 0xFF4A4642.toInt() else 0xFFD4D4D4.toInt()
    val focus = if (dark) 0xFF4A90D9.toInt() else 0xFF1E40AF.toInt()
    val primary = if (dark) 0xFF3D78B4.toInt() else 0xFF1E40AF.toInt()
    val card = if (dark) 0xFF22201E.toInt() else 0xFFF7F8FA.toInt()
    val cardLine = if (dark) 0xFF3A3632.toInt() else 0xFFE7E9EE.toInt()
    val warn = if (dark) 0xFFFFB900.toInt() else 0xFFB45309.toInt()
}

internal fun secretPromptDialog(screen: FrameLayout) = Dialog(screen.context).apply {
    requestWindowFeature(Window.FEATURE_NO_TITLE)
    screen.filterTouchesWhenObscured = true
    setContentView(screen)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window?.setHideOverlayWindows(true)
}

/**
 * The bound biometric key on Android.
 *
 * An RSA-2048 key in the Android Keystore whose private half needs a strong
 * biometric for every use (`setUserAuthenticationRequired`, biometric-strong,
 * per use) and that Android invalidates for good when a biometric is
 * enrolled after it, or when every biometric is removed
 * (`setInvalidatedByBiometricEnrollment(true)`), so a finger added by someone
 * who knows the screen lock opens nothing. Removing the screen lock destroys
 * it too. A key made before that rule (`ks1.`) still opens; the web side
 * replaces it at its next unlock. A random 32-byte secret is sealed to the
 * public half, which needs no prompt, and opened through a `BiometricPrompt.CryptoObject`, so the
 * prompt the person passes is what lets the Keystore decrypt: enrollment and
 * unlock each show one prompt. Every enrollment gets a fresh alias, so making
 * a new key never touches a working one.
 *
 * Rejections carry one code, which the web side reads: `unsupported` (said
 * before any prompt: no strong biometric, or the Keystore refused the key),
 * `cancelled`, `gone` (the key is destroyed and never comes back) and `failed`.
 */
@TauriPlugin
class BiometricKeyPlugin(private val activity: Activity) : Plugin(activity) {
    private val worker = Executors.newSingleThreadExecutor()
    // One prompt at a time: a second call while one is up is refused. The
    // value is when the prompt started, so a prompt whose callback never came
    // (its activity torn down) stops blocking the next one after a while.
    private val busy = AtomicLong(0)

    private fun claim(): Boolean {
        val now = System.currentTimeMillis()
        val since = busy.get()
        return (since == 0L || now - since > STALE_PROMPT_MS) && busy.compareAndSet(since, now)
    }

    private fun release() = busy.set(0)

    @Command
    fun create(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        val host = activity as? FragmentActivity ?: return invoke.reject("No activity", UNSUPPORTED)
        if (BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) {
            return invoke.reject("No strong biometric", UNSUPPORTED)
        }
        if (!claim()) return invoke.reject("A prompt is open", CANCELLED)
        worker.execute {
            val alias = ALIAS_PREFIX + hex(random(16))
            val sealed: ByteArray
            val secret = random(SECRET_BYTES)
            val cipher: Cipher
            try {
                generateKey(alias)
                sealed = seal(alias, secret)
                cipher = decryptCipher(privateKey(alias) ?: throw IllegalStateException("no key"))
            } catch (e: Exception) {
                deleteAlias(alias)
                release()
                return@execute invoke.reject("The Keystore refused the key", UNSUPPORTED)
            }
            prompt(host, args, cipher) { result, code ->
                val opened = result?.let { runCatching { it.doFinal(sealed) }.getOrNull() }
                if (opened != null && opened.contentEquals(secret)) {
                    val ret = JSObject()
                    ret.put("handle", "$HANDLE_PREFIX$alias.${hex(sealed)}")
                    ret.put("secret", hex(secret))
                    invoke.resolve(ret)
                } else {
                    deleteAlias(alias)
                    invoke.reject("Not created", if (code == CANCELLED) CANCELLED else FAILED)
                }
            }
        }
    }

    @Command
    fun open(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        val host = activity as? FragmentActivity ?: return invoke.reject("No activity", FAILED)
        val (alias, sealed) = parseHandle(args.handle) ?: return invoke.reject("Bad handle", FAILED)
        // No screen lock: its removal invalidated every key that needs the
        // user, for good. No strong biometric but a screen lock: a `ks1.` key
        // survives and opens again once a finger is enrolled; a newer key is
        // invalidated, which the next open after an enrollment reads as gone.
        val keyguard = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        if (keyguard?.isDeviceSecure == false) return invoke.reject("No screen lock", GONE)
        when (BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG)) {
            BiometricManager.BIOMETRIC_SUCCESS -> {}
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> return invoke.reject("No biometric", UNENROLLED)
            else -> return invoke.reject("Biometric unavailable", FAILED)
        }
        if (!claim()) return invoke.reject("A prompt is open", CANCELLED)
        worker.execute {
            val cipher = try {
                val key = privateKey(alias)
                if (key == null) {
                    release()
                    return@execute invoke.reject("No key", GONE)
                }
                decryptCipher(key)
            } catch (e: KeyPermanentlyInvalidatedException) {
                deleteAlias(alias)
                release()
                return@execute invoke.reject("Key invalidated", GONE)
            } catch (e: Exception) {
                // UnrecoverableKeyException included: the Keystore also uses it
                // for a passing service failure, and `gone` removes a door, so
                // only a missing key or KeyPermanentlyInvalidatedException says
                // `gone`.
                release()
                return@execute invoke.reject("Key unusable", FAILED)
            }
            prompt(host, args, cipher) { result, code ->
                val decrypt = result?.let { runCatching { it.doFinal(sealed) } }
                val opened = decrypt?.getOrNull()
                if (opened != null && opened.size == SECRET_BYTES) {
                    val ret = JSObject()
                    ret.put("secret", hex(opened))
                    invoke.resolve(ret)
                } else if (code == null || code == FAILED) {
                    // Some Keystore builds report an invalidated key only at
                    // doFinal; a fresh init tells, so a dead key reads as gone
                    // and never as a failure the lock screen retries.
                    worker.execute {
                        if (isInvalidation(decrypt?.exceptionOrNull()) || invalidated(alias)) {
                            deleteAlias(alias)
                            invoke.reject("Key invalidated", GONE)
                        } else {
                            invoke.reject("Not opened", FAILED)
                        }
                    }
                } else {
                    invoke.reject("Not opened", code)
                }
            }
        }
    }

    @Command
    fun delete(invoke: Invoke) {
        val args = invoke.parseArgs(DeleteArgs::class.java)
        parseHandle(args.handle)?.let { deleteAlias(it.first) }
        invoke.resolve()
    }

    /**
     * The device key: one AES-256-GCM Keystore key under a fixed alias that
     * needs no user, so it opens with no prompt, and whose bytes never leave
     * the Keystore's TEE. Each create seals a
     * fresh random secret with it; the handle carries the IV and the
     * ciphertext, so a copy of the app's storage holds only ciphertext. It
     * wraps the stored phrase while the app lock is off. Rejections:
     * `unsupported` (the Keystore refused the key) and `failed`.
     */
    @Command
    fun deviceCreate(invoke: Invoke) {
        val args = invoke.parseArgs(DeviceArgs::class.java)
        val (alias, prefix) = devicePurpose(args.purpose) ?: return invoke.reject("Bad purpose", FAILED)
        worker.execute {
            var generated = false
            try {
                val existing = keyStore().getKey(alias, null) as? SecretKey
                val key = existing ?: deviceKey(alias).also { generated = true }
                val secret = random(SECRET_BYTES)
                val cipher = Cipher.getInstance(AES_GCM)
                cipher.init(Cipher.ENCRYPT_MODE, key)
                val sealed = cipher.doFinal(secret)
                val handle = "$prefix${hex(cipher.iv)}.${hex(sealed)}"
                // The read-back: a key that cannot open what it sealed is no key.
                if (!openDevice(handle, alias, prefix).contentEquals(secret)) throw IllegalStateException("read-back")
                val ret = JSObject()
                ret.put("handle", handle)
                ret.put("secret", hex(secret))
                invoke.resolve(ret)
            } catch (e: Exception) {
                // A key this call made and that failed its read-back opens no
                // envelope yet: remove it, so the next create makes a new one.
                // An older key may hold envelopes and stays.
                if (generated) runCatching { keyStore().deleteEntry(alias) }
                invoke.reject("The Keystore refused the device key", UNSUPPORTED)
            }
        }
    }

    @Command
    fun deviceOpen(invoke: Invoke) {
        val args = invoke.parseArgs(DeviceArgs::class.java)
        val (alias, prefix) = devicePurpose(args.purpose) ?: return invoke.reject("Bad purpose", FAILED)
        val handle = args.handle ?: return invoke.reject("Bad handle", FAILED)
        worker.execute {
            val opened = runCatching { openDevice(handle, alias, prefix) }.getOrNull()
            if (opened != null && opened.size == SECRET_BYTES) {
                val ret = JSObject()
                ret.put("secret", hex(opened))
                invoke.resolve(ret)
            } else {
                invoke.reject("Not opened", FAILED)
            }
        }
    }

    /**
     * The prompt for a storage secret (own-storage.md, PR 4, rule 12): a sheet
     * of the app's own from the bottom of the activity, in the app's colours,
     * with one password field that takes a paste; with `confirm` it asks Yes or
     * No and has no field (rule 2's change of the URL style). The page cannot draw it or read it, and no capability
     * grants this command: only the own storage commands reach it, from Rust.
     * The window is kept out of screenshots and the recents card. Resolves
     * `{ secret }` (or `{ yes }`) on Confirm and `{}` on Cancel, Back or a lost
     * activity. Rejects
     * `busy` while another activity is in front (a file picker, Settings): a
     * dialog of this activity would sit behind it, and the person would type
     * into the window in front.
     */
    @Command
    fun secretPrompt(invoke: Invoke) {
        // Only in an app built with own storage (the Gradle property ownStorage, as
        // the Cargo feature): a build with the Rust commands but not the app's flag
        // would keep a notification's reply box beside this sheet, so it refuses.
        if (!appHasOwnStorage(activity)) {
            return invoke.reject("This build has no own storage", UNSUPPORTED)
        }
        val args = invoke.parseArgs(SecretPromptArgs::class.java)
        // Open from the moment it is asked for, so a page's picker asked for in
        // the same moment is refused (MainActivity's chrome client reads it).
        SecretPromptState.open = true
        var answered = false
        val finish = { result: JSObject ->
            SecretPromptState.open = false
            if (!answered) {
                answered = true
                invoke.resolve(result)
            }
        }
        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed) {
                finish(JSObject())
                return@runOnUiThread
            }
            val host = activity as? FragmentActivity
            val resumed = host?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) ?: true
            if (!resumed) {
                SecretPromptState.open = false
                answered = true
                invoke.reject("Another window is in front", BUSY)
                return@runOnUiThread
            }
            // Light or dark as the app is; the system's until the page has said.
            val dark = SecretPromptState.appDark
                ?: ((activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
            val c = SheetColours(dark)
            val dp = { v: Float -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, activity.resources.displayMetrics).toInt() }
            val round = { fill: Int, radius: Float, stroke: Int? -> GradientDrawable().apply {
                setColor(fill)
                cornerRadius = dp(radius).toFloat()
                if (stroke != null) setStroke(dp(1f), stroke)
            } }
            val words = { text: String, size: Float, colour: Int, bold: Boolean -> TextView(activity).apply {
                this.text = text
                setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
                setTextColor(colour)
                if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            } }
            // One line comes from the input type itself. No `isSingleLine` after
            // it: that puts the single-line transformation in place of the
            // password one, and the secret would show as it is typed and reach
            // accessibility services as plain text.
            val field = EditText(activity).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
                contentDescription = args.field
                setTextColor(c.text)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                setPadding(dp(12f), 0, dp(12f), 0)
                background = round(c.sheet, 10f, c.line)
                setOnFocusChangeListener { _, has -> background = round(c.sheet, 10f, if (has) c.focus else c.line) }
            }
            val cancel = Button(activity).apply {
                text = "Cancel"
                isAllCaps = false
                setTextColor(c.text)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                background = round(Color.TRANSPARENT, 10f, c.line)
                stateListAnimator = null
            }
            val ok = Button(activity).apply {
                text = args.action
                isAllCaps = false
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                background = round(c.primary, 10f, null)
                stateListAnimator = null
                // An empty field confirms nothing.
                isEnabled = args.confirm
                alpha = if (args.confirm) 1f else 0.5f
            }
            field.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    ok.isEnabled = !s.isNullOrEmpty()
                    ok.alpha = if (ok.isEnabled) 1f else 0.5f
                }
            })
            val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
            val fill = ViewGroup.LayoutParams.MATCH_PARENT
            val below = { top: Float -> LinearLayout.LayoutParams(fill, wrap).apply { topMargin = dp(top) } }
            val sheet = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(20f), 0, dp(20f), 0)
                background = GradientDrawable().apply {
                    setColor(c.sheet)
                    val r = dp(18f).toFloat()
                    cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
                }
                // The storage as it will be reached: a row each, a line between.
                val (fixed, scrolling) = storageRows(args.labels)
                fun LinearLayout.rows(indices: List<Int>) {
                    if (indices.isEmpty()) return
                    addView(LinearLayout(activity).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(dp(12f), dp(2f), dp(12f), dp(2f))
                        background = round(c.card, 8f, c.cardLine)
                        indices.forEachIndexed { row, i ->
                            val label = args.labels[i]
                            if (row > 0) addView(View(activity).apply { setBackgroundColor(c.cardLine) }, LinearLayout.LayoutParams(fill, dp(1f)))
                            addView(LinearLayout(activity).apply {
                                orientation = LinearLayout.HORIZONTAL
                                setPadding(0, dp(8f), 0, dp(8f))
                                addView(words(label, 13f, c.muted, false), LinearLayout.LayoutParams(dp(96f), wrap))
                                addView(words(args.values.getOrElse(i) { "" }, 13f, c.text, true).apply {
                                    if (label == "Access key" || label == "Account") typeface = Typeface.MONOSPACE
                                    setTextIsSelectable(true)
                                }, LinearLayout.LayoutParams(0, wrap, 1f))
                            })
                        }
                    }, below(if (indices == scrolling) 12f else 0f))
                }
                // Measure against the resized sheet on every IME or font change.
                // A long destination scrolls independently of both the title and the field.
                fun section(content: LinearLayout.() -> Unit) = object : ScrollView(activity) {
                    var limit = Int.MAX_VALUE
                        set(value) {
                            if (field != value) forceLayout()
                            field = value
                        }
                    override fun onMeasure(widthSpec: Int, heightSpec: Int) {
                        val cap = minOf(limit, View.MeasureSpec.getSize(heightSpec))
                        super.onMeasure(widthSpec, View.MeasureSpec.makeMeasureSpec(cap, View.MeasureSpec.AT_MOST))
                    }
                }.apply {
                    isVerticalScrollBarEnabled = true
                    isScrollbarFadingEnabled = false
                    addView(LinearLayout(activity).apply {
                        orientation = LinearLayout.VERTICAL
                        content()
                    }, ViewGroup.LayoutParams(fill, wrap))
                }
                val heading = section {
                    // The handle, as the app's own sheets have.
                    addView(View(activity).apply { background = round(c.line, 2f, null) }, LinearLayout.LayoutParams(dp(36f), dp(4f)).apply {
                        gravity = Gravity.CENTER_HORIZONTAL
                        topMargin = dp(10f)
                        bottomMargin = dp(12f)
                    })
                    addView(LinearLayout(activity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        addView(words("P", 11f, Color.WHITE, true).apply {
                            gravity = Gravity.CENTER
                            background = round(c.primary, 5f, null)
                        }, LinearLayout.LayoutParams(dp(18f), dp(18f)))
                        addView(words("PrivacyNotes", 12f, c.muted, false), LinearLayout.LayoutParams(wrap, wrap).apply { marginStart = dp(8f) })
                    })
                    addView(words(args.title, 18f, c.text, true), below(10f))
                }
                val warning = section {
                    if (args.warning.isNotEmpty()) {
                        addView(words(args.warning, 13f, c.warn, false).apply {
                            setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
                            background = round((c.warn and 0x00FFFFFF) or 0x1F000000, 8f, (c.warn and 0x00FFFFFF) or 0x66000000)
                        }, below(0f))
                    }
                }
                val destination = section { rows(fixed.filter { args.labels[it] == "Server" }) }
                val previous = section { rows(fixed.filter { args.labels[it] != "Server" }) }
                val sections = listOf(heading, warning, destination, previous)
                addView(object : LinearLayout(activity) {
                    init {
                        orientation = VERTICAL
                        sections.forEach { addView(it, below(0f)) }
                    }
                    override fun onMeasure(widthSpec: Int, heightSpec: Int) {
                        val available = View.MeasureSpec.getSize(heightSpec)
                        val wanted = sections.map {
                            it.limit = available
                            measureChild(it, widthSpec, heightSpec)
                            it.measuredHeight
                        }
                        val limits = storageSections(available, dp(48f), dp(48f), wanted)
                        sections.forEachIndexed { i, section -> section.limit = limits[i] }
                        super.onMeasure(widthSpec, heightSpec)
                    }
                }, below(0f))
                addView(ScrollView(activity).apply {
                    isVerticalScrollBarEnabled = true
                    isScrollbarFadingEnabled = false
                    addView(LinearLayout(activity).apply {
                        orientation = LinearLayout.VERTICAL
                        addView(words(args.lead, 13.5f, c.soft, false).apply { setLineSpacing(0f, 1.15f) }, below(4f))
                        rows(scrolling)
                        if (!args.confirm) {
                            addView(words(args.field, 12.5f, c.soft, true), below(14f))
                            addView(field, LinearLayout.LayoutParams(fill, dp(48f)).apply { topMargin = dp(6f) })
                            addView(words(args.note, 12f, c.muted, false), below(8f))
                        }
                    }, ViewGroup.LayoutParams(fill, wrap))
                }, LinearLayout.LayoutParams(fill, 0, 1f))
                addView(LinearLayout(activity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    addView(cancel, LinearLayout.LayoutParams(0, dp(48f), 1f))
                    addView(ok, LinearLayout.LayoutParams(0, dp(48f), 1f).apply { marginStart = dp(10f) })
                }, below(0f))
            }
            // A dialog that cannot show, or whose activity is torn down under it
            // (a display size change, "Don't keep activities"), must not leave
            // the prompt open for ever: the gate would hold every command of the
            // app. Going to another app and back keeps it, for a paste.
            var watch: LifecycleEventObserver? = null
            try {
                // The window covers the screen, clear but for the dim; the sheet sits at its bottom. A window that
                // covers the screen is told the keyboard's height, which a window only as tall as the sheet is not.
                val screen = FrameLayout(activity).apply {
                    addView(sheet, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
                }
                val dialog = secretPromptDialog(screen)
                ok.setOnClickListener {
                    if (args.confirm) {
                        finish(JSObject().apply { put("yes", true) })
                    } else {
                        val secret = field.text.toString()
                        if (secret.isEmpty()) return@setOnClickListener
                        field.setText("")
                        finish(JSObject().apply { put("secret", secret) })
                    }
                    dialog.dismiss()
                }
                cancel.setOnClickListener { dialog.cancel() }
                dialog.setOnDismissListener {
                    watch?.let { host?.lifecycle?.removeObserver(it) }
                    field.setText("")
                    finish(JSObject())
                }
                dialog.setCanceledOnTouchOutside(false)
                dialog.window?.apply {
                    // A sheet from the bottom, the full width, over a dimmed app.
                    setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                    setGravity(Gravity.BOTTOM)
                    setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
                    addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                    setDimAmount(0.5f)
                    setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
                    if (!args.confirm) setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
                }
                // Android 15 and later draw the app edge to edge and no longer resize a window for the keyboard
                // (the app targets them), so there the screen-wide window lifts the sheet above the keyboard and the
                // navigation bar and keeps it below the status bar; when that leaves too little room, the scrolling
                // part between the heading and the buttons gives way. Older versions resize the window themselves.
                if (Build.VERSION.SDK_INT >= 35) {
                    dialog.window?.let { WindowCompat.setDecorFitsSystemWindows(it, false) }
                    ViewCompat.setOnApplyWindowInsetsListener(screen) { v, insets ->
                        val bars = insets.getInsets(WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.systemBars())
                        v.setPadding(0, bars.top, 0, bars.bottom)
                        insets
                    }
                }
                watch = LifecycleEventObserver { _, event ->
                    if (event == Lifecycle.Event.ON_DESTROY) {
                        runCatching { dialog.dismiss() }
                        field.setText("")
                        finish(JSObject())
                    }
                }.also { host?.lifecycle?.addObserver(it) }
                dialog.show()
                if (args.confirm) ok.requestFocus() else field.requestFocus()
            } catch (e: Exception) {
                watch?.let { host?.lifecycle?.removeObserver(it) }
                finish(JSObject())
            }
        }
    }

    /**
     * The alias and handle prefix of a purpose. Own storage has a key of its
     * own, so its handles never open through the device wrap's alias, and the
     * wrap's prefix check refuses them (own-storage.md, PR 4, rule 14).
     */
    private fun devicePurpose(purpose: String): Pair<String, String>? = when (purpose) {
        "wrap" -> DEVICE_ALIAS to DEVICE_HANDLE_PREFIX
        "own-storage" -> OWN_STORAGE_ALIAS to OWN_STORAGE_HANDLE_PREFIX
        else -> null
    }

    private fun openDevice(handle: String, alias: String, prefix: String): ByteArray {
        val rest = handle.removePrefix(prefix).takeIf { it != handle } ?: throw IllegalArgumentException("bad handle")
        val dot = rest.indexOf('.')
        if (dot <= 0) throw IllegalArgumentException("bad handle")
        val iv = unhex(rest.substring(0, dot)) ?: throw IllegalArgumentException("bad handle")
        val sealed = unhex(rest.substring(dot + 1)) ?: throw IllegalArgumentException("bad handle")
        val key = keyStore().getKey(alias, null) as? SecretKey ?: throw IllegalStateException("no device key")
        val cipher = Cipher.getInstance(AES_GCM)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        return cipher.doFinal(sealed)
    }

    /**
     * Makes the device key. The TEE, not StrongBox: StrongBox is slow and has
     * its own busy errors, and this key runs at every start.
     */
    @Synchronized
    private fun deviceKey(alias: String): SecretKey {
        (keyStore().getKey(alias, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(false)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
            init(spec)
            generateKey()
        }
    }

    /**
     * Shows the prompt on the UI thread and hands back the authenticated
     * cipher, or null with the code of the failure. The busy flag is released
     * once the prompt has answered.
     */
    private fun prompt(host: FragmentActivity, args: KeyArgs, cipher: Cipher, done: (Cipher?, String?) -> Unit) {
        val finish = { result: Cipher?, code: String? ->
            release()
            done(result, code)
        }
        host.runOnUiThread {
            // androidx refuses a prompt in an activity that is not in front
            // ("Called after onSaveInstanceState") and then never calls back,
            // which left the lock screen waiting for good. The lock screen
            // mounts while the app is still in the background, so the prompt
            // waits for the activity to come to the front.
            val lifecycle = host.lifecycle
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && !host.supportFragmentManager.isStateSaved) {
                show(host, args, cipher, finish)
            } else if (lifecycle.currentState == Lifecycle.State.DESTROYED) {
                finish(null, CANCELLED)
            } else {
                lifecycle.addObserver(object : LifecycleEventObserver {
                    override fun onStateChanged(source: androidx.lifecycle.LifecycleOwner, event: Lifecycle.Event) {
                        if (event == Lifecycle.Event.ON_RESUME) {
                            lifecycle.removeObserver(this)
                            show(host, args, cipher, finish)
                        } else if (event == Lifecycle.Event.ON_DESTROY) {
                            lifecycle.removeObserver(this)
                            finish(null, CANCELLED)
                        }
                    }
                })
            }
        }
    }

    private fun show(host: FragmentActivity, args: KeyArgs, cipher: Cipher, finish: (Cipher?, String?) -> Unit) {
        try {
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle(args.reason.ifEmpty { " " })
                .setNegativeButtonText(args.cancelTitle?.ifEmpty { null } ?: "Cancel")
                .setAllowedAuthenticators(BIOMETRIC_STRONG)
                .setConfirmationRequired(false)
                .build()
            BiometricPrompt(host, ContextCompat.getMainExecutor(host), object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val authed = result.cryptoObject?.cipher
                    finish(authed, if (authed == null) FAILED else null)
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    finish(null, codeFor(errorCode))
                }
                // onAuthenticationFailed (a finger not recognised) keeps the
                // prompt up; the system counts the tries.
            }).authenticate(info, BiometricPrompt.CryptoObject(cipher))
        } catch (e: Exception) {
            finish(null, FAILED)
        }
    }

    private fun codeFor(errorCode: Int): String = when (errorCode) {
        BiometricPrompt.ERROR_USER_CANCELED,
        BiometricPrompt.ERROR_NEGATIVE_BUTTON,
        BiometricPrompt.ERROR_CANCELED,
        BiometricPrompt.ERROR_TIMEOUT,
        BiometricPrompt.ERROR_LOCKOUT,
        BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> CANCELLED
        BiometricPrompt.ERROR_NO_BIOMETRICS -> UNENROLLED
        BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL -> GONE
        else -> FAILED
    }

    private fun generateKey(alias: String) {
        val builder = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT or KeyProperties.PURPOSE_ENCRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // 0 seconds: every use needs its own prompt. Biometric only, never
            // the device PIN: the app's own PIN and phrase are the fallback.
            builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        }
        // Below API 30 the default validity of -1 is the same rule: per use,
        // by biometric only.
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE).apply {
            initialize(builder.build())
            generateKeyPair()
        }
    }

    /** Seals with the public half, outside the Keystore, so no prompt is needed. */
    private fun seal(alias: String, secret: ByteArray): ByteArray {
        val certificate = keyStore().getCertificate(alias) ?: throw IllegalStateException("no certificate")
        val public = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(certificate.publicKey.encoded))
        val cipher = Cipher.getInstance("RSA/ECB/OAEPPadding")
        cipher.init(Cipher.ENCRYPT_MODE, public, OAEP)
        return cipher.doFinal(secret)
    }

    private fun decryptCipher(key: PrivateKey): Cipher {
        val cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        cipher.init(Cipher.DECRYPT_MODE, key, OAEP)
        return cipher
    }

    /** True when the Keystore says the key is invalidated for good, or it is missing; any other error is not proof. */
    private fun invalidated(alias: String): Boolean = try {
        val key = privateKey(alias)
        if (key != null) decryptCipher(key)
        key == null
    } catch (e: KeyPermanentlyInvalidatedException) {
        true
    } catch (e: Exception) {
        false
    }

    private fun isInvalidation(error: Throwable?): Boolean =
        generateSequence(error) { it.cause }.take(8).any { it is KeyPermanentlyInvalidatedException }

    private fun privateKey(alias: String): PrivateKey? = keyStore().getKey(alias, null) as? PrivateKey

    private fun deleteAlias(alias: String) {
        if (!alias.startsWith(ALIAS_PREFIX)) return
        runCatching { keyStore().deleteEntry(alias) }
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    /** `ks2.<alias>.<hex ciphertext>`, or an older `ks1.` one; anything else, or another app's alias, is no handle. */
    private fun parseHandle(handle: String?): Pair<String, ByteArray>? {
        if (handle == null) return null
        val prefix = listOf(HANDLE_PREFIX, ANY_SET_HANDLE_PREFIX).firstOrNull { handle.startsWith(it) } ?: return null
        val rest = handle.substring(prefix.length)
        val dot = rest.indexOf('.')
        if (dot <= 0) return null
        val alias = rest.substring(0, dot)
        if (!alias.startsWith(ALIAS_PREFIX)) return null
        val sealed = unhex(rest.substring(dot + 1)) ?: return null
        return if (sealed.isEmpty()) null else alias to sealed
    }

    private fun random(n: Int): ByteArray = ByteArray(n).also { SecureRandom().nextBytes(it) }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    private fun unhex(text: String): ByteArray? {
        if (text.length % 2 != 0) return null
        return try {
            ByteArray(text.length / 2) { i -> text.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
        } catch (e: NumberFormatException) {
            null
        }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS_PREFIX = "pn-bio-"
        const val HANDLE_PREFIX = "ks2."
        // A key made under setInvalidatedByBiometricEnrollment(false).
        const val ANY_SET_HANDLE_PREFIX = "ks1."
        // Outside ALIAS_PREFIX, so `delete` can never name it.
        const val DEVICE_ALIAS = "pn-device-1"
        const val DEVICE_HANDLE_PREFIX = "kd1."
        const val OWN_STORAGE_ALIAS = "pn-own-storage-1"
        const val OWN_STORAGE_HANDLE_PREFIX = "ko1."
        const val AES_GCM = "AES/GCM/NoPadding"
        const val SECRET_BYTES = 32
        const val STALE_PROMPT_MS = 180_000L
        const val UNSUPPORTED = "unsupported"
        const val CANCELLED = "cancelled"
        const val GONE = "gone"
        const val UNENROLLED = "unenrolled"
        const val FAILED = "failed"
        const val BUSY = "busy"
        // MGF1 with SHA-1: the Keystore takes no other MGF1 digest before API 34.
        val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
    }
}

/**
 * True in an app built with own storage: the app's resource
 * `bool/privacynotes_own_storage`, which its Gradle build makes from the
 * property `ownStorage`, read through the context. No such resource: false.
 * See own-storage.md, PR 4, rule 13.
 */
internal fun appHasOwnStorage(context: Context): Boolean {
  val id = context.resources.getIdentifier("privacynotes_own_storage", "bool", context.packageName)
  return id != 0 && context.resources.getBoolean(id)
}
