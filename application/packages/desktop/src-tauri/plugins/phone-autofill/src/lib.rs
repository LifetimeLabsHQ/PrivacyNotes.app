//! Native mobile bridge for Phone Autofill & Passkeys.
//!
//! Reached exclusively from `src/fill_copy.rs` on iOS and Android. Never
//! receives `localDataKey` or `fillAppSubkey`: those stay in JS.

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "app.privacynotes.phoneautofill";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_phone_autofill);

const CODES: [&str; 11] = [
    "unsupported",
    "unavailable",
    "cancelled",
    "gone",
    "bad-arg",
    "key-missing",
    "locked-out",
    "denied",
    "io",
    // Credential Exchange: a document over the 8 MiB IPC cap, and one the
    // system's own CXF decoder refused.
    "too-large",
    "bad-format",
];

pub struct PhoneAutofill<R: Runtime>(PluginHandle<R>);

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct QuickTypeIdentity {
    pub kind: String,
    pub item: String,
    pub host: String,
    pub username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rp_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_handle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credential_id: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FillStatus {
    pub enabled: bool,
    pub has_secret_wrap: bool,
    pub has_biometric_wrap: bool,
    pub wiped_by_lockout: bool,
    pub suspended_by_phrase_change: bool,
    pub item_count: u32,
    pub updated_at: u64,
    pub system_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chrome_third_party_mode: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_browser_package: Option<String>,
    pub quick_type_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub biometry_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_wrap_json: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDeriveResult {
    pub secret_b64: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peer_pub_b64: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusArgs<'a> {
    account: Option<&'a str>,
    include_chrome_status: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountArgs<'a> {
    account: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceDeriveArgs<'a> {
    account: &'a str,
    context: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    peer_pub_b64: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wrap_salt_b64: Option<&'a str>,
    create_if_missing: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SetupArgs {
    pub account: String,
    pub fill_key_b64: String,
    pub app_wrap_json: String,
    pub secret: String,
    pub secret_kind: String,
    pub inbox_public_b64: String,
    pub use_biometric: bool,
    pub quick_type_enabled: bool,
    pub is_pro: bool,
    pub copy_bin_b64: String,
    pub item_count: u32,
    pub updated_at: u64,
    #[serde(default)]
    pub identities: Vec<QuickTypeIdentity>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CopyWriteArgs {
    pub account: String,
    pub copy_bin_b64: String,
    pub item_count: u32,
    pub updated_at: u64,
    pub is_pro: bool,
    pub quick_type_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inbox_public_b64: Option<String>,
    #[serde(default)]
    pub clear_pending: bool,
    #[serde(default)]
    pub identities: Vec<QuickTypeIdentity>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppWrapWriteArgs {
    pub account: String,
    pub app_wrap_json: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inbox_public_b64: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SecretRewrapArgs {
    pub account: String,
    pub fill_key_b64: String,
    pub secret: String,
    pub secret_kind: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BioRebindArgs {
    pub account: String,
    pub fill_key_b64: String,
    pub enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClearArgs {
    keep_outbox: bool,
}

#[derive(Serialize)]
struct NoArgs {}

/// What this device can do with Credential Exchange (iOS 26+, or Android 8+
/// with a Play services build that carries the transfer).
#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CxpStatus {
    pub supported: bool,
    pub can_import: bool,
    pub can_export: bool,
    /// iOS 26.4+ and Android: a passkey's PRF secret travels too.
    pub supports_prf_extensions: bool,
}

/// An import another app handed over, waiting for the notes view.
#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CxpPending {
    pub has_pending: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

/// The CXF 1.0 document of a finished import, or `cancelled` when the person
/// closed Android's app picker (`cxf_json` is then empty).
#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CxpImported {
    #[serde(default)]
    pub cxf_json: String,
    #[serde(default)]
    pub cancelled: bool,
}

/// The end of a transfer to another app: `cancelled` when the sheet closed.
#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CxpExported {
    #[serde(default)]
    pub cancelled: bool,
}

#[cfg(target_os = "ios")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CxpTokenArgs<'a> {
    token: &'a str,
}

#[cfg(target_os = "ios")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CxpExportArgs<'a> {
    cxf_json: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenOsSettingsArgs<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    browser_package: Option<&'a str>,
}

#[derive(Deserialize)]
struct Flag {
    value: bool,
}

#[cfg(target_os = "android")]
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeOutboxSummary {
    pub id: String,
    pub kind: String,
    pub bytes: u64,
}

#[cfg(target_os = "android")]
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeOutboxEntry {
    pub id: String,
    pub kind: String,
    pub payload: String,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
struct OutboxListResponse {
    items: Vec<NativeOutboxSummary>,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OutboxIdArgs<'a> {
    id: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OutboxRemoveArgs<'a> {
    id: &'a str,
    clear_pending: bool,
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

impl<R: Runtime> PhoneAutofill<R> {
    pub fn status(&self, account: Option<&str>, include_chrome_status: bool) -> Result<FillStatus, String> {
        self.0
            .run_mobile_plugin(
                "status",
                StatusArgs {
                    account,
                    include_chrome_status,
                },
            )
            .map_err(code_of)
    }

    pub fn device_derive(
        &self,
        account: &str,
        context: &str,
        peer_pub_b64: Option<&str>,
        wrap_salt_b64: Option<&str>,
        create_if_missing: bool,
    ) -> Result<DeviceDeriveResult, String> {
        self.0
            .run_mobile_plugin(
                "deviceDerive",
                DeviceDeriveArgs {
                    account,
                    context,
                    peer_pub_b64,
                    wrap_salt_b64,
                    create_if_missing,
                },
            )
            .map_err(code_of)
    }

    pub fn setup(&self, args: SetupArgs) -> Result<FillStatus, String> {
        self.0.run_mobile_plugin("setup", args).map_err(code_of)
    }

    pub fn copy_write(&self, args: CopyWriteArgs) -> Result<(), String> {
        self.0.run_mobile_plugin("copyWrite", args).map_err(code_of)
    }

    pub fn app_wrap_write(&self, args: AppWrapWriteArgs) -> Result<(), String> {
        self.0
            .run_mobile_plugin("appWrapWrite", args)
            .map_err(code_of)
    }

    pub fn secret_rewrap(&self, args: SecretRewrapArgs) -> Result<(), String> {
        self.0
            .run_mobile_plugin("secretRewrap", args)
            .map_err(code_of)
    }

    pub fn bio_rebind(&self, args: BioRebindArgs) -> Result<bool, String> {
        self.0
            .run_mobile_plugin::<Flag>("bioRebind", args)
            .map(|f| f.value)
            .map_err(code_of)
    }

    pub fn secret_drop(&self, account: &str) -> Result<(), String> {
        self.0
            .run_mobile_plugin("secretDrop", AccountArgs { account })
            .map_err(code_of)
    }

    pub fn suspend(&self, account: &str) -> Result<(), String> {
        self.0
            .run_mobile_plugin("suspend", AccountArgs { account })
            .map_err(code_of)
    }

    pub fn clear(&self, keep_outbox: bool) -> Result<(), String> {
        self.0
            .run_mobile_plugin("clear", ClearArgs { keep_outbox })
            .map_err(code_of)
    }

    pub fn open_os_settings(&self, browser_package: Option<&str>) -> Result<(), String> {
        self.0
            .run_mobile_plugin("openOsSettings", OpenOsSettingsArgs { browser_package })
            .map_err(code_of)
    }

    // Credential Exchange: both directions on iOS 26+; on Android the import
    // (the export is another app's import, served by CredentialExportActivity).

    pub fn cxp_status(&self) -> Result<CxpStatus, String> {
        self.0.run_mobile_plugin("cxpStatus", NoArgs {}).map_err(code_of)
    }

    /// Android: the system's app picker, then the chosen app's document.
    #[cfg(target_os = "android")]
    pub async fn cxp_import(&self) -> Result<CxpImported, String> {
        self.0
            .run_mobile_plugin_async("cxpImport", NoArgs {})
            .await
            .map_err(code_of)
    }

    #[cfg(target_os = "ios")]
    pub fn cxp_pending_import(&self) -> Result<CxpPending, String> {
        self.0
            .run_mobile_plugin("cxpPendingImport", NoArgs {})
            .map_err(code_of)
    }

    #[cfg(target_os = "ios")]
    pub async fn cxp_consume_import(&self, token: &str) -> Result<CxpImported, String> {
        self.0
            .run_mobile_plugin_async("cxpConsumeImport", CxpTokenArgs { token })
            .await
            .map_err(code_of)
    }

    #[cfg(target_os = "ios")]
    pub fn cxp_clear_pending(&self) -> Result<(), String> {
        self.0
            .run_mobile_plugin("cxpClearPending", NoArgs {})
            .map_err(code_of)
    }

    /// Hangs the system's export sheet from `webview`'s window.
    #[cfg(target_os = "ios")]
    pub async fn cxp_export(&self, webview: &tauri::Webview<R>, cxf_json: &str) -> Result<CxpExported, String> {
        self.0
            .run_mobile_plugin_with_webview_async(webview, "cxpExport", CxpExportArgs { cxf_json })
            .await
            .map_err(code_of)
    }

    #[cfg(target_os = "android")]
    pub fn outbox_list(&self) -> Result<Vec<NativeOutboxSummary>, String> {
        self.0
            .run_mobile_plugin::<OutboxListResponse>("outboxList", NoArgs {})
            .map(|r| r.items)
            .map_err(code_of)
    }

    #[cfg(target_os = "android")]
    pub fn outbox_read(&self, id: &str) -> Result<NativeOutboxEntry, String> {
        self.0
            .run_mobile_plugin("outboxRead", OutboxIdArgs { id })
            .map_err(code_of)
    }

    #[cfg(target_os = "android")]
    pub fn outbox_remove(&self, id: &str, clear_pending: bool) -> Result<(), String> {
        self.0
            .run_mobile_plugin("outboxRemove", OutboxRemoveArgs { id, clear_pending })
            .map_err(code_of)
    }
}

pub trait PhoneAutofillExt<R: Runtime> {
    fn phone_autofill(&self) -> &PhoneAutofill<R>;
}

impl<R: Runtime, T: Manager<R>> PhoneAutofillExt<R> for T {
    fn phone_autofill(&self) -> &PhoneAutofill<R> {
        self.state::<PhoneAutofill<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("phone-autofill")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "PhoneAutofillPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_phone_autofill)?;
            app.manage(PhoneAutofill(handle));
            Ok(())
        })
        .build()
}
