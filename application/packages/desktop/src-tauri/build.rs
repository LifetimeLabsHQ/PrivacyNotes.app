mod ios_auth_env;

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    // The native biometric gate (src/biometric.rs) exists only where the OS
    // exposes one: LocalAuthentication on macOS + iOS, Windows Hello on Windows,
    // androidx.biometric on Android. One cfg keeps lib.rs from repeating that
    // target list at every use site, mirroring how tauri-build hands us
    // `desktop` / `mobile`. Linux is the only target left without a gate.
    println!("cargo:rustc-check-cfg=cfg(native_biometric)");
    if matches!(target_os.as_str(), "macos" | "ios" | "windows" | "android") {
        println!("cargo:rustc-cfg=native_biometric");
    }

    // biometric.rs looks up LAContext through the ObjC runtime, and nothing else
    // in the tree links LocalAuthentication.framework - without this the class is
    // simply absent and biometrics report as unavailable. Framework links are
    // per-target, so gate on the target OS rather than the host.
    if matches!(target_os.as_str(), "macos" | "ios") {
        println!("cargo:rustc-link-lib=framework=LocalAuthentication");
    }

    // file_assoc.rs calls LaunchServices (LSCopyDefaultRoleHandlerForContentType /
    // LSSetDefaultRoleHandlerForContentType) to read and set which app opens
    // Markdown. LaunchServices is a CoreServices subframework, and nothing else
    // in the tree links it. macOS only: iOS has no user-settable file
    // associations at all.
    if target_os == "macos" {
        println!("cargo:rustc-link-lib=framework=CoreServices");
        // plugins/apple-ml links Swift on macOS, and a plugin's build script
        // cannot add an rpath to the app: without it the app dies at launch
        // (`Library not loaded: @rpath/libswift_Concurrency.dylib`).
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }

    // Phone Health Sync (Android + iOS): enabled by default; set
    // PN_ENABLE_HEALTH_SYNC=0 (and --no-default-features on iOS) to build
    // without HealthKit / Health Connect.
    println!("cargo:rerun-if-env-changed=PN_ENABLE_HEALTH_SYNC");
    println!("cargo:rustc-check-cfg=cfg(health_sync_enabled)");
    let health_sync_enabled = std::env::var("PN_ENABLE_HEALTH_SYNC").as_deref() != Ok("0");
    if health_sync_enabled {
        println!("cargo:rustc-cfg=health_sync_enabled");
    }

    // The iOS sign-in sheet returns on an https address only if the app claims
    // that host as an associated web-credentials domain. The deep-link plugin
    // writes only `applinks:` entries and this script runs after it, so the
    // full array is written here on every iOS build. The host is
    // OAUTH_APP_LINK_REDIRECT.
    if target_os == "ios" {
        let mode = if tauri_build::is_dev() { "development" } else { "production" };
        let web = std::path::Path::new("../../web").canonicalize().expect("web package");
        println!("cargo:rerun-if-env-changed=VITE_SUPABASE_URL");
        for file in [".env".to_owned(), ".env.local".to_owned(), format!(".env.{mode}"), format!(".env.{mode}.local")] {
            println!("cargo:rerun-if-changed={}", web.join(file).display());
        }
        let base = ios_auth_env::resolve(&mut std::process::Command::new("node"), mode, &web);
        println!("cargo:rustc-env=PN_IOS_AUTH_BASE={base}");
        let ios_health_feature = cfg!(feature = "health-sync");
        if health_sync_enabled != ios_health_feature {
            panic!(
                "iOS build mismatch: PN_ENABLE_HEALTH_SYNC={} disagrees with Cargo feature `health-sync` (enabled={}). \
                 Set BOTH PN_ENABLE_HEALTH_SYNC=1 and `--features health-sync` together, or leave both off.",
                if health_sync_enabled { "1" } else { "0" },
                ios_health_feature
            );
        }
        claim_associated_domains(health_sync_enabled);
    }

    // The app's own commands get an access list like the plugin commands.
    // Without an app manifest Tauri checks the ACL only for plugin commands, so
    // the Ninja and About windows could call every command in lib.rs. Each
    // command needs an `allow-<command>` grant for its window.
    // A test holds this list to lib.rs and the grants.
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS));
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("{error:#}");
    }
}

