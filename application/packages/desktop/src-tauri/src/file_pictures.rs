//! The pictures of a Markdown file the person opened on its own.
//!
//! A file opened without its folder (a double-click, a launch argument, the
//! file picker) can show pictures named in the saved text. A previous
//! file grant alone cannot do that. `grant_file_picture` grants the asset scope one
//! picture the file names, after it checked here, natively, what the page
//! asks for: a relative name with a picture extension, at or under the file's
//! own folder, no dot-name and no link at any part of the way, a regular file,
//! outside the deny list. It never widens the fs scope, so nothing beside the
//! file can be listed, read as text or written, and the grant ends with the
//! run (the pane asks again at each open).

use crate::opened_file::{is_editable_text, DenyPath};
use std::path::{Component, Path, PathBuf};
use tauri::ipc::CommandScope;
use tauri::Manager;

type OpenFiles = std::collections::HashSet<PathBuf>;
static OPENED: std::sync::LazyLock<std::sync::Mutex<OpenFiles>> = std::sync::LazyLock::new(Default::default);

pub(crate) fn remember_open(path: &Path) {
    if path.to_str().is_some_and(crate::opened_file::is_editable_text) {
        OPENED.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(path.to_owned());
    }
}

// Match decodeURI in markdownFolder/links.ts, including its malformed escape fallback.
fn matches_path(raw: &str, picture: &str) -> bool {
    if !raw.contains('%') {
        return raw == picture;
    }
    let mut bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    while let Some((&next, rest)) = bytes.split_first() {
        bytes = rest;
        if next == b'%' {
            let Some(hex) = bytes.get(..2).and_then(|v| std::str::from_utf8(v).ok()) else { return raw == picture };
            if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return raw == picture;
            }
            let Ok(value) = u8::from_str_radix(hex, 16) else { return raw == picture };
            if !b";,/?:@&=+$#".contains(&value) {
                decoded.push(value);
                bytes = &bytes[2..];
                continue;
            }
        }
        decoded.push(next);
    }
    std::str::from_utf8(&decoded).unwrap_or(raw) == picture
}

// Scan the two forms independently, as in markdownFolder/useAssets.ts.
// A filename or a label can itself contain the opening characters.
fn references(body: &str, picture: &str) -> bool {
    let mut tail = body;
    while let Some((_, label)) = tail.split_once("![") {
        let Some((_, rest)) = label.split_once(']') else { break };
        tail = rest;
        let Some(target) = rest.strip_prefix('(') else { continue };
        let Some(end) = target.find(|c: char| c == ')' || c.is_whitespace() || c == '\u{feff}') else { break };
        let (raw, suffix) = target.split_at(end);
        if let Some(after) = suffix.strip_prefix(')') {
            if picture_extension(raw) && matches_path(raw, picture) {
                return true;
            }
            tail = after;
        }
    }
    tail = body;
    while let Some((_, target)) = tail.split_once("![[") {
        let Some((raw, rest)) = target.split_once(']') else { break };
        if rest.starts_with(']') && picture_extension(raw) && matches_path(raw, picture) {
            return true;
        }
        tail = rest;
    }
    false
}

fn references_open_file(
    opened: &std::sync::Mutex<OpenFiles>,
    file: &Path,
    picture: &str,
    read: impl FnOnce(&Path) -> Option<Vec<u8>>,
) -> Option<()> {
    if !opened.lock().ok()?.contains(file) {
        return None;
    }
    let body = read(file)?;
    references(std::str::from_utf8(&body).ok()?, picture).then_some(())
}

/// The picture extensions, as `IMAGE_EXT` in web/src/markdownFolder/useAssets.ts.
const PICTURE_EXT: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];

fn picture_extension(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, ext)| PICTURE_EXT.iter().any(|known| known.eq_ignore_ascii_case(ext)))
}

