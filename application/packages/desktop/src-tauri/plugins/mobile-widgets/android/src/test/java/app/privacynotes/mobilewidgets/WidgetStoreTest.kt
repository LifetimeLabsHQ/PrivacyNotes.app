package app.privacynotes.mobilewidgets

import app.privacynotes.mobilewidgets.WidgetStore.Result
import app.privacynotes.mobilewidgets.WidgetStore.State
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.Files
import java.util.UUID

class WidgetStoreTest {
    @get:Rule val folder = TemporaryFolder()

    @Before fun resetReloadState() {
        MobileWidgetsPlugin.reconcileReload(store) {}
    }
    private val root get() = folder.root.canonicalFile
    private val store get() = WidgetStore(root)
    private val account = UUID.randomUUID().toString()
    private val content = UUID.randomUUID().toString()
    private val note = UUID.randomUUID().toString()
    private val task = UUID.randomUUID().toString()
    private val day = "2026-12-26"
    private val updated = "2026-12-26T04:00:00.000Z"
    private val session get() = File(root, "WidgetMeta/WidgetSession.json")
    private val snapshot get() = File(root, "WidgetMeta/WidgetSnapshot.json")
    private val outbox get() = File(root, "WidgetOutbox")

    private fun signIn(enabled: Boolean = true, epoch: String = account) {
        session.parentFile!!.mkdirs()
        session.writeText("""{"v":1,"accountEpoch":"$epoch","contentEnabled":$enabled}""")
    }

    private fun publish() {
        signIn()
        snapshot.writeText("""
            {"v":1,"accountEpoch":"$account","contentEpoch":"$content","day":"$day","updatedAt":1700000000000,
             "streak":{"days":4,"week":[false,false,false,true,true,true,true],"weekMoods":[null,null,null,5,6,8,7],"todayMood":7},
             "tasks":[{"id":"$task","kind":"standalone","title":"Book flight","occurrence":0,
                      "expectedUpdatedAt":"$updated","canQuickComplete":true,"done":false,"overdue":true},
                      {"id":"$note:fedcba987654","kind":"noteTask","noteId":"$note","lineHash":"fedcba987654",
                      "title":"Pack","canQuickComplete":true,"done":false,"overdue":false}]}
        """.trimIndent())
    }

    private fun mood(value: Int, time: Long, id: String = UUID.randomUUID().toString(),
                     owner: String = account, epoch: String = content, date: String = day) {
        outbox.mkdirs()
        File(outbox, "$id.json").writeText("""
            {"v":1,"id":"$id","kind":"mood","accountEpoch":"$owner","contentEpoch":"$epoch",
             "day":"$date","value":$value,"createdAt":$time}
        """.trimIndent())
    }

    private fun action(kind: String) = JSONObject().put("kind", kind)
        .put("accountEpoch", account).put("contentEpoch", content)

    @Test fun signedOutDisabledLockedAndMismatchedSnapshotsNeverExposeContent() {
        assertEquals(State.SIGN_IN, store.view().state)
        signIn(false)
        assertEquals(State.DISABLED, store.view().state)
        signIn()
        assertEquals(State.LOCKED, store.view().state)
        publish()
        assertEquals(State.READY, store.view().state)
        signIn(epoch = UUID.randomUUID().toString())
        assertEquals(State.LOCKED, store.view().state)
        assertNull(store.view().content)
        signIn(false)
        assertNull(store.view().content)
        signIn()
        snapshot.writeText("x".repeat(32769))
        assertNull(store.view().content)
        session.delete()
        assertNull(store.view().content)
    }

    @Test fun moodOrderUsesTimeThenIdAndBothEpochs() {
        publish()
        val before = snapshot.readText()
        mood(10, 6, "10000000-0000-0000-0000-000000000002")
        mood(3, 6, "10000000-0000-0000-0000-000000000001")
        mood(1, 1)
        mood(5, 8, owner = UUID.randomUUID().toString())
        mood(3, 9, epoch = UUID.randomUUID().toString())
        mood(1, 10, date = "2026-12-25")
        val streak = store.view(day).content!!.getJSONObject("streak")
        assertEquals(10, streak.getInt("todayMood"))
        assertEquals(before, snapshot.readText())
    }

