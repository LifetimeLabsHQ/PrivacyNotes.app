package app.privacynotes.healthsync

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.RemoteException
import androidx.annotation.RequiresApi
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.feature.ExperimentalMindfulnessSessionApi
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.BloodGlucoseRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.HydrationRecord
import androidx.health.connect.client.records.MindfulnessSessionRecord
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import kotlin.math.min
import kotlin.math.round
import kotlin.reflect.KClass

/**
 * Isolated Health Connect SDK bridge (API 28+ only).
 *
 * Kept in a separate `@RequiresApi(28)` class so API 24-27 devices never load
 * Health Connect classes and `:app:lintVitalRelease` passes with zero NewApi
 * warnings. Strictly read-only: never writes to Health Connect and never logs
 * health values.
 * Spec: docs/internal/plans/health-sync.md (section 5.4)
 */
@RequiresApi(Build.VERSION_CODES.P)
@OptIn(ExperimentalMindfulnessSessionApi::class)
internal object HealthConnectBridge {
    const val PROVIDER_PACKAGE = "com.google.android.apps.healthdata"

    private val METRIC_PERMISSIONS: Map<String, String> = mapOf(
        "steps" to HealthPermission.getReadPermission(StepsRecord::class),
        "sleep" to HealthPermission.getReadPermission(SleepSessionRecord::class),
        "heartRate" to HealthPermission.getReadPermission(RestingHeartRateRecord::class),
        "hrv" to HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
        "bloodPressure" to HealthPermission.getReadPermission(BloodPressureRecord::class),
        "bloodOxygen" to HealthPermission.getReadPermission(OxygenSaturationRecord::class),
        "respiratoryRate" to HealthPermission.getReadPermission(RespiratoryRateRecord::class),
        "bloodGlucose" to HealthPermission.getReadPermission(BloodGlucoseRecord::class),
        "weight" to HealthPermission.getReadPermission(WeightRecord::class),
        "bodyFat" to HealthPermission.getReadPermission(BodyFatRecord::class),
        "water" to HealthPermission.getReadPermission(HydrationRecord::class),
        "caffeine" to HealthPermission.getReadPermission(NutritionRecord::class),
        "mindfulness" to HealthPermission.getReadPermission(MindfulnessSessionRecord::class),
        "activity" to HealthPermission.getReadPermission(ExerciseSessionRecord::class),
    )

    class BridgeFailure(val code: String) : Exception(code)

    fun sdkStatus(context: Context): Int =
        HealthConnectClient.getSdkStatus(context, PROVIDER_PACKAGE)

    fun needsProviderUpdate(context: Context): Boolean =
        sdkStatus(context) == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED

