/// Marker line placed at the top of a `.desktop` override we created so
/// restoring `Default` knows it is safe to remove our override over `/usr/share`.
#[cfg(any(target_os = "linux", test))]
pub(super) const DESKTOP_ICON_MARKER: &str = "# Managed by PrivacyNotes app icon";

#[cfg(any(target_os = "linux", test))]
pub(super) fn has_icon_marker(text: &str) -> bool {
    text.lines().any(|l| l.trim() == DESKTOP_ICON_MARKER)
}

/// Replace `Icon=` inside `[Desktop Entry]` (or append it if missing). When
/// `add_marker` is true, also ensure `DESKTOP_ICON_MARKER` is on line 1 so
/// restoring `Default` knows it is safe to remove our override over `/usr/share`.
#[cfg(any(target_os = "linux", test))]
fn rewrite_desktop_key(source: &str, key: &str, value: &str, add_marker: bool) -> String {
    let prefix = format!("{key}=");
    let mut out = Vec::new();
    let mut seen_marker = false;
    let mut in_entry = false;
    let mut replaced = false;

    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed == DESKTOP_ICON_MARKER {
            seen_marker = true;
            out.push(line.to_owned());
            continue;
        }
        if trimmed.starts_with('[') {
            if in_entry && !replaced {
                out.push(format!("{prefix}{value}"));
                replaced = true;
            }
            in_entry = trimmed == "[Desktop Entry]";
            out.push(line.to_owned());
            continue;
        }
        if in_entry && trimmed.starts_with(&prefix) {
            out.push(format!("{prefix}{value}"));
            replaced = true;
            continue;
        }
        out.push(line.to_owned());
    }
    if in_entry && !replaced {
        out.push(format!("{prefix}{value}"));
    }
    if add_marker && !seen_marker {
        out.insert(0, DESKTOP_ICON_MARKER.to_owned());
    }
    let mut body = out.join("\n");
    body.push('\n');
    body
}

/// Replace `Icon=` inside `[Desktop Entry]` (or append it if missing) and mark
/// the file as managed by PrivacyNotes app icon.
#[cfg(any(target_os = "linux", test))]
pub(super) fn desktop_entry_with_icon(source: &str, icon_value: &str) -> String {
    rewrite_desktop_key(source, "Icon", icon_value, true)
}

/// Replace `Icon=` inside `[Desktop Entry]` without adding our marker line
/// (used for third-party launcher entries such as Gear Lever / AppImageLauncher).
#[cfg(any(target_os = "linux", test))]
pub(super) fn replace_desktop_icon_only(source: &str, icon_value: &str) -> String {
    rewrite_desktop_key(source, "Icon", icon_value, false)
}

/// Replace `Exec=` inside `[Desktop Entry]` on an already-managed entry so an
/// AppImage move or update does not leave a stale path behind.
#[cfg(any(target_os = "linux", test))]
pub(super) fn desktop_entry_with_exec(source: &str, exec_line: &str) -> String {
    rewrite_desktop_key(source, "Exec", exec_line, false)
}

/// Tokenize a Desktop Entry `Exec=` value (double quotes, single quotes from
/// Python's `shlex.quote` as used by Gear Lever, backslash escapes, and `%%`).
#[cfg(any(target_os = "linux", test))]
fn split_exec_tokens(exec_value: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = exec_value.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_whitespace() {
            chars.next();
            continue;
        }
        let mut tok = String::new();
        while let Some(&ch) = chars.peek() {
            if ch.is_ascii_whitespace() {
                break;
            }
            match ch {
                '"' => {
                    chars.next();
                    while let Some(inner) = chars.next() {
                        match inner {
                            '\\' => {
                                if let Some(esc) = chars.next() {
                                    tok.push(esc);
                                }
                            }
                            '"' => break,
                            _ => tok.push(inner),
                        }
                    }
                }
                '\'' => {
                    chars.next();
                    for inner in chars.by_ref() {
                        if inner == '\'' {
                            break;
                        }
                        tok.push(inner);
                    }
                }
                '\\' => {
                    chars.next();
                    if let Some(esc) = chars.next() {
                        tok.push(esc);
                    }
                }
                _ => {
                    chars.next();
                    tok.push(ch);
                }
            }
        }
        if !tok.is_empty() {
            tokens.push(tok.replace("%%", "%"));
        }
    }
    tokens
}

#[cfg(any(target_os = "linux", test))]
fn is_env_assignment(token: &str) -> bool {
    let Some((name, _)) = token.split_once('=') else {
        return false;
    };
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Extract the executable path from a Desktop Entry `Exec=` value, unwrapping
/// any leading `env [FLAGS] [VAR=VAL ...]`, single/double quotes (Gear Lever),
/// and `\\` / `\"` / `%%` escapes.
#[cfg(any(target_os = "linux", test))]
pub(super) fn parse_exec_executable(exec_value: &str) -> Option<String> {
    let tokens = split_exec_tokens(exec_value);
    let mut iter = tokens.into_iter().peekable();
    let first = iter.peek()?.as_str();
    if first == "env" || first.ends_with("/env") {
        iter.next();
        while let Some(tok) = iter.peek() {
            if tok == "--" {
                iter.next();
                break;
            }
            if tok == "-u" || tok == "--unset" || tok == "-C" || tok == "--chdir" {
                iter.next();
                let _ = iter.next();
                continue;
            }
            if tok.starts_with('-') || is_env_assignment(tok) {
                iter.next();
                continue;
            }
            break;
        }
    } else {
        while iter.peek().is_some_and(|t| is_env_assignment(t)) {
            iter.next();
        }
    }
    iter.next()
}

#[cfg(any(target_os = "linux", test))]
fn path_matches_appimage(candidate: &str, appimage_path: &str) -> bool {
    if candidate == appimage_path {
        return true;
    }
    match (
        std::fs::canonicalize(candidate),
        std::fs::canonicalize(appimage_path),
    ) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// True when a visible `.desktop` file's `[Desktop Entry]` `TryExec=` or `Exec=`
/// points at `appimage_path`. Skips `NoDisplay=true` entries (like
/// `privacynotes-handler.desktop`).
#[cfg(any(target_os = "linux", test))]
pub(super) fn desktop_targets_appimage(source: &str, appimage_path: &str) -> bool {
    let mut in_entry = false;
    let mut exec_bin: Option<String> = None;
    let mut try_exec: Option<String> = None;
    let mut no_display = false;
    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_entry = trimmed == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        if let Some(val) = trimmed.strip_prefix("NoDisplay=") {
            if val.trim().eq_ignore_ascii_case("true") {
                no_display = true;
            }
        } else if let Some(val) = trimmed.strip_prefix("Exec=") {
            exec_bin = parse_exec_executable(val);
        } else if let Some(val) = trimmed.strip_prefix("TryExec=") {
            let t = val.trim();
            if !t.is_empty() {
                try_exec = Some(t.to_owned());
            }
        }
    }
    if no_display {
        return false;
    }
    try_exec
        .as_deref()
        .is_some_and(|p| path_matches_appimage(p, appimage_path))
        || exec_bin
            .as_deref()
            .is_some_and(|p| path_matches_appimage(p, appimage_path))
}
