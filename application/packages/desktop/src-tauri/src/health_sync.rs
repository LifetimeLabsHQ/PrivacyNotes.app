//! Phone Health Sync commands: they exist on mobile only, enforce `main_only`
//! beneath `capabilities/app-commands.json`, check date ranges (max 62 days)
//! and metric allowlists, and sanitize numeric fields from the plugin. Without
//! `PN_ENABLE_HEALTH_SYNC=1` (iOS also `--features health-sync`) they fail
//! closed (`disabled`) and never touch HealthKit or Health Connect.

#![cfg_attr(
    not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync"),
        test
    )),
    allow(dead_code)
)]

use serde::{Deserialize, Serialize};

const MAX_RANGE_DAYS: i64 = 62;

const ALLOWED_METRICS: [&str; 14] = [
    "steps",
    "sleep",
    "heartRate",
    "hrv",
    "bloodPressure",
    "bloodOxygen",
    "respiratoryRate",
    "bloodGlucose",
    "weight",
    "bodyFat",
    "water",
    "caffeine",
    "mindfulness",
    "activity",
];

const ALLOWED_ACTIVITY: [&str; 4] = ["light", "moderate", "active", "intense"];

#[cfg_attr(not(mobile), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthStatus {
    pub available: bool,
    pub platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted_metrics: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unsupported_metrics: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub history_granted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub history_supported: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BloodPressureSample {
    pub systolic: f64,
    pub diastolic: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthDaySample {
    pub day: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sleep_hours: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sleep_open: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heart_rate: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hrv: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blood_pressure: Option<BloodPressureSample>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blood_oxygen: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub respiratory_rate: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blood_glucose: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_fat: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caffeine: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mindfulness: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity: Option<String>,
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

/// Convert a validated proleptic Gregorian calendar date to civil days since
/// 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = i64::from(year) - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = i64::from(month);
    let d = i64::from(day);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parse and strictly validate a `YYYY-MM-DD` real calendar date (zero byte slicing).
pub fn parse_iso_day(s: &str) -> Option<i64> {
    if s.len() != 10 {
        return None;
    }
    let mut parts = s.split('-');
    let ys = parts.next()?;
    let ms = parts.next()?;
    let ds = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    if ys.len() != 4 || ms.len() != 2 || ds.len() != 2 {
        return None;
    }
    if !ys.bytes().all(|b| b.is_ascii_digit())
        || !ms.bytes().all(|b| b.is_ascii_digit())
        || !ds.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let year: i32 = ys.parse().ok()?;
    let month: u32 = ms.parse().ok()?;
    let day: u32 = ds.parse().ok()?;
    if !(1970..=2100).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    let max_day = days_in_month(year, month);
    if day < 1 || day > max_day {
        return None;
    }
    Some(days_from_civil(year, month, day))
}

/// Validate `[from_day, to_day]` inclusive (real dates, `from <= to`, span `<= 62` days).
pub fn validate_date_range(from_day: &str, to_day: &str) -> Result<(i64, i64), String> {
    let from = parse_iso_day(from_day).ok_or_else(|| "bad-args".to_owned())?;
    let to = parse_iso_day(to_day).ok_or_else(|| "bad-args".to_owned())?;
    if from > to || (to - from + 1) > MAX_RANGE_DAYS {
        return Err("bad-args".to_owned());
    }
    Ok((from, to))
}

/// Deduplicate and validate metric identifiers against the fixed allowlist.
pub fn validate_metrics(metrics: &[String]) -> Result<Vec<String>, String> {
    if metrics.is_empty() || metrics.len() > ALLOWED_METRICS.len() * 2 {
        return Err("bad-args".to_owned());
    }
    let mut out = Vec::with_capacity(metrics.len());
    for m in metrics {
        if !ALLOWED_METRICS.contains(&m.as_str()) {
            return Err("bad-args".to_owned());
        }
        if !out.contains(m) {
            out.push(m.clone());
        }
    }
    Ok(out)
}

fn round_dp(v: f64, places: i32) -> f64 {
    let factor = 10_f64.powi(places);
    (v * factor).round() / factor
}

/// Sanitize a single day sample against `HEALTH_BOUNDS` and `[from_epoch, to_epoch]`.
pub fn sanitize_day_sample(
    raw: HealthDaySample,
    from_epoch: i64,
    to_epoch: i64,
) -> Option<HealthDaySample> {
    let day_epoch = parse_iso_day(&raw.day)?;
    if day_epoch < from_epoch || day_epoch > to_epoch {
        return None;
    }

    let steps = raw
        .steps
        .filter(|v| v.is_finite())
        .map(f64::round)
        .filter(|&v| (1.0..=250_000.0).contains(&v));

    let sleep_hours = raw
        .sleep_hours
        .filter(|v| v.is_finite() && (0.1..=24.0).contains(v))
        .map(|v| {
            let mins = (v * 60.0).round();
            round_dp(mins / 60.0, 4)
        });

    let sleep_open = if sleep_hours.is_some() && raw.sleep_open == Some(true) {
        Some(true)
    } else {
        None
    };

    let heart_rate = raw
        .heart_rate
        .filter(|v| v.is_finite())
        .map(f64::round)
        .filter(|&v| (30.0..=220.0).contains(&v));

    let hrv = raw
        .hrv
        .filter(|v| v.is_finite())
        .map(f64::round)
        .filter(|&v| (1.0..=300.0).contains(&v));

    let blood_pressure = raw.blood_pressure.and_then(|bp| {
        if !bp.systolic.is_finite() || !bp.diastolic.is_finite() {
            return None;
        }
        let sys = bp.systolic.round();
        let dia = bp.diastolic.round();
        if (60.0..=260.0).contains(&sys) && (30.0..=160.0).contains(&dia) {
            Some(BloodPressureSample {
                systolic: sys,
                diastolic: dia,
            })
        } else {
            None
        }
    });

    let blood_oxygen = raw
        .blood_oxygen
        .filter(|v| v.is_finite())
        .map(f64::round)
        .filter(|&v| (50.0..=100.0).contains(&v));

    let respiratory_rate = raw
        .respiratory_rate
        .filter(|v| v.is_finite())
        .map(|v| round_dp(v, 1))
        .filter(|&v| (4.0..=60.0).contains(&v));

    let blood_glucose = raw
        .blood_glucose
        .filter(|v| v.is_finite())
        .map(|v| round_dp(v, 2))
        .filter(|&v| (20.0..=600.0).contains(&v));

    let weight = raw
        .weight
        .filter(|v| v.is_finite())
        .map(|v| round_dp(v, 3))
        .filter(|&v| (20.0..=300.0).contains(&v));

    let body_fat = raw
        .body_fat
        .filter(|v| v.is_finite())
        .map(|v| round_dp(v, 1))
        .filter(|&v| (2.0..=75.0).contains(&v));

    let water = raw
        .water
        .filter(|v| v.is_finite() && *v >= 0.04)
        .map(|v| round_dp(v.min(20.0), 2))
        .filter(|&v| (0.04..=20.0).contains(&v));

    let caffeine = raw
        .caffeine
        .filter(|v| v.is_finite() && *v >= 0.05)
        .map(|v| round_dp(v.min(10.0), 2))
        .filter(|&v| (0.05..=10.0).contains(&v));

    let mindfulness = raw
        .mindfulness
        .filter(|v| v.is_finite())
        .map(f64::round)
        .filter(|&v| (1.0..=1440.0).contains(&v));

    let activity = raw
        .activity
        .filter(|a| ALLOWED_ACTIVITY.contains(&a.as_str()));

    if steps.is_none()
        && sleep_hours.is_none()
        && heart_rate.is_none()
        && hrv.is_none()
        && blood_pressure.is_none()
        && blood_oxygen.is_none()
        && respiratory_rate.is_none()
        && blood_glucose.is_none()
        && weight.is_none()
        && body_fat.is_none()
        && water.is_none()
        && caffeine.is_none()
        && mindfulness.is_none()
        && activity.is_none()
    {
        return None;
    }

    Some(HealthDaySample {
        day: raw.day,
        steps,
        sleep_hours,
        sleep_open,
        heart_rate,
        hrv,
        blood_pressure,
        blood_oxygen,
        respiratory_rate,
        blood_glucose,
        weight,
        body_fat,
        water,
        caffeine,
        mindfulness,
        activity,
    })
}

#[cfg(all(
    mobile,
    not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))
))]
fn disabled_status() -> HealthStatus {
    let platform = if cfg!(target_os = "ios") {
        "ios"
    } else {
        "android"
    };
    HealthStatus {
        available: false,
        platform: platform.to_owned(),
        reason: Some("disabled".to_owned()),
        granted_metrics: None,
        unsupported_metrics: None,
        history_granted: None,
        history_supported: None,
    }
}

