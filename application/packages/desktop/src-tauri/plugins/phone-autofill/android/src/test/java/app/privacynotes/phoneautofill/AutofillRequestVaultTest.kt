package app.privacynotes.phoneautofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class AutofillRequestVaultTest {
    @Test
    fun scheduledCleanupDropsEveryKindAcrossClockWrap() {
        val start = Long.MAX_VALUE - 1
        var now = start
        val jobs = mutableMapOf<Long, () -> Unit>()
        val vault = RequestVault({ now }) { delay, run -> jobs[delay] = run }
        val fill = vault.storeFill(AutofillPendingRequest(
            "app.example", null, false, null, null, emptyList(), emptyList(), emptyList()
        ))
        val save = vault.storeSave(SavePendingRequest("app.example", null, false, null, null, "user", "sample"))
        val selection = vault.storeCredManSelection(sample("first"))
        assertEquals(setOf(60_000L, 300_000L, 3_600_000L), jobs.keys)
        fun expire(ms: Long) {
            now = start + java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(ms)
            jobs.getValue(ms)()
            // Observe disposal without letting a lookup perform its own lazy expiry.
            now = start
        }
        expire(60_000)
        assertNull(vault.takeCredManSelection(selection))
        assertNotNull(vault.peekSave(save))
        expire(300_000)
        assertNull(vault.peekSave(save))
        assertNotNull(vault.peekFill(fill))
        expire(3_600_000)
        assertNull(vault.peekFill(fill))
    }

    @Test
    fun readsExpireAtTheDeadlineWithoutWaitingForTheScheduler() {
        var now = 0L
        val vault = RequestVault({ now }) { _, _ -> }
        val first = vault.storeCredManSelection(sample("first"))
        val second = vault.storeCredManSelection(sample("second"))
        now = 59_999_999_999L
        assertNotNull(vault.takeCredManSelection(first))
        now++
        assertNull(vault.takeCredManSelection(second))
    }

    private fun sample(batch: String) = CredManSelectionEntry(
        batch, CredManSelectionPayload.Password("sample", "sample", ""),
        "https://example.org", "app.example", false
    )

    @Test
    fun everyOfferedChoiceSurvivesLargeBatchesUntilSelection() {
        var now = 0L
        val vault = RequestVault({ now++ }) { _, _ -> }
        val earlier = vault.storeCredManSelection(sample("earlier"))
        val choices = List(80) { vault.storeCredManSelection(sample("large")) }
        assertEquals(sample("large"), vault.takeCredManSelection(choices.first()))
        for (sibling in choices.drop(1)) assertNull(vault.takeCredManSelection(sibling))
        assertEquals(sample("earlier"), vault.takeCredManSelection(earlier))
    }

    @Test
    fun searchAddRoundTripDiscardsOnlyTheOfferedBatch() {
        val first = AutofillRequestVault.storeCredManSelection(sample("first"))
        val sibling = AutofillRequestVault.storeCredManSelection(sample("first"))
        val second = AutofillRequestVault.storeCredManSelection(sample("second"))
        val extras = mutableMapOf<String, Any>()
        PasswordPickerAction.write("first", { key, value -> extras[key] = value }, { key, value -> extras[key] = value })
        val forced = PasswordPickerAction.open({ key -> extras[key] == true }, { key -> extras[key] as? String })
        assertEquals(true, forced)
        assertNull(AutofillRequestVault.takeCredManSelection(first))
        assertNull(AutofillRequestVault.takeCredManSelection(sibling))
        assertEquals(false, PasswordPickerAction.open({ false }, { "second" }))
        assertNotNull(AutofillRequestVault.takeCredManSelection(second))
    }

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

    @Test
    fun onStopTearsDownExceptConfigChangesOrLockedBiometricOverlay() {
        val bools = listOf(false, true)
        for (changingConfig in bools) {
            for (hasUnlockedState in bools) {
                for (hasActiveKey in bools) {
                    for (biometricInFlight in bools) {
                        val expected = !changingConfig && (hasUnlockedState || hasActiveKey || !biometricInFlight)
                        assertEquals(
                            "changingConfig=$changingConfig unlocked=$hasUnlockedState key=$hasActiveKey bio=$biometricInFlight",
                            expected,
                            shouldTearDownOnStop(changingConfig, hasUnlockedState, hasActiveKey, biometricInFlight),
                        )
                    }
                }
            }
        }
    }
}
