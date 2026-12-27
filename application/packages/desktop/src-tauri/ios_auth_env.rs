// Match the web package's Vite mode, expansion and process overrides.
pub fn resolve(node: &mut std::process::Command, mode: &str, dir: &std::path::Path) -> String {
    let result = node
        .current_dir("../../web")
        .args(["--input-type=module", "-e", r#"
            import { loadEnv } from 'vite';
            const { VITE_SUPABASE_URL } = loadEnv(process.argv[1], process.argv[2], 'VITE_SUPABASE_URL');
            process.stdout.write(VITE_SUPABASE_URL || 'https://sync.privacynotes.app');
        "#, mode])
        .arg(dir)
        .output()
        .expect("Node is required for iOS build configuration");
    assert!(
        result.status.success(),
        "Could not resolve the iOS sign-in endpoint: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    let url = String::from_utf8(result.stdout).expect("iOS sign-in URL");
    assert!(!url.contains(['\r', '\n']), "Invalid iOS sign-in URL");
    url
}

#[test]
fn ios_uses_the_web_apps_vite_environment() {
    let dir = std::env::temp_dir().join(format!("pn-auth-env-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(
        dir.join(".env.local"),
        "VITE_SUPABASE_URL=https://dev.example.test/base/",
    )
    .unwrap();
    std::fs::write(
        dir.join(".env.production"),
        "VITE_SUPABASE_URL=https://prod.example.test",
    )
    .unwrap();
    let endpoint = |mode: &str, explicit: Option<&str>| {
        let mut node = std::process::Command::new("node");
        node.env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap());
        if let Some(url) = explicit {
            node.env("VITE_SUPABASE_URL", url);
        }
        resolve(&mut node, mode, &dir)
    };
    let dev = endpoint("development", None);
    let prod = endpoint("production", None);
    let custom = endpoint("production", Some("https://custom.example.test"));
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(dev, "https://dev.example.test/base/");
    assert_eq!(prod, "https://prod.example.test");
    assert_eq!(custom, "https://custom.example.test");
}
