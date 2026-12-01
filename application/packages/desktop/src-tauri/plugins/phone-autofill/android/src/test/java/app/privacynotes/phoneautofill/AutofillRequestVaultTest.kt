package app.privacynotes.phoneautofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class AutofillRequestVaultTest {
    @Before
    fun reset() {
        AutofillRequestVault.clearAll()
    }

    @Test
    fun fillTokenSurvivesPeekUntilExplicitRemove() {
        val req = AutofillPendingRequest(
            callingPackage = "com.android.chrome",
            callingCertSha256 = "a".repeat(64),
            isVerifiedBrowser = true,
            webOrigin = "https://github.com",
            webHost = "github.com",
            usernameIds = emptyList(),
            passwordIds = emptyList(),
            otpIds = emptyList(),
        )
        val token = AutofillRequestVault.storeFill(req)
        assertEquals(req, AutofillRequestVault.peekFill(token))
        assertEquals(req, AutofillRequestVault.peekFill(token))
        AutofillRequestVault.removeFill(token)
        assertNull(AutofillRequestVault.peekFill(token))
    }

    @Test
    fun takingOneCredManSelectionPurgesWholeBatch() {
        val batchId = "batch-1"
        val t1 = AutofillRequestVault.storeCredManSelection(
            CredManSelectionEntry(
                batchId = batchId,
                payload = CredManSelectionPayload.Password("alice", "pw1", ""),
                expectedCallerOrigin = "https://example.com",
                expectedPackage = "com.android.chrome",
                isNativeApk = false,
            )
        )
        val t2 = AutofillRequestVault.storeCredManSelection(
            CredManSelectionEntry(
                batchId = batchId,
                payload = CredManSelectionPayload.Password("bob", "pw2", ""),
                expectedCallerOrigin = "https://example.com",
                expectedPackage = "com.android.chrome",
                isNativeApk = false,
            )
        )
        val otherBatch = AutofillRequestVault.storeCredManSelection(
            CredManSelectionEntry(
                batchId = "batch-2",
                payload = CredManSelectionPayload.Password("carol", "pw3", ""),
                expectedCallerOrigin = "https://other.com",
                expectedPackage = "com.android.chrome",
                isNativeApk = false,
            )
        )

        val picked = AutofillRequestVault.takeCredManSelection(t1)
        assertNotNull(picked)
        assertEquals("alice", (picked?.payload as? CredManSelectionPayload.Password)?.username)
        // Sibling entry in the same batch must be purged immediately.
        assertNull(AutofillRequestVault.takeCredManSelection(t2))
        // Unrelated batch stays available until taken or expired.
        assertNotNull(AutofillRequestVault.takeCredManSelection(otherBatch))
    }

    @Test
    fun scrolledOutFieldIsRejectedByParser() {
        val scrolledOff = ViewNodeSnapshot(
            id = "pw",
            left = 0,
            top = 10,
            width = 200,
            height = 40,
            autofillHints = listOf("password"),
        )
        val scroller = ViewNodeSnapshot(
            id = "scroll",
            left = 0,
            top = 0,
            width = 400,
            height = 800,
            scrollY = 200, // pushes child to absTop = -190, bottom = -150 -> off screen
            children = listOf(scrolledOff),
        )
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.example.app",
            callingCertSha256 = "b".repeat(64),
            roots = listOf(scroller),
            screenWidth = 400,
            screenHeight = 800,
        )
        assertNull(parsed)
    }
}
