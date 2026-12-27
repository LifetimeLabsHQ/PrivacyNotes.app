package app.tauri.notification

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationActionsTest {
    @Test fun upgradeUpdatesTheActionsAlreadyHeldByTheAlarm() {
        data class Action(val name: String, val removable: Boolean, val payload: String)
        val marker = "a".repeat(24)
        for (removable in listOf(false, true)) {
            val tap = Action("tap", removable, "reminder 42")
            val snooze = Action("snooze", removable, "later 42")
            val delivered = mutableListOf<Pair<Action, String>>()
            // No saved request or action group survives. Only the alarm has the originals.
            val alarm = tap to listOf(snooze)
            repeat(2) {
                val (content, buttons) = NotificationActions.refresh(marker, null, alarm) {
                    val (fresh, actions) = NotificationActions.forward(it.first, it.second) { original, slot ->
                        delivered.add(original to slot)
                        original.copy(payload = original.payload + marker)
                    }
                    requireNotNull(fresh) to actions.filterNotNull()
                }
                org.junit.Assert.assertEquals(tap.copy(payload = "reminder 42$marker"), content)
                org.junit.Assert.assertEquals(listOf(snooze.copy(payload = "later 42$marker")), buttons)
                org.junit.Assert.assertEquals(tap to listOf(snooze), alarm)
            }
            val pair = listOf(tap to "tap", snooze to "action-0")
            org.junit.Assert.assertEquals(pair + pair, delivered)
        }
        NotificationActions.refresh(marker, marker, "current") { error("current alarm rebuilt") }
    }

    @Test fun onlyTheInstallThatCreatedTheActionAcceptsIt() {
        val current = "a".repeat(24)
        assertTrue(NotificationActions.matches(current, current))
        assertFalse(NotificationActions.matches(current, null))
        assertFalse(NotificationActions.matches(null, null))
        assertFalse(NotificationActions.matches(current, "b".repeat(24)))
        assertFalse(NotificationActions.matches(current, current.dropLast(1)))
    }
}
