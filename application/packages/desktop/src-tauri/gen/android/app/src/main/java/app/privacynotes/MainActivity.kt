package app.privacynotes

import android.app.assist.AssistContent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.SystemClock
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.provider.OpenableColumns
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.autofill.AutofillManager
import android.view.contentcapture.ContentCaptureManager
import android.view.inputmethod.InputMethodManager
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.privacynotes.biometrickey.SecretPromptState
import app.privacynotes.mobilewidgets.WidgetShortcuts
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import org.json.JSONObject

internal fun printResourceAllowed(scheme: String?): Boolean = scheme.equals("data", ignoreCase = true)

// WebView may finish twice, or after the user opened a prompt. See PrintResourceTest.
internal class PrintCompletion {
  private var finished = false

  fun finish(promptOpen: Boolean, current: Boolean, submit: () -> Unit, discard: () -> Unit) {
    if (finished) return
    finished = true
    if (promptOpen || !current) discard() else submit()
  }
}

// Keep the view alive while the spooler requests pages. A local reference
// can be collected before the adapter finishes, leaving blank pages.
internal class OfflinePrintLoader(private val context: Context) {
  var current: WebView? = null
    private set

  fun load(
    html: String,
    jobName: String,
    discarded: () -> Unit = {},
    submit: (PrintDocumentAdapter) -> Unit,
  ) {
    if (SecretPromptState.open) return discarded()
    val webView = WebView(context)
    webView.settings.apply {
      javaScriptEnabled = false
      blockNetworkLoads = true
      allowContentAccess = false
      allowFileAccess = false
      cacheMode = WebSettings.LOAD_NO_CACHE
    }
    webView.webViewClient = object : WebViewClient() {
      private val completion = PrintCompletion()

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
        if (printResourceAllowed(request.url?.scheme)) null
        else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)

      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

      override fun onPageFinished(view: WebView, url: String) {
        completion.finish(
          promptOpen = SecretPromptState.open,
          current = current === view,
          submit = { submit(view.createPrintDocumentAdapter(jobName)) },
          discard = {
            if (current === view) current = null
            view.destroy()
            discarded()
          },
        )
      }
    }
    // The note has inline images and needs no base origin.
    current = webView
    webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
  }
}

