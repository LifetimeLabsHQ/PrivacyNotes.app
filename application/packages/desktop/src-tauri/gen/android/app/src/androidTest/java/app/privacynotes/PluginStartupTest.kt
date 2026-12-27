package app.privacynotes

import android.app.Activity
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.tauri.deep_link.DeepLinkPlugin
import app.tauri.deep_link.PluginConfig
import app.tauri.plugin.PluginManager
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PluginStartupTest {
  @Test
  fun pluginManagerReadsDeepLinkConfig() {
    // Initializing the mapper alone misses the reflection calls on the first config read.
    lateinit var plugin: DeepLinkPlugin
    InstrumentationRegistry.getInstrumentation().runOnMainSync { plugin = DeepLinkPlugin(Activity()) }
    val config = """{"mobile":[{"scheme":["privacynotes"]}]}"""
    PluginManager.load(null, "startup-test", plugin, config)
    val domain = plugin.getConfig(PluginConfig::class.java).mobile.single()
    assertEquals(listOf("privacynotes"), domain.scheme)
  }
}
