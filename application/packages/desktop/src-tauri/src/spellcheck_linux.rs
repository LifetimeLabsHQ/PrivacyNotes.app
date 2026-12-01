//! WebKitGTK spell checking on Linux (GitHub #1015).
//!
//! WebKitGTK starts with spell checking off and an empty language list, and wry
//! never enables it, so the "Device spell check" switch in Settings > Language
//! had nothing to turn on. Enabling it on the main webview's `WebKitWebContext`
//! with the user's locale languages makes every writing surface check spelling
//! against the host's installed Hunspell dictionaries, while still honoring
//! `spellcheck="false"` when the device switch or per-note switch (#838) is off.
//!
//! In the AppImage, `release-linux.yml` bundles Ubuntu 22.04's
//! `enchant_hunspell.so` + `libhunspell-1.7.so.0` and patches `libenchant-2.so.2`'s
//! hardcoded provider directory to a relative path under `$APPDIR/usr`, so host
//! dictionaries in `/usr/share/hunspell` work across Debian, Ubuntu, Fedora,
//! Bazzite, Arch, and openSUSE alike.
//!
//! Pure language-resolution helpers compile on every target under `#[cfg(test)]`
//! so the unit tests run on macOS and Windows as well.

use std::path::PathBuf;

/// Normalize one POSIX / gettext locale tag (e.g. `"nl_NL.UTF-8"` -> `"nl_NL"`,
/// `"en-US@euro"` -> `"en_US"`). Rejects `C`, `POSIX`, empty strings, and tags
/// with non-ASCII-alphanumeric characters.
pub(crate) fn parse_locale_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let without_mod = trimmed.split('@').next().unwrap_or("");
    let base = without_mod.split('.').next().unwrap_or("");
    if base.is_empty()
        || base.eq_ignore_ascii_case("c")
        || base.eq_ignore_ascii_case("posix")
    {
        return None;
    }
    let normalized = base.replace('-', "_");
    if !normalized
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return None;
    }
    if normalized.starts_with('_') || normalized.ends_with('_') || normalized.contains("__") {
        return None;
    }
    Some(normalized)
}

/// Collect ordered, deduplicated locale tags from Linux environment variables.
/// `LANGUAGE` is colon-separated (KDE/GNOME/GNU gettext multi-language list);
/// `LC_ALL`, `LC_MESSAGES`, `LC_CTYPE`, and `LANG` follow standard POSIX order.
pub(crate) fn locale_tags_from_env(
    language: Option<&str>,
    lc_all: Option<&str>,
    lc_messages: Option<&str>,
    lc_ctype: Option<&str>,
    lang: Option<&str>,
) -> Vec<String> {
    let mut out = Vec::new();
    let mut push = |raw: &str| {
        if let Some(tag) = parse_locale_tag(raw) {
            if !out.iter().any(|existing: &String| existing.eq_ignore_ascii_case(&tag)) {
                out.push(tag);
            }
        }
    };
    if let Some(list) = language {
        for part in list.split(':') {
            push(part);
        }
    }
    for single in [lc_all, lc_messages, lc_ctype, lang].into_iter().flatten() {
        push(single);
    }
    out
}

/// Scan Hunspell dictionary folders for `<tag>.dic` files that have a sibling
/// `<tag>.aff`. Returns sorted, deduplicated tags (e.g. `["en_US", "nl_NL"]`).
pub(crate) fn available_hunspell_dicts(dirs: &[PathBuf]) -> Vec<String> {
    let mut found = Vec::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if !ext.eq_ignore_ascii_case("dic") {
                continue;
            }
            if !path.with_extension("aff").exists() {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if let Some(tag) = parse_locale_tag(stem) {
                if !found.iter().any(|existing: &String| existing == &tag) {
                    found.push(tag);
                }
            }
        }
    }
    found.sort();
    found
}