    private fun isMindfulnessSupported(client: HealthConnectClient): Boolean =
        client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_MINDFULNESS_SESSION) ==
            HealthConnectFeatures.FEATURE_STATUS_AVAILABLE

    fun permissionSetFor(
        metrics: Collection<String>,
        includeHistory: Boolean,
        historySupported: Boolean,
        mindfulnessSupported: Boolean,
    ): Set<String> {
        val perms = LinkedHashSet<String>()
        for (m in metrics) {
            if (m == "mindfulness" && !mindfulnessSupported) continue
            METRIC_PERMISSIONS[m]?.let { perms.add(it) }
        }
        if (includeHistory && historySupported) {
            perms.add(HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY)
        }
        return perms
    }

    fun buildPermissionIntent(context: Context, permissions: Set<String>): Intent =
        PermissionController.createRequestPermissionResultContract().createIntent(context, permissions)

    suspend fun status(context: Context): JSObject {
        val ret = JSObject()
        ret.put("platform", "android")
        when (sdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> {
                val client = HealthConnectClient.getOrCreate(context)
                val granted = client.permissionController.getGrantedPermissions()
                val historySupported =
                    client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
                        HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
                val historyGranted = historySupported && granted.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY)
                val mindfulnessSupported = isMindfulnessSupported(client)

                val grantedMetrics = JSArray()
                for ((metric, perm) in METRIC_PERMISSIONS) {
                    if (metric == "mindfulness" && !mindfulnessSupported) continue
                    if (granted.contains(perm)) grantedMetrics.put(metric)
                }
                ret.put("available", true)
                ret.put("grantedMetrics", grantedMetrics)
                if (!mindfulnessSupported) {
                    ret.put("unsupportedMetrics", JSArray().apply { put("mindfulness") })
                }
                ret.put("historySupported", historySupported)
                ret.put("historyGranted", historyGranted)
            }
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> {
                ret.put("available", false)
                ret.put("reason", "update-required")
            }
            else -> {
                ret.put("available", false)
                ret.put("reason", "unsupported-device")
            }
        }
        return ret
    }

    suspend fun missingPermissions(
        context: Context,
        metrics: Collection<String>,
        includeHistory: Boolean,
    ): Set<String> {
        val client = HealthConnectClient.getOrCreate(context)
        val granted = client.permissionController.getGrantedPermissions()
        val historySupported =
            client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
                HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
        val mindfulnessSupported = isMindfulnessSupported(client)
        val wanted = permissionSetFor(metrics, includeHistory, historySupported, mindfulnessSupported)
        return wanted - granted
    }

    suspend fun readDays(
        context: Context,
        fromDayStr: String,
        toDayStr: String,
        requestedMetrics: Collection<String>,
    ): JSObject {
        if (sdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            throw BridgeFailure("unavailable")
        }
        val fromDay = runCatching { LocalDate.parse(fromDayStr) }.getOrNull()
            ?: throw BridgeFailure("bad-args")
        val toDay = runCatching { LocalDate.parse(toDayStr) }.getOrNull()
            ?: throw BridgeFailure("bad-args")
        if (fromDay.isAfter(toDay)) throw BridgeFailure("bad-args")

        val client = HealthConnectClient.getOrCreate(context)
        val granted = try {
            client.permissionController.getGrantedPermissions()
        } catch (e: Exception) {
            throw BridgeFailure(mapErrorCode(e))
        }

        val mindfulnessSupported = isMindfulnessSupported(client)
        // Intersect requested metrics with actually granted permissions so a single
        // denied metric never aborts the rest of the sync chunk.
        val activeMetrics = requestedMetrics.filter { m ->
            if (m == "mindfulness" && !mindfulnessSupported) return@filter false
            val perm = METRIC_PERMISSIONS[m]
            perm != null && granted.contains(perm)
        }.toSet()

        if (activeMetrics.isEmpty()) {
            throw BridgeFailure("denied")
        }

        val historySupported =
            client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
                HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
        val historyGranted = historySupported && granted.contains(HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY)

        val zone = ZoneId.systemDefault()
        val now = Instant.now()
        // Without READ_HEALTH_DATA_HISTORY, Health Connect allows reading back to
        // 30 days prior to the user's FIRST permission grant (not 30 days before
        // today). Attempt the full requested range first; only if Android throws
        // SecurityException when !historyGranted, fall back to a strictly
        // local-midnight floor inside the rolling 30-day window.
        val fallbackFloorLocal: LocalDateTime? = if (historyGranted) {
            null
        } else {
            HealthAggregator.safeMidnightHistoryFloor(now, zone)
        }
        val fallbackFloorInstant: Instant? = fallbackFloorLocal?.atZone(zone)?.toInstant()

        val startLocal: LocalDateTime = fromDay.atStartOfDay()
        val endLocal: LocalDateTime = toDay.plusDays(1).atStartOfDay()
        val startInstant: Instant = startLocal.atZone(zone).toInstant()
        val endInstant: Instant = endLocal.atZone(zone).toInstant()

        val byDay = mutableMapOf<String, JSObject>()
        fun setField(day: String, key: String, value: Any) {
            if (day < fromDayStr || day > toDayStr) return
            val obj = byDay.getOrPut(day) { JSObject().apply { put("day", day) } }
            obj.put(key, value)
        }

        // For aggregateGroupByPeriod (Steps, Hydration, Nutrition caffeine), Android requires
        // LocalDateTime bounds aligned to local midnight (never Instant or mid-day LocalDateTime).
        if (startLocal.isBefore(endLocal)) {
            if ("steps" in activeMetrics) {
                val buckets = runWithHistoryClamp(
                    start = startLocal,
                    end = endLocal,
                    fallbackFloor = fallbackFloorLocal,
                ) { s, e ->
                    client.aggregateGroupByPeriod(
                        AggregateGroupByPeriodRequest(
                            metrics = setOf(StepsRecord.COUNT_TOTAL),
                            timeRangeFilter = TimeRangeFilter.between(s, e),
                            timeRangeSlicer = Period.ofDays(1),
                        )
                    )
                }
                for (b in buckets) {
                    val count = b.result[StepsRecord.COUNT_TOTAL] ?: continue
                    if (count in 1..250_000) {
                        setField(b.startTime.toLocalDate().toString(), "steps", count)
                    }
                }
            }

            if ("water" in activeMetrics) {
                val buckets = runWithHistoryClamp(
                    start = startLocal,
                    end = endLocal,
                    fallbackFloor = fallbackFloorLocal,
                ) { s, e ->
                    client.aggregateGroupByPeriod(
                        AggregateGroupByPeriodRequest(
                            metrics = setOf(HydrationRecord.VOLUME_TOTAL),
                            timeRangeFilter = TimeRangeFilter.between(s, e),
                            timeRangeSlicer = Period.ofDays(1),
                        )
                    )
                }
                for (b in buckets) {
                    val ml = b.result[HydrationRecord.VOLUME_TOTAL]?.inMilliliters ?: continue
                    val glasses = min(20.0, round((ml / 250.0) * 100.0) / 100.0)
                    if (glasses >= 0.04) {
                        setField(b.startTime.toLocalDate().toString(), "water", glasses)
                    }
                }
            }

            if ("caffeine" in activeMetrics) {
                val buckets = runWithHistoryClamp(
                    start = startLocal,
                    end = endLocal,
                    fallbackFloor = fallbackFloorLocal,
                ) { s, e ->
                    client.aggregateGroupByPeriod(
                        AggregateGroupByPeriodRequest(
                            metrics = setOf(NutritionRecord.CAFFEINE_TOTAL),
                            timeRangeFilter = TimeRangeFilter.between(s, e),
                            timeRangeSlicer = Period.ofDays(1),
                        )
                    )
                }
                for (b in buckets) {
                    val mg = b.result[NutritionRecord.CAFFEINE_TOTAL]?.inMilligrams ?: continue
                    val cups = min(10.0, round((mg / 95.0) * 100.0) / 100.0)
                    if (cups >= 0.05) {
                        setField(b.startTime.toLocalDate().toString(), "caffeine", cups)
                    }
                }
            }
        }

        if (startInstant.isBefore(endInstant)) {
            // Pad +/-26h around the chunk for Instant-queried metrics whose samples
            // bucket by their own recorded `zoneOffset`, covering the full global
            // timezone span (UTC-12 to UTC+14) so travel records near a 60-day chunk
            // boundary are never missed; `setField` and `aggregateExerciseMinutes`
            // still filter strictly to `[fromDay, toDay]`.
            val tzPadStart = startInstant.minus(Duration.ofHours(26))
            val tzPadEnd = endInstant.plus(Duration.ofHours(26))

            if ("heartRate" in activeMetrics) {
                val recs = readAllRecords(client, RestingHeartRateRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val sums = mutableMapOf<String, Pair<Long, Int>>()
                for (r in recs) {
                    val bpm = r.beatsPerMinute
                    if (bpm !in 30..220) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = sums[day] ?: (0L to 0)
                    sums[day] = (prev.first + bpm) to (prev.second + 1)
                }
                for ((day, pair) in sums) {
                    if (pair.second > 0) {
                        val avg = round(pair.first.toDouble() / pair.second.toDouble()).toInt()
                        if (avg in 30..220) setField(day, "heartRate", avg)
                    }
                }
            }

            if ("hrv" in activeMetrics) {
                val recs = readAllRecords(client, HeartRateVariabilityRmssdRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val sums = mutableMapOf<String, Pair<Double, Int>>()
                for (r in recs) {
                    val ms = r.heartRateVariabilityMillis
                    if (!ms.isFinite() || ms !in 1.0..300.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = sums[day] ?: (0.0 to 0)
                    sums[day] = (prev.first + ms) to (prev.second + 1)
                }
                for ((day, pair) in sums) {
                    if (pair.second > 0) {
                        val avg = round(pair.first / pair.second.toDouble()).toInt()
                        if (avg in 1..300) setField(day, "hrv", avg)
                    }
                }
            }

            if ("bloodOxygen" in activeMetrics) {
                val recs = readAllRecords(client, OxygenSaturationRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val sums = mutableMapOf<String, Pair<Double, Int>>()
                for (r in recs) {
                    val pct = r.percentage.value
                    if (!pct.isFinite() || pct !in 50.0..100.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = sums[day] ?: (0.0 to 0)
                    sums[day] = (prev.first + pct) to (prev.second + 1)
                }
                for ((day, pair) in sums) {
                    if (pair.second > 0) {
                        val avg = round(pair.first / pair.second.toDouble()).toInt()
                        if (avg in 50..100) setField(day, "bloodOxygen", avg)
                    }
                }
            }

            if ("respiratoryRate" in activeMetrics) {
                val recs = readAllRecords(client, RespiratoryRateRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val sums = mutableMapOf<String, Pair<Double, Int>>()
                for (r in recs) {
                    val rate = r.rate
                    if (!rate.isFinite() || rate !in 4.0..60.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = sums[day] ?: (0.0 to 0)
                    sums[day] = (prev.first + rate) to (prev.second + 1)
                }
                for ((day, pair) in sums) {
                    if (pair.second > 0) {
                        val avg = round((pair.first / pair.second.toDouble()) * 10.0) / 10.0
                        if (avg in 4.0..60.0) setField(day, "respiratoryRate", avg)
                    }
                }
            }

            if ("bloodGlucose" in activeMetrics) {
                val recs = readAllRecords(client, BloodGlucoseRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val sums = mutableMapOf<String, Pair<Double, Int>>()
                for (r in recs) {
                    val mgdL = r.level.inMilligramsPerDeciliter
                    if (!mgdL.isFinite() || mgdL !in 20.0..600.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = sums[day] ?: (0.0 to 0)
                    sums[day] = (prev.first + mgdL) to (prev.second + 1)
                }
                for ((day, pair) in sums) {
                    if (pair.second > 0) {
                        val avg = round((pair.first / pair.second.toDouble()) * 100.0) / 100.0
                        if (avg in 20.0..600.0) setField(day, "bloodGlucose", avg)
                    }
                }
            }

            if ("bodyFat" in activeMetrics) {
                val recs = readAllRecords(client, BodyFatRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val latest = mutableMapOf<String, Pair<Instant, Double>>()
                for (r in recs) {
                    val pct = round(r.percentage.value * 10.0) / 10.0
                    if (!pct.isFinite() || pct !in 2.0..75.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = latest[day]
                    if (prev == null || r.time.isAfter(prev.first)) {
                        latest[day] = r.time to pct
                    }
                }
                for ((day, pair) in latest) {
                    setField(day, "bodyFat", pair.second)
                }
            }

            if ("mindfulness" in activeMetrics) {
                val recs = readAllRecords(client, MindfulnessSessionRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val intervals = recs.map { r ->
                    HealthAggregator.ExerciseInterval(
                        start = r.startTime,
                        end = r.endTime,
                        startZoneOffset = r.startZoneOffset,
                    )
                }
                val minsByDay = HealthAggregator.aggregateExerciseMinutes(
                    intervals = intervals,
                    fromDay = fromDay,
                    toDay = toDay,
                    fallbackZone = zone,
                )
                for ((day, mins) in minsByDay) {
                    val rounded = round(mins).toInt()
                    if (rounded in 1..1440) setField(day, "mindfulness", rounded)
                }
            }

            if ("bloodPressure" in activeMetrics) {
                val recs = readAllRecords(client, BloodPressureRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val latest = mutableMapOf<String, Triple<Instant, Int, Int>>()
                for (r in recs) {
                    val sys = round(r.systolic.inMillimetersOfMercury).toInt()
                    val dia = round(r.diastolic.inMillimetersOfMercury).toInt()
                    // Skip out-of-range readings so a later cuff error never discards an earlier valid sample.
                    if (sys !in 60..260 || dia !in 30..160) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = latest[day]
                    if (prev == null || r.time.isAfter(prev.first)) {
                        latest[day] = Triple(r.time, sys, dia)
                    }
                }
                for ((day, triple) in latest) {
                    setField(
                        day,
                        "bloodPressure",
                        JSObject().apply {
                            put("systolic", triple.second)
                            put("diastolic", triple.third)
                        },
                    )
                }
            }

            if ("weight" in activeMetrics) {
                val recs = readAllRecords(client, WeightRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val latest = mutableMapOf<String, Pair<Instant, Double>>()
                for (r in recs) {
                    val kg = round(r.weight.inKilograms * 1000.0) / 1000.0
                    // Skip out-of-range readings (e.g. luggage/pet on a smart scale) so
                    // an earlier valid weight on the same day is preserved.
                    if (kg !in 20.0..300.0) continue
                    val day = r.time.atZone(r.zoneOffset ?: zone).toLocalDate().toString()
                    val prev = latest[day]
                    if (prev == null || r.time.isAfter(prev.first)) {
                        latest[day] = r.time to kg
                    }
                }
                for ((day, pair) in latest) {
                    setField(day, "weight", pair.second)
                }
            }

            if ("activity" in activeMetrics) {
                val recs = readAllRecords(client, ExerciseSessionRecord::class, tzPadStart, tzPadEnd, fallbackFloorInstant)
                val intervals = recs.map { r ->
                    HealthAggregator.ExerciseInterval(
                        start = r.startTime,
                        end = r.endTime,
                        startZoneOffset = r.startZoneOffset,
                    )
                }
                val minsByDay = HealthAggregator.aggregateExerciseMinutes(
                    intervals = intervals,
                    fromDay = fromDay,
                    toDay = toDay,
                    fallbackZone = zone,
                )
                for ((day, mins) in minsByDay) {
                    val level = HealthAggregator.activityLevel(mins)
                    if (level != null) setField(day, "activity", level)
                }
            }
        }

        if ("sleep" in activeMetrics) {
            val sleepStart = startInstant.minus(Duration.ofHours(18))
            val sleepEnd = endInstant.plus(Duration.ofHours(18))
            if (sleepStart.isBefore(sleepEnd)) {
                val recs = readAllRecords(client, SleepSessionRecord::class, sleepStart, sleepEnd, fallbackFloorInstant)
                val inputs = recs.map { rec ->
                    HealthAggregator.SleepSessionInput(
                        start = rec.startTime,
                        end = rec.endTime,
                        endZoneOffset = rec.endZoneOffset,
                        stages = rec.stages.map { st ->
                            HealthAggregator.SleepStageInput(
                                start = st.startTime,
                                end = st.endTime,
                                stage = st.stage,
                            )
                        },
                    )
                }
                val agg = HealthAggregator.aggregateSleep(
                    sessions = inputs,
                    fromDay = fromDay,
                    toDay = toDay,
                    now = now,
                    fallbackZone = zone,
                )
                for ((day, item) in agg) {
                    setField(day, "sleepHours", item.hours)
                    if (item.open) setField(day, "sleepOpen", true)
                }
            }
        }

        val daysArray = JSArray()
        for (day in byDay.keys.sorted()) {
            daysArray.put(byDay[day])
        }
        return JSObject().apply { put("days", daysArray) }
    }

    private suspend fun <T> runWithHistoryClamp(
        start: LocalDateTime,
        end: LocalDateTime,
        fallbackFloor: LocalDateTime?,
        block: suspend (LocalDateTime, LocalDateTime) -> List<T>,
    ): List<T> {
        return try {
            block(start, end)
        } catch (e: SecurityException) {
            if (isRateLimit(e)) throw BridgeFailure("rate-limited")
            if (fallbackFloor == null) throw BridgeFailure("denied")
            if (fallbackFloor.isAfter(start) && fallbackFloor.isBefore(end)) {
                try {
                    block(fallbackFloor, end)
                } catch (retryErr: Exception) {
                    if (isRateLimit(retryErr)) throw BridgeFailure("rate-limited")
                    emptyList()
                }
            } else {
                emptyList()
            }
        } catch (e: Exception) {
            throw BridgeFailure(mapErrorCode(e))
        }
    }

    private suspend fun <T : Record> readAllRecords(
        client: HealthConnectClient,
        recordType: KClass<T>,
        start: Instant,
        end: Instant,
        fallbackFloor: Instant?,
    ): List<T> {
        suspend fun fetch(s: Instant, e: Instant): List<T> {
            val out = mutableListOf<T>()
            var pageToken: String? = null
            do {
                val resp = client.readRecords(
                    ReadRecordsRequest(
                        recordType = recordType,
                        timeRangeFilter = TimeRangeFilter.between(s, e),
                        pageSize = 1000,
                        pageToken = pageToken,
                    )
                )
                out.addAll(resp.records)
                pageToken = resp.pageToken
            } while (pageToken != null)
            return out
        }

        return try {
            fetch(start, end)
        } catch (e: SecurityException) {
            if (isRateLimit(e)) throw BridgeFailure("rate-limited")
            if (fallbackFloor == null) throw BridgeFailure("denied")
            if (fallbackFloor.isAfter(start) && fallbackFloor.isBefore(end)) {
                try {
                    fetch(fallbackFloor, end)
                } catch (retryErr: Exception) {
                    if (isRateLimit(retryErr)) throw BridgeFailure("rate-limited")
                    emptyList()
                }
            } else {
                emptyList()
            }
        } catch (e: Exception) {
            throw BridgeFailure(mapErrorCode(e))
        }
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private object Api34Helper {
        fun isPlatformRateLimit(t: Throwable): Boolean =
            t is android.health.connect.HealthConnectException &&
                t.errorCode == android.health.connect.HealthConnectException.ERROR_RATE_LIMIT_EXCEEDED
    }

    private fun isRateLimit(e: Throwable): Boolean {
        var cur: Throwable? = e
        var depth = 0
        while (cur != null && depth < 6) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && Api34Helper.isPlatformRateLimit(cur)) {
                return true
            }
            val msg = cur.message?.lowercase() ?: ""
            if (msg.contains("rate limit") || msg.contains("quota") || msg.contains("too many")) {
                return true
            }
            cur = cur.cause
            depth += 1
        }
        return false
    }

    private fun mapErrorCode(e: Throwable): String {
        if (isRateLimit(e)) return "rate-limited"
        if (e is SecurityException) return "denied"
        if (e is RemoteException) {
            val msg = e.message?.lowercase() ?: ""
            if (msg.contains("rate") || msg.contains("quota")) return "rate-limited"
        }
        return "io"
    }
}
