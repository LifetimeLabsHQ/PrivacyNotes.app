package app.privacynotes.mobilewidgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

class CaptureBarWidgetProvider : WidgetProvider()
class QuickPadWidgetProvider : WidgetProvider()
class StreakMoodWidgetProvider : WidgetProvider()
class TasksWidgetProvider : WidgetProvider()
class PinnedNoteWidgetProvider : WidgetProvider()

abstract class WidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        WidgetProviders.update(context, manager, javaClass, ids)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        onUpdate(context, manager, intArrayOf(id))
    }
}

internal object WidgetProviders {
    private val providers = listOf(CaptureBarWidgetProvider::class.java, QuickPadWidgetProvider::class.java,
        StreakMoodWidgetProvider::class.java, TasksWidgetProvider::class.java, PinnedNoteWidgetProvider::class.java)
    private val capture = mapOf("note" to R.id.widget_note, "task" to R.id.widget_task,
        "journal" to R.id.widget_journal, "voice" to R.id.widget_voice)
    private val days = intArrayOf(R.id.widget_day_0, R.id.widget_day_1, R.id.widget_day_2, R.id.widget_day_3,
        R.id.widget_day_4, R.id.widget_day_5, R.id.widget_day_6)
    private val dayLabels = intArrayOf(R.id.widget_day_label_0, R.id.widget_day_label_1, R.id.widget_day_label_2,
        R.id.widget_day_label_3, R.id.widget_day_label_4, R.id.widget_day_label_5, R.id.widget_day_label_6)
    private val chips = intArrayOf(R.id.widget_mood_1, R.id.widget_mood_2, R.id.widget_mood_3, R.id.widget_mood_4,
        R.id.widget_mood_5, R.id.widget_mood_6, R.id.widget_mood_7, R.id.widget_mood_8, R.id.widget_mood_9,
        R.id.widget_mood_10)
    private val bandColors = intArrayOf(Color.rgb(224, 49, 49), Color.rgb(232, 89, 12), Color.rgb(240, 140, 0),
        Color.rgb(47, 158, 68), Color.rgb(25, 113, 194))
    private val bandPills = intArrayOf(R.drawable.widget_pill_red, R.drawable.widget_pill_orange,
        R.drawable.widget_pill_yellow, R.drawable.widget_pill_green, R.drawable.widget_pill_blue)
    private val rows = intArrayOf(R.id.widget_row_0, R.id.widget_row_1, R.id.widget_row_2, R.id.widget_row_3,
        R.id.widget_row_4, R.id.widget_row_5, R.id.widget_row_6, R.id.widget_row_7)
    private val titles = intArrayOf(R.id.widget_task_0, R.id.widget_task_1, R.id.widget_task_2, R.id.widget_task_3,
        R.id.widget_task_4, R.id.widget_task_5, R.id.widget_task_6, R.id.widget_task_7)
    private val labels = intArrayOf(R.id.widget_due_0, R.id.widget_due_1, R.id.widget_due_2, R.id.widget_due_3,
        R.id.widget_due_4, R.id.widget_due_5, R.id.widget_due_6, R.id.widget_due_7)

    fun icon(kind: String) = when (kind) {
        "task" -> R.drawable.widget_ic_task
        "journal" -> R.drawable.widget_ic_journal
        "voice" -> R.drawable.widget_ic_voice
        else -> R.drawable.widget_ic_note
    }

    fun reload(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val state by lazy { WidgetStore(context.dataDir).view() }
        for (provider in providers) {
            val ids = manager.getAppWidgetIds(ComponentName(context, provider))
            if (ids.isNotEmpty()) update(context, manager, provider, ids) { state }
        }
    }