const APP_COMMANDS: &[&str] = &[
    "can_self_update",
    "is_scoop_install",
    "updater_request",
    "updater_target_info",
    "prepare_update_restart",
    "take_deep_links",
    "biometric_available",
    "biometric_authenticate",
    "biometric_key_create",
    "biometric_key_open",
    "biometric_key_delete",
    "device_key_create",
    "device_key_open",
    "biometric_tpm_missing",
    "print_html",
    "take_pending_opens",
    "read_opened_file",
    "grant_file_picture",
    "same_markdown_file",
    "replace_markdown_file",
    "trash_markdown_file",
    "forget_folder_scope",
    "markdown_assoc_status",
    "markdown_assoc_claim",
    "markdown_assoc_open_os_settings",
    "text_assoc_status",
    "text_assoc_claim",
    "set_privacy_screen",
    "set_capture_block",
    "lock_keyboard_show",
    "lock_keyboard_hide",
    "apply_file_window",
    "set_main_fullscreen",
    "set_title_bar_colors",
    "pasteboard_pictures",
    "pasteboard_copy_secret",
    "pasteboard_begin_secret_session",
    "pasteboard_clear_pending_secret",
    "clip_fetch",
    "decode_avif",
    "cli_status",
    "install_cli",
    "bridge_start",
    "bridge_stop",
    "bridge_take",
    "bridge_reply",
    "set_tray_mode",
    "get_app_icon",
    "set_app_icon",
    "set_ninja_shortcut",
    "ninja_dismiss",
    "ninja_message",
    "autostart_enabled",
    "set_autostart",
    "finish_login_start",
    "share_inbox_list",
    "share_inbox_read",
    "share_inbox_approve",
    "share_inbox_remove",
    "share_inbox_clear",
    "share_limit_set",
    "share_catalog_set",
    "backup_dest_pick",
    "backup_dest_status",
    "backup_dest_begin",
    "backup_dest_chunk",
    "backup_dest_finish",
    "backup_dest_abort",
    "backup_dest_exists",
    "backup_dest_delete",
    "backup_dest_reveal",
    "backup_dest_clear",
    "backup_dest_metered",
    "plugin_files_list",
    "plugin_file_read",
    "plugin_file_write",
    "plugin_file_delete",
    "plugin_files_clear",
    "plugin_files_reveal",
    "fill_status",
    "fill_device_derive",
    "fill_setup",
    "fill_copy_write",
    "fill_app_wrap_write",
    "fill_secret_rewrap",
    "fill_bio_rebind",
    "fill_secret_drop",
    "fill_suspend",
    "fill_clear",
    "fill_outbox_list",
    "fill_outbox_read",
    "fill_outbox_remove",
    "fill_open_os_settings",
    "fill_cxp_status",
    "fill_cxp_pending_import",
    "fill_cxp_consume_import",
    "fill_cxp_clear_pending",
    "fill_cxp_export",
    "fill_cxp_import",
    "health_sync_status",
    "health_sync_request_permissions",
    "health_sync_read_days",
    "health_sync_open_settings",
    "widget_session_set",
    "widget_snapshot_set",
    "widget_outbox_list",
    "widget_outbox_remove",
    "widget_outbox_clear",
    "widget_take_action",
    "widget_shortcuts_set",
    "open_url",
    "start_auth_session",
    "reveal_item_in_dir",
    "save_dialog",
    "save_export",
    "open_dialog",
    "own_storage_begin",
    "own_storage_request",
    "own_storage_commit",
    "own_storage_cancel",
    "own_storage_adopt",
    "own_storage_ask_secret",
    "own_storage_status",
    "own_storage_remove",
    "own_storage_restore_begin",
    "own_storage_restore_request",
    "own_storage_restore_end",
];

