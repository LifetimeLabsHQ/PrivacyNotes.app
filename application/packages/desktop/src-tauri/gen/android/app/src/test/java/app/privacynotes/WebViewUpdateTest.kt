package app.privacynotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WebViewUpdateTest {
  @Test
  fun linksOnlyToTheActiveStoreProvider() {
    for (id in listOf("com.android.chrome", "com.google.android.webview", "com.google.android.webview.beta")) {
      assertEquals("https://play.google.com/store/apps/details?id=$id", webViewStoreUrl(id))
    }
    assertNull(webViewStoreUrl("com.android.webview"))
    assertNull(webViewStoreUrl("com.vendor.webview"))
    assertNull(webViewStoreUrl(null))
  }

  @Test
  fun checksTheLoadedEngineAgainstTheWebBuildTarget() {
    for (major in listOf(52, 91, 106)) {
      assertEquals(major, outdatedWebView("Mozilla/5.0 Chrome/$major.0.0.0 Mobile Safari/537.36", null))
    }
    for (major in listOf(107, 119, 144)) {
      assertNull(outdatedWebView("Mozilla/5.0 Chrome/$major.0.0.0 Mobile Safari/537.36", null))
    }
  }

  @Test
  fun aVendorVersionCannotOverrideTheActualEngine() {
    assertNull(outdatedWebView("Chrome/119.0.6045.0", "10.0.0.1"))
    assertEquals(91, outdatedWebView("Chrome/91.0.4472.0", "144.0.0.0"))
  }

  @Test
  fun fallsBackToChromiumPackageVersionsAndAllowsUnknownEngines() {
    assertEquals(52, outdatedWebView("custom", "52.0.2743.98"))
    assertNull(outdatedWebView("custom", "144.0.0.0"))
    assertNull(outdatedWebView("custom", "1.0"))
    assertNull(outdatedWebView("custom", null))
    assertNull(outdatedWebView("Chrome/0.0.0.0", "unavailable"))
  }
}