    fun update(context: Context, manager: AppWidgetManager, provider: Class<out WidgetProvider>, ids: IntArray,
               state: () -> WidgetStore.View = { WidgetStore(context.dataDir).view() }) {
        val current by lazy(state)
        for (id in ids) {
            val widget = Render(context, id)
            val views = runCatching {
                when (provider) {
                    CaptureBarWidgetProvider::class.java -> widget.captureBar(true)
                    QuickPadWidgetProvider::class.java -> widget.captureBar(false)
                    else -> widget.content(provider, current, manager)
                }
            }.getOrElse { widget.status(R.string.widget_locked) }
            manager.updateAppWidget(id, views)
        }
    }

    private class Render(val context: Context, val id: Int) {
        private fun views(layout: Int) = RemoteViews(context.packageName, layout)

        // Replacing extras on a live token would retarget a cached row after a reorder.
        private val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_CANCEL_CURRENT
        private fun launch(slot: Int, kind: String, noteId: String? = null, epoch: String? = null): PendingIntent {
            val intent = Intent(context, WidgetLaunchActivity::class.java)
                .putExtra("kind", kind).putExtra("noteId", noteId).putExtra("contentEpoch", epoch)
            return PendingIntent.getActivity(context, id * 16 + slot, intent, flags)
        }

        private fun tap(slot: Int, data: JSONObject, action: JSONObject): PendingIntent {
            action.put("accountEpoch", data.getString("accountEpoch"))
                .put("contentEpoch", data.getString("contentEpoch"))
            val intent = Intent(context, WidgetActionReceiver::class.java).putExtra("action", action.toString())
            return PendingIntent.getBroadcast(context, id * 16 + slot, intent, flags)
        }

        fun captureBar(search: Boolean): RemoteViews {
            val result = views(if (search) R.layout.widget_capture_bar else R.layout.widget_quick_pad)
            if (search) result.setOnClickPendingIntent(R.id.widget_search, launch(0, "search"))
            capture.entries.forEachIndexed { index, (kind, button) ->
                result.setOnClickPendingIntent(button, launch(index + 1, kind))
            }
            return result
        }

        fun status(message: Int) = views(R.layout.widget_status).apply {
            setTextViewText(R.id.widget_status, context.getString(message))
        }

        fun content(provider: Class<out WidgetProvider>, state: WidgetStore.View, manager: AppWidgetManager): RemoteViews {
            val data = state.content ?: return status(when (state.state) {
                WidgetStore.State.SIGN_IN -> R.string.widget_sign_in
                WidgetStore.State.DISABLED -> R.string.widget_enable
                else -> R.string.widget_locked
            })
            return when (provider) {
                StreakMoodWidgetProvider::class.java -> data.optJSONObject("streak")?.let { streak(data, it) }
                    ?: status(R.string.widget_locked)
                TasksWidgetProvider::class.java -> data.optJSONArray("tasks")?.let { tasks(data, it, manager) }
                    ?: status(R.string.widget_locked)
                else -> {
                    val note = data.optJSONObject("pinnedNote") ?: return status(R.string.widget_choose_note)
                    views(R.layout.widget_pinned_note).apply {
                        setTextViewText(R.id.widget_title, note.getString("title"))
                        setTextViewText(R.id.widget_excerpt, note.getString("excerpt"))
                        setOnClickPendingIntent(R.id.widget_card,
                            launch(0, "openNote", note.getString("id"), data.getString("contentEpoch")))
                    }
                }
            }
        }

        private fun band(value: Int) = ((value - 1) / 2).coerceIn(0, 4)

        private fun weekdayInitials(day: String): List<String> {
            val cal = Calendar.getInstance()
            runCatching {
                SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(day)?.let { cal.time = it }
            }
            cal.add(Calendar.DATE, -6)
            val letter = SimpleDateFormat("EEEEE", Locale.getDefault())
            return (0..6).map {
                val s = letter.format(cal.time).uppercase(Locale.getDefault())
                cal.add(Calendar.DATE, 1)
                s
            }
        }

