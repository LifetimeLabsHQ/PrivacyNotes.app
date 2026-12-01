package app.privacynotes.healthsync

import android.os.Build
import androidx.annotation.RequiresApi
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.math.min
import kotlin.math.round

/**
 * Pure, Health Connect-independent sleep session aggregation, exercise
 * interval deduplication, midnight history clamping, and activity bucketing.
 * Compiled unconditionally in `src/main/java` so unit tests run regardless of
 * PN_ENABLE_HEALTH_SYNC, and guarded with `@RequiresApi(O)` so API 24-25
 * builds pass `:app:lintVitalRelease` cleanly.
 *
 * Sleep rules (mirrors iOS SleepAggregator.swift):
 * 1. Staged sessions contribute only asleep stages (UNKNOWN, SLEEPING, LIGHT,
 *    DEEP, REM). Every staged session's full `[start, end]` coverage is
 *    subtracted from any overlapping unstaged session so a phone fallback
 *    never fills in a watch's wake periods or sleep latency gaps.
 * 2. Overlapping/touching asleep spans are union-merged, keeping the latest
 *    span's `endZoneOffset`.
 * 3. Consecutive merged spans separated by `<= 3 hours` are clustered into one
 *    sleep episode (so a midnight bathroom gap never splits one night across two days).
 * 4. Each episode is attributed to the local calendar wake day in
 *    `episode.endZoneOffset ?: fallbackZone`.
 * 5. Results are strictly filtered to `[fromDay, toDay]` so `+/-18h` query buffers
 *    never leak adjacent days.
 * 6. A wake day is marked `open = true` when any episode on that day ended
 *    at/after 12:00 local time and `< 3 hours` before `now` (morning wakes
 *    settle immediately; afternoon/evening naps or pre-midnight sleeps stay
 *    retractable if chained across midnight into D+1).
 * Spec: docs/internal/plans/health-sync.md (sections 3.1, 3.3, 4.2)
 */
@RequiresApi(Build.VERSION_CODES.O)
object HealthAggregator {
    // Matches Health Connect SleepSessionRecord.STAGE_TYPE_* constants.
    const val STAGE_UNKNOWN = 0
    const val STAGE_AWAKE = 1
    const val STAGE_SLEEPING = 2
    const val STAGE_OUT_OF_BED = 3
    const val STAGE_LIGHT = 4
    const val STAGE_DEEP = 5
    const val STAGE_REM = 6
    const val STAGE_AWAKE_IN_BED = 7

    private val EPISODE_GAP: Duration = Duration.ofHours(3)
    private val OPEN_RECENCY: Duration = Duration.ofHours(3)
    private const val MIN_SLEEP_HOURS = 0.1
    private const val MAX_SLEEP_HOURS = 24.0

    data class SleepStageInput(
        val start: Instant,
        val end: Instant,
        val stage: Int,
    )

    data class SleepSessionInput(
        val start: Instant,
        val end: Instant,
        val endZoneOffset: ZoneOffset?,
        val stages: List<SleepStageInput> = emptyList(),
    )

    data class DaySleepAggregate(
        val hours: Double,
        val open: Boolean,
    )

    data class ExerciseInterval(
        val start: Instant,
        val end: Instant,
        val startZoneOffset: ZoneOffset?,
    )

    private data class Span(
        val start: Instant,
        val end: Instant,
        val offset: ZoneOffset?,
    )

    private data class Interval(
        val start: Instant,
        val end: Instant,
    )

    private fun isAsleepStage(stage: Int): Boolean =
        stage == STAGE_UNKNOWN || stage == STAGE_SLEEPING || stage == STAGE_LIGHT || stage == STAGE_DEEP || stage == STAGE_REM

    private fun mergeIntervals(raw: List<Interval>): List<Interval> {
        val valid = raw.filter { it.end.isAfter(it.start) }.sortedBy { it.start }
        if (valid.isEmpty()) return emptyList()
        val out = mutableListOf<Interval>()
        for (iv in valid) {
            val last = out.lastOrNull()
            if (last != null && !iv.start.isAfter(last.end)) {
                if (iv.end.isAfter(last.end)) {
                    out[out.lastIndex] = Interval(last.start, iv.end)
                }
            } else {
                out.add(iv)
            }
        }
        return out
    }

