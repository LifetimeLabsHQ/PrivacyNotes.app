fn main() {
    tauri_plugin::Builder::new(&["create", "open", "delete", "deviceCreate", "deviceOpen", "secretPrompt"])
        .android_path("android")
        .build();
}