#[cfg(any(
    all(target_os = "android", health_sync_enabled),
    all(target_os = "ios", feature = "health-sync")
))]
mod native {
    use super::{BloodPressureSample, HealthDaySample, HealthStatus};
    use tauri_plugin_health_sync::HealthSyncExt;

    fn map_status(s: tauri_plugin_health_sync::HealthStatus) -> HealthStatus {
        HealthStatus {
            available: s.available,
            platform: s.platform,
            reason: s.reason,
            granted_metrics: s.granted_metrics,
            unsupported_metrics: s.unsupported_metrics,
            history_granted: s.history_granted,
            history_supported: s.history_supported,
        }
    }

    fn map_day(d: tauri_plugin_health_sync::HealthDaySample) -> HealthDaySample {
        HealthDaySample {
            day: d.day,
            steps: d.steps,
            sleep_hours: d.sleep_hours,
            sleep_open: d.sleep_open,
            heart_rate: d.heart_rate,
            hrv: d.hrv,
            blood_pressure: d.blood_pressure.map(|bp| BloodPressureSample {
                systolic: bp.systolic,
                diastolic: bp.diastolic,
            }),
            blood_oxygen: d.blood_oxygen,
            respiratory_rate: d.respiratory_rate,
            blood_glucose: d.blood_glucose,
            weight: d.weight,
            body_fat: d.body_fat,
            water: d.water,
            caffeine: d.caffeine,
            mindfulness: d.mindfulness,
            activity: d.activity,
        }
    }