// Named AppActivity so `.MainActivity` in AndroidManifest.xml can stay the
// default enabled `<activity-alias>` (preserving existing home-screen icons on
// upgrade while keeping this target activity always enabled for share intents
// and deep links, Signal pattern #1154). File stays MainActivity.kt to match
// the tracked carve-out in packages/desktop/.gitignore.
class AppActivity : TauriActivity() {
  // Bar strip colors pushed by the web layer through the __pnBars bridge
  // below. Null until the first push, which is a cold start before the
  // app's JS has run; applyDecorBackground() then falls back to the
  // system uiMode, the best guess available at that point and correct
  // under the default 'auto' theme mode.
  private var webBarColor: Int? = null
  private var webBarDark: Boolean? = null
  private val printLoader = OfflinePrintLoader(this)
  // Whether the app lock is on, pushed by the web layer through the
  // __pnPrivacy bridge below. Decides whether the recents card shows the
  // notes.
  private var privacyScreenArmed = false
  // Whether the user turned on the capture block, pushed through the same
  // bridge. While true, FLAG_SECURE stays up even with the app in focus, so a
  // screenshot or a screen recording of the app comes out black.
  private var captureBlocked = false
  // Live OS soft-keyboard visibility from WindowInsetsCompat.Type.ime() (#1192).
  @Volatile private var imeVisible = false
  // The black view laid over the content while the window has no focus.
  private var privacyCover: View? = null
  // Whether an autofill service shows its fill prompt over the app (#754).
  // The prompt takes window focus, and the cover must not black out the
  // screen the user is filling in. See onFillUi().
  private var fillUiShown = false
  // An AutofillManager.AutofillCallback on API 26 and up, null below. Typed
  // as Any so that loading this class on API 24 never resolves the class.
  private var fillUiCallback: Any? = null
  // The app's web view, told when a share has landed in the inbox. See takeShare().
  private var mainWebView: WebView? = null
  private var updateDialog: android.app.Dialog? = null
  // Copies shared files off the main thread, one share after another.
  private val shareCopier = Executors.newSingleThreadExecutor()
  // Timed auto-clear for vault secrets copied through __pnClipboard. Tracks a
  // monotonic generation in ClipDescription.extras so clearing checks metadata
  // without reading clipboard text (no Android 12+ paste toast).
  private val clipboardHandler = Handler(Looper.getMainLooper())
  private var clipboardGen = 0L
  private var pendingClipboardGen = 0L
  private var pendingClipboardDeadlineMs = 0L
  private var clipboardClearRunnable: Runnable? = null
  private var keyboardRetryRunnable: Runnable? = null
  // Back press routing (#174). TauriActivity sets wry's
  // handleBackNavigation to false, so with no callback of our own a
  // back press finishes the activity - the app appears to quit from
  // every screen. Route presses into the web app first
  // (window.__pnHandleBack in packages/web/src/androidBack.ts closes
  // the topmost overlay / leaves the open note and returns true);
  // when nothing is left to dismiss, background the app with state
  // preserved, like a home press - never finish(). Covers both the
  // 3-button Back and gesture-nav back swipes (both route through
  // OnBackPressedDispatcher).
  //
  // Registered HERE, not in onCreate: tauri core registers its own
  // always-enabled AppPlugin back callback asynchronously after
  // onCreate but before webview creation, and the dispatcher is LIFO -
  // a callback added in onCreate would sit below AppPlugin's, which
  // calls webView.goBack() whenever the webview has history (any
  // same-document #anchor navigation creates an entry) and would
  // silently swallow the entire cascade. Registering on webview
  // creation keeps ours on top of the dispatcher stack.
  // Tracked in git; restore after any `tauri android init`.
  override fun onWebViewCreate(webView: WebView) {
    updateDialog?.dismiss()
    updateDialog = webViewUpdateDialog(webView)
    if (updateDialog != null) return

    // Bar-color bridge (#205). wry calls setWebView() before it loads the
    // app URL, so the interface is in place for the very first document
    // and the boot-time paint already pushes. See applyDecorBackground().
    webView.addJavascriptInterface(BarsBridge(), "__pnBars")
    webView.addJavascriptInterface(PrintBridge(), "__pnPrint")
    webView.addJavascriptInterface(InstallerBridge(), "__pnInstaller")
    webView.addJavascriptInterface(PrivacyBridge(), "__pnPrivacy")
    webView.addJavascriptInterface(ClipboardBridge(), "__pnClipboard")
    webView.addJavascriptInterface(KeyboardBridge(), "__pnKeyboard")
    webView.addJavascriptInterface(AppIconBridge(), "__pnAppIcon")
    mainWebView = webView
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      webView.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }
    watchFillUi()
    // The web view's own dialogs (own-storage.md, PR 4, rule 13). wry sets
    // its chrome client right after this call returns, so a client set here
    // would be replaced; ours goes in on the next turn of the loop, before
    // the page's first script runs, and wraps a wry client of its own.
    // getWebChromeClient would hand back wry's, but needs API 26.
    webView.post { webView.webChromeClient = DialogGate(RustWebChromeClient(this, (webView as RustWebView).id)) }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackStarted(backEvent: BackEventCompat) {
        webView.evaluateJavascript("window.__pnBackStart?.(${backEvent.swipeEdge})", null)
      }
      override fun handleOnBackProgressed(backEvent: BackEventCompat) {
        val progress = String.format(Locale.US, "%.4f", backEvent.progress)
        webView.evaluateJavascript("window.__pnBackProgress?.($progress,${backEvent.swipeEdge})", null)
      }
      override fun handleOnBackCancelled() {
        webView.evaluateJavascript("window.__pnBackCancel?.()", null)
      }
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("window.__pnHandleBack ? window.__pnHandleBack() : false") { consumed ->
          if (consumed != "true") moveTaskToBack(true)
        }
      }
    })
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Soft-keyboard / edge-to-edge fix, community-verified for targetSdk 35+
    // (tauri-apps/tauri#10631): pad the DECOR view by the system bar insets
    // on all sides, use the keyboard inset for the bottom when it is taller,
    // and return CONSUMED so nothing below the decor - including Chromium's
    // own webview inset handling - applies the same insets again.
    // Weaker variants fail: content-view padding without consumption still
    // lets the webview shrink + pan its visual viewport a second time
    // (keyboard subtracted twice, header scrolled off-screen; verified on
    // device via logcat + visualViewport probes).
    // Consequences: the webview no longer draws under the bars, so CSS
    // env(safe-area-inset-*) reads 0 in the Android app, and the strips
    // behind the bars show the decor background, painted below to match the
    // app theme (pushed from paintNativeBars() in packages/web/src/theme.ts).
    //
    // enableEdgeToEdge() turns navigation-bar contrast enforcement ON, which
    // makes the framework paint a translucent scrim over the nav bar under
    // 3-button navigation. Against a strip we color ourselves that reads as a
    // seam between the app's bottom bar and the bar below it, so opt out.
    // Tracked in git; restore after any `tauri android init`.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      // Android 10 can disable Content Capture for the activity but lacks the
      // per-view setter. Calling it at startup crashes the app (privacyScreen.test.ts).
      getSystemService(ContentCaptureManager::class.java)?.isContentCaptureEnabled = false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.decorView.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
    }
    applyDecorBackground()
    // A restored activity carries the intent it was started with; that share
    // was taken the first time.
    if (savedInstanceState == null) takeShare(intent)
    if (savedInstanceState == null) WidgetShortcuts.handle(this, intent)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime()) || ime.bottom > bars.bottom
      view.setPadding(bars.left, bars.top, bars.right, max(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    takeShare(intent)
    WidgetShortcuts.handle(this, intent)
  }

  /**
   * Refuse Android Assist / on-device AI context requests (#1155).
   * Skipping `super` prevents Android from handing the launch intent or
   * structured content to an assistant. Always active, with no impact on
   * user screenshots, screen sharing, or TalkBack.
   */
  override fun onProvideAssistData(data: Bundle?) {
    data?.clear()
  }

  override fun onProvideAssistContent(outContent: AssistContent) {
    outContent.webUri = null
    outContent.structuredData = null
  }

  /**
   * The share sheet (#357): writes what another app shared into the share
   * inbox, the same layout the iOS share extension writes, and the app takes
   * it from there after sign-in and the app lock (src/share_inbox.rs reads it,
   * packages/web/src/useShareInbox.ts drains it).
   *
   * Any app can send here, so nothing it names is trusted: only a content://
   * stream is read, never a file:// path and never one of our own provider's
   * URIs, which could point the copy at this app's private files. Each file
   * is copied with a byte cap under a .tmp- name, and the items of one share
   * are renamed into place together once every copy is done: the app is in
   * front while this runs, and a drain must see the whole share or none of it.
   */
  private fun takeShare(intent: Intent?) {
    val action = intent?.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
    val text = sharedText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT), SHARE_MAX_TEXT)
    val subject = sharedText(intent.getStringExtra(Intent.EXTRA_SUBJECT), SHARE_MAX_SHORT)
    val streams = sharedStreams(intent, action == Intent.ACTION_SEND_MULTIPLE).take(SHARE_MAX_FILES)
    shareCopier.execute {
      val inbox = File(dataDir, "ShareInbox").apply { mkdirs() }
      // Any installed app can send this intent, explicitly and with no
      // chooser, while the app is locked or signed out. Items wait for the
      // drain, which saves each one, so only the room the cap leaves is taken.
      val waiting = inbox.listFiles { f -> f.isDirectory && !f.name.startsWith(".tmp-") }?.size ?: 0
      val room = (SHARE_MAX_WAITING - waiting).coerceAtLeast(0)
      if (room == 0) return@execute
      val ready = mutableListOf<Pair<File, String>>()
      val skipped = mutableListOf<ShareNotice>()
      for (uri in streams.take(room)) copySharedFile(uri, inbox, skipped)?.let { ready.add(it) }
      if (!text.isNullOrEmpty() && ready.size < room) {
        val item = if (Regex("^https?://\\S+$", RegexOption.IGNORE_CASE).matches(text)) {
          JSONObject().put("kind", "url").put("url", text).put("title", subject ?: "")
        } else {
          // Destination fields always come from the unlocked approval sheet.
          JSONObject().put("kind", "text").put("text", text).put("title", subject)
        }
        val inline = noticeWithText(room - ready.size, skipped)
        if (inline != null) {
          item.put("skippedName", inline.name)
          if (inline.unreadable) item.put("skippedUnreadable", true)
        }
        stageShareItem(inbox, item)?.let {
          ready.add(it)
          if (inline != null) skipped.removeAt(0)
        }
      }
      for (failure in skipped) {
        val kind = if (failure.unreadable) "unreadable" else "oversize"
        val notice = JSONObject().put("kind", kind).put("name", failure.name)
        stageShareItem(inbox, notice)?.let { ready.add(it) }
      }
      for ((tmp, id) in ready) {
        if (!tmp.renameTo(File(inbox, id))) tmp.deleteRecursively()
      }
      // An app already showing drains on this; a cold start drains on mount.
      runOnUiThread {
        mainWebView?.evaluateJavascript("window.dispatchEvent(new Event('pn-share-inbox'))", null)
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun sharedStreams(intent: Intent, multiple: Boolean): List<Uri> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (multiple) sharedStreamList(intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java))
      else listOfNotNull(intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java))
    } else {
      if (multiple) sharedStreamList(intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM))
      else listOfNotNull(intent.getParcelableExtra(Intent.EXTRA_STREAM))
    }

  /** Copies one stream into a staged .tmp- folder, or returns null. */
  private fun copySharedFile(uri: Uri, inbox: File, skipped: MutableList<ShareNotice>): Pair<File, String>? {
    // Android drops a user id in front (`0@authority`) before it looks the
    // provider up, so the comparison is on what follows the last `@`, and any
    // provider of this package is refused (beta issue 176).
    val authority = uri.authority?.substringAfterLast('@')
    if (uri.scheme != "content" || authority == null || authority == "$packageName.fileprovider" ||
      packageManager.resolveContentProvider(authority, 0)?.packageName == packageName) return null
    val id = UUID.randomUUID().toString()
    val tmp = File(inbox, ".tmp-$id")
    var staged = false
    var fileName = SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.US).format(Date())
    var oversized = false
    try {
      var name: String? = null
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) name = c.getString(0)
      }
      val mime = contentResolver.getType(uri) ?: ""
      // A name with no directory part; the time of the share when the sender
      // gives none, which reads the same in every language.
      val provided = name?.substringAfterLast('/')?.trim()?.take(SHARE_MAX_SHORT)
      if (provided.isNullOrEmpty() || provided == "." || provided == "..") {
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
        if (ext != null) fileName += ".$ext"
      } else fileName = provided
      val kind = contentResolver.openAssetFileDescriptor(uri, "r")?.use { asset ->
        val length = asset.length
        tmp.mkdirs()
        asset.createInputStream().use { src ->
          File(tmp, "payload").outputStream().use { out -> copySharePayload(src, out, SHARE_MAX_FILE_BYTES, length) }
        }
      } ?: return null
      oversized = kind == "oversize"
      if (oversized) return null
      writeItemJson(tmp, JSONObject().put("kind", kind).put("name", fileName).put("mime", mime))
      staged = true
      return tmp to id
    } catch (e: Exception) {
      // The class name only: the message can carry the sender's URI.
      android.util.Log.w("PrivacyNotes", "share copy failed: ${e.javaClass.simpleName}")
      return null
    } finally {
      if (!staged) {
        if (tmp.exists()) tmp.deleteRecursively()
        skipped.add(ShareNotice(fileName, unreadable = !oversized))
      }
    }
  }

  /** Stages a link or text item in a .tmp- folder, or returns null. */
  private fun stageShareItem(inbox: File, item: JSONObject): Pair<File, String>? {
    val id = UUID.randomUUID().toString()
    val tmp = File(inbox, ".tmp-$id")
    return try {
      tmp.mkdirs()
      writeItemJson(tmp, item)
      tmp to id
    } catch (_: Exception) {
      tmp.deleteRecursively()
      null
    }
  }

  private fun writeItemJson(tmp: File, item: JSONObject) {
    item.put("v", 1).put("created", System.currentTimeMillis())
    File(tmp, "item.json").writeText(item.toString())
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    // uiMode is in configChanges, so a system light/dark switch lands here
    // instead of recreating the activity; keep the bar strips matching.
    // Once the web layer has pushed, this repaints the same colors and the
    // real update arrives from paintNativeBars() - under 'auto' the web
    // layer has its own matchMedia listener, and under a pinned mode an OS
    // flip must NOT change the strips at all.
    applyDecorBackground()
  }

  /**
   * Paint the strips behind the status and navigation bars, and pick the
   * glyph color that reads against them.
   *
   * Prefers what the web layer pushed, because only it knows the answer:
   * the light/dark MODE can be pinned against the OS, and on top of that
   * sits a color theme (Cream, Slate, Navy) whose surface is nowhere near
   * either default. Reading the system uiMode here got both wrong - a
   * Cream app on a dark phone showed black bars (#205).
   *
   * The fallback is the pre-bridge behavior and covers exactly one moment,
   * the cold start before the app's first paint.
   */
  private fun applyDecorBackground() {
    val dark = webBarDark ?: ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES)
    window.decorView.setBackgroundColor(
      webBarColor ?: if (dark) Color.parseColor("#171514") else Color.parseColor("#F1F6FE")
    )
    // The gesture pill, the 3-button glyphs, the clock and the status
    // icons. enableEdgeToEdge() derives these from the system uiMode too,
    // so without this a light strip on a dark phone kept white glyphs and
    // the nav pill disappeared into the bar.
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }

  /**
   * Hide the notes from the recents card while the app lock is on.
   *
   * Android photographs an activity as it leaves the screen and shows that
   * picture in recents. An open note is readable there, and the app lock never
   * runs, because the app was never opened.
   *
   * Two halves, because the overview draws the card two different ways and each
   * way needs its own answer. FLAG_SECURE marks the window's surface secure and
   * the snapshot system refuses a secure surface, so the stored picture is never
   * taken. That covers the card you meet coming back from another app. It does
   * NOT cover the card you meet pressing recents from inside the app, because
   * that one composites the live window rather than a stored picture, and a
   * live window is not something a flag can withhold. Only changing what the
   * window draws reaches it, which is what showPrivacyCover does, and it is the
   * same thing the iOS half does with a UIView.
   *
   * Both are raised the moment the window loses focus.
   *
   * The hook is onWindowFocusChanged and NOT onPause, which is the whole
   * difference between this working and not. Pressing the recents button from
   * inside the app does not pause the activity at all: the overview opens, the
   * system photographs the window, and onPause arrives later or never. Measured
   * on a Pixel 10 on Android 16, where the flag was absent from the window at
   * the moment the card was drawn. Losing window focus happens first, on every
   * route out of the app, so that is where the flag belongs.
   *
   * Focus also goes when a dialog, the notification shade or the biometric
   * prompt comes up. Raising the flag there costs nothing: the app is behind
   * something the user is already looking at, and focus returning clears it.
   *
   * The API 33 alternative, setRecentsScreenshotEnabled(false), reads like the
   * better fit because it touches nothing but the card. It was tried first and
   * does not hold: on a Pixel 10 running Android 16 the card still showed the
   * live screen with the flag set. Its own documentation calls it a hint, and
   * the system falls back to the window's theme background only when it feels
   * like it.
   *
   * FLAG_SECURE also blocks screenshots and screen recording, which would be
   * the wrong trade if it were always on for everybody. Focus returning clears
   * it, and taking a screenshot does not take focus, so a user photographing
   * their own notes is unaffected. The exception is the capture block: a user
   * who turned it on asked for exactly that trade, so focus returning leaves
   * the flag up.
   *
   * Tracked in git; restore after any `tauri android init`.
   */
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      // Cleared whatever the armed state is: a user who turns the app lock off
      // while the app is away must not come back to a covered window that
      // still refuses screenshots. Only the capture block keeps the flag.
      if (!captureBlocked) {
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
      hidePrivacyCover()
      // First moment a copied secret's clip is readable again: run a clear that came due while away.
      if (pendingClipboardGen != 0L) clearClipboardIfUnchanged(pendingClipboardGen)
    } else if (privacyScreenArmed) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      if (!fillUiShown) showPrivacyCover()
    }
  }

  /**
   * A password manager's fill prompt takes window focus, and the cover then
   * blacked out the PIN screen under the prompt (#754). The autofill system
   * says when its prompt is up, so the cover stays down for that time.
   *
   * FLAG_SECURE still goes up on the focus loss, so the stored recents picture
   * is still refused. What the prompt leaves open is the live window in an
   * overview opened while the prompt shows; opening it closes the prompt,
   * the hidden event arrives, and the cover goes up then.
   *
   * The events can come before or after the focus change, so each side
   * checks the other. On a Pixel 10 (Android 16) the shown event came first,
   * about 50 ms before the focus loss.
   *
   * Registered from onWebViewCreate, once the web view exists. Registered in
   * onCreate, the callback did not fire in one device run, and every run
   * from onWebViewCreate did.
   */
  private fun watchFillUi() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(AutofillManager::class.java) ?: return
    val callback = object : AutofillManager.AutofillCallback() {
      override fun onAutofillEvent(view: View, event: Int) = onFillUi(event)
      override fun onAutofillEvent(view: View, virtualId: Int, event: Int) = onFillUi(event)
    }
    manager.registerCallback(callback)
    fillUiCallback = callback
  }

  private fun onFillUi(event: Int) {
    runOnUiThread {
      fillUiShown = event == AutofillManager.AutofillCallback.EVENT_INPUT_SHOWN
      if (fillUiShown) {
        hidePrivacyCover()
      } else if (privacyScreenArmed && !hasWindowFocus()) {
        showPrivacyCover()
      }
    }
  }

  override fun onDestroy() {
    updateDialog?.dismiss()
    updateDialog = null
    clipboardClearRunnable?.let { clipboardHandler.removeCallbacks(it) }
    clipboardClearRunnable = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      (fillUiCallback as? AutofillManager.AutofillCallback)?.let {
        getSystemService(AutofillManager::class.java)?.unregisterCallback(it)
      }
    }
    super.onDestroy()
  }

  @Synchronized
  private fun clearClipboardIfUnchanged(gen: Long) {
    if (pendingClipboardGen != gen) return
    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    val descGen = cm.primaryClipDescription?.let { it.extras?.getLong(CLIP_GEN_EXTRA, -1L) ?: -1L }
    val currentGen = clipGenOf(descGen, Build.VERSION.SDK_INT, hasWindowFocus())
    val step = clipClearStep(gen, pendingClipboardDeadlineMs, SystemClock.elapsedRealtime(), currentGen)
    if (step == ClipClear.WAIT) return
    pendingClipboardGen = 0L
    pendingClipboardDeadlineMs = 0L
    clipboardClearRunnable = null
    if (step == ClipClear.DROP) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      cm.clearPrimaryClip()
    } else {
      cm.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }

  /**
   * Lay a black view over everything the window draws.
   *
   * FLAG_SECURE answers the picture the system stores, which is what the card
   * shows once the app has stopped. It does not answer the first moment: the
   * overview opened from inside the app composites the live window, and a live
   * window is not a stored picture. Only changing what the window draws
   * reaches that, which is the same thing the iOS half does with a UIView.
   *
   * The decor background goes black with it, because the view is laid out
   * inside the decor's padding and the bar strips would otherwise keep the
   * theme colour around a black rectangle.
   */
  private fun showPrivacyCover() {
    if (privacyCover != null) return
    val decor = window.decorView as? ViewGroup ?: return
    val cover = View(this)
    cover.setBackgroundColor(Color.BLACK)
    cover.layoutParams = ViewGroup.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
    )
    decor.addView(cover)
    decor.setBackgroundColor(Color.BLACK)
    privacyCover = cover
  }

  private fun hidePrivacyCover() {
    val cover = privacyCover ?: return
    (cover.parent as? ViewGroup)?.removeView(cover)
    privacyCover = null
    applyDecorBackground()
  }

  /**
   * JS -> native channel for the app lock state. `set` is called from
   * applyPrivacyScreen() in packages/web/src/privacyScreen.ts, from the one
   * place local settings are written, so turning the lock off disarms this on
   * the same path that turning it on arms it.
   *
   * @JavascriptInterface methods arrive on a binder thread, hence the hop.
   */
  private inner class PrivacyBridge {
    @JavascriptInterface
    fun set(enabled: Boolean) {
      runOnUiThread {
        privacyScreenArmed = enabled
        if (!enabled) {
          hidePrivacyCover()
          if (!captureBlocked) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
          }
        }
      }
    }

    /**
     * The capture block. On raises FLAG_SECURE at once and keeps it up; off
     * clears it unless the window is away with the cover armed, where focus
     * returning clears it instead. Also toggles view-level accessibility and
     * content sensitivity flags on Android 14+/15+ (#1155).
     */
    @JavascriptInterface
    fun block(enabled: Boolean) {
      runOnUiThread {
        captureBlocked = enabled
        if (enabled) {
          window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else if (hasWindowFocus() || !privacyScreenArmed) {
          window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        applyViewCaptureSensitivity(enabled)
      }
    }
  }

  private fun applyViewCaptureSensitivity(enabled: Boolean) {
    val views = listOfNotNull(window?.decorView, mainWebView)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val mode = if (enabled) View.ACCESSIBILITY_DATA_SENSITIVE_YES else View.ACCESSIBILITY_DATA_SENSITIVE_AUTO
      for (v in views) v.setAccessibilityDataSensitive(mode)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      val mode = if (enabled) View.CONTENT_SENSITIVITY_SENSITIVE else View.CONTENT_SENSITIVITY_AUTO
      for (v in views) v.contentSensitivity = mode
    }
  }

  // A clear must not run between checking the stamp and publishing a replacement.
  @Synchronized
  private fun publishSecret(text: String): Long? {
    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
    val gen = ++clipboardGen
    val clip = ClipData.newPlainText("", text)
    clip.description.extras = PersistableBundle().apply {
      putBoolean("android.content.extra.IS_SENSITIVE", true)
      putLong(CLIP_GEN_EXTRA, gen)
    }
    cm.setPrimaryClip(clip)
    return gen
  }

  /**
   * JS -> native channel for copying vault secrets with EXTRA_IS_SENSITIVE and
   * timed auto-clear. Report a refused write to the caller before it shows
   * success. Only timer registration needs the UI queue.
   *
   * Tracked in git; restore after any `tauri android init`.
   */
  private inner class ClipboardBridge {
    @JavascriptInterface
    fun copySecret(text: String, clearAfterSecs: Int): Boolean {
      if (text.length > CLIP_MAX_SECRET_CHARS) return false
      val secs = clearAfterSecs.coerceIn(0, CLIP_MAX_CLEAR_SECS)
      val gen = try {
        publishSecret(text) ?: return false
      } catch (_: Exception) {
        return false
      }
      scheduleClear(gen, secs)
      return true
    }

    private fun scheduleClear(gen: Long, secs: Int) {
      runOnUiThread {
        clipboardClearRunnable?.let { clipboardHandler.removeCallbacks(it) }
        clipboardClearRunnable = null
        if (secs > 0) {
          pendingClipboardGen = gen
          pendingClipboardDeadlineMs = SystemClock.elapsedRealtime() + secs * 1000L
          val task = Runnable { clearClipboardIfUnchanged(gen) }
          clipboardClearRunnable = task
          clipboardHandler.postDelayed(task, secs * 1000L)
        } else {
          pendingClipboardGen = 0L
          pendingClipboardDeadlineMs = 0L
        }
      }
    }

    @JavascriptInterface
    fun clearPending() {
      // The same UI queue orders copy registration and wipes. A later copy registers after this check.
      runOnUiThread {
        val gen = pendingClipboardGen
        if (gen == 0L) return@runOnUiThread
        pendingClipboardDeadlineMs = 0L
        clearClipboardIfUnchanged(gen)
      }
    }
  }

  // Android WebView ignores window.print(). Bridge calls arrive on a binder thread.
  private inner class PrintBridge {
    @JavascriptInterface
    fun print(html: String, jobName: String) {
      if (SecretPromptState.open) return
      runOnUiThread {
        printLoader.load(html, jobName) { adapter ->
          val manager = getSystemService(Context.PRINT_SERVICE) as? PrintManager
          manager?.print(jobName, adapter, PrintAttributes.Builder().build())
        }
      }
    }
  }

  /**
   * JS -> native channel for the installing package name.
   *
   * The direct APK is the same file whether a store put it here or the user
   * downloaded it in a browser, so the frontend cannot tell from the build
   * alone whether anything else is going to update this app. Android knows,
   * and this is the only way to ask: androidInstaller.ts turns the answer
   * into "a store keeps this current" and suppresses the update prompt on a
   * true.
   *
   * An empty string means nobody claimed the install, which is what a raw
   * sideload looks like. getInstallSourceInfo arrived in API 30 and the app
   * runs from API 24, hence the deprecated call underneath it.
   *
   * Tracked in git; restore after any `tauri android init`.
   */
  private inner class InstallerBridge {
    @JavascriptInterface
    fun get(): String {
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          packageManager.getInstallSourceInfo(packageName).installingPackageName
        } else {
          @Suppress("DEPRECATION")
          packageManager.getInstallerPackageName(packageName)
        } ?: ""
      } catch (e: PackageManager.NameNotFoundException) {
        ""
      }
    }
  }

  /**
   * JS -> native channel for the bar colors. `set` is called from
   * paintNativeBars() in packages/web/src/theme.ts on every theme change,
   * with the resolved `--pn-surface-0` of the active palette.
   *
   * @JavascriptInterface methods arrive on a binder thread, hence the hop.
   */
  private inner class BarsBridge {
    @JavascriptInterface
    fun set(color: String, dark: Boolean) {
      // The own storage sheet is drawn light or dark as the app is (own-storage.md, PR 4, rule 12).
      SecretPromptState.appDark = dark
      val parsed = try {
        Color.parseColor(color)
      } catch (e: IllegalArgumentException) {
        return
      }
      runOnUiThread {
        webBarColor = parsed
        webBarDark = dark
        applyDecorBackground()
      }
    }
  }

  /**
   * Raises or dismisses the soft keyboard on the lock screen (#1103). Android
   * WebView focuses an input programmatically without popping the IME until a
   * native show call runs on the focused web view.
   * Tracked in git; restore after any `tauri android init`.
   */
  inner class KeyboardBridge {
    @JavascriptInterface
    fun show() {
      runOnUiThread {
        val wv = mainWebView ?: return@runOnUiThread
        keyboardRetryRunnable?.let { wv.removeCallbacks(it) }
        val tryShow = {
          if (hasWindowFocus() && privacyCover?.visibility != View.VISIBLE) {
            wv.requestFocus()
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(wv, 0)
            WindowCompat.getInsetsController(window, wv).show(WindowInsetsCompat.Type.ime())
          }
        }
        tryShow()
        val retry = Runnable {
          val imeVisible = ViewCompat.getRootWindowInsets(wv)
            ?.isVisible(WindowInsetsCompat.Type.ime()) == true
          if (!imeVisible) tryShow()
        }
        keyboardRetryRunnable = retry
        wv.postDelayed(retry, 120L)
      }
    }

    @JavascriptInterface
    fun hide() {
      runOnUiThread {
        val wv = mainWebView ?: return@runOnUiThread
        keyboardRetryRunnable?.let { wv.removeCallbacks(it) }
        keyboardRetryRunnable = null
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(wv.windowToken, 0)
      }
    }

    @JavascriptInterface
    fun isVisible(): Boolean = imeVisible
  }

  /**
   * Alternative Android launcher icons via `<activity-alias>` (#1154), closely
   * following Signal's `AppIconUtility.kt`:
   *   1. Enable the target alias FIRST (`DONT_KILL_APP`),
   *   2. Disable the previously active alias SECOND,
   *   3. Sweep all remaining aliases disabled so a mid-swap crash never leaves
   *      zero or duplicate launcher icons.
   * Reading the active icon self-heals back to `"default"` if none is enabled.
   */
  private inner class AppIconBridge {
    private val presets: List<Pair<String, String>> = listOf(
      "default" to ".MainActivity",
      "dark" to ".LauncherAltDark",
      "tinted" to ".LauncherAltTinted",
      "liquid" to ".LauncherAltLiquid",
      "note-boy" to ".LauncherAltNoteBoy",
      "plain-page" to ".LauncherAltPlainPage",
      "minimal-fold" to ".LauncherAltMinimalFold",
      "journal" to ".LauncherAltJournal",
      "weather" to ".LauncherAltWeather",
      "utilities" to ".LauncherAltUtilities",
      "camera" to ".LauncherAltCamera",
    )

    private fun componentFor(suffix: String): ComponentName =
      ComponentName(applicationContext, "${applicationContext.packageName}$suffix")

    private fun readActiveId(): String {
      val pm = applicationContext.packageManager
      for ((id, suffix) in presets) {
        val state = pm.getComponentEnabledSetting(componentFor(suffix))
        if (id == "default" && state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT) {
          return id
        }
        if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
          return id
        }
      }
      // Self-heal if PackageManager reports every alias disabled.
      applyIcon("default", null)
      return "default"
    }

    private fun applyIcon(desiredId: String, previousId: String?): Boolean {
      val desired = presets.firstOrNull { it.first == desiredId } ?: return false
      val pm = applicationContext.packageManager
      pm.setComponentEnabledSetting(
        componentFor(desired.second),
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP,
      )
      val prev = previousId?.let { id -> presets.firstOrNull { it.first == id } }
      if (prev != null && prev.first != desired.first) {
        pm.setComponentEnabledSetting(
          componentFor(prev.second),
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP,
        )
      }
      for ((id, suffix) in presets) {
        if (id == desired.first || id == prev?.first) continue
        val comp = componentFor(suffix)
        if (pm.getComponentEnabledSetting(comp) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
          pm.setComponentEnabledSetting(
            comp,
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
          )
        }
      }
      WidgetShortcuts.rebind(applicationContext, componentFor(desired.second))
      return true
    }

    @JavascriptInterface
    fun get(): String = try {
      readActiveId()
    } catch (_: Throwable) {
      "default"
    }

    @JavascriptInterface
    fun set(id: String): Boolean {
      if (presets.none { it.first == id }) return false
      return try {
        val prev = readActiveId()
        if (prev == id) return true
        applyIcon(id, prev)
      } catch (_: Throwable) {
        false
      }
    }
  }

  /**
   * The web view's chrome client: wry's, with its script dialogs and file
   * pickers gated (own-storage.md, PR 4, rule 13). `prompt()` never opens, so
   * a script cannot ask for the storage secret in a box that hands the text
   * back to it, and `alert()` and `confirm()` answer at once while the prompt
   * for a storage secret is open. The page's own Save picker
   * (`showSaveFilePicker`, MODE_SAVE) never opens, since it hands the typed
   * name back to the page and the app saves through its own command, and no
   * picker opens while the prompt is. Every other call goes to wry's client: this list
   * is every method RustWebChromeClient overrides (wry 0.57), and a method
   * wry adds later needs a line here.
   * Tracked in git; restore after any `tauri android init`.
   */
  private class DialogGate(private val inner: WebChromeClient) : WebChromeClient() {
    override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String, result: JsPromptResult): Boolean {
      result.cancel()
      return true
    }

    override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean {
      if (SecretPromptState.open) {
        result.cancel()
        return true
      }
      return inner.onJsAlert(view, url, message, result)
    }

    override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean {
      if (SecretPromptState.open) {
        result.cancel()
        return true
      }
      return inner.onJsConfirm(view, url, message, result)
    }

    override fun onShowCustomView(view: View, callback: CustomViewCallback) = inner.onShowCustomView(view, callback)

    override fun onHideCustomView() = inner.onHideCustomView()

    override fun onPermissionRequest(request: PermissionRequest) = inner.onPermissionRequest(request)

    override fun getDefaultVideoPoster(): Bitmap? = inner.defaultVideoPoster

    override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
      inner.onGeolocationPermissionsShowPrompt(origin, callback)

    override fun onShowFileChooser(webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, fileChooserParams: FileChooserParams): Boolean {
      if (SecretPromptState.open || fileChooserParams.mode == FileChooserParams.MODE_SAVE) {
        filePathCallback.onReceiveValue(null)
        return true
      }
      return inner.onShowFileChooser(webView, filePathCallback, fileChooserParams)
    }

    override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean = inner.onConsoleMessage(consoleMessage)

    override fun onReceivedTitle(view: WebView, title: String) = inner.onReceivedTitle(view, title)
  }

  private companion object {
    // Unsolicited shares wait on disk before unlock. Keep their cap independent
    // of in-app uploads.
    const val SHARE_MAX_FILE_BYTES = 100L * 1000 * 1000
    const val SHARE_MAX_TEXT = 500_000
    const val SHARE_MAX_SHORT = 1_000
    const val SHARE_MAX_FILES = 10
    // Shares waiting in the inbox before a new one is refused.
    const val SHARE_MAX_WAITING = 50
    const val CLIP_GEN_EXTRA = "app.privacynotes.clip_gen"
    const val CLIP_MAX_SECRET_CHARS = 256 * 1024
    const val CLIP_MAX_CLEAR_SECS = 3600
  }
}

