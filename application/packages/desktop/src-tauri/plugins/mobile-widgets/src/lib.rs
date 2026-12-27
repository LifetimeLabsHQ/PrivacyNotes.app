//! Mobile Widgets native plugin crate (iOS WidgetKit + Android AppWidgets).
//!
//! Declares zero webview commands (`build.rs` passes `&[]`): only
//! `src/mobile_widgets.rs` calls these methods from Rust after checking
//! `main_only(&window)` and validating inputs.

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "app.privacynotes.mobilewidgets";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_mobile_widgets);

/// Handle to the mobile widgets plugin.
pub struct MobileWidgets<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
struct NoArgs {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetShortcutItem {
    pub kind: String,
    pub title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetShortcutsArgs<'a> {
    shortcuts: &'a [WidgetShortcutItem],
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLaunchAction {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_id: Option<String>,
}

#[derive(Deserialize)]
struct TakeActionResponse {
    action: Option<WidgetLaunchAction>,
}

#[derive(Deserialize)]
struct Empty {}

impl<R: Runtime> MobileWidgets<R> {
    pub fn reload_widgets(&self) -> Result<(), String> {
        let _: Empty = self
            .0
            .run_mobile_plugin("reloadWidgets", NoArgs {})
            .map_err(|_| "reload_failed".to_owned())?;
        Ok(())
    }

    pub fn take_action(&self) -> Result<Option<WidgetLaunchAction>, String> {
        let resp: TakeActionResponse = self
            .0
            .run_mobile_plugin("takeAction", NoArgs {})
            .map_err(|_| "take_failed".to_owned())?;
        Ok(resp.action)
    }

    pub fn set_shortcuts(&self, shortcuts: &[WidgetShortcutItem]) -> Result<(), String> {
        let _: Empty = self
            .0
            .run_mobile_plugin("setShortcuts", SetShortcutsArgs { shortcuts })
            .map_err(|_| "shortcuts_failed".to_owned())?;
        Ok(())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mobile-widgets")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "MobileWidgetsPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_mobile_widgets)?;
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let _ = (app, api);
            #[cfg(any(target_os = "android", target_os = "ios"))]
            app.manage(MobileWidgets(handle));
            Ok(())
        })
        .build()
}