    pub fn status(app: &tauri::AppHandle) -> Result<HealthStatus, String> {
        app.health_sync().status().map(map_status)
    }

    pub fn request_permissions(
        app: &tauri::AppHandle,
        window: &tauri::WebviewWindow,
        metrics: &[String],
        include_history: bool,
    ) -> Result<HealthStatus, String> {
        app.health_sync()
            .request_permissions(window.as_ref(), metrics, include_history)
            .map(map_status)
    }

    pub fn read_days(
        app: &tauri::AppHandle,
        from_day: &str,
        to_day: &str,
        metrics: &[String],
    ) -> Result<Vec<HealthDaySample>, String> {
        app.health_sync()
            .read_days(from_day, to_day, metrics)
            .map(|days| days.into_iter().map(map_day).collect())
    }

    pub fn open_settings(app: &tauri::AppHandle) -> Result<(), String> {
        app.health_sync().open_settings()
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn health_sync_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<HealthStatus, String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))]
    {
        crate::backup_dest::blocking(move || native::status(&app)).await
    }
    #[cfg(not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    )))]
    {
        let _ = app;
        Ok(disabled_status())
    }
}

#[cfg(any(test, all(target_os = "android", health_sync_enabled), all(target_os = "ios", feature = "health-sync")))]
pub(crate) async fn launch_permissions(
    metrics: Vec<String>,
    include_history: bool,
    launch: impl FnOnce(&[String], bool) -> Result<HealthStatus, String> + Send + 'static,
) -> Result<HealthStatus, String> {
    crate::backup_dest::blocking(move || {
        crate::gate::activity_dialog(|| launch(&metrics, include_history))
    }).await
}

