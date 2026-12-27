package app.privacynotes.mobilewidgets

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.UUID

internal class WidgetStore(dataDir: File) {
    private val root = dataDir.canonicalFile
    private val session = File(root, "WidgetMeta/WidgetSession.json")
    private val snapshot = File(root, "WidgetMeta/WidgetSnapshot.json")
    private val outbox = File(root, "WidgetOutbox")

    enum class Result { SAVED, SIGN_IN, FULL, INVALID_TITLE, INVALID_TEXT, STALE, FAILED }
    enum class State { SIGN_IN, DISABLED, LOCKED, READY }
    data class View(val state: State, val content: JSONObject? = null)

    companion object {
        private const val MAX_FILE = 16 * 1024
        private const val MAX_QUEUE = 64
        val moods = (1..10).toList()

        fun isId(value: String?): Boolean = value != null && value.length == 36 &&
            runCatching { UUID.fromString(value).toString().equals(value, ignoreCase = true) }.getOrDefault(false)

        private fun dateFormat() = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        fun today(): String = dateFormat().format(Calendar.getInstance().time)

        fun validate(title: String, text: String): Result? = when {
            title.length > 200 || title.toByteArray().size > 300 -> Result.INVALID_TITLE
            text.none { !it.isWhitespace() && !it.isISOControl() } || text.toByteArray().size > 4000 -> Result.INVALID_TEXT
            else -> null
        }

        fun taskAction(task: JSONObject): JSONObject? {
            if (!task.optBoolean("canQuickComplete") || task.optBoolean("done")) return null
            val action = JSONObject().put("kind", "taskComplete").put("taskKind", task.getString("kind"))
            return when (task.getString("kind")) {
                "standalone" -> action.put("taskId", task.getString("id"))
                    .put("expectedOccurrence", task.getLong("occurrence"))
                    .put("expectedUpdatedAt", task.getString("expectedUpdatedAt"))
                "noteTask" -> action.put("noteId", task.getString("noteId"))
                    .put("lineHash", task.getString("lineHash"))
                else -> null
            }
        }
    }

    private fun read(file: File, limit: Int): JSONObject? = runCatching {
        if (!file.isFile || file.length() !in 1L..limit.toLong() || file.canonicalFile != file.absoluteFile) return null
        JSONObject(file.readText()).takeIf { it.optInt("v") == 1 }
    }.getOrNull()

    private fun readSession() = read(session, 1024)?.takeIf { isId(it.optString("accountEpoch")) }
    fun account() = readSession()?.getString("accountEpoch")

    fun view(day: String = today()): View {
        val active = readSession() ?: return View(State.SIGN_IN)
        if (active.opt("contentEnabled") != true) return View(State.DISABLED)
        val data = read(snapshot, 32 * 1024) ?: return View(State.LOCKED)
        if (active.getString("accountEpoch") != data.optString("accountEpoch") ||
            !isId(data.optString("contentEpoch"))) return View(State.LOCKED)
        return runCatching {
            overlay(data, day)
            View(State.READY, data)
        }.getOrDefault(View(State.LOCKED))
    }

    private fun entries() = outbox.listFiles { file ->
        file.extension == "json" && isId(file.nameWithoutExtension)
    }

