package app.privacynotes

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.LayoutCallback
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.WriteCallback
import android.util.Base64
import android.webkit.WebSettings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.privacynotes.biometrickey.SecretPromptState
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OfflinePrintTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext
  private val loader = OfflinePrintLoader(context)
  private var adapter: PrintDocumentAdapter? = null
  private val previousPrompt = SecretPromptState.open

  @After
  fun cleanup() {
    instrumentation.runOnMainSync {
      SecretPromptState.open = previousPrompt
      adapter?.onFinish()
      loader.current?.destroy()
    }
  }

  private fun awaitStep(start: (finish: (String?) -> Unit) -> Unit) {
    val done = CountDownLatch(1)
    val failure = AtomicReference<String>()
    instrumentation.runOnMainSync {
      start { error ->
        failure.set(error)
        done.countDown()
      }
    }
    assertTrue("WebView print callback timed out", done.await(20, TimeUnit.SECONDS))
    assertNull(failure.get())
  }

  @Test
  fun promptBlocksNewAndAlreadyLoadingDocuments() {
    for (alreadyOpen in listOf(true, false)) {
      awaitStep { finish ->
        SecretPromptState.open = alreadyOpen
        loader.load("<p>Local test</p>", "Test", { finish(null) }) { finish("Submitted over prompt") }
        if (!alreadyOpen) {
          assertNotNull(loader.current)
          SecretPromptState.open = true
        }
      }
      assertNull(loader.current)
    }
  }

  @Test
  fun offlineWebViewPrintsNoteAndEmbeddedImageToPdf() {
    val png = ByteArrayOutputStream()
    Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888).apply {
      eraseColor(Color.MAGENTA)
      assertTrue(compress(Bitmap.CompressFormat.PNG, 100, png))
      recycle()
    }
    val image = Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
    val html = """<!doctype html><p style="font-size:32px;color:black">Local note</p>
      <img width="120" height="120" src="data:image/png;base64,$image">"""
    awaitStep { finish ->
      SecretPromptState.open = false
      loader.load(html, "Test", { finish("Discarded offline document") }) {
        adapter = it
        finish(null)
      }
      val settings = checkNotNull(loader.current).settings
      assertFalse(settings.javaScriptEnabled)
      assertTrue(settings.blockNetworkLoads)
      assertFalse(settings.allowContentAccess)
      assertFalse(settings.allowFileAccess)
      assertEquals(WebSettings.LOAD_NO_CACHE, settings.cacheMode)
    }

    val document = checkNotNull(adapter)
    val attrs = PrintAttributes.Builder()
      .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
      .setResolution(PrintAttributes.Resolution("pdf", "PDF", 300, 300))
      .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
      .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
      .build()
    awaitStep { finish ->
      document.onStart()
      document.onLayout(null, attrs, CancellationSignal(), object : LayoutCallback() {
        override fun onLayoutFinished(info: PrintDocumentInfo, changed: Boolean) = finish(null)
        override fun onLayoutFailed(error: CharSequence?) = finish("Layout failed")
        override fun onLayoutCancelled() = finish("Layout canceled")
      }, Bundle())
    }

    val file = File.createTempFile("offline-print", ".pdf", context.cacheDir)
    try {
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_WRITE).use { output ->
        awaitStep { finish ->
          document.onWrite(arrayOf(PageRange.ALL_PAGES), output, CancellationSignal(), object : WriteCallback() {
            override fun onWriteFinished(pages: Array<out PageRange>) = finish(null)
            override fun onWriteFailed(error: CharSequence?) = finish("Write failed")
            override fun onWriteCancelled() = finish("Write canceled")
          })
        }
      }
      PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)).use { pdf ->
        assertEquals(1, pdf.pageCount)
        pdf.openPage(0).use { page ->
          val bitmap = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)
          bitmap.eraseColor(Color.WHITE)
          page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          val pixels = IntArray(page.width * page.height)
          bitmap.getPixels(pixels, 0, page.width, 0, 0, page.width, page.height)
          bitmap.recycle()
          assertTrue("Missing note text", pixels.count {
            Color.red(it) < 50 && Color.green(it) < 50 && Color.blue(it) < 50
          } > 40)
          assertTrue("Missing embedded PNG", pixels.count {
            Color.red(it) > 200 && Color.blue(it) > 200 && Color.green(it) < 50
          } > 500)
        }
      }
    } finally {
      file.delete()
    }
  }
}