/// The picture `name` that `file` names, when it sits at or under the file's
/// own folder and passes every check above; None otherwise.
pub fn picture_beside(file: &Path, name: &str) -> Option<PathBuf> {
    if !picture_extension(name) {
        return None;
    }
    let mut at = file.parent()?.to_path_buf();
    let mut depth = 0;
    for part in Path::new(name).components() {
        match part {
            Component::CurDir => continue,
            // A dot-name is out of reach as in the fs scope
            // (`requireLiteralLeadingDot`) and the folder scan.
            Component::Normal(part) if part.as_encoded_bytes().first() != Some(&b'.') => at.push(part),
            // `..`, a root, a drive or a share.
            _ => return None,
        }
        // `symlink_metadata` does not follow the last link, so each part is
        // asked on its own, as `crossesLink` in fileAccess.ts asks.
        if std::fs::symlink_metadata(&at).ok()?.file_type().is_symlink() {
            return None;
        }
        depth += 1;
    }
    (depth > 0 && std::fs::symlink_metadata(&at).ok()?.is_file()).then_some(at)
}

/// Grant the asset scope the picture `picture` that the opened file `path`
/// names, and hand back its path for `convertFileSrc`; None when any check
/// refuses.
#[tauri::command(async)]
pub fn grant_file_picture(
    app: tauri::AppHandle,
    deny: CommandScope<DenyPath>,
    path: String,
    picture: String,
) -> Option<String> {
    let file = PathBuf::from(&path);
    if !file.is_absolute() || !is_editable_text(&path) {
        return None;
    }
    let denied = crate::opened_file::deny_scope(&app, &deny)?;
    references_open_file(&OPENED, &file, &picture, |path| {
        const TEXT_LIMIT: u64 = 8 * 1024 * 1024;
        if !crate::opened_file::in_fs_scope(&app, path) || denied.is_forbidden(path) || !path.symlink_metadata().ok()?.is_file() {
            return None;
        }
        crate::opened_file::read_capped(path, TEXT_LIMIT).ok()
    })?;
    let found = picture_beside(&file, &picture)?;
    if denied.is_forbidden(&found) {
        return None;
    }
    app.asset_protocol_scope().allow_file(&found).ok()?;
    found.into_os_string().into_string().ok()
}

#[cfg(test)]
mod reference_tests {
    use super::*;

    #[test]
    fn only_the_file_opened_this_run_can_name_a_picture() {
        let note = Path::new("folder/notes.md");
        let export = Path::new("folder/export.md");
        let files = std::sync::Mutex::new(OpenFiles::default());
        assert!(references_open_file(&files, note, "p.png", |_| panic!()).is_none());
        files.lock().unwrap().insert(note.to_owned());
        assert!(references_open_file(&files, note, "p.png", |_| Some(b"![](p.png)".to_vec())).is_some());
        assert!(references_open_file(&files, note, "p.png", |_| None).is_none());
        assert!(references_open_file(&files, note, "p.png", |_| Some(b"plain".to_vec())).is_none());
        assert!(references_open_file(&files, export, "p.png", |_| panic!()).is_none());
    }

    #[test]
    fn follows_the_latest_saved_text_for_the_selected_file() {
        let file = Path::new("folder/selected.MD");
        let files = std::sync::Mutex::new(OpenFiles::from([file.to_owned()]));
        let saved = "![caption](./assets/%E6%9C%88%20%232.png) ![[June chart.jpg]]";
        let target = "./assets/月 %232.png";
        let allows = |body: &str| {
            references_open_file(&files, file, target, |_| Some(body.as_bytes().to_vec())).is_some()
        };
        assert!(!allows("Unsaved reference"));
        assert!(allows(saved));
        assert!(!allows("![caption](./assets/new.png)"));
        assert!(references("![](100%pure.png)", "100%pure.png"));
        assert!(references("![other](subdir/x%20y.PNG)", "subdir/x y.PNG"));
        assert!(!references("![](subdir/x%20y.png)", "other/x y.png"));
    }