/// The helper exists on a Mac host only, which is also the only host that
/// builds iOS; the other hosts compile an empty function.
#[cfg(target_os = "macos")]
fn claim_associated_domains(health_sync_enabled: bool) {
    // Cargo re-runs this script only when an input it knows about changes.
    // The entitlements file is one, because xcodegen blanks it and the
    // deep-link plugin's script rewrites it; the two variables are another,
    // because they exist only under the Tauri CLI; the config is the third.
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-env-changed=TAURI_IOS_PROJECT_PATH");
    println!("cargo:rerun-if-env-changed=TAURI_IOS_APP_NAME");
    println!("cargo:rerun-if-env-changed=PN_ENABLE_PHONE_AUTOFILL");
    if let (Ok(project), Ok(app)) = (
        std::env::var("TAURI_IOS_PROJECT_PATH"),
        std::env::var("TAURI_IOS_APP_NAME"),
    ) {
        println!("cargo:rerun-if-changed={project}/project.yml");
        println!("cargo:rerun-if-changed={project}/{app}_iOS/{app}_iOS.entitlements");
        println!("cargo:rerun-if-changed={project}/{app}_iOS/Info.plist");
    }
    // Phone Autofill & Passkeys: enabled by default; `PN_ENABLE_PHONE_AUTOFILL=0`
    // (after running apply-ios-appearance-icons.sh with it) strips the extension
    // target and entitlements. Xcode strips custom env vars before its Rust
    // phase, so when unset we follow `privacynotes_AutoFill:` in
    // `gen/apple/project.yml` and fail closed when an explicit value disagrees.
    let project_yml_path = std::env::var("TAURI_IOS_PROJECT_PATH")
        .ok()
        .map(|p| format!("{p}/project.yml"));
    let project_has_autofill = project_yml_path
        .as_deref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .is_some_and(|s| s.contains("privacynotes_AutoFill:"));
    let phone_autofill_enabled = match std::env::var("PN_ENABLE_PHONE_AUTOFILL").as_deref() {
        Ok("0") => {
            if project_has_autofill {
                panic!(
                    "PN_ENABLE_PHONE_AUTOFILL=0 conflicts with privacynotes_AutoFill in gen/apple/project.yml; run PN_ENABLE_PHONE_AUTOFILL=0 bash packages/desktop/scripts/apply-ios-appearance-icons.sh first"
                );
            }
            false
        }
        Ok("1") => {
            if project_yml_path.is_some() && !project_has_autofill {
                panic!(
                    "PN_ENABLE_PHONE_AUTOFILL=1 requires privacynotes_AutoFill in gen/apple/project.yml; run bash packages/desktop/scripts/apply-ios-appearance-icons.sh first"
                );
            }
            true
        }
        _ => project_has_autofill,
    };

    let conf: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string("tauri.conf.json").expect("tauri.conf.json is unreadable"),
    )
    .expect("tauri.conf.json is not JSON");
    let hosts: Vec<String> = conf["plugins"]["deep-link"]["mobile"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["appLink"].as_bool() == Some(true))
        .filter_map(|entry| entry["host"].as_str().map(str::to_string))
        .collect();
    let mut domains = Vec::new();
    for host in &hosts {
        domains.push(plist::Value::String(format!("applinks:{host}")));
    }
    for host in &hosts {
        domains.push(plist::Value::String(format!("webcredentials:{host}")));
    }

    tauri_plugin::mobile::update_entitlements(|entitlements| {
        entitlements.insert(
            "com.apple.developer.associated-domains".into(),
            plist::Value::Array(domains),
        );
        // The share extension writes into this group's folder and the app
        // reads it (src/share_inbox.rs). Written here for the same reason as
        // the domains: xcodegen blanks the file.
        entitlements.insert(
            "com.apple.security.application-groups".into(),
            plist::Value::Array(vec![plist::Value::String("group.app.privacynotes".into())]),
        );
        // Phone Autofill & Passkeys entitlements stay gated off on release
        // builds until Apple Developer Portal setup and launch (D12).
        // Keep the app's own default keychain group FIRST so biometric.rs items
        // remain in the default group.
        if phone_autofill_enabled {
            entitlements.insert(
                "com.apple.developer.authentication-services.autofill-credential-provider".into(),
                plist::Value::Boolean(true),
            );
            entitlements.insert(
                "keychain-access-groups".into(),
                plist::Value::Array(vec![
                    plist::Value::String("$(AppIdentifierPrefix)app.privacynotes".into()),
                    plist::Value::String("$(AppIdentifierPrefix)app.privacynotes.fill".into()),
                ]),
            );
        } else {
            entitlements.remove("com.apple.developer.authentication-services.autofill-credential-provider");
            entitlements.remove("keychain-access-groups");
        }
        // Phone Health Sync (Apple Health / HealthKit) entitlement stays gated
        // off until App Store Connect HealthKit capability + App Privacy review
        // are configured (PN_ENABLE_HEALTH_SYNC=1 + --features health-sync).
        if health_sync_enabled {
            entitlements.insert(
                "com.apple.developer.healthkit".into(),
                plist::Value::Boolean(true),
            );
        } else {
            entitlements.remove("com.apple.developer.healthkit");
        }
    })
    .expect("failed to write the iOS entitlements");

    tauri_plugin::mobile::update_info_plist(|info| {
        if phone_autofill_enabled {
            info.insert(
                "PNKeychainFillGroup".into(),
                plist::Value::String("$(AppIdentifierPrefix)app.privacynotes.fill".into()),
            );
            // iOS 26 hands a Credential Exchange import to the app as a user
            // activity; both spellings Apple has used are declared.
            info.insert(
                "NSUserActivityTypes".into(),
                plist::Value::Array(vec![
                    plist::Value::String("ASCredentialExchangeActivity".into()),
                    plist::Value::String("ASCredentialExchangeActivityType".into()),
                ]),
            );
        } else {
            info.remove("PNKeychainFillGroup");
            info.remove("NSUserActivityTypes");
        }
        if health_sync_enabled {
            info.insert(
                "NSHealthShareUsageDescription".into(),
                plist::Value::String(
                    "PrivacyNotes reads the health metrics you choose to fill your daily journal trackers. Your health data is encrypted on your device and is never shared.".into(),
                ),
            );
            // Apple's App Store validator (ITMS-90683) requires both HealthKit
            // purpose strings whenever `requestAuthorization(toShare:read:)` is
            // linked, even when `toShare` is always `nil` (read-only).
            info.insert(
                "NSHealthUpdateUsageDescription".into(),
                plist::Value::String(
                    "PrivacyNotes only reads the health metrics you choose to fill your daily journal trackers and does not write data to Apple Health. Your health data is encrypted on your device and is never shared.".into(),
                ),
            );
        } else {
            info.remove("NSHealthShareUsageDescription");
            info.remove("NSHealthUpdateUsageDescription");
        }
        // tauri-plugin-deep-link clears CFBundleURLTypes when mobile entries are
        // all appLink: true. Restore inbound-only otpauth on every iOS build so
        // OS Camera 2FA QR handoff survives; never add privacynotes here.
        let mut otpauth = plist::Dictionary::new();
        otpauth.insert("CFBundleTypeRole".into(), plist::Value::String("Editor".into()));
        otpauth.insert(
            "CFBundleURLName".into(),
            plist::Value::String("app.privacynotes.otpauth".into()),
        );
        otpauth.insert(
            "CFBundleURLSchemes".into(),
            plist::Value::Array(vec![plist::Value::String("otpauth".into())]),
        );
        info.insert(
            "CFBundleURLTypes".into(),
            plist::Value::Array(vec![plist::Value::Dictionary(otpauth)]),
        );
    })
    .expect("failed to write the iOS Info.plist");
}

#[cfg(not(target_os = "macos"))]
fn claim_associated_domains(_health_sync_enabled: bool) {}
