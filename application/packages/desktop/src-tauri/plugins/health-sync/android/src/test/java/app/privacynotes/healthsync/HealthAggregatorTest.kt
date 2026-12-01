package app.privacynotes.healthsync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset

class HealthAggregatorTest {

    @Test
    fun midnightBathroomGapStaysOnWakeDay() {
        val utc = ZoneOffset.UTC
        val sessions = listOf(
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-01T22:00:00Z"),
                end = Instant.parse("2026-06-01T23:50:00Z"),
                endZoneOffset = utc,
            ),
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-02T00:20:00Z"),
                end = Instant.parse("2026-06-02T07:00:00Z"),
                endZoneOffset = utc,
            ),
        )
        val out = HealthAggregator.aggregateSleep(
            sessions = sessions,
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-02T12:00:00Z"),
            fallbackZone = utc,
        )
        // 1h50 + 6h40 = 8h30 -> 8.5h, ALL attributed to wake day 2026-06-02 (nothing on 2026-06-01).
        assertNull(out["2026-06-01"])
        assertEquals(8.5, out["2026-06-02"]!!.hours, 0.001)
        assertFalse(out["2026-06-02"]!!.open)
    }

    @Test
    fun daytimeNapAddsToWakeDayWithoutMergingIntoNextNight() {
        val utc = ZoneOffset.UTC
        val sessions = listOf(
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-01T23:00:00Z"),
                end = Instant.parse("2026-06-02T06:00:00Z"),
                endZoneOffset = utc,
            ),
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-02T14:00:00Z"),
                end = Instant.parse("2026-06-02T14:30:00Z"),
                endZoneOffset = utc,
            ),
        )
        val out = HealthAggregator.aggregateSleep(
            sessions = sessions,
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-02T20:00:00Z"),
            fallbackZone = utc,
        )
        assertEquals(7.5, out["2026-06-02"]!!.hours, 0.001)
    }

    @Test
    fun stagedAwakeSubtractedFromOverlappingUnstagedSession() {
        val utc = ZoneOffset.UTC
        val stagedWatch = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T23:00:00Z"),
            end = Instant.parse("2026-06-02T07:00:00Z"),
            endZoneOffset = utc,
            stages = listOf(
                HealthAggregator.SleepStageInput(
                    Instant.parse("2026-06-01T23:00:00Z"),
                    Instant.parse("2026-06-02T03:00:00Z"),
                    HealthAggregator.STAGE_DEEP,
                ),
                HealthAggregator.SleepStageInput(
                    Instant.parse("2026-06-02T03:00:00Z"),
                    Instant.parse("2026-06-02T04:00:00Z"),
                    HealthAggregator.STAGE_AWAKE,
                ),
                HealthAggregator.SleepStageInput(
                    Instant.parse("2026-06-02T04:00:00Z"),
                    Instant.parse("2026-06-02T07:00:00Z"),
                    HealthAggregator.STAGE_REM,
                ),
            ),
        )
        val unstagedPhone = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T23:00:00Z"),
            end = Instant.parse("2026-06-02T07:00:00Z"),
            endZoneOffset = utc,
        )
        val out = HealthAggregator.aggregateSleep(
            sessions = listOf(stagedWatch, unstagedPhone),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-02T12:00:00Z"),
            fallbackZone = utc,
        )
        // 4h deep + 3h REM = 7.0h; the 1h awake period must NOT be filled in by unstagedPhone.
        assertEquals(7.0, out["2026-06-02"]!!.hours, 0.001)
    }

    @Test
    fun travelZoneOffsetDeterminesWakeDayAndFiltersOutsideRange() {
        val tokyo = ZoneOffset.ofHours(9)
        val sessions = listOf(
            // Ends 2026-06-02 07:00+09:00 (= 2026-06-01 22:00Z)
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-01T14:00:00Z"),
                end = Instant.parse("2026-06-01T22:00:00Z"),
                endZoneOffset = tokyo,
            ),
            // Ends 2026-06-03 06:00+09:00 -> outside [06-01, 06-02], must be filtered out
            HealthAggregator.SleepSessionInput(
                start = Instant.parse("2026-06-02T13:00:00Z"),
                end = Instant.parse("2026-06-02T21:00:00Z"),
                endZoneOffset = tokyo,
            ),
        )
        val out = HealthAggregator.aggregateSleep(
            sessions = sessions,
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-03T12:00:00Z"),
            fallbackZone = ZoneOffset.UTC,
        )
        assertEquals(1, out.size)
        assertEquals(8.0, out["2026-06-02"]!!.hours, 0.001)
    }

    @Test
    fun openFlagSetOnlyWhenEpisodeEndedWithinThreeHours() {
        val utc = ZoneOffset.UTC
        val session = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T22:00:00Z"),
            end = Instant.parse("2026-06-01T23:45:00Z"),
            endZoneOffset = utc,
        )
        val openRun = HealthAggregator.aggregateSleep(
            sessions = listOf(session),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-01"),
            now = Instant.parse("2026-06-01T23:55:00Z"),
            fallbackZone = utc,
        )
        assertTrue(openRun["2026-06-01"]!!.open)

        val closedRun = HealthAggregator.aggregateSleep(
            sessions = listOf(session),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-01"),
            now = Instant.parse("2026-06-02T03:00:00Z"),
            fallbackZone = utc,
        )
        assertFalse(closedRun["2026-06-01"]!!.open)

        // Normal morning wake (07:00, read at 07:30) is NOT open so sleep-only users see it immediately.
        val morning = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T23:00:00Z"),
            end = Instant.parse("2026-06-02T07:00:00Z"),
            endZoneOffset = utc,
        )
        val morningRun = HealthAggregator.aggregateSleep(
            sessions = listOf(morning),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-02T07:30:00Z"),
            fallbackZone = utc,
        )
        assertFalse(morningRun["2026-06-02"]!!.open)

        // Evening nap ending 20:45 read at 21:00 IS open because a <=3h gap can chain across midnight into D+1.
        val eveningNap = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T19:30:00Z"),
            end = Instant.parse("2026-06-01T20:45:00Z"),
            endZoneOffset = utc,
        )
        val napRun = HealthAggregator.aggregateSleep(
            sessions = listOf(eveningNap),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-01"),
            now = Instant.parse("2026-06-01T21:00:00Z"),
            fallbackZone = utc,
        )
        assertTrue(napRun["2026-06-01"]!!.open)
    }

    @Test
    fun dstSpringForwardCountsActualElapsedAsleepDuration() {
        val ny = ZoneId.of("America/New_York")
        // 2026-03-08 spring forward in New York: 22:00 EST (-05) to 07:00 EDT (-04) is 8h elapsed, not 9h.
        val start = Instant.parse("2026-03-08T03:00:00Z")
        val end = Instant.parse("2026-03-08T11:00:00Z")
        val out = HealthAggregator.aggregateSleep(
            sessions = listOf(HealthAggregator.SleepSessionInput(start, end, ZoneOffset.ofHours(-4))),
            fromDay = LocalDate.parse("2026-03-07"),
            toDay = LocalDate.parse("2026-03-08"),
            now = Instant.parse("2026-03-08T18:00:00Z"),
            fallbackZone = ny,
        )
        assertEquals(8.0, out["2026-03-08"]!!.hours, 0.001)
    }

    @Test
    fun stageUnknownCountsAsAsleepAndFullStagedCoverageSubtracted() {
        val utc = ZoneOffset.UTC
        // Watch records staged sleep with STAGE_UNKNOWN and omits explicit awake
        // stages for a 1-hour wake gap (02:00-03:00). An overlapping unstaged
        // phone session covers the entire night and must NOT fill in 02:00-03:00.
        val stagedWatch = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T23:00:00Z"),
            end = Instant.parse("2026-06-02T07:00:00Z"),
            endZoneOffset = utc,
            stages = listOf(
                HealthAggregator.SleepStageInput(
                    Instant.parse("2026-06-01T23:00:00Z"),
                    Instant.parse("2026-06-02T02:00:00Z"),
                    HealthAggregator.STAGE_UNKNOWN,
                ),
                HealthAggregator.SleepStageInput(
                    Instant.parse("2026-06-02T03:00:00Z"),
                    Instant.parse("2026-06-02T07:00:00Z"),
                    HealthAggregator.STAGE_LIGHT,
                ),
            ),
        )
        val unstagedPhone = HealthAggregator.SleepSessionInput(
            start = Instant.parse("2026-06-01T23:00:00Z"),
            end = Instant.parse("2026-06-02T07:00:00Z"),
            endZoneOffset = utc,
        )
        val out = HealthAggregator.aggregateSleep(
            sessions = listOf(stagedWatch, unstagedPhone),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            now = Instant.parse("2026-06-02T12:00:00Z"),
            fallbackZone = utc,
        )
        // 3h UNKNOWN + 4h LIGHT = 7.0h (not 8.0h).
        assertEquals(7.0, out["2026-06-02"]!!.hours, 0.001)
    }

    @Test
    fun overlappingExerciseIntervalsAreMerged() {
        val utc = ZoneOffset.UTC
        val mins = HealthAggregator.aggregateExerciseMinutes(
            intervals = listOf(
                // Watch workout 08:00-08:45 (45 min)
                HealthAggregator.ExerciseInterval(
                    Instant.parse("2026-06-02T08:00:00Z"),
                    Instant.parse("2026-06-02T08:45:00Z"),
                    utc,
                ),
                // Strava duplicate 08:05-08:50 (45 min, overlaps watch -> union is 08:00-08:50 = 50 min)
                HealthAggregator.ExerciseInterval(
                    Instant.parse("2026-06-02T08:05:00Z"),
                    Instant.parse("2026-06-02T08:50:00Z"),
                    utc,
                ),
                // Separate evening walk 18:00-18:15 (15 min)
                HealthAggregator.ExerciseInterval(
                    Instant.parse("2026-06-02T18:00:00Z"),
                    Instant.parse("2026-06-02T18:15:00Z"),
                    utc,
                ),
            ),
            fromDay = LocalDate.parse("2026-06-01"),
            toDay = LocalDate.parse("2026-06-02"),
            fallbackZone = utc,
        )
        assertEquals(65.0, mins["2026-06-02"]!!, 0.001)
    }

    @Test
    fun safeMidnightHistoryFloorAlwaysSnapsToLocalMidnightInside30Days() {
        val ny = ZoneId.of("America/New_York")
        // Late-evening timestamp and DST fall-back day (2026-11-01 in NY).
        val samples = listOf(
            Instant.parse("2026-06-30T23:55:00Z"),
            Instant.parse("2026-11-02T03:30:00Z"), // 2026-11-01 22:30 EST after fall-back
        )
        for (now in samples) {
            val floor = HealthAggregator.safeMidnightHistoryFloor(now, ny)
            assertEquals(0, floor.hour)
            assertEquals(0, floor.minute)
            assertEquals(0, floor.second)
            val floorInstant = floor.atZone(ny).toInstant()
            assertTrue(floorInstant.isAfter(now.minusSeconds(30L * 24 * 3600)))
        }
    }

    @Test
    fun activityLevelThresholds() {
        assertNull(HealthAggregator.activityLevel(0.0))
        assertNull(HealthAggregator.activityLevel(4.9))
        assertEquals("light", HealthAggregator.activityLevel(5.0))
        assertEquals("light", HealthAggregator.activityLevel(19.9))
        assertEquals("moderate", HealthAggregator.activityLevel(20.0))
        assertEquals("moderate", HealthAggregator.activityLevel(44.9))
        assertEquals("active", HealthAggregator.activityLevel(45.0))
        assertEquals("active", HealthAggregator.activityLevel(79.9))
        assertEquals("intense", HealthAggregator.activityLevel(80.0))
    }
}