    private fun subtractIntervals(span: Span, cutouts: List<Interval>): List<Span> {
        if (cutouts.isEmpty()) return listOf(span)
        val out = mutableListOf<Span>()
        var cursor = span.start
        for (cut in cutouts) {
            if (!cut.end.isAfter(cursor)) continue
            if (!cut.start.isBefore(span.end)) break
            if (cut.start.isAfter(cursor)) {
                out.add(Span(cursor, cut.start, span.offset))
            }
            if (cut.end.isAfter(cursor)) {
                cursor = cut.end
            }
            if (!cursor.isBefore(span.end)) break
        }
        if (cursor.isBefore(span.end)) {
            out.add(Span(cursor, span.end, span.offset))
        }
        return out
    }

    fun aggregateSleep(
        sessions: List<SleepSessionInput>,
        fromDay: LocalDate,
        toDay: LocalDate,
        now: Instant,
        fallbackZone: ZoneId = ZoneId.systemDefault(),
    ): Map<String, DaySleepAggregate> {
        val stagedAsleep = mutableListOf<Span>()
        val stagedCoverage = mutableListOf<Interval>()
        val unstaged = mutableListOf<Span>()

        for (session in sessions) {
            if (!session.end.isAfter(session.start)) continue
            if (session.stages.isEmpty()) {
                unstaged.add(Span(session.start, session.end, session.endZoneOffset))
            } else {
                stagedCoverage.add(Interval(session.start, session.end))
                for (st in session.stages) {
                    if (!st.end.isAfter(st.start)) continue
                    if (isAsleepStage(st.stage)) {
                        stagedAsleep.add(Span(st.start, st.end, session.endZoneOffset))
                    }
                }
            }
        }

        val mergedStagedCoverage = mergeIntervals(stagedCoverage)
        val allAsleep = mutableListOf<Span>()
        allAsleep.addAll(stagedAsleep)
        for (u in unstaged) {
            allAsleep.addAll(subtractIntervals(u, mergedStagedCoverage))
        }

        val sorted = allAsleep
            .filter { it.end.isAfter(it.start) }
            .sortedWith(compareBy<Span> { it.start }.thenBy { it.end })
        if (sorted.isEmpty()) return emptyMap()

        // Step 1: Union-merge overlapping or touching asleep spans.
        val merged = mutableListOf<Span>()
        for (sp in sorted) {
            val last = merged.lastOrNull()
            if (last != null && !sp.start.isAfter(last.end)) {
                if (sp.end.isAfter(last.end)) {
                    merged[merged.lastIndex] = Span(last.start, sp.end, sp.offset ?: last.offset)
                } else if (last.offset == null && sp.offset != null) {
                    merged[merged.lastIndex] = Span(last.start, last.end, sp.offset)
                }
            } else {
                merged.add(sp)
            }
        }

        // Step 2: Cluster consecutive merged spans into sleep episodes (gap <= 3h).
        data class Episode(
            var asleepSeconds: Long,
            var end: Instant,
            var offset: ZoneOffset?,
        )
        val episodes = mutableListOf<Episode>()
        for (sp in merged) {
            val secs = Duration.between(sp.start, sp.end).seconds
            val last = episodes.lastOrNull()
            if (last != null && Duration.between(last.end, sp.start) <= EPISODE_GAP) {
                last.asleepSeconds += secs
                last.end = sp.end
                if (sp.offset != null) last.offset = sp.offset
            } else {
                episodes.add(Episode(secs, sp.end, sp.offset))
            }
        }

        // Step 3: Bucket episodes by wake day in wake zone and filter strictly to [fromDay, toDay].
        val secondsByDay = mutableMapOf<String, Long>()
        val openByDay = mutableMapOf<String, Boolean>()
        for (ep in episodes) {
            val zone: ZoneId = ep.offset ?: fallbackZone
            val wakeZoned = ep.end.atZone(zone)
            val wakeDate = wakeZoned.toLocalDate()
            if (wakeDate.isBefore(fromDay) || wakeDate.isAfter(toDay)) continue
            val dayStr = wakeDate.toString()
            secondsByDay[dayStr] = (secondsByDay[dayStr] ?: 0L) + ep.asleepSeconds
            // Mark afternoon/evening episodes (>= 12:00 local) open for 3h so naps
            // or pre-midnight sleep that later chain across midnight into D+1 stay
            // retractable, while normal morning wakes (< 12:00) settle immediately.
            if (wakeZoned.hour >= 12 && !ep.end.isAfter(now) && Duration.between(ep.end, now) < OPEN_RECENCY) {
                openByDay[dayStr] = true
            }
        }

        val out = mutableMapOf<String, DaySleepAggregate>()
        for ((day, secs) in secondsByDay) {
            val totalMinutes = round(secs / 60.0)
            val hours = min(MAX_SLEEP_HOURS, round((totalMinutes / 60.0) * 10000.0) / 10000.0)
            if (hours >= MIN_SLEEP_HOURS) {
                out[day] = DaySleepAggregate(hours = hours, open = openByDay[day] == true)
            }
        }
        return out
    }