/// Pick the best installed regional variant for a base language (e.g. `"nl"` ->
/// `"nl_NL"`, `"en"` -> `"en_US"`). Enchant 2.3.2's hunspell provider does not
/// match bare `"en"` or `"nl"` when only `"en_US.dic"` or `"nl_NL.dic"` is
/// installed, so expanding bare tags against installed dictionaries makes
/// `LANGUAGE=nl:en` actually underline text.
fn pick_installed_variant<'a>(base: &str, installed: &'a [String]) -> Option<&'a str> {
    let prefix = format!("{}_", base.to_ascii_lowercase());
    let mut matches: Vec<&'a str> = installed
        .iter()
        .filter(|tag| tag.to_ascii_lowercase().starts_with(&prefix))
        .map(String::as_str)
        .collect();
    if matches.is_empty() {
        return None;
    }
    // Prefer standard primary region when present (e.g. en_US, nl_NL, de_DE, fr_FR).
    let primary = if base.eq_ignore_ascii_case("en") {
        "en_US".to_owned()
    } else {
        format!("{}_{}", base.to_ascii_lowercase(), base.to_ascii_uppercase())
    };
    if let Some(hit) = matches
        .iter()
        .find(|tag| tag.eq_ignore_ascii_case(&primary))
    {
        return Some(*hit);
    }
    matches.sort_unstable();
    matches.first().copied()
}

/// Build the ordered language list to pass to `webkit_web_context_set_spell_checking_languages`.
pub(crate) fn resolve_spellcheck_languages(
    preferred: &[String],
    installed: &[String],
) -> Vec<String> {
    let mut out = Vec::new();
    let mut push_unique = |tag: &str| {
        if !out.iter().any(|existing: &String| existing.eq_ignore_ascii_case(tag)) {
            out.push(tag.to_owned());
        }
    };

    for pref in preferred {
        push_unique(pref);
        let has_exact = installed
            .iter()
            .any(|tag| tag.eq_ignore_ascii_case(pref));
        if !has_exact {
            let base = pref.split('_').next().unwrap_or(pref);
            if let Some(variant) = pick_installed_variant(base, installed) {
                push_unique(variant);
            }
        }
    }

    if out.is_empty() {
        let fallback = pick_installed_variant("en", installed)
            .or_else(|| installed.first().map(String::as_str))
            .unwrap_or("en_US");
        out.push(fallback.to_owned());
    }

    out
}

/// Standard directories where Enchant's hunspell provider looks for dictionaries.
#[cfg(target_os = "linux")]
fn hunspell_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut push = |p: PathBuf| {
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    };
    if let Some(cfg) = std::env::var_os("ENCHANT_CONFIG_DIR").map(PathBuf::from) {
        push(cfg.join("hunspell"));
    }
    if let Some(xdg_cfg) = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
    {
        push(xdg_cfg.join("enchant").join("hunspell"));
    }
    if let Some(xdg_data) = std::env::var_os("XDG_DATA_DIRS") {
        for raw in std::env::split_paths(&xdg_data) {
            if !raw.as_os_str().is_empty() {
                push(raw.join("hunspell"));
            }
        }
    }
    for fixed in [
        "/usr/local/share/hunspell",
        "/usr/share/hunspell",
        "/usr/share/myspell/dicts",
        "/usr/share/myspell",
    ] {
        push(PathBuf::from(fixed));
    }
    dirs
}

