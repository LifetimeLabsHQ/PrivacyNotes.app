import Foundation

/// Pure, HealthKit-independent sleep aggregation and activity bucketing.
///
/// Sleep spans are:
/// 1. Clamped to valid intervals (`end > start`) and sorted by `start`.
/// 2. Overlap-merged across overlapping wearables (Apple Watch + ring + phone),
///    retaining the timezone of the span with the latest `end`.
/// 3. Clustered into sleep episodes separated by awake gaps `> 3 hours`, so a
///    midnight bathroom trip never splits one night across two days.
/// 4. Assigned to the wake day (`YYYY-MM-DD`) in the episode's wake timezone
///    (sample `HKMetadataKeyTimeZone`, fallback to device timezone).
/// 5. Filtered strictly to `[fromDay, toDay]` so query boundary buffers (`+/-18h`)
///    never leak adjacent days.
/// 6. Flagged `open = true` when any episode on that day ended at/after 12:00
///    local time and `< 3 hours` before `now` (so morning wakes settle
///    immediately while afternoon/evening naps or pre-midnight sleeps remain
///    retractable if chained into a midnight-crossing night).
/// Spec: docs/internal/plans/health-sync.md (section 3.3, 4.2)
struct SleepSpan {
  let start: Date
  let end: Date
  let timeZone: TimeZone?
}

struct DaySleepAggregate {
  let hours: Double
  let open: Bool
}

struct WorkoutInterval {
  let start: Date
  let end: Date
}

enum HealthMetricsAggregator {
  static let episodeGapSeconds: TimeInterval = 3 * 3600
  static let openRecencySeconds: TimeInterval = 3 * 3600
  static let minSleepHours: Double = 0.1
  static let maxSleepHours: Double = 24.0

  /// Format a Date as a local `YYYY-MM-DD` string in the given timezone using
  /// an explicit Gregorian calendar so non-Gregorian device locales never skew keys.
  static func isoDay(for date: Date, in timeZone: TimeZone) -> String {
    var cal = Calendar(identifier: .gregorian)
    cal.locale = Locale(identifier: "en_US_POSIX")
    cal.timeZone = timeZone
    let comps = cal.dateComponents([.year, .month, .day], from: date)
    let y = comps.year ?? 1970
    let m = comps.month ?? 1
    let d = comps.day ?? 1
    return String(format: "%04d-%02d-%02d", y, m, d)
  }

  /// Parse a `YYYY-MM-DD` day string at local midnight in `timeZone`.
  static func startOfDay(_ isoDay: String, in timeZone: TimeZone) -> Date? {
    let parts = isoDay.split(separator: "-")
    guard parts.count == 3,
      let y = Int(parts[0]),
      let m = Int(parts[1]),
      let d = Int(parts[2])
    else { return nil }
    var cal = Calendar(identifier: .gregorian)
    cal.locale = Locale(identifier: "en_US_POSIX")
    cal.timeZone = timeZone
    var comps = DateComponents()
    comps.year = y
    comps.month = m
    comps.day = d
    comps.hour = 0
    comps.minute = 0
    comps.second = 0
    return cal.date(from: comps)
  }

  /// Add `days` calendar days to `date` in `timeZone` (DST-safe).
  static func addDays(_ days: Int, to date: Date, in timeZone: TimeZone) -> Date? {
    var cal = Calendar(identifier: .gregorian)
    cal.locale = Locale(identifier: "en_US_POSIX")
    cal.timeZone = timeZone
    return cal.date(byAdding: .day, value: days, to: date)
  }