    /** Union-merge overlapping exercise intervals (e.g. watch + Strava) and
     *  sum active minutes per local start day strictly within `[fromDay, toDay]`. */
    fun aggregateExerciseMinutes(
        intervals: List<ExerciseInterval>,
        fromDay: LocalDate,
        toDay: LocalDate,
        fallbackZone: ZoneId = ZoneId.systemDefault(),
    ): Map<String, Double> {
        val valid = intervals
            .filter { it.end.isAfter(it.start) }
            .sortedWith(compareBy<ExerciseInterval> { it.start }.thenBy { it.end })
        if (valid.isEmpty()) return emptyMap()

        val merged = mutableListOf<ExerciseInterval>()
        for (iv in valid) {
            val last = merged.lastOrNull()
            if (last != null && !iv.start.isAfter(last.end)) {
                if (iv.end.isAfter(last.end)) {
                    merged[merged.lastIndex] = ExerciseInterval(last.start, iv.end, last.startZoneOffset ?: iv.startZoneOffset)
                }
            } else {
                merged.add(iv)
            }
        }

        val minsByDay = mutableMapOf<String, Double>()
        for (iv in merged) {
            val mins = Duration.between(iv.start, iv.end).seconds / 60.0
            if (mins <= 0.0) continue
            val zone: ZoneId = iv.startZoneOffset ?: fallbackZone
            val day = iv.start.atZone(zone).toLocalDate()
            if (day.isBefore(fromDay) || day.isAfter(toDay)) continue
            val key = day.toString()
            minsByDay[key] = (minsByDay[key] ?: 0.0) + mins
        }
        return minsByDay
    }

    /** Earliest exact local midnight (`00:00`) at or after `now - 29d 23h`,
     *  guaranteeing `aggregateGroupByPeriod` never receives a non-midnight
     *  start bound while staying strictly inside Health Connect's 30-day window
     *  even across DST fall-back days. */
    fun safeMidnightHistoryFloor(now: Instant, zone: ZoneId): LocalDateTime {
        val local = now.minus(Duration.ofDays(29)).minus(Duration.ofHours(23)).atZone(zone).toLocalDateTime()
        return if (local.toLocalTime() == LocalTime.MIDNIGHT) {
            local
        } else {
            local.toLocalDate().plusDays(1).atStartOfDay()
        }
    }

    /** Map daily exercise minutes into PrivacyNotes' four ActivityLevel buckets. */
    fun activityLevel(minutes: Double): String? {
        if (!minutes.isFinite() || minutes < 5.0) return null
        if (minutes < 20.0) return "light"
        if (minutes < 45.0) return "moderate"
        if (minutes < 80.0) return "active"
        return "intense"
    }
}
