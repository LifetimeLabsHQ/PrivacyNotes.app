package app.privacynotes.healthsync

import android.content.Intent
import android.content.pm.PackageManager
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import javax.xml.xpath.XPathFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HealthSettingsTest {
    @Test
    fun enabledManifestMakesTheSystemActionVisible() {
        val manifest = DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(File("src/enabled/AndroidManifest.xml"))
        val visible = XPathFactory.newInstance().newXPath().evaluate(
            "count(/manifest/queries/intent/action[@*[local-name()='name']='android.health.connect.action.HEALTH_HOME_SETTINGS'])",
            manifest,
        )
        assertEquals("1", visible)
    }

    @Test
    fun unavailableOrMissingSystemSettingsHasNoHealthTarget() {
        assertNull(healthSettingsTarget(false, 33, "provider") { _, _ -> error("unexpected lookup") })
        assertNull(healthSettingsTarget(true, 34, "provider") { _, _ -> null })
    }

    @Test
    fun providerBeforeAndroid14AndSystemComponentAfter() {
        val provider = healthSettingsTarget(true, 33, "provider") { _, _ -> error("unexpected lookup") }!!
        assertEquals("androidx.health.ACTION_HEALTH_CONNECT_SETTINGS", provider.action)
        assertEquals("provider", provider.pkg)
        assertNull(provider.component)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, provider.flags)

        val system = healthSettingsTarget(true, 34, "provider") { action, flags ->
            assertEquals("android.health.connect.action.HEALTH_HOME_SETTINGS", action)
            assertEquals(PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY, flags)
            "system" to "HealthHome"
        }!!
        assertEquals("system", system.pkg)
        assertEquals("HealthHome", system.component)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, system.flags)
    }
}