/// Enable WebKitGTK spell checking on `window`'s context using the user's
/// locale languages and installed Hunspell dictionaries.
#[cfg(target_os = "linux")]
pub fn enable_for_webview(window: &tauri::WebviewWindow) {
    use std::ffi::{c_char, c_void, CString};

    #[link(name = "webkit2gtk-4.1")]
    extern "C" {
        fn webkit_web_view_get_context(web_view: *mut c_void) -> *mut c_void;
        fn webkit_web_context_set_spell_checking_enabled(context: *mut c_void, enabled: i32);
        fn webkit_web_context_set_spell_checking_languages(
            context: *mut c_void,
            languages: *const *const c_char,
        );
    }

    let env_opt = |k: &str| std::env::var(k).ok();
    let preferred = locale_tags_from_env(
        env_opt("LANGUAGE").as_deref(),
        env_opt("LC_ALL").as_deref(),
        env_opt("LC_MESSAGES").as_deref(),
        env_opt("LC_CTYPE").as_deref(),
        env_opt("LANG").as_deref(),
    );
    let installed = available_hunspell_dicts(&hunspell_search_dirs());
    let languages = resolve_spellcheck_languages(&preferred, &installed);

    let _ = window.with_webview(move |webview| {
        use gtk::prelude::ObjectType;
        let c_langs: Vec<CString> = languages
            .iter()
            .filter_map(|s| CString::new(s.as_str()).ok())
            .collect();
        let mut ptrs: Vec<*const c_char> = c_langs.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());

        let wv_ptr = webview.inner().as_ptr().cast::<c_void>();
        // SAFETY: `webview.inner()` is a live `WebKitWebView` on the GTK main
        // thread inside `with_webview`. `webkit_web_view_get_context` returns
        // its borrowed `WebKitWebContext*` (non-null for a realized/constructed
        // WebView), and `ptrs` is a NUL-terminated array of valid C strings
        // that stays alive for the duration of the call.
        unsafe {
            let ctx = webkit_web_view_get_context(wv_ptr);
            if !ctx.is_null() {
                webkit_web_context_set_spell_checking_enabled(ctx, 1);
                webkit_web_context_set_spell_checking_languages(ctx, ptrs.as_ptr());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes_posix_locale_tags() {
        assert_eq!(parse_locale_tag("nl_NL.UTF-8").as_deref(), Some("nl_NL"));
        assert_eq!(parse_locale_tag("en-US.utf8@euro").as_deref(), Some("en_US"));
        assert_eq!(parse_locale_tag("nl").as_deref(), Some("nl"));
        assert_eq!(parse_locale_tag("C"), None);
        assert_eq!(parse_locale_tag("C.UTF-8"), None);
        assert_eq!(parse_locale_tag("POSIX"), None);
        assert_eq!(parse_locale_tag(""), None);
        assert_eq!(parse_locale_tag("../en_US"), None);
    }

    #[test]
    fn collects_multi_language_env_in_priority_order() {
        let tags = locale_tags_from_env(
            Some("nl_NL:nl:en_US:en"),
            None,
            Some("C.UTF-8"),
            None,
            Some("nl_NL.UTF-8"),
        );
        assert_eq!(tags, vec!["nl_NL", "nl", "en_US", "en"]);
    }

    #[test]
    fn expands_bare_and_missing_regional_tags_against_installed_dicts() {
        let installed = vec![
            "en_US".to_owned(),
            "nl_AW".to_owned(),
            "nl_BE".to_owned(),
            "nl_NL".to_owned(),
        ];

        // Bare "nl" resolves to primary nl_NL; bare "en" resolves to en_US.
        let resolved =
            resolve_spellcheck_languages(&["nl".to_owned(), "en".to_owned()], &installed);
        assert_eq!(resolved, vec!["nl", "nl_NL", "en", "en_US"]);

        // Exact match needs no extra expansion.
        let exact = resolve_spellcheck_languages(&["nl_BE".to_owned()], &installed);
        assert_eq!(exact, vec!["nl_BE"]);

        // Regional mismatch (e.g. en_GB when only en_US is installed) falls back to en_US.
        let fallback = resolve_spellcheck_languages(&["en_GB".to_owned()], &installed);
        assert_eq!(fallback, vec!["en_GB", "en_US"]);

        // Empty locale (e.g. LANG=C.UTF-8) picks installed en_US.
        let empty = resolve_spellcheck_languages(&[], &installed);
        assert_eq!(empty, vec!["en_US"]);
    }

    #[test]
    fn scans_only_dic_files_with_matching_aff() {
        let base = std::env::temp_dir().join(format!("pn-spell-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("nl_NL.dic"), b"1\nhallo\n").unwrap();
        std::fs::write(base.join("nl_NL.aff"), b"SET UTF-8\n").unwrap();
        // Missing .aff sibling must be skipped.
        std::fs::write(base.join("orphan_XX.dic"), b"1\ntest\n").unwrap();
        let dicts = available_hunspell_dicts(&[base.clone()]);
        assert_eq!(dicts, vec!["nl_NL"]);
        std::fs::remove_dir_all(&base).unwrap();
    }
}