    @Test fun midnightShiftsWeekAndClearsMoodBeforeOverlay() {
        publish()
        val tomorrow = "2026-12-27"
        val streak = store.view(tomorrow).content!!.getJSONObject("streak")
        assertTrue(streak.isNull("todayMood"))
        assertEquals("[false,false,true,true,true,true,false]", streak.getJSONArray("week").toString())
        assertEquals("[null,null,5,6,8,7,null]", streak.getJSONArray("weekMoods").toString())
        mood(8, 7, date = tomorrow)
        val refreshed = store.view(tomorrow).content!!.getJSONObject("streak")
        assertEquals(8, refreshed.getInt("todayMood"))
        assertTrue(refreshed.getJSONArray("week").getBoolean(6))
        assertEquals(8, refreshed.getJSONArray("weekMoods").getInt(6))
    }

    @Test fun staleOrLockedButtonsCannotQueueActions() {
        publish()
        val button = action("mood").put("value", 10)
        assertEquals(Result.STALE, store.tap(action("mood").put("value", 0)))
        assertEquals(Result.STALE, store.tap(action("mood").put("value", 11)))
        assertEquals(Result.STALE, store.tap(action("mood").put("value", 7).put("contentEpoch", note)))
        assertEquals(Result.STALE, store.tap(action("mood").put("value", 7).put("accountEpoch", note)))
        snapshot.delete()
        assertEquals(Result.STALE, store.tap(button))
        assertFalse(outbox.exists())
        publish()
        assertEquals(Result.SAVED, store.tap(button))
        val entry = JSONObject(outbox.listFiles()!!.single().readText())
        assertEquals(WidgetStore.today(), entry.getString("day"))
        assertEquals(10, entry.getInt("value"))
    }

    @Test fun completionPreservesDiscriminatorRevisionAndCompositeIdentity() {
        publish()
        val standalone = action("taskComplete").put("taskKind", "standalone")
            .put("taskId", task).put("expectedOccurrence", 1).put("expectedUpdatedAt", updated)
        assertEquals(Result.STALE, store.tap(standalone))
        assertEquals(Result.SAVED, store.tap(standalone.put("expectedOccurrence", 0)))
        assertEquals(Result.STALE, store.tap(standalone))
        val embedded = action("taskComplete").put("taskKind", "noteTask")
            .put("noteId", note).put("lineHash", "fedcba987654")
        assertEquals(Result.SAVED, store.tap(embedded))
        val entries = outbox.listFiles()!!.map { JSONObject(it.readText()) }.associateBy { it.getString("taskKind") }
        assertEquals(updated, entries.getValue("standalone").getString("expectedUpdatedAt"))
        assertEquals(0, entries.getValue("standalone").getInt("expectedOccurrence"))
        assertEquals(note, entries.getValue("noteTask").getString("noteId"))
        assertFalse(entries.getValue("noteTask").has("taskId"))
        val rows = store.view(day).content!!.getJSONArray("tasks")
        assertTrue(rows.getJSONObject(0).getBoolean("done"))
        assertTrue(rows.getJSONObject(1).getBoolean("done"))
        assertFalse(JSONObject(snapshot.readText()).getJSONArray("tasks").getJSONObject(0).getBoolean("done"))
    }

    @Test fun dropChecksUtf16AndUtf8BeforeWriting() {
        signIn(false)
        fun drop(title: String, text: String = "text") = store.drop(account, "note", title, text)
        assertEquals(Result.INVALID_TITLE, drop("a".repeat(201)))
        assertEquals(Result.INVALID_TITLE, drop("漢".repeat(101)))
        assertEquals(Result.INVALID_TITLE, drop("a".repeat(199) + "\uD840\uDC00"))
        assertEquals(Result.INVALID_TEXT, drop("", " \n "))
        assertEquals(Result.INVALID_TEXT, drop("", "漢".repeat(1334)))
        assertEquals(Result.INVALID_TEXT, drop("", "\u0001"))
        assertEquals(Result.FAILED, drop("", "a" + "\u0001".repeat(3999)))
        assertEquals(Result.SAVED, drop("漢".repeat(100), "a".repeat(4000)))
        assertEquals(Result.SAVED, drop("a".repeat(200)))
        assertEquals(2, outbox.listFiles()!!.size)
    }

