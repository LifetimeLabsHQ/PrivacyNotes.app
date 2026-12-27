fn main() {
    println!("cargo:rerun-if-changed=ios/Package.swift");
    println!("cargo:rerun-if-changed=ios/Sources");
    println!("cargo:rerun-if-changed=ios/ShortcutHook");
    // No command is listed, so no `allow-` permission is generated and no
    // capability can hand this plugin to the web view.
    tauri_plugin::Builder::new(&[])
        .android_path("android")
        .ios_path("ios")
        .build();
}
