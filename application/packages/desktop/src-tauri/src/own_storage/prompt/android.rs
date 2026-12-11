//! Android: a sheet of the app's own from the bottom of the activity, in the
//! biometric-key plugin, which no capability grants to the web view: the same
//! parts as on the desktop, light or dark as the app is (the page's bars
//! bridge tells the plugin). The Yes or No is the same sheet with no field.

use super::{Ask, Kind, Reply};
use tauri_plugin_biometric_key::{BiometricKeyExt, PromptWords};

/// The line under the field, on a phone.
const NOTE: &str = "Stays on this phone. PrivacyNotes never receives it.";

pub(super) fn ask(app: &tauri::AppHandle, _window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
    let words = PromptWords {
        title: ask.heading,
        lead: &ask.lead,
        warning: ask.warning.unwrap_or(""),
        labels: ask.rows.iter().map(|(label, _)| *label).collect(),
        values: ask.rows.iter().map(|(_, value)| value.as_str()).collect(),
        field: ask.field,
        note: ask.note.unwrap_or(NOTE),
        action: ask.action,
    };
    // Another activity is in front of the app (a picker, Settings): no prompt behind it.
    let code = |c: String| if c == "busy" { "busy" } else { "failed" };
    if ask.kind == Kind::Confirm {
        return app.biometric_key().confirm_prompt(&words).map(|yes| if yes { Reply::Yes } else { Reply::Cancel }).map_err(code);
    }
    match app.biometric_key().secret_prompt(&words) {
        Ok(Some(secret)) => Ok(Reply::Secret(secret)),
        Ok(None) => Ok(Reply::Cancel),
        Err(c) => Err(code(c)),
    }
}