        private fun streak(data: JSONObject, streak: JSONObject) = views(R.layout.widget_streak_mood).apply {
            val mood = streak.optInt("todayMood")
            val count = streak.getInt("days")
            val title = context.getString(if (count == 1) R.string.widget_streak_one else R.string.widget_streak, count)
            setTextViewText(R.id.widget_streak, title)
            if (mood in 1..10) {
                setViewVisibility(R.id.widget_mood_badge, View.VISIBLE)
                setTextViewText(R.id.widget_mood_badge, "$mood/10")
                setTextColor(R.id.widget_mood_badge, bandColors[band(mood)])
            } else {
                setViewVisibility(R.id.widget_mood_badge, View.GONE)
            }
            setOnClickPendingIntent(R.id.widget_streak_header, launch(0, "checkIn"))
            val week = streak.getJSONArray("week")
            val weekMoods = streak.optJSONArray("weekMoods")
            val initials = weekdayInitials(data.optString("day", WidgetStore.today()))
            days.forEachIndexed { i, bar ->
                val dayMood = if (weekMoods != null && i < weekMoods.length() && !weekMoods.isNull(i)) {
                    weekMoods.optInt(i).takeIf { it in 1..10 }
                } else null
                when {
                    dayMood != null -> {
                        setInt(bar, "setImageLevel", (dayMood * 1000).coerceAtLeast(1600))
                        setInt(bar, "setColorFilter", bandColors[band(dayMood)])
                    }
                    week.optBoolean(i) -> {
                        setInt(bar, "setImageLevel", 3800)
                        setInt(bar, "setColorFilter", Color.argb(145, 47, 158, 68))
                    }
                    else -> setInt(bar, "setImageLevel", 0)
                }
                setTextViewText(dayLabels[i], initials[i])
                setTextColor(dayLabels[i], context.getColor(if (i == 6) R.color.widget_text else R.color.widget_secondary))
            }
            chips.forEachIndexed { i, chip ->
                val value = i + 1
                val selected = mood == value
                setInt(chip, "setBackgroundResource", if (selected) bandPills[band(value)] else R.drawable.widget_chip)
                setTextViewText(chip, value.toString())
                val action = JSONObject().put("kind", "mood").put("value", value)
                setOnClickPendingIntent(chip, tap(value, data, action))
            }
        }

        private fun tasks(data: JSONObject, tasks: JSONArray, manager: AppWidgetManager) = views(R.layout.widget_tasks).apply {
            val options = manager.getAppWidgetOptions(id)
            val portrait = context.resources.configuration.orientation != android.content.res.Configuration.ORIENTATION_LANDSCAPE
            val height = options.getInt(if (portrait) AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 160)
                .takeIf { it > 0 } ?: 160
            val count = minOf(tasks.length(), ((height - 42) / 31).coerceIn(1, rows.size))
            setViewVisibility(R.id.widget_empty, if (count == 0) View.VISIBLE else View.GONE)
            rows.forEachIndexed { i, row ->
                setViewVisibility(row, if (i < count) View.VISIBLE else View.GONE)
                if (i >= count) return@forEachIndexed
                val task = tasks.getJSONObject(i)
                val done = task.getBoolean("done")
                val action = WidgetStore.taskAction(task)
                val icon = when {
                    done -> R.drawable.widget_ic_checked
                    action == null -> R.drawable.widget_ic_open
                    else -> R.drawable.widget_ic_unchecked
                }
                setTextViewCompoundDrawablesRelative(titles[i], icon, 0, 0, 0)
                setTextViewText(titles[i], task.getString("title"))
                setTextViewText(labels[i], task.optString("dueLabel", ""))
                setTextColor(labels[i], if (task.getBoolean("overdue")) Color.rgb(224, 49, 49)
                    else context.getColor(R.color.widget_secondary))
                val click = when {
                    done -> null
                    action != null -> tap(i + 1, data, action)
                    else -> launch(i + 1, "openNote", task.optString("noteId", task.getString("id")),
                        data.getString("contentEpoch"))
                }
                setOnClickPendingIntent(row, click)
            }
        }
    }
}