    @Test fun blindDropBindsOriginalAccountAndPublishesOnlyCompleteFiles() {
        assertEquals(Result.SIGN_IN, store.drop(account, "journal", "", "entry"))
        signIn(false)
        assertEquals(Result.SAVED, store.drop(account, "journal", "", "entry"))
        val file = outbox.listFiles()!!.single()
        val entry = JSONObject(file.readText())
        assertEquals(1, entry.getInt("v"))
        assertEquals(entry.getString("id") + ".json", file.name)
        assertEquals(account, entry.getString("accountEpoch"))
        assertEquals("blindDrop", entry.getString("kind"))
        assertEquals(WidgetStore.today(), entry.getString("journalDay"))
        assertEquals("entry", entry.getString("text"))
        assertFalse(entry.has("title"))
        assertFalse(entry.has("contentEpoch"))
        signIn(epoch = UUID.randomUUID().toString())
        assertEquals(Result.SIGN_IN, store.drop(account, "task", "", "second"))
        assertEquals(1, outbox.listFiles()!!.size)
    }

    @Test fun queueAtCapacityKeepsEarlierEntriesAndIgnoresTemporaryFiles() {
        signIn()
        repeat(63) { mood(3, it.toLong()) }
        File(outbox, ".widget-tmp-" + UUID.randomUUID()).writeText("unfinished")
        assertEquals(Result.SAVED, store.drop(account, "task", "", "last"))
        val before = outbox.list()!!.toSet()
        assertEquals(Result.FULL, store.drop(account, "note", "", "overflow"))
        assertEquals(before, outbox.list()!!.toSet())
    }

    @Test fun refusesRedirectedOutboxOrSnapshot() {
        publish()
        val other = File(root, "other").also { it.mkdir() }
        Files.createSymbolicLink(outbox.toPath(), other.toPath())
        assertEquals(Result.FAILED, store.drop(account, "note", "", "private"))
        assertTrue(other.list()!!.isEmpty())
        val redirected = File(other, "snapshot")
        snapshot.renameTo(redirected)
        Files.createSymbolicLink(snapshot.toPath(), redirected.toPath())
        assertEquals(State.LOCKED, store.view().state)
    }

    @Test fun allDiscreetLauncherAliasesHideQuickActions() {
        for (preset in listOf("PlainPage", "MinimalFold", "Journal", "Weather", "Utilities", "Camera")) {
            assertTrue(WidgetShortcuts.hidesShortcuts("app.privacynotes.LauncherAlt$preset"))
        }
        for (alias in listOf("MainActivity", "LauncherAltDark", "LauncherAltLiquid", "LauncherAltTinted", "LauncherAltNoteBoy")) {
            assertFalse(WidgetShortcuts.hidesShortcuts("app.privacynotes.$alias"))
        }
    }

    @Test fun shortcutRequiresDedicatedActionPrivateTokenAndAllowedKind() {
        val action = "app.privacynotes.action.WIDGET_SHORTCUT"
        assertTrue(WidgetShortcuts.verified(action, "a", "a", "voice"))
        assertFalse(WidgetShortcuts.verified("android.intent.action.VIEW", "a", "a", "voice"))
        assertFalse(WidgetShortcuts.verified(action, "a", "b", "task"))
        assertFalse(WidgetShortcuts.verified(action, null, null, "task"))
        assertFalse(WidgetShortcuts.verified(action, "a", "a", "openNote"))
    }