#[cfg(mobile)]
#[tauri::command]
pub async fn health_sync_request_permissions(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    metrics: Vec<String>,
    include_history: bool,
) -> Result<HealthStatus, String> {
    crate::backup_dest::main_only(&window)?;
    let clean_metrics = validate_metrics(&metrics)?;
    #[cfg(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))]
    {
        launch_permissions(clean_metrics, include_history, move |metrics, history| {
            native::request_permissions(&app, &window, metrics, history)
        }).await
    }
    #[cfg(not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    )))]
    {
        let _ = (app, clean_metrics, include_history);
        Err("disabled".to_owned())
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn health_sync_read_days(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    from_day: String,
    to_day: String,
    metrics: Vec<String>,
) -> Result<Vec<HealthDaySample>, String> {
    crate::backup_dest::main_only(&window)?;
    let (from_epoch, to_epoch) = validate_date_range(&from_day, &to_day)?;
    let clean_metrics = validate_metrics(&metrics)?;
    #[cfg(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))]
    {
        crate::backup_dest::blocking(move || {
            let raw = native::read_days(&app, &from_day, &to_day, &clean_metrics)?;
            Ok(raw
                .into_iter()
                .filter_map(|item| sanitize_day_sample(item, from_epoch, to_epoch))
                .collect())
        })
        .await
    }
    #[cfg(not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    )))]
    {
        let _ = (app, from_epoch, to_epoch, clean_metrics);
        Err("disabled".to_owned())
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn health_sync_open_settings(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    crate::backup_dest::main_only(&window)?;
    #[cfg(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    ))]
    {
        crate::backup_dest::blocking(move || {
            let _opener = crate::gate::opener();
            native::open_settings(&app)
        }).await
    }
    #[cfg(not(any(
        all(target_os = "android", health_sync_enabled),
        all(target_os = "ios", feature = "health-sync")
    )))]
    {
        let _ = app;
        Err("disabled".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_calendar_dates_and_rejects_impossible_ones() {
        assert!(parse_iso_day("2024-02-29").is_some()); // leap year
        assert!(parse_iso_day("2026-02-29").is_none()); // non-leap year
        assert!(parse_iso_day("2026-04-31").is_none());
        assert!(parse_iso_day("2026-13-01").is_none());
        assert!(parse_iso_day("2026-00-10").is_none());
        assert!(parse_iso_day("2026-6-1").is_none());
        assert!(parse_iso_day("not-a-date").is_none());
        assert!(parse_iso_day("2026-06-01T00:00").is_none());
    }

    #[test]
    fn validates_range_ordering_and_62_day_cap() {
        assert!(validate_date_range("2026-06-01", "2026-06-01").is_ok());
        assert!(validate_date_range("2026-06-01", "2026-08-01").is_ok()); // 62 days inclusive
        assert!(validate_date_range("2026-06-01", "2026-08-02").is_err()); // 63 days inclusive
        assert!(validate_date_range("2026-06-02", "2026-06-01").is_err()); // inverted
    }

    #[test]
    fn validates_and_deduplicates_metric_allowlist() {
        let ok = validate_metrics(&[
            "steps".to_owned(),
            "sleep".to_owned(),
            "steps".to_owned(),
        ])
        .unwrap();
        assert_eq!(ok, vec!["steps".to_owned(), "sleep".to_owned()]);
        assert!(validate_metrics(&[]).is_err());
        assert!(validate_metrics(&["mood".to_owned()]).is_err());
        assert!(validate_metrics(&["__proto__".to_owned()]).is_err());
    }

    #[test]
    fn sanitizes_bounds_drops_out_of_range_days_and_nan() {
        let (from, to) = validate_date_range("2026-06-01", "2026-06-02").unwrap();
        let raw = HealthDaySample {
            day: "2026-06-01".to_owned(),
            steps: Some(8432.6),
            sleep_hours: Some(7.501),
            sleep_open: Some(true),
            heart_rate: Some(f64::NAN),
            hrv: Some(54.6),
            blood_pressure: Some(BloodPressureSample {
                systolic: 118.4,
                diastolic: 76.2,
            }),
            blood_oxygen: Some(98.4),
            respiratory_rate: Some(15.26),
            blood_glucose: Some(97.346),
            weight: Some(72.46),
            body_fat: Some(18.64),
            water: Some(25.4), // above 20 -> clamped to 20
            caffeine: Some(99.0), // above 10 -> clamped to 10
            mindfulness: Some(15.4),
            activity: Some("intense".to_owned()),
        };
        let clean = sanitize_day_sample(raw, from, to).unwrap();
        assert_eq!(clean.steps, Some(8433.0));
        assert_eq!(clean.sleep_hours, Some(7.5));
        assert_eq!(clean.sleep_open, Some(true));
        assert_eq!(clean.heart_rate, None);
        assert_eq!(clean.hrv, Some(55.0));
        assert_eq!(
            clean.blood_pressure,
            Some(BloodPressureSample {
                systolic: 118.0,
                diastolic: 76.0
            })
        );
        assert_eq!(clean.blood_oxygen, Some(98.0));
        assert_eq!(clean.respiratory_rate, Some(15.3));
        assert_eq!(clean.blood_glucose, Some(97.35));
        assert_eq!(clean.weight, Some(72.46));
        assert_eq!(clean.body_fat, Some(18.6));
        assert_eq!(clean.water, Some(20.0));
        assert_eq!(clean.caffeine, Some(10.0));
        assert_eq!(clean.mindfulness, Some(15.0));
        assert_eq!(clean.activity.as_deref(), Some("intense"));

        // Sub-threshold water/caffeine values are dropped rather than rounded up.
        let tiny = HealthDaySample {
            day: "2026-06-02".to_owned(),
            steps: None,
            sleep_hours: None,
            sleep_open: None,
            heart_rate: None,
            hrv: Some(0.0),
            blood_pressure: None,
            blood_oxygen: Some(40.0),
            respiratory_rate: Some(2.0),
            blood_glucose: Some(10.0),
            weight: None,
            body_fat: Some(1.0),
            water: Some(0.02),
            caffeine: Some(0.01),
            mindfulness: Some(0.0),
            activity: None,
        };
        assert!(sanitize_day_sample(tiny, from, to).is_none());

        // Adjacent day outside [from, to] is dropped.
        let outside = HealthDaySample {
            day: "2026-06-03".to_owned(),
            steps: Some(1000.0),
            sleep_hours: None,
            sleep_open: None,
            heart_rate: None,
            hrv: None,
            blood_pressure: None,
            blood_oxygen: None,
            respiratory_rate: None,
            blood_glucose: None,
            weight: None,
            body_fat: None,
            water: None,
            caffeine: None,
            mindfulness: None,
            activity: None,
        };
        assert!(sanitize_day_sample(outside, from, to).is_none());
    }
}
