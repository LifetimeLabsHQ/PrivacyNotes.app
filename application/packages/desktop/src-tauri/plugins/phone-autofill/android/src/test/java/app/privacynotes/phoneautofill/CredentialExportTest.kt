package app.privacynotes.phoneautofill

import androidx.credentials.providerevents.exception.ImportCredentialsCancellationException
import androidx.credentials.providerevents.exception.ImportCredentialsInvalidJsonException
import androidx.credentials.providerevents.exception.ImportCredentialsNoExportOptionException
import androidx.credentials.providerevents.exception.ImportCredentialsProviderConfigurationException
import androidx.credentials.providerevents.exception.ImportCredentialsSystemErrorException
import androidx.credentials.providerevents.exception.ImportCredentialsUnknownCallerException
import androidx.credentials.providerevents.exception.ImportCredentialsUnknownErrorException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Android Credential Transfer: the export's checks, the entry's lifecycle and
 *  the store hooks that keep the entry in line with the fill copy. */
class CredentialExportTest {
    private val own = "app.privacynotes"
    private val importer = "com.example.importer"
    private val cert = "ab".repeat(32)
    private val gmsCert = CxpExportGuard.GMS_CERT_SHA256
    @Test
    fun sensitiveWindowsFilterTouchesAndHideOverlaysWhenSupported() {
        for (sdk in listOf(26, 30, 31, 35)) {
            var filtered = false
            var hidden = false
            protectPrompt(sdk, { filtered = true }, { hidden = true })
            assertTrue(filtered)
            assertEquals(sdk >= 31, hidden)
        }
    }


    @Test
    fun transferAvailabilityRequiresVersionAndReleaseSigner() {
        val min = CredentialExportRegistry.MIN_GMS_VERSION
        assertTrue(CredentialExportRegistry.supportedBuild(min, gmsCert.uppercase()))
        assertFalse(CredentialExportRegistry.supportedBuild(min - 1, gmsCert))
        assertFalse(CredentialExportRegistry.supportedBuild(min, null))
        assertFalse(CredentialExportRegistry.supportedBuild(min, cert))
    }

    @Test
    fun obscuredTouchFlagsAreCheckedBeforeDispatch() {
        val full = android.view.MotionEvent.FLAG_WINDOW_IS_OBSCURED
        val partial = android.view.MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED
        assertFalse(obscuredTouch(0, 29))
        assertTrue(obscuredTouch(full, 26))
        assertFalse(obscuredTouch(partial, 28))
        assertTrue(obscuredTouch(partial, 29))
        assertTrue(obscuredTouch(full or partial, 35))
    }

    @Test
    fun privateKeyboardRetainsActionAndTextVariation() {
        val go = android.view.inputmethod.EditorInfo.IME_ACTION_GO
        val options = privateImeOptions(go)
        assertEquals(go, options and android.view.inputmethod.EditorInfo.IME_MASK_ACTION)
        assertTrue(options and android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0)
        assertTrue(options and android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI != 0)
        val uri = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
        assertEquals(uri or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, privateTextType(uri))
    }

    @Test
    fun refreshDuringCompletionReceivesTheSettledWarning() {
        val warning = listOf("com.android.chrome")
        val replies = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        val done = CountDownLatch(1)
        BrowserProbe.run(query = { warning }) { first ->
            replies.add(first)
            BrowserProbe.run(query = { emptyList() }) { second ->
                replies.add(second)
                done.countDown()
            }
        }
        assertTrue(done.await(2, TimeUnit.SECONDS))
        assertEquals(listOf(warning, warning), replies)
    }