    @Test fun launchSlotIsClosedSingleUseAndExpiresAtSixtySeconds() {
        assertFalse(WidgetActionBus.post("openNote", "bad", 0))
        assertFalse(WidgetActionBus.post("blindDrop", null, 0))
        assertTrue(WidgetActionBus.post("voice", null, 0))
        assertTrue(WidgetActionBus.post("openNote", note, 10))
        assertEquals(note, WidgetActionBus.take(60009)!!.getString("noteId"))
        assertNull(WidgetActionBus.take(60009))
        WidgetActionBus.post("search", null, 20)
        assertNull(WidgetActionBus.take(60020))
    }

    @Test fun clearWipesPendingActionAndReloadClearsOnlyWhenLockedOrSignedOut() {
        assertTrue(WidgetActionBus.post("openNote", note, 0))
        WidgetActionBus.clear()
        assertNull(WidgetActionBus.take(10))

        publish()
        val dismissed = mutableListOf<String?>()
        assertTrue(WidgetActionBus.post("openNote", note, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        // Active signed-in snapshot refresh must preserve pending launch actions.
        assertEquals(note, WidgetActionBus.take(10)?.getString("noteId"))
        assertEquals(listOf(account), dismissed)

        // Entering App Lock (READY -> LOCKED) clears all pending launch actions including generic shortcuts.
        snapshot.delete()
        assertTrue(WidgetActionBus.post("note", null, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))

        // Reloading an already-locked vault preserves fresh generic shortcuts for after unlock, while dropping openNote.
        assertTrue(WidgetActionBus.post("note", null, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertEquals("note", WidgetActionBus.take(10)?.getString("kind"))
        assertTrue(WidgetActionBus.post("openNote", note, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))

        // Sign-out / duress wipe (session absent) clears pending and passes null epoch to dismiss Blind Drop.
        session.delete()
        assertTrue(WidgetActionBus.post("note", null, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))
        assertNull(dismissed.last())

        // Account switch also clears pending and passes the new epoch so Blind Drop for the old account dismisses.
        publish()
        val other = UUID.randomUUID().toString()
        MobileWidgetsPlugin.reconcileReload(store) {}
        assertTrue(WidgetActionBus.post("note", null, 0))
        signIn(epoch = other)
        snapshot.writeText(snapshot.readText().replace(account, other))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))
        assertEquals(other, dismissed.last())
    }

    @Test fun disabledContentPreservesShortcutsClearsOpenNoteAndSwitchClearsAll() {
        signIn(false)
        assertEquals(State.DISABLED, store.view().state)
        val dismissed = mutableListOf<String?>()

        // Cold-start reload with content widgets off preserves pending shortcut taps.
        assertTrue(WidgetActionBus.post("note", null, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertEquals("note", WidgetActionBus.take(10)?.getString("kind"))
        assertEquals(listOf(account), dismissed)

        // Repeated warm reloads with content widgets off keep every generic shortcut intact.
        for (kind in listOf("note", "task", "journal", "voice", "search", "checkIn")) {
            assertTrue(WidgetActionBus.post(kind, null, 0))
            MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
            assertEquals(kind, WidgetActionBus.take(10)?.getString("kind"))
        }

        // Disabling content widgets drops stale openNote actions.
        assertTrue(WidgetActionBus.post("openNote", note, 0))
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))

        // Account switch clears pending shortcuts even while content widgets are off.
        val other = UUID.randomUUID().toString()
        assertTrue(WidgetActionBus.post("task", null, 0))
        signIn(false, epoch = other)
        MobileWidgetsPlugin.reconcileReload(store) { dismissed.add(it) }
        assertNull(WidgetActionBus.take(10))
        assertEquals(other, dismissed.last())
    }

    @Test fun blindDropSessionGuardDismissesOnSignOutOrAccountSwitch() {
        val other = UUID.randomUUID().toString()
        assertTrue(BlindDropActivity.shouldDismissForSession(account, null))
        assertTrue(BlindDropActivity.shouldDismissForSession(account, other))
        assertTrue(BlindDropActivity.shouldDismissForSession(null, account))
        assertFalse(BlindDropActivity.shouldDismissForSession(account, account))
    }
}
