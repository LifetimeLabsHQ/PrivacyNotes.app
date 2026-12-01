package app.tauri.notification

import com.fasterxml.jackson.annotation.JsonAutoDetect
import com.fasterxml.jackson.annotation.PropertyAccessor
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Date

class NotificationScheduleRoundTripTest {
  @Test
  fun scheduledAtNotificationRoundTripsFromPluginMapperToStorageMapper() {
    // Write with the same ObjectMapper config Tauri PluginManager uses (serializes
    // Kotlin backing fields such as isAutoCancel alongside getters), and read back
    // with NotificationStorage.storageObjectMapper() used by BroadcastReceivers.
    val writer = ObjectMapper()
      .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
      .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
      .setVisibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY)
    val reader = NotificationStorage.storageObjectMapper()

    val original = Notification().apply {
      id = 4242
      title = "Dentist"
      body = "09:00 · Health"
      sound = "default"
      channelId = "reminders"
      actionTypeId = "reminder-4242"
      isAutoCancel = true
      visibility = 0
      schedule = NotificationSchedule.At().apply {
        date = Date(1795082400000L)
        repeating = false
        allowWhileIdle = true
      }
    }

    val json = writer.writeValueAsString(original)
    assertTrue("Tauri field-visibility writer emits backing field isAutoCancel", json.contains("\"isAutoCancel\""))

    // Also confirm an unknown future property does not break boot restore.
    val withFutureField = json.dropLast(1) + ",\"futureField\":123}"
    val restored = reader.readValue(withFutureField, Notification::class.java)

    assertEquals(4242, restored.id)
    assertEquals("Dentist", restored.title)
    assertEquals("09:00 · Health", restored.body)
    assertEquals("default", restored.sound)
    assertEquals("reminders", restored.channelId)
    assertEquals("reminder-4242", restored.actionTypeId)
    assertTrue(restored.isAutoCancel)
    assertEquals(0, restored.visibility)

    val schedule = restored.schedule as NotificationSchedule.At
    assertEquals(1795082400000L, schedule.date.time)
    assertEquals(false, schedule.repeating)
    assertTrue(schedule.allowWhileIdle)
  }
}
