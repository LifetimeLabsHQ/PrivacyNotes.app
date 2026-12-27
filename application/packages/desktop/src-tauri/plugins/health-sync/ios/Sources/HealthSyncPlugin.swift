import Foundation
import HealthKit
import SwiftRs
import Tauri
import UIKit

struct RequestPermissionsArgs: Decodable {
  let metrics: [String]
  let includeHistory: Bool
}

struct ReadDaysArgs: Decodable {
  let fromDay: String
  let toDay: String
  let metrics: [String]
}

/// Fixed error code wrapper for internal HealthKit query failures.
private struct HealthFailure: Error {
  let code: String
}

/// Phone Health Sync plugin for iOS (Apple Health / HealthKit).
///
/// Reached from Rust (`src/health_sync.rs`) only; the web view holds no
/// capability grant for this plugin. Strictly read-only: never writes to
/// HealthKit and never logs sample values.
class HealthSyncPlugin: Plugin {
  private let store = HKHealthStore()

  @objc public func status(_ invoke: Invoke) {
    if !HKHealthStore.isHealthDataAvailable() {
      invoke.resolve([
        "available": false,
        "platform": "ios",
        "reason": "unsupported-device",
      ])
      return
    }
    // Apple intentionally hides read authorization status; omit grantedMetrics.
    invoke.resolve([
      "available": true,
      "platform": "ios",
      "historyGranted": true,
      "historySupported": true,
    ])
  }

  @objc public func requestHealthPermissions(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(RequestPermissionsArgs.self)
    guard HKHealthStore.isHealthDataAvailable() else {
      invoke.resolve([
        "available": false,
        "platform": "ios",
        "reason": "unsupported-device",
      ])
      return
    }
    let readTypes = Self.objectTypes(for: args.metrics)
    if readTypes.isEmpty {
      invoke.resolve([
        "available": true,
        "platform": "ios",
        "historyGranted": true,
        "historySupported": true,
      ])
      return
    }
    // Tauri dispatches plugin commands on a background `ipc` queue; HealthKit
    // presents `HealthPrivacyService` over the app's window, so authorization
    // MUST be triggered on the main thread.
    DispatchQueue.main.async {
      self.store.requestAuthorization(toShare: nil, read: readTypes) { success, error in
        DispatchQueue.main.async {
          if let error {
            invoke.reject("HealthKit authorization failed", code: Self.mapErrorCode(error))
            return
          }
          if !success {
            invoke.reject("HealthKit authorization denied", code: "denied")
            return
          }
          invoke.resolve([
            "available": true,
            "platform": "ios",
            "historyGranted": true,
            "historySupported": true,
          ])
        }
      }
    }
  }