internal enum class ClipClear { CLEAR, WAIT, DROP }

/**
 * The entries of an ACTION_SEND_MULTIPLE stream list. Any installed app can send
 * that intent, and its list can hold a null or, below Android 13 where the read
 * is untyped, an entry that is not a Uri: the copy thread would stop on it and
 * take the app down, so only Uri entries are kept.
 */
internal fun sharedStreamList(list: List<*>?): List<Uri> = list.orEmpty().filterIsInstance<Uri>()

/**
 * The generation stamp of the current clip for [clipClearStep]. `descGen` is the
 * stamp read from the clip description (-1 when it carries none), or null when
 * the description itself is null. Android 10 (API 29) and later return null to
 * an app without window focus, so null there means unreadable (null result);
 * with focus, or below Android 10, a null description means an empty clipboard
 * (-1, not ours).
 */
internal fun clipGenOf(descGen: Long?, sdk: Int, focused: Boolean): Long? =
  descGen ?: if (sdk >= 29 && !focused) null else -1L

/**
 * The timed clear of a copied vault secret: clear once the deadline has passed,
 * and only if the clip still carries our generation stamp. `currentGen` is null
 * when the clip description cannot be read (Android 10 and later hide it from an
 * app without input focus, the normal case when the person switched away to
 * paste). Unreadable is not "replaced", so it keeps waiting for the window to
 * regain focus.
 */
internal fun clipClearStep(pendingGen: Long, deadlineMs: Long, nowMs: Long, currentGen: Long?): ClipClear = when {
  nowMs < deadlineMs -> ClipClear.WAIT
  currentGen == null -> ClipClear.WAIT
  currentGen == pendingGen -> ClipClear.CLEAR
  else -> ClipClear.DROP
}
