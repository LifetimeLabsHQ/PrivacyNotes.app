package app.privacynotes

import android.app.Activity
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.DialogInterface
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.View
import android.webkit.WebView
import androidx.activity.addCallback
import androidx.webkit.WebViewCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder

// Vendor package numbers can differ from the Chromium engine running the page.
internal fun outdatedWebView(userAgent: String, versionName: String?): Int? {
  val engine = Regex("""\bChrome/(\d+)\.""").find(userAgent)?.groupValues?.get(1)
    ?: versionName?.let { Regex("""(\d+)\.\d+\.\d+\.\d+""").matchEntire(it)?.groupValues?.get(1) }
  return engine?.toIntOrNull()?.takeIf { it in 1 until BuildConfig.MIN_WEBVIEW_MAJOR }
}

// AOSP and manufacturer WebViews may only be updatable through system settings.
internal fun webViewStoreUrl(packageName: String?): String? = when (packageName) {
  "com.google.android.webview", "com.google.android.webview.beta", "com.google.android.webview.dev",
  "com.google.android.webview.canary", "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary" ->
    "https://play.google.com/store/apps/details?id=$packageName"
  else -> null
}

internal fun Activity.webViewUpdateDialog(webView: WebView): Dialog? {
  val provider = WebViewCompat.getCurrentWebViewPackage(this)
  val major = outdatedWebView(webView.settings.userAgentString, provider?.versionName) ?: return null

  // Wry navigates immediately after this callback. An old engine must never have
  // to run the app or its JavaScript error handler to display the recovery UI.
  webView.settings.javaScriptEnabled = false
  webView.visibility = View.INVISIBLE
  val storeUrl = webViewStoreUrl(provider?.packageName)
  val label = provider?.applicationInfo?.loadLabel(packageManager)?.toString()
  val body = if (storeUrl != null && !label.isNullOrBlank()) {
    getString(R.string.webview_body).replace("{{provider}}", label)
  } else getString(R.string.webview_system)
  val dialog = MaterialAlertDialogBuilder(this)
    .setTitle(R.string.webview_title)
    .setMessage(body)
    .setPositiveButton(R.string.webview_update, null)
    .setNegativeButton(R.string.webview_retry, null)
    .show()
  dialog.setCanceledOnTouchOutside(false)
  // Match the app's normal Back behavior and keep the prompt in place on return.
  dialog.onBackPressedDispatcher.addCallback(dialog) { moveTaskToBack(true) }
  dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
    if (storeUrl != null) {
      val url = Uri.parse(storeUrl)
      if (openUpdate(Intent(Intent.ACTION_VIEW, url).setPackage("com.android.vending"))) return@setOnClickListener
      if (openUpdate(Intent(Intent.ACTION_VIEW, url))) return@setOnClickListener
    }
    dialog.setMessage(getString(R.string.webview_system))
    openUpdate(Intent(Settings.ACTION_SETTINGS))
  }
  dialog.getButton(DialogInterface.BUTTON_NEGATIVE).setOnClickListener {
    // Android normally restarts WebView clients on a provider update.
    val current = WebViewCompat.getCurrentWebViewPackage(this)
    if (current != null && (current.packageName != provider?.packageName || current.versionName != provider?.versionName)) {
      recreate()
    } else {
      dialog.setMessage(getString(R.string.webview_still_old).replace("{{version}}", major.toString()))
    }
  }
  return dialog
}

private fun Activity.openUpdate(intent: Intent): Boolean = try {
  startActivity(intent)
  true
} catch (_: ActivityNotFoundException) {
  false
} catch (_: SecurityException) {
  false
}