    #[test]
    fn image_names_may_contain_the_start_of_another_image() {
        let body = "![alt](photo![may.png) and ![[photo![june.jpg]]";
        assert!(references(body, "photo![may.png"));
        assert!(references(body, "photo![june.jpg"));
        assert!(!references(body, "june.jpg"));
        assert!(references("![[figures/May%20![sample.png]]", "figures/May ![sample.png"));
        assert!(!references("![[May chart.png]]", "chart.png"));
        assert!(!references("![[chart.png]", "chart.png"));
        assert!(!references("![[chart%2Epng]]", "chart.png"));
    }

    #[test]
    fn reads_the_same_image_references_as_the_pane() {
        let body = "![chart](charts/may%20chart.png) and ![[June chart.jpg]]";
        assert!(references(body, "charts/may chart.png"));
        assert!(references(body, "June chart.jpg"));
        let unicode = "![a](月.png\u{2003}title) ![b](夜.png)";
        assert!(!references(unicode, "月.png"));
        assert!(references(unicode, "夜.png"));
        assert!(!references(body, "chart.png"));
        assert!(!references("[chart](chart.png) and chart.png", "chart.png"));
        assert!(!references("![a](other.png)", "chart.png"));
    }
}

#[cfg(test)]
mod tests {
    use super::picture_beside;
    use std::fs;
    use std::path::PathBuf;

    /// A folder with `note.md`, `beside.png`, `attachments/a.png`, a text
    /// file, a dot-folder with a picture, and a picture outside it.
    fn folder(tag: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("pn-file-pictures-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let dir = base.join("notes");
        for sub in ["attachments", ".hidden", "deep/er"] {
            fs::create_dir_all(dir.join(sub)).expect("folder");
        }
        for file in ["note.md", "beside.png", "attachments/a.png", "Photo.JPG", "notes.txt", ".hidden/x.png", "deep/er/y.webp"] {
            fs::write(dir.join(file), b"x").expect("file");
        }
        fs::write(base.join("outside.png"), b"x").expect("file");
        (base, dir)
    }

    #[test]
    fn grants_a_picture_beside_the_file_and_below_it() {
        let (base, dir) = folder("beside");
        let note = dir.join("note.md");
        assert_eq!(picture_beside(&note, "beside.png"), Some(dir.join("beside.png")));
        assert_eq!(picture_beside(&note, "./beside.png"), Some(dir.join("beside.png")));
        assert_eq!(picture_beside(&note, "attachments/a.png"), Some(dir.join("attachments").join("a.png")));
        assert_eq!(picture_beside(&note, "deep/er/y.webp"), Some(dir.join("deep").join("er").join("y.webp")));
        assert_eq!(picture_beside(&note, "Photo.JPG"), Some(dir.join("Photo.JPG")));
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn refuses_everything_that_is_not_a_picture_inside_the_folder() {
        let (base, dir) = folder("refuse");
        let note = dir.join("note.md");
        let outside = base.join("outside.png");
        for name in [
            "",
            ".",
            "../outside.png",
            "attachments/../../outside.png",
            outside.to_str().expect("utf-8"),
            "notes.txt",
            "note.md",
            "missing.png",
            "attachments",
            ".hidden/x.png",
            "attachments/",
        ] {
            assert_eq!(picture_beside(&note, name), None, "{name:?}");
        }
        let _ = fs::remove_dir_all(base);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_link_at_any_part_of_the_way() {
        let (base, dir) = folder("link");
        let note = dir.join("note.md");
        std::os::unix::fs::symlink(base.join("outside.png"), dir.join("link.png")).expect("link");
        std::os::unix::fs::symlink(&base, dir.join("up")).expect("link");
        std::os::unix::fs::symlink("beside.png", dir.join("near.png")).expect("link");
        assert_eq!(picture_beside(&note, "link.png"), None);
        assert_eq!(picture_beside(&note, "up/outside.png"), None);
        assert_eq!(picture_beside(&note, "near.png"), None);
        let _ = fs::remove_dir_all(base);
    }
}