  /// Aggregate asleep spans into per-wake-day totals within `[fromDay, toDay]`.
  static func aggregateSleep(
    spans: [SleepSpan],
    fromDay: String,
    toDay: String,
    now: Date,
    fallbackTimeZone: TimeZone = .current
  ) -> [String: DaySleepAggregate] {
    let valid = spans
      .filter { $0.end > $0.start }
      .sorted { a, b in
        if a.start != b.start { return a.start < b.start }
        return a.end < b.end
      }
    guard !valid.isEmpty else { return [:] }

    // Step 1: Merge overlapping or touching asleep spans.
    var merged: [SleepSpan] = []
    merged.reserveCapacity(valid.count)
    for span in valid {
      if let last = merged.last, span.start <= last.end {
        if span.end > last.end {
          merged[merged.count - 1] = SleepSpan(
            start: last.start,
            end: span.end,
            timeZone: span.timeZone ?? last.timeZone
          )
        } else if last.timeZone == nil, let tz = span.timeZone {
          merged[merged.count - 1] = SleepSpan(start: last.start, end: last.end, timeZone: tz)
        }
      } else {
        merged.append(span)
      }
    }

    // Step 2: Cluster consecutive merged spans into sleep episodes (gap <= 3h).
    struct Episode {
      var asleepSeconds: TimeInterval
      var end: Date
      var endTimeZone: TimeZone?
    }
    var episodes: [Episode] = []
    for span in merged {
      let dur = span.end.timeIntervalSince(span.start)
      if var last = episodes.last, span.start.timeIntervalSince(last.end) <= episodeGapSeconds {
        last.asleepSeconds += dur
        last.end = span.end
        if let tz = span.timeZone { last.endTimeZone = tz }
        episodes[episodes.count - 1] = last
      } else {
        episodes.append(Episode(asleepSeconds: dur, end: span.end, endTimeZone: span.timeZone))
      }
    }

    // Step 3: Bucket episodes by wake day in wake timezone and filter to [fromDay, toDay].
    var secondsByDay: [String: TimeInterval] = [:]
    var openByDay: [String: Bool] = [:]
    for ep in episodes {
      let tz = ep.endTimeZone ?? fallbackTimeZone
      let wakeDay = isoDay(for: ep.end, in: tz)
      guard wakeDay >= fromDay && wakeDay <= toDay else { continue }
      secondsByDay[wakeDay, default: 0] += ep.asleepSeconds
      // Mark afternoon/evening episodes (>= 12:00 local) open for 3h so naps
      // or pre-midnight sleep that later chain across midnight into D+1 stay
      // retractable, while normal morning wakes (< 12:00) settle immediately.
      var cal = Calendar(identifier: .gregorian)
      cal.locale = Locale(identifier: "en_US_POSIX")
      cal.timeZone = tz
      let wakeHour = cal.component(.hour, from: ep.end)
      let elapsed = now.timeIntervalSince(ep.end)
      if wakeHour >= 12 && elapsed >= 0 && elapsed < openRecencySeconds {
        openByDay[wakeDay] = true
      }
    }

    var out: [String: DaySleepAggregate] = [:]
    for (day, secs) in secondsByDay {
      let totalMinutes = (secs / 60.0).rounded()
      let hours = min(maxSleepHours, ((totalMinutes / 60.0) * 10000.0).rounded() / 10000.0)
      if hours >= minSleepHours {
        out[day] = DaySleepAggregate(hours: hours, open: openByDay[day] ?? false)
      }
    }
    return out
  }

  /// Union-merge overlapping workout intervals (e.g. Apple Watch + Strava) and
  /// sum active minutes per local start day within `[fromDay, toDay]`.
  static func aggregateWorkoutMinutes(
    intervals: [WorkoutInterval],
    fromDay: String,
    toDay: String,
    timeZone: TimeZone = .current
  ) -> [String: Double] {
    let valid = intervals
      .filter { $0.end > $0.start }
      .sorted { a, b in
        if a.start != b.start { return a.start < b.start }
        return a.end < b.end
      }
    guard !valid.isEmpty else { return [:] }

    var merged: [WorkoutInterval] = []
    merged.reserveCapacity(valid.count)
    for iv in valid {
      if let last = merged.last, iv.start <= last.end {
        if iv.end > last.end {
          merged[merged.count - 1] = WorkoutInterval(start: last.start, end: iv.end)
        }
      } else {
        merged.append(iv)
      }
    }

    var out: [String: Double] = [:]
    for iv in merged {
      let mins = iv.end.timeIntervalSince(iv.start) / 60.0
      guard mins.isFinite, mins > 0 else { continue }
      let day = isoDay(for: iv.start, in: timeZone)
      guard day >= fromDay && day <= toDay else { continue }
      out[day, default: 0] += mins
    }
    return out
  }

  /// Map active exercise minutes to PrivacyNotes' four ActivityLevel buckets.
  static func activityLevel(minutes: Double) -> String? {
    if !minutes.isFinite || minutes < 5.0 { return nil }
    if minutes < 20.0 { return "light" }
    if minutes < 45.0 { return "moderate" }
    if minutes < 80.0 { return "active" }
    return "intense"
  }
}