  @objc public func readDays(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ReadDaysArgs.self)
    guard HKHealthStore.isHealthDataAvailable() else {
      invoke.reject("Health data unavailable", code: "unsupported")
      return
    }
    let tz = TimeZone.current
    guard let startDate = HealthMetricsAggregator.startOfDay(args.fromDay, in: tz),
      let toDayStart = HealthMetricsAggregator.startOfDay(args.toDay, in: tz),
      let endDate = HealthMetricsAggregator.addDays(1, to: toDayStart, in: tz),
      startDate < endDate
    else {
      invoke.reject("Invalid date range", code: "bad-args")
      return
    }
    let metricSet = Set(args.metrics)
    Task {
      do {
        let days = try await self.collectDays(
          fromDay: args.fromDay,
          toDay: args.toDay,
          startDate: startDate,
          endDate: endDate,
          metrics: metricSet,
          timeZone: tz
        )
        invoke.resolve(["days": days])
      } catch let failure as HealthFailure {
        invoke.reject("HealthKit read failed", code: failure.code)
      } catch {
        invoke.reject("HealthKit read failed", code: Self.mapErrorCode(error))
      }
    }
  }

  @objc public func openSettings(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let resolveDone = { invoke.resolve([:]) }
      if let healthUrl = URL(string: "x-apple-health://") {
        // Call open(_:options:completionHandler:) directly without canOpenURL
        // so LSApplicationQueriesSchemes is never needed.
        UIApplication.shared.open(healthUrl, options: [:]) { opened in
          if opened {
            resolveDone()
          } else if let settingsUrl = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(settingsUrl, options: [:]) { _ in resolveDone() }
          } else {
            resolveDone()
          }
        }
      } else if let settingsUrl = URL(string: UIApplication.openSettingsURLString) {
        UIApplication.shared.open(settingsUrl, options: [:]) { _ in resolveDone() }
      } else {
        resolveDone()
      }
    }
  }

  // MARK: - Metric mapping & queries

  /// Map PrivacyNotes metric IDs to HealthKit authorization read types.
  /// Blood pressure MUST authorize systolic + diastolic quantity types (never
  /// HKCorrelationType, which throws NSInvalidArgumentException in requestAuthorization).
  private static func objectTypes(for metrics: [String]) -> Set<HKObjectType> {
    var types = Set<HKObjectType>()
    for m in metrics {
      switch m {
      case "steps":
        types.insert(HKQuantityType(.stepCount))
      case "sleep":
        types.insert(HKCategoryType(.sleepAnalysis))
      case "heartRate":
        types.insert(HKQuantityType(.restingHeartRate))
      case "hrv":
        types.insert(HKQuantityType(.heartRateVariabilitySDNN))
      case "bloodPressure":
        types.insert(HKQuantityType(.bloodPressureSystolic))
        types.insert(HKQuantityType(.bloodPressureDiastolic))
      case "bloodOxygen":
        types.insert(HKQuantityType(.oxygenSaturation))
      case "respiratoryRate":
        types.insert(HKQuantityType(.respiratoryRate))
      case "bloodGlucose":
        types.insert(HKQuantityType(.bloodGlucose))
      case "weight":
        types.insert(HKQuantityType(.bodyMass))
      case "bodyFat":
        types.insert(HKQuantityType(.bodyFatPercentage))
      case "water":
        types.insert(HKQuantityType(.dietaryWater))
      case "caffeine":
        types.insert(HKQuantityType(.dietaryCaffeine))
      case "mindfulness":
        types.insert(HKCategoryType(.mindfulSession))
      case "activity":
        types.insert(HKQuantityType(.appleExerciseTime))
        types.insert(HKObjectType.workoutType())
      default:
        break
      }
    }
    return types
  }

  private func collectDays(
    fromDay: String,
    toDay: String,
    startDate: Date,
    endDate: Date,
    metrics: Set<String>,
    timeZone: TimeZone
  ) async throws -> [[String: Any]] {
    var byDay: [String: [String: Any]] = [:]

    func setField(_ day: String, _ key: String, _ value: Any) {
      guard day >= fromDay && day <= toDay else { return }
      var entry = byDay[day] ?? ["day": day]
      entry[key] = value
      byDay[day] = entry
    }

    var attempted = 0
    var deniedCount = 0

    func runMetric(_ block: () async throws -> Void) async throws {
      attempted += 1
      do {
        try await block()
      } catch let failure as HealthFailure where failure.code == "denied" {
        // Isolate a single undetermined/denied HealthKit type so other granted metrics still sync.
        deniedCount += 1
      }
    }

    if metrics.contains("steps") {
      try await runMetric {
        let vals = try await queryDailyStatistics(
          identifier: .stepCount,
          options: .cumulativeSum,
          unit: .count(),
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in vals {
          let rounded = raw.rounded()
          if rounded >= 1 && rounded <= 250_000 {
            setField(day, "steps", Int(rounded))
          }
        }
      }
    }

    if metrics.contains("heartRate") {
      try await runMetric {
        let bpmUnit = HKUnit.count().unitDivided(by: .minute())
        let vals = try await queryDailyStatistics(
          identifier: .restingHeartRate,
          options: .discreteAverage,
          unit: bpmUnit,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in vals {
          let rounded = raw.rounded()
          if rounded >= 30 && rounded <= 220 {
            setField(day, "heartRate", Int(rounded))
          }
        }
      }
    }

    if metrics.contains("hrv") {
      try await runMetric {
        let vals = try await queryDailyStatistics(
          identifier: .heartRateVariabilitySDNN,
          options: .discreteAverage,
          unit: .secondUnit(with: .milli),
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in vals {
          let rounded = raw.rounded()
          if rounded >= 1 && rounded <= 300 {
            setField(day, "hrv", Int(rounded))
          }
        }
      }
    }

    if metrics.contains("bloodOxygen") {
      try await runMetric {
        let vals = try await queryDailyStatistics(
          identifier: .oxygenSaturation,
          options: .discreteAverage,
          unit: .percent(),
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, frac) in vals {
          let rounded = (frac * 100.0).rounded()
          if rounded >= 50 && rounded <= 100 {
            setField(day, "bloodOxygen", Int(rounded))
          }
        }
      }
    }

    if metrics.contains("respiratoryRate") {
      try await runMetric {
        let bpmUnit = HKUnit.count().unitDivided(by: .minute())
        let vals = try await queryDailyStatistics(
          identifier: .respiratoryRate,
          options: .discreteAverage,
          unit: bpmUnit,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in vals {
          let rounded = (raw * 10.0).rounded() / 10.0
          if rounded >= 4.0 && rounded <= 60.0 {
            setField(day, "respiratoryRate", rounded)
          }
        }
      }
    }

    if metrics.contains("bloodGlucose") {
      try await runMetric {
        let mgdlUnit = HKUnit.gramUnit(with: .milli).unitDivided(by: .literUnit(with: .deci))
        let vals = try await queryDailyStatistics(
          identifier: .bloodGlucose,
          options: .discreteAverage,
          unit: mgdlUnit,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in vals {
          let rounded = (raw * 100.0).rounded() / 100.0
          if rounded >= 20.0 && rounded <= 600.0 {
            setField(day, "bloodGlucose", rounded)
          }
        }
      }
    }

    if metrics.contains("bodyFat") {
      try await runMetric {
        let vals = try await queryDailyLatestQuantity(
          identifier: .bodyFatPercentage,
          unit: .percent(),
          range: 2.0...75.0,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        ) { ($0 * 100.0 * 10.0).rounded() / 10.0 }
        for (day, pct) in vals {
          setField(day, "bodyFat", pct)
        }
      }
    }

    if metrics.contains("mindfulness") {
      try await runMetric {
        let mins = try await queryDailyIntervalMinutes(
          HKCategoryType(.mindfulSession), as: HKCategorySample.self,
          fromDay: fromDay,
          toDay: toDay,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, raw) in mins {
          let rounded = raw.rounded()
          if rounded >= 1 && rounded <= 1440 {
            setField(day, "mindfulness", Int(rounded))
          }
        }
      }
    }

    if metrics.contains("water") {
      try await runMetric {
        let vals = try await queryDailyStatistics(
          identifier: .dietaryWater,
          options: .cumulativeSum,
          unit: .literUnit(with: .milli),
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, ml) in vals {
          // 1 glass = 250 mL, clamped at 20 glasses.
          let glasses = min(20.0, ((ml / 250.0) * 100.0).rounded() / 100.0)
          if glasses >= 0.04 {
            setField(day, "water", glasses)
          }
        }
      }
    }

    if metrics.contains("caffeine") {
      try await runMetric {
        let vals = try await queryDailyStatistics(
          identifier: .dietaryCaffeine,
          options: .cumulativeSum,
          unit: .gramUnit(with: .milli),
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, mg) in vals {
          // 1 cup = 95 mg, clamped at 10 cups.
          let cups = min(10.0, ((mg / 95.0) * 100.0).rounded() / 100.0)
          if cups >= 0.05 {
            setField(day, "caffeine", cups)
          }
        }
      }
    }

    if metrics.contains("weight") {
      try await runMetric {
        let vals = try await queryDailyLatestQuantity(
          identifier: .bodyMass,
          unit: .gramUnit(with: .kilo),
          range: 20.0...300.0,
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        ) { ($0 * 1000.0).rounded() / 1000.0 }
        for (day, kg) in vals {
          setField(day, "weight", kg)
        }
      }
    }

    if metrics.contains("bloodPressure") {
      try await runMetric {
        let vals = try await queryDailyLatestBloodPressure(
          startDate: startDate,
          endDate: endDate,
          timeZone: timeZone
        )
        for (day, pair) in vals {
          setField(day, "bloodPressure", [
            "systolic": pair.systolic,
            "diastolic": pair.diastolic,
          ])
        }
      }
    }

    if metrics.contains("sleep") {
      try await runMetric {
        let spans = try await queryAsleepSpans(startDate: startDate, endDate: endDate)
        let agg = HealthMetricsAggregator.aggregateSleep(
          spans: spans,
          fromDay: fromDay,
          toDay: toDay,
          now: Date(),
          fallbackTimeZone: timeZone
        )
        for (day, entry) in agg {
          setField(day, "sleepHours", entry.hours)
          if entry.open {
            setField(day, "sleepOpen", true)
          }
        }
      }
    }

    if metrics.contains("activity") {
      try await runMetric {
        var exerciseMins: [String: Double] = [:]
        var exerciseDenied = false
        do {
          exerciseMins = try await queryDailyStatistics(
            identifier: .appleExerciseTime,
            options: .cumulativeSum,
            unit: .minute(),
            startDate: startDate,
            endDate: endDate,
            timeZone: timeZone
          )
        } catch let failure as HealthFailure where failure.code == "denied" {
          exerciseDenied = true
        }
        var workoutMins: [String: Double] = [:]
        var workoutDenied = false
        do {
          workoutMins = try await queryDailyIntervalMinutes(
            HKObjectType.workoutType(), as: HKWorkout.self,
            fromDay: fromDay,
            toDay: toDay,
            startDate: startDate,
            endDate: endDate,
            timeZone: timeZone
          )
        } catch let failure as HealthFailure where failure.code == "denied" {
          workoutDenied = true
        }
        if exerciseDenied && workoutDenied {
          throw HealthFailure(code: "denied")
        }
        let allDays = Set(exerciseMins.keys).union(workoutMins.keys)
        for day in allDays {
          // Prefer HealthKit's deduplicated .appleExerciseTime; fall back to
          // overlap-merged HKWorkout minutes only when .appleExerciseTime is absent.
          let mins = exerciseMins[day] ?? workoutMins[day] ?? 0
          if let level = HealthMetricsAggregator.activityLevel(minutes: mins) {
            setField(day, "activity", level)
          }
        }
      }
    }

    if attempted > 0 && deniedCount == attempted {
      throw HealthFailure(code: "denied")
    }

    return byDay.keys.sorted().compactMap { byDay[$0] }
  }

  private func queryDailyStatistics(
    identifier: HKQuantityTypeIdentifier,
    options: HKStatisticsOptions,
    unit: HKUnit,
    startDate: Date,
    endDate: Date,
    timeZone: TimeZone
  ) async throws -> [String: Double] {
    let qtyType = HKQuantityType(identifier)
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [])
    var interval = DateComponents()
    interval.day = 1

    return try await withCheckedThrowingContinuation { continuation in
      let query = HKStatisticsCollectionQuery(
        quantityType: qtyType,
        quantitySamplePredicate: predicate,
        options: options,
        anchorDate: startDate,
        intervalComponents: interval
      )
      query.initialResultsHandler = { _, results, error in
        if let error {
          if Self.isNoDataError(error) {
            continuation.resume(returning: [:])
          } else {
            continuation.resume(throwing: HealthFailure(code: Self.mapErrorCode(error)))
          }
          return
        }
        guard let results else {
          continuation.resume(returning: [:])
          return
        }
        var out: [String: Double] = [:]
        // Enumerate through endDate - 1s so the exclusive endDate midnight does not spawn an extra day.
        let enumEnd = endDate.addingTimeInterval(-1)
        results.enumerateStatistics(from: startDate, to: enumEnd) { stats, _ in
          let qty: HKQuantity? = options.contains(.cumulativeSum) ? stats.sumQuantity() : stats.averageQuantity()
          guard let val = qty?.doubleValue(for: unit), val.isFinite, val > 0 else { return }
          let day = HealthMetricsAggregator.isoDay(for: stats.startDate, in: timeZone)
          out[day] = val
        }
        continuation.resume(returning: out)
      }
      self.store.execute(query)
    }
  }

  private func querySamples<Sample: HKSample>(
    _ sampleType: HKSampleType,
    startDate: Date,
    endDate: Date,
    options: HKQueryOptions = .strictStartDate,
    sortKey: String
  ) async throws -> [Sample] {
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: options)
    let sort = NSSortDescriptor(key: sortKey, ascending: true)

    return try await withCheckedThrowingContinuation { continuation in
      let query = HKSampleQuery(
        sampleType: sampleType,
        predicate: predicate,
        limit: HKObjectQueryNoLimit,
        sortDescriptors: [sort]
      ) { _, samples, error in
        if let error {
          if Self.isNoDataError(error) {
            continuation.resume(returning: [])
          } else {
            continuation.resume(throwing: HealthFailure(code: Self.mapErrorCode(error)))
          }
          return
        }
        continuation.resume(returning: (samples as? [Sample]) ?? [])
      }
      self.store.execute(query)
    }
  }

  private func queryDailyLatestQuantity(
    identifier: HKQuantityTypeIdentifier,
    unit: HKUnit,
    range: ClosedRange<Double>,
    startDate: Date,
    endDate: Date,
    timeZone: TimeZone,
    round: (Double) -> Double
  ) async throws -> [String: Double] {
    let samples: [HKQuantitySample] = try await querySamples(
      HKQuantityType(identifier), startDate: startDate, endDate: endDate, sortKey: HKSampleSortIdentifierEndDate
    )
    var out: [String: Double] = [:]
    for s in samples {
      let value = s.quantity.doubleValue(for: unit)
      guard value.isFinite else { continue }
      let rounded = round(value)
      // A later outlier (e.g. luggage on a smart scale) must not replace an earlier valid reading.
      guard range.contains(rounded) else { continue }
      let day = HealthMetricsAggregator.isoDay(for: s.endDate, in: timeZone)
      out[day] = rounded
    }
    return out
  }

  private func queryDailyIntervalMinutes<Sample: HKSample>(
    _ sampleType: HKSampleType, as: Sample.Type,
    fromDay: String,
    toDay: String,
    startDate: Date,
    endDate: Date,
    timeZone: TimeZone
  ) async throws -> [String: Double] {
    let samples: [Sample] = try await querySamples(
      sampleType, startDate: startDate, endDate: endDate, sortKey: HKSampleSortIdentifierStartDate
    )
    var intervals: [WorkoutInterval] = []
    for s in samples {
      guard s.endDate > s.startDate else { continue }
      intervals.append(WorkoutInterval(start: s.startDate, end: s.endDate))
    }
    return HealthMetricsAggregator.aggregateWorkoutMinutes(
      intervals: intervals,
      fromDay: fromDay,
      toDay: toDay,
      timeZone: timeZone
    )
  }

  private func queryDailyLatestBloodPressure(
    startDate: Date,
    endDate: Date,
    timeZone: TimeZone
  ) async throws -> [String: (systolic: Int, diastolic: Int)] {
    let corrType = HKCorrelationType(.bloodPressure)
    let sysType = HKQuantityType(.bloodPressureSystolic)
    let diaType = HKQuantityType(.bloodPressureDiastolic)
    let samples: [HKCorrelation] = try await querySamples(
      corrType, startDate: startDate, endDate: endDate, sortKey: HKSampleSortIdentifierEndDate
    )
    var out: [String: (systolic: Int, diastolic: Int)] = [:]
    let mmHg = HKUnit.millimeterOfMercury()
    for corr in samples {
      guard let sysSample = corr.objects(for: sysType).first as? HKQuantitySample,
        let diaSample = corr.objects(for: diaType).first as? HKQuantitySample
      else { continue }
      let sys = sysSample.quantity.doubleValue(for: mmHg)
      let dia = diaSample.quantity.doubleValue(for: mmHg)
      guard let reading = HealthMetricsAggregator.bloodPressure(sys, dia) else { continue }
      let day = HealthMetricsAggregator.isoDay(for: corr.endDate, in: timeZone)
      out[day] = reading
    }
    return out
  }

  private func queryAsleepSpans(startDate: Date, endDate: Date) async throws -> [SleepSpan] {
    let sleepType = HKCategoryType(.sleepAnalysis)
    // Extend +/-18 hours around the requested window so overnight sleep sessions
    // crossing midnight on either edge stay intact before wake-day filtering.
    let bufferedStart = startDate.addingTimeInterval(-18 * 3600)
    let bufferedEnd = endDate.addingTimeInterval(18 * 3600)
    let samples: [HKCategorySample] = try await querySamples(
      sleepType, startDate: bufferedStart, endDate: bufferedEnd, options: [], sortKey: HKSampleSortIdentifierStartDate
    )
    var spans: [SleepSpan] = []
    for s in samples {
      guard let val = HKCategoryValueSleepAnalysis(rawValue: s.value),
        HKCategoryValueSleepAnalysis.allAsleepValues.contains(val)
      else { continue }
      let tzId = s.metadata?[HKMetadataKeyTimeZone] as? String
      let sampleTz = tzId.flatMap { TimeZone(identifier: $0) }
      spans.append(SleepSpan(start: s.startDate, end: s.endDate, timeZone: sampleTz))
    }
    return spans
  }

  private static func isNoDataError(_ error: Error) -> Bool {
    let nsErr = error as NSError
    return nsErr.domain == HKErrorDomain && HKError.Code(rawValue: nsErr.code) == .errorNoData
  }

  private static func mapErrorCode(_ error: Error) -> String {
    let nsErr = error as NSError
    if nsErr.domain == HKErrorDomain {
      switch HKError.Code(rawValue: nsErr.code) {
      case .errorDatabaseInaccessible:
        return "locked"
      case .errorAuthorizationDenied, .errorAuthorizationNotDetermined:
        return "denied"
      case .errorHealthDataUnavailable:
        return "unsupported"
      default:
        return "io"
      }
    }
    return "io"
  }
}

@_cdecl("init_plugin_health_sync")
func initPlugin() -> Plugin {
  return HealthSyncPlugin()
}
