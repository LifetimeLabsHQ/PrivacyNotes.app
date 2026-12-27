//! Phone Health Sync mobile plugin crate (iOS HealthKit + Android Health Connect).
//!
//! Declares zero webview commands (`build.rs` passes `&[]`): only `src/health_sync.rs`
//! calls these methods from Rust after checking `main_only(&window)` and validating
//! arguments and outputs. Rejections are mapped onto a fixed set of error codes.

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "app.privacynotes.healthsync";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_health_sync);

/// Fixed rejection codes permitted across the native boundary; anything else maps to `io`.
const CODES: [&str; 9] = [
    "disabled",
    "unsupported",
    "unavailable",
    "update-required",
    "denied",
    "locked",
    "rate-limited",
    "bad-args",
    "io",
];

/// Handle to the mobile health sync plugin.
pub struct HealthSync<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
struct NoArgs {}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RequestPermissionsArgs<'a> {
    metrics: &'a [String],
    include_history: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadDaysArgs<'a> {
    from_day: &'a str,
    to_day: &'a str,
    metrics: &'a [String],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BloodPressureSample {
    pub systolic: f64,
    pub diastolic: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Deserialize)]
struct Empty {}

#[derive(Deserialize)]
struct ReadDaysResponse {
    #[serde(default)]
    days: Vec<HealthDaySample>,
}

fn code_of(err: tauri::plugin::mobile::PluginInvokeError) -> String {
    match err {
        tauri::plugin::mobile::PluginInvokeError::InvokeRejected(response) => response
            .code
            .filter(|code| CODES.contains(&code.as_str()))
            .unwrap_or_else(|| "io".to_owned()),
        _ => "io".to_owned(),
    }
}

impl<R: Runtime> HealthSync<R> {
    pub fn status(&self) -> Result<HealthStatus, String> {
        self.0
            .run_mobile_plugin::<HealthStatus>("status", NoArgs {})
            .map_err(code_of)
    }

    pub fn request_permissions(
        &self,
        _webview: &tauri::Webview<R>,
        metrics: &[String],
        include_history: bool,
    ) -> Result<HealthStatus, String> {
        let args = RequestPermissionsArgs { metrics, include_history };
        #[cfg(target_os = "android")]
        let result = self.0.run_mobile_plugin_with_webview(_webview, "requestHealthPermissions", args);
        #[cfg(not(target_os = "android"))]
        let result = self.0.run_mobile_plugin("requestHealthPermissions", args);
        result.map_err(code_of)
    }

    pub fn read_days(
        &self,
        from_day: &str,
        to_day: &str,
        metrics: &[String],
    ) -> Result<Vec<HealthDaySample>, String> {
        let resp = self
            .0
            .run_mobile_plugin::<ReadDaysResponse>(
                "readDays",
                ReadDaysArgs {
                    from_day,
                    to_day,
                    metrics,
                },
            )
            .map_err(code_of)?;
        Ok(resp.days)
    }

    pub fn open_settings(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin::<Empty>("openSettings", NoArgs {})
            .map(|_| ())
            .map_err(code_of)
    }
}

/// Access from the Tauri app handle.
pub trait HealthSyncExt<R: Runtime> {
    fn health_sync(&self) -> &HealthSync<R>;
}

impl<R: Runtime, T: Manager<R>> HealthSyncExt<R> for T {
    fn health_sync(&self) -> &HealthSync<R> {
        self.state::<HealthSync<R>>().inner()
    }
}

/// Registers the Kotlin or Swift Health Sync plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("health-sync")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "HealthSyncPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_health_sync)?;
            app.manage(HealthSync(handle));
            Ok(())
        })
        .build()
}