    @Test
    fun overlappingSettingsRefreshesShareTheBrowserWarning() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val done = CountDownLatch(2)
        val warning = listOf("com.android.chrome")
        val replies = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        fun reply(result: List<String>) {
            replies.add(result)
            done.countDown()
        }
        try {
            BrowserProbe.run(query = {
                started.countDown()
                release.await(2, TimeUnit.SECONDS)
                warning
            }, reply = ::reply)
            assertTrue(started.await(2, TimeUnit.SECONDS))
            BrowserProbe.run(query = { emptyList() }, reply = ::reply)
        } finally {
            release.countDown()
        }
        assertTrue(done.await(2, TimeUnit.SECONDS))
        assertEquals(listOf(warning, warning), replies)
    }

    @Test
    fun browserChecksRequireTheProviderOwnerAndTimeOutIndependently() {
        val chrome = "com.android.chrome"
        assertTrue(BrowserProbe.trusted(chrome, gmsCert, chrome))
        assertFalse(BrowserProbe.trusted(chrome, cert, chrome))
        assertFalse(BrowserProbe.trusted(chrome, gmsCert, null))
        assertFalse(BrowserProbe.trusted(chrome, gmsCert, importer))
        val done = CountDownLatch(1)
        val release = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        val started = CountDownLatch(1)
        val replies = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        try {
            BrowserProbe.run(300, cancel = cancelled::countDown, query = {
                started.countDown()
                while (release.count > 0) runCatching { release.await(2, TimeUnit.SECONDS) }
                listOf(chrome)
            }) { replies.add(it); done.countDown() }
            assertTrue(started.await(2, TimeUnit.SECONDS))
            val second = CountDownLatch(1)
            BrowserProbe.run(query = { listOf(chrome) }) { if (it.isEmpty()) second.countDown() }
            assertTrue(second.await(2, TimeUnit.SECONDS))
            assertTrue(done.await(2, TimeUnit.SECONDS))
            assertTrue(cancelled.await(2, TimeUnit.SECONDS))
            assertEquals(listOf(emptyList<String>()), replies)
        } finally {
            release.countDown()
        }
    }

    @Test
    fun playServicesMustBePinnedEvenWhenItIsTheImporter() {
        val pkg = CredentialExportRegistry.GMS_PACKAGE
        fun trusted(caller: String?, live: String) = CxpExportGuard.isTrustedCaller(pkg, caller, pkg, live, live, own)
        assertFalse(trusted(cert, cert))
        assertFalse(trusted(null, gmsCert))
        assertFalse(trusted(gmsCert, cert))
        assertTrue(trusted(gmsCert, gmsCert))
    }

    @Test
    fun callerIsPlayServicesWithItsCertificateOrTheImporterItself() {
        fun trusted(caller: String?, callerCert: String?, claimed: String? = cert, live: String? = cert, pkg: String? = importer) =
            CxpExportGuard.isTrustedCaller(caller, callerCert, pkg, claimed, live, own)
        assertTrue(trusted("com.google.android.gms", gmsCert))
        assertTrue(trusted("com.google.android.gms", gmsCert.uppercase()))
        assertTrue(trusted(importer, null))
        // Play services' name on another certificate, someone else, or nobody.
        assertFalse(trusted("com.google.android.gms", cert))
        assertFalse(trusted("com.google.android.gms", null))
        assertFalse(trusted("com.evil.app", gmsCert))
        assertFalse(trusted(null, null))
        // The importer's certificate as claimed must be the installed one.
        assertFalse(trusted("com.google.android.gms", gmsCert, claimed = "cd".repeat(32)))
        assertFalse(trusted("com.google.android.gms", gmsCert, claimed = null))
        assertFalse(trusted("com.google.android.gms", gmsCert, live = null))
        // Never this app as the importer.
        assertFalse(trusted(own, null, pkg = own))
        assertFalse(trusted("com.google.android.gms", gmsCert, pkg = ""))
    }

    @Test
    fun transferUriIsTheImportersOwnContentUri() {
        fun safe(
            scheme: String? = "content",
            userInfo: String? = null,
            authority: String? = "$importer.importexport.provider",
            encoded: String? = authority,
            provider: String? = importer,
        ) = CxpExportGuard.isSafeTransferUri(scheme, userInfo, authority, encoded, provider, importer, own)
        assertTrue(safe())
        assertFalse(safe(scheme = "file"))
        assertFalse(safe(scheme = "https"))
        assertFalse(safe(userInfo = "x"))
        assertFalse(safe(authority = ""))
        assertFalse(safe(authority = "a%2Eb", encoded = "a%252Eb"))
        assertFalse(safe(provider = null))
        // A provider of this app (so the export would write into itself) or a third app.
        assertFalse(safe(provider = own))
        assertFalse(safe(provider = "com.other.app"))
        assertFalse(CxpExportGuard.isSafeTransferUri("content", null, "$own.p", "$own.p", own, own, own))
    }

    @Test
    fun entryIdComparesWholeAndNeverEmpty() {
        val id = FillMeta.newCxpEntryId()
        assertTrue(CxpExportGuard.sameSecret(id, String(id.toCharArray())))
        assertFalse(CxpExportGuard.sameSecret(id, id.dropLast(1)))
        assertFalse(CxpExportGuard.sameSecret(id, null))
        assertFalse(CxpExportGuard.sameSecret(null, null))
        assertFalse(CxpExportGuard.sameSecret("", ""))
    }

    @Test
    fun sendsOnlyTheRequestedTypesItHolds() {
        assertEquals(setOf("basic-auth", "passkey"), CxpExportGuard.exportTypes(setOf("basic-auth", "passkey", "credit-card")))
        assertEquals(setOf("totp", "custom-fields"), CxpExportGuard.exportTypes(setOf("totp", "custom-fields")))
        assertEquals(emptySet<String>(), CxpExportGuard.exportTypes(setOf("credit-card", "custom-fields")))
        assertEquals(emptySet<String>(), CxpExportGuard.exportTypes(emptySet()))
    }

    @Test
    fun aLabelCannotPoseAsAPackage() {
        val template = "Send to {{app}} ({{packageName}})."
        assertEquals("Send to Bank ($importer).", CxpExportGuard.formatPrompt(template, "Bank", importer))
        // A label that holds the placeholder stays literal text.
        assertEquals("Send to {{packageName}} ($importer).", CxpExportGuard.formatPrompt(template, "{{packageName}}", importer))
        // Right-to-left override, new lines and length are cleaned away.
        assertEquals("Bank evil", CxpExportGuard.displayLabel("Bank‮\nevil", importer))
        assertEquals(64, CxpExportGuard.displayLabel("x".repeat(200), importer).length)
        assertEquals(importer, CxpExportGuard.displayLabel(" ‏ ", importer))
        assertEquals(importer, CxpExportGuard.displayLabel(null, importer))
    }

    @Test
    fun aClosedPickerIsASilentCancel() {
        // providerevents 1.0.0-beta01 turns a cancel read from a result into
        // UnknownError, so both mean the person closed the picker.
        assertNull(CxpImportError.code(ImportCredentialsCancellationException()))
        assertNull(CxpImportError.code(ImportCredentialsUnknownErrorException("activity is cancelled by the user.")))
        assertEquals("unavailable", CxpImportError.code(ImportCredentialsNoExportOptionException()))
        assertEquals("unsupported", CxpImportError.code(ImportCredentialsProviderConfigurationException()))
        assertEquals("bad-format", CxpImportError.code(ImportCredentialsInvalidJsonException()))
        assertEquals("io", CxpImportError.code(ImportCredentialsSystemErrorException()))
        assertEquals("io", CxpImportError.code(ImportCredentialsUnknownCallerException()))
    }

    @Test
    fun theEntryShowsOnlyWhileTheFillCopyCanBackIt() {
        val id = FillMeta.newCxpEntryId()
        val meta = FillMeta(account = "ab".repeat(32), itemCount = 3, cxpEntryId = id)
        fun desired(m: FillMeta? = meta, copy: Boolean = true, app: Boolean = true, unlock: Boolean = true) =
            CredentialExportRegistry.desiredEntryId(m, copy, app, unlock)
        assertEquals(id, desired())
        assertNull(desired(m = null))
        assertNull(desired(copy = false))
        assertNull(desired(app = false))
        assertNull(desired(unlock = false))
        assertNull(desired(m = meta.copy(itemCount = 0)))
        assertNull(desired(m = meta.copy(wipedByLockout = true)))
        assertNull(desired(m = meta.copy(suspendedByPhraseChange = true)))
        assertNull(desired(m = meta.copy(cxpEntryId = null)))
        assertNull(desired(m = meta.copy(cxpEntryId = "not-hex")))
    }

    @Test
    fun registersAgainOnlyOnAChange() {
        val a = CredentialExportRegistry.stateOf("1".repeat(32), "Saved logins and passkeys")
        val b = CredentialExportRegistry.stateOf("1".repeat(32), "Gespeicherte Logins")
        assertNull(CredentialExportRegistry.stateOf(null, "x"))
        assertEquals(CredentialExportRegistry.Action.NONE, CredentialExportRegistry.actionFor(a, a))
        assertEquals(CredentialExportRegistry.Action.NONE, CredentialExportRegistry.actionFor(null, null))
        assertEquals(CredentialExportRegistry.Action.REGISTER, CredentialExportRegistry.actionFor(null, a))
        assertEquals(CredentialExportRegistry.Action.REGISTER, CredentialExportRegistry.actionFor(a, b))
        assertEquals(CredentialExportRegistry.Action.CLEAR, CredentialExportRegistry.actionFor(a, null))
    }

    @Test
    fun aClearThatDidNotLandIsOwedUntilItDoes() {
        val a = CredentialExportRegistry.stateOf("1".repeat(32), "Saved logins and passkeys")
        val tomb = CredentialExportRegistry.TOMBSTONE_CLEARING
        assertEquals(CredentialExportRegistry.Action.CLEAR, CredentialExportRegistry.actionFor(tomb, null))
        assertEquals(CredentialExportRegistry.Action.REGISTER, CredentialExportRegistry.actionFor(tomb, a))
        // Never mistaken for an entry state.
        assertFalse(Regex("^[0-9a-f]{32}\\|").containsMatchIn(tomb))
    }

    /** The system as the registry sees it: a record, and calls that fail on demand. */
    private class FakeBackend(var recorded: String? = null) : CredentialExportRegistry.Backend {
        var clearWorks = true
        var registerWorks = true
        var clears = 0
        var registers = mutableListOf<String>()
        override fun recorded(): String? = recorded
        override fun record(state: String?) { recorded = state }
        override fun register(entryId: String, label: String): Boolean {
            registers.add(entryId)
            return registerWorks
        }
        override fun clear(): Boolean {
            clears++
            return clearWorks
        }
    }

    /** A fill copy that can back the entry: app wrap, copy and PIN wrap on disk. */
    private fun backedStore(dir: java.io.File, meta: FillMeta): FillStore {
        val store = FillStore(dir, InMemoryFillKeystore())
        store.ensureDirs()
        store.writeMeta(meta)
        store.writeAtomic(store.appWrapFile, "{}".toByteArray(StandardCharsets.UTF_8))
        store.writeAtomic(store.copyFile, byteArrayOf(1))
        store.writeAtomic(store.secretWrapFile, "{}".toByteArray(StandardCharsets.UTF_8))
        return store
    }

    @Test
    fun aFailedClearKeepsItsTombstoneAndRunsAgainAtTheNextSync() {
        val tempDir = Files.createTempDirectory("pn-android-cxp-tomb").toFile()
        try {
            val label = "Saved logins and passkeys"
            val id = FillMeta.newCxpEntryId()
            val store = backedStore(tempDir, FillMeta(account = "ab".repeat(32), itemCount = 2, cxpEntryId = id))
            val backend = FakeBackend()
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(CredentialExportRegistry.stateOf(id, label), backend.recorded)

            // The copy goes (a wipe), and Play services refuses the clear twice.
            store.copyFile.delete()
            backend.clearWorks = false
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(CredentialExportRegistry.TOMBSTONE_CLEARING, backend.recorded)
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(2, backend.clears)
            assertEquals(CredentialExportRegistry.TOMBSTONE_CLEARING, backend.recorded)

            // It lands at last; after that nothing more is asked.
            backend.clearWorks = true
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(3, backend.clears)
            assertNull(backend.recorded)
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(3, backend.clears)

            // The direct clear (a wipe hook) leaves the same tombstone when it fails.
            backend.clearWorks = false
            CredentialExportRegistry.clearWith(backend)
            assertEquals(CredentialExportRegistry.TOMBSTONE_CLEARING, backend.recorded)
            // A copy back in place registers over the tombstone instead.
            store.writeAtomic(store.copyFile, byteArrayOf(1))
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(CredentialExportRegistry.stateOf(id, label), backend.recorded)
            // A refused register records nothing, so the next sync asks again.
            val other = FakeBackend().apply { registerWorks = false }
            CredentialExportRegistry.syncWith(store, other, label)
            CredentialExportRegistry.syncWith(store, other, label)
            assertNull(other.recorded)
            assertEquals(listOf(id, id), other.registers)
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun aFillCopyFromBeforeTheEntryIdGetsOneWhileLocked() {
        val tempDir = Files.createTempDirectory("pn-android-cxp-backfill").toFile()
        try {
            val label = "Saved logins and passkeys"
            val store = backedStore(tempDir, FillMeta(account = "ab".repeat(32), itemCount = 2, cxpEntryId = null))
            val backend = FakeBackend()
            CredentialExportRegistry.syncWith(store, backend, label)
            val id = store.readMeta()?.cxpEntryId
            assertTrue(CredentialExportRegistry.isEntryId(id))
            assertEquals(listOf(id), backend.registers)
            assertEquals(CredentialExportRegistry.stateOf(id, label), backend.recorded)
            // The id stays: a second sync neither writes a new one nor registers again.
            CredentialExportRegistry.syncWith(store, backend, label)
            assertEquals(id, store.readMeta()?.cxpEntryId)
            assertEquals(1, backend.registers.size)
            // Every other field of the meta is kept.
            assertEquals(2, store.readMeta()?.itemCount)

            // A store that could not back the entry gets no id.
            for (meta in listOf(
                FillMeta(account = "ab".repeat(32), itemCount = 0),
                FillMeta(account = "ab".repeat(32), itemCount = 2, wipedByLockout = true),
                FillMeta(account = "ab".repeat(32), itemCount = 2, suspendedByPhraseChange = true),
            )) {
                store.writeMeta(meta)
                CredentialExportRegistry.syncWith(store, FakeBackend(), label)
                assertNull(store.readMeta()?.cxpEntryId)
            }
            store.writeMeta(FillMeta(account = "ab".repeat(32), itemCount = 2))
            store.secretWrapFile.delete()
            CredentialExportRegistry.syncWith(store, FakeBackend(), label)
            assertNull(store.readMeta()?.cxpEntryId)
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun aCancelAndTheSendSettleOnce() {
        // A cancel first: the send never writes.
        CxpExportOutcome().apply {
            assertTrue(cancel())
            assertTrue(isCancelled)
            assertFalse(claimSend())
            assertFalse(cancel())
        }
        // The send first: a later cancel changes nothing.
        CxpExportOutcome().apply {
            assertTrue(claimSend())
            assertFalse(cancel())
            assertFalse(isCancelled)
        }
        // Racing on two threads, exactly one of them wins every time.
        val pool = Executors.newFixedThreadPool(2)
        try {
            repeat(500) {
                val outcome = CxpExportOutcome()
                val start = CountDownLatch(1)
                val sent = pool.submit<Boolean> { start.await(); outcome.claimSend() }
                val cancelled = pool.submit<Boolean> { start.await(); outcome.cancel() }
                start.countDown()
                assertTrue(sent.get(5, TimeUnit.SECONDS) != cancelled.get(5, TimeUnit.SECONDS))
                assertEquals(cancelled.get(), outcome.isCancelled)
            }
        } finally {
            pool.shutdownNow()
        }
    }

    @Test
    fun metaCarriesTheEntryId() {
        val id = FillMeta.newCxpEntryId()
        assertTrue(Regex("^[0-9a-f]{32}$").matches(id))
        val meta = FillMeta(account = "ab".repeat(32), cxpEntryId = id)
        assertEquals(id, FillMeta.fromJson(JSONObject(meta.toJson().toString())).cxpEntryId)
        assertNull(FillMeta.fromJson(JSONObject(FillMeta().toJson().toString())).cxpEntryId)
        // A meta.json written before the field reads as no id.
        assertNull(FillMeta.fromJson(JSONObject("""{"v":1,"itemCount":2}""")).cxpEntryId)
    }

    @Test
    fun storeHooksRunOnEveryWipeClearPauseAndLostBiometricKey() {
        val tempDir = Files.createTempDirectory("pn-android-cxp-hooks").toFile()
        try {
            val account = "ab".repeat(32)
            val ks = InMemoryFillKeystore()
            var cleared = 0
            var changed = 0
            val store = FillStore(tempDir, ks, onCleared = { cleared++ }, onChanged = { changed++ })
            store.ensureDirs()
            ks.ensureDeviceHmacKey()
            val id = FillMeta.newCxpEntryId()
            store.writeMeta(FillMeta(account = account, itemCount = 1, biometricEnabled = true, cxpEntryId = id))
            store.writeAtomic(store.appWrapFile, "{}".toByteArray(StandardCharsets.UTF_8))
            store.writeAtomic(store.copyFile, byteArrayOf(1))

            // The in-memory keystore has no biometric cipher: the wrap counts as lost.
            store.writeAtomic(store.bioWrapFile, ks.createBioWrap(ByteArray(32)).toJson().toString().toByteArray(StandardCharsets.UTF_8))
            assertNull(store.openBioDecryptCipher())
            assertEquals(1, changed)
            assertEquals(id, store.readMeta()?.cxpEntryId)
            assertFalse(store.readMeta()!!.biometricEnabled)

            store.suspendForPhraseChange(account)
            assertEquals(1, cleared)
            // A pause keeps the id: the same entry comes back when the copy lands.
            assertEquals(id, store.readMeta()?.cxpEntryId)

            store.wipeForLockout()
            assertEquals(2, cleared)
            assertNull(store.readMeta()?.cxpEntryId)

            store.clear(keepOutbox = false)
            assertEquals(3, cleared)
            assertNull(store.readMeta())

            // A failing hook never breaks the wipe.
            val loud = FillStore(tempDir, ks, onCleared = { throw IllegalStateException("boom") })
            loud.clear(keepOutbox = false)
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