    private fun overlay(data: JSONObject, day: String) {
        val streak = data.optJSONObject("streak")
        val oldDay = data.getString("day")
        if (streak != null && oldDay < day) {
            data.put("day", day)
            streak.remove("todayMood")
            val week = streak.getJSONArray("week")
            val format = dateFormat()
            val cursor = Calendar.getInstance().apply { time = format.parse(oldDay)!! }
            var shift = 0
            while (shift < 7 && format.format(cursor.time) < day) {
                cursor.add(Calendar.DATE, 1)
                shift++
            }
            streak.put("week", JSONArray((0..6).map { week.optBoolean(it + shift) }))
            val weekMoods = streak.optJSONArray("weekMoods")
            if (weekMoods != null) {
                val shifted = JSONArray()
                for (i in 0..6) {
                    val idx = i + shift
                    if (idx in 0 until weekMoods.length() && !weekMoods.isNull(idx)) shifted.put(weekMoods.optInt(idx))
                    else shifted.put(JSONObject.NULL)
                }
                streak.put("weekMoods", shifted)
            }
        }
        val tasks = data.optJSONArray("tasks")
        val queued = entries()?.take(MAX_QUEUE)?.mapNotNull { file ->
            read(file, MAX_FILE)?.takeIf {
                it.optString("id") == file.nameWithoutExtension &&
                    it.optString("accountEpoch") == data.getString("accountEpoch") &&
                    it.optString("contentEpoch") == data.getString("contentEpoch")
            }
        } ?: return
        for (item in queued.sortedWith(compareBy({ it.optLong("createdAt") }, { it.optString("id") }))) {
            when (item.optString("kind")) {
                "mood" -> if (item.optString("day") == day && item.optInt("value") in moods) {
                    val v = item.optInt("value")
                    streak?.put("todayMood", v)
                    streak?.optJSONArray("week")?.put(6, true)
                    if (streak != null) {
                        val moodsArr = streak.optJSONArray("weekMoods") ?: JSONArray(listOf(
                            JSONObject.NULL, JSONObject.NULL, JSONObject.NULL, JSONObject.NULL,
                            JSONObject.NULL, JSONObject.NULL, JSONObject.NULL
                        )).also { streak.put("weekMoods", it) }
                        if (moodsArr.length() == 7) moodsArr.put(6, v)
                    }
                }
                "taskComplete" -> {
                    val id = when (item.optString("taskKind")) {
                        "standalone" -> item.optString("taskId")
                        "noteTask" -> item.optString("noteId") + ":" + item.optString("lineHash")
                        else -> continue
                    }
                    if (tasks != null) for (i in 0 until tasks.length()) {
                        val task = tasks.getJSONObject(i)
                        if (task.getString("id") == id) task.put("done", true)
                    }
                }
            }
        }
    }

    fun drop(epoch: String, target: String, title: String, text: String): Result {
        validate(title, text)?.let { return it }
        if (target !in listOf("note", "task", "journal")) return Result.FAILED
        val item = JSONObject().put("kind", "blindDrop").put("target", target)
            .put("text", text).put("journalDay", today())
        if (title.isNotBlank()) item.put("title", title)
        return enqueue(epoch, item)
    }

    // Recheck the displayed revision so a cached button cannot complete a newer occurrence.
    fun tap(action: JSONObject): Result {
        val current = view().content ?: return Result.STALE
        val epoch = current.getString("accountEpoch")
        val content = current.getString("contentEpoch")
        if (epoch != action.optString("accountEpoch") || content != action.optString("contentEpoch")) return Result.STALE
        val item = when (action.optString("kind")) {
            "mood" -> {
                val value = action.optInt("value")
                if (value !in moods || current.isNull("streak")) return Result.STALE
                JSONObject().put("kind", "mood").put("value", value).put("day", today())
            }
            "taskComplete" -> {
                val tasks = current.optJSONArray("tasks") ?: return Result.STALE
                (0 until tasks.length()).mapNotNull { taskAction(tasks.getJSONObject(it)) }
                    .firstOrNull { expected -> expected.keys().asSequence().all { key ->
                        expected.get(key).toString() == action.opt(key)?.toString()
                    } } ?: return Result.STALE
            }
            else -> return Result.STALE
        }
        return enqueue(epoch, item.put("contentEpoch", content))
    }

    private fun enqueue(epoch: String, item: JSONObject): Result = synchronized(WidgetStore::class.java) {
        if (account() != epoch) return Result.SIGN_IN
        val id = UUID.randomUUID().toString()
        val bytes = item.put("v", 1).put("id", id).put("createdAt", System.currentTimeMillis())
            .put("accountEpoch", epoch).toString().toByteArray()
        if (bytes.size > MAX_FILE) return Result.FAILED
        val temp = File(outbox, ".widget-tmp-$id")
        try {
            if ((!outbox.mkdirs() && !outbox.isDirectory) || outbox.canonicalFile != outbox.absoluteFile) return Result.FAILED
            if ((entries()?.size ?: return Result.FAILED) >= MAX_QUEUE) return Result.FULL
            if (!temp.createNewFile()) return Result.FAILED
            temp.outputStream().use {
                it.write(bytes)
                it.fd.sync()
            }
            if (account() != epoch) return Result.SIGN_IN
            if (temp.renameTo(File(outbox, "$id.json"))) Result.SAVED else Result.FAILED
        } catch (_: Exception) {
            Result.FAILED
        } finally {
            temp.delete()
        }
    }
}
