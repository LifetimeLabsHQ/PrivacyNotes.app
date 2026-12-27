//! Moving a Markdown folder note into `<root>/.trash/` on desktop.
//!
//! `tauri.conf.json` sets `plugins.fs.requireLiteralLeadingDot: true`, and
//! `tauri::scope::fs::Scope` defaults it to `true` on Unix, so the `<root>/**`
//! pattern granted by the folder picker intentionally does not match any
//! dot-prefixed segment inside the folder (`.obsidian`, `.git`, `.trash`).
//! Running the trash move here keeps every dot-folder out of the webview's fs
//! and asset scopes, works for folders already saved in `.persisted-scope`
//! without a re-pick, and enforces containment, extension, deny-list and
//! symlink checks natively.

use crate::markdown_save::file_identity;
use crate::opened_file::{deny_scope, in_fs_scope, is_editable_text, DenyPath};
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::CommandScope;

const TRASH_DIR: &str = ".trash";

/// Resolve `rel_path` inside `root` without following any symlink or stepping
/// into a dot-prefixed segment, `..`, or an unsupported file type.
fn resolve_source(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if rel_path.is_empty() || !is_editable_text(rel_path) {
        return Err("forbidden path".to_owned());
    }
    let mut at = root.to_path_buf();
    let mut depth = 0usize;
    for part in Path::new(rel_path).components() {
        match part {
            Component::Normal(seg) if seg.as_encoded_bytes().first() != Some(&b'.') => {
                at.push(seg);
            }
            // Refuse `.`, `..`, root, Windows prefixes, and dot-prefixed names.
            _ => return Err("forbidden path".to_owned()),
        }
        let meta = std::fs::symlink_metadata(&at).map_err(|e| e.to_string())?;
        if meta.file_type().is_symlink() {
            return Err("forbidden path".to_owned());
        }
        depth += 1;
    }
    if depth == 0 {
        return Err("forbidden path".to_owned());
    }
    let meta = std::fs::symlink_metadata(&at).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("forbidden path".to_owned());
    }
    Ok(at)
}

/// Ensure `<root>/.trash` exists and is a real directory, never a symlink.
fn ensure_trash_dir(root: &Path) -> Result<PathBuf, String> {
    let trash_dir = root.join(TRASH_DIR);
    match std::fs::symlink_metadata(&trash_dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("forbidden path".to_owned());
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {
            std::fs::create_dir(&trash_dir).map_err(|e| e.to_string())?;
        }
        Err(err) => return Err(err.to_string()),
    }
    Ok(trash_dir)
}

/// Move `full` to a free name inside `trash_dir` (`name`, `stem 2.ext`, ...)
/// without overwriting any existing entry.
///
/// Uses `hard_link` + `remove_file` first so the existence check and link
/// creation are atomic on ext4, APFS and NTFS (retrying the next suffix on
/// `AlreadyExists`, including dangling symlinks, with no `unsafe` FFI). Falls
/// back to a `symlink_metadata` probe + `rename` when `hard_link` fails for
/// any reason other than `AlreadyExists` (e.g. FAT32/exFAT, network shares,
/// OneDrive placeholders, or `protected_hardlinks`), and up front for
/// read-only files on Windows (where `remove_file` fails on a read-only file
/// and would leave a second hard link behind).
fn move_into_trash(
    full: &Path,
    trash_dir: &Path,
    name: &str,
    mut is_denied: impl FnMut(&Path) -> bool,
) -> Result<PathBuf, String> {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (name, String::new()),
    };
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let fallback_name = format!("{stem} {stamp}{ext}");

    #[cfg(windows)]
    if std::fs::symlink_metadata(full).is_ok_and(|m| m.permissions().readonly()) {
        return rename_if_free(full, trash_dir, stem, &ext, &fallback_name, is_denied);
    }

    for i in 1..=1000u32 {
        let candidate = if i == 1 {
            trash_dir.join(name)
        } else if i < 1000 {
            trash_dir.join(format!("{stem} {i}{ext}"))
        } else {
            trash_dir.join(&fallback_name)
        };
        if is_denied(&candidate) {
            return Err("forbidden path".to_owned());
        }
        match std::fs::hard_link(full, &candidate) {
            Ok(()) => {
                if let Err(err) = std::fs::remove_file(full) {
                    let _ = std::fs::remove_file(&candidate);
                    return Err(err.to_string());
                }
                return Ok(candidate);
            }
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(_) => {
                return rename_if_free(full, trash_dir, stem, &ext, &fallback_name, is_denied);
            }
        }
    }
    Err("destination exists".to_owned())
}

/// Fallback when the filesystem rejects hard links: probe with
/// `symlink_metadata` (so dangling symlinks count as occupied) and rename.
fn rename_if_free(
    full: &Path,
    trash_dir: &Path,
    stem: &str,
    ext: &str,
    fallback_name: &str,
    mut is_denied: impl FnMut(&Path) -> bool,
) -> Result<PathBuf, String> {
    for i in 1..=1000u32 {
        let candidate = if i == 1 {
            trash_dir.join(format!("{stem}{ext}"))
        } else if i < 1000 {
            trash_dir.join(format!("{stem} {i}{ext}"))
        } else {
            trash_dir.join(fallback_name)
        };
        match std::fs::symlink_metadata(&candidate) {
            Err(err) if err.kind() == ErrorKind::NotFound => {
                if is_denied(&candidate) {
                    return Err("forbidden path".to_owned());
                }
                std::fs::rename(full, &candidate).map_err(|e| e.to_string())?;
                return Ok(candidate);
            }
            Ok(_) => continue,
            Err(err) => return Err(err.to_string()),
        }
    }
    Err("destination exists".to_owned())
}

/// Core move after scope validation: checks `rel_path`, ensures `<root>/.trash`
/// is a real directory, and moves to a free destination without overwriting.
fn trash_in_folder(
    root: &Path,
    rel_path: &str,
    expected: Option<&str>,
    mut is_allowed: impl FnMut(&Path) -> bool,
    mut is_denied: impl FnMut(&Path) -> bool,
) -> Result<PathBuf, String> {
    if !root.is_absolute() || root.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("forbidden path".to_owned());
    }
    let root_meta = std::fs::metadata(root).map_err(|e| e.to_string())?;
    if !root_meta.is_dir() {
        return Err("forbidden path".to_owned());
    }
    // Both `root` itself and the source file must be inside the runtime fs
    // scope: a lone opened file grants only that file, never its parent folder.
    if !is_allowed(root) || is_denied(root) {
        return Err("forbidden path".to_owned());
    }
    let full = resolve_source(root, rel_path)?;
    if !is_allowed(&full) || is_denied(&full) {
        return Err("forbidden path".to_owned());
    }
    let name = full
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "forbidden path".to_owned())?;
    let trash_dir_candidate = root.join(TRASH_DIR);
    if is_denied(&trash_dir_candidate) {
        return Err("forbidden path".to_owned());
    }
    let trash_dir = ensure_trash_dir(root)?;
    // Check the source at the destination probe for both link and rename.
    move_into_trash(&full, &trash_dir, name, |candidate| {
        is_denied(candidate) || expected.is_some_and(|id| file_identity(&full).as_deref().ok() != Some(id))
    })
}

/// Move one Markdown or text file from an opened desktop folder into its
/// `.trash/` subfolder. Main window only; gated by the runtime fs scope and
/// the same deny list every fs grant carries (app-commands.json).
#[tauri::command(async)]
pub fn trash_markdown_file(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    deny: CommandScope<DenyPath>,
    root: String,
    rel_path: String,
    expected: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("forbidden path".to_owned());
    }
    let denied = deny_scope(&app, &deny).ok_or_else(|| "forbidden path".to_owned())?;
    trash_in_folder(
        Path::new(&root),
        &rel_path,
        expected.as_deref(),
        |p| in_fs_scope(&app, p),
        |p| denied.is_forbidden(p),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tauri::utils::config::FsScope;

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pn-md-trash-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp folder");
        dir
    }

    fn picked_scope(folder: &Path) -> tauri::scope::fs::Scope {
        let app = tauri::test::mock_app();
        let scope = tauri::scope::fs::Scope::new(&app, &FsScope::default()).unwrap();
        scope.allow_directory(folder, true).unwrap();
        scope
    }

    #[test]
    fn moves_root_and_nested_files_into_dot_trash_with_picked_scope() {
        let base = temp("basic");
        let folder = base.join("Notes");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("hello.md"), "# Hello\n").unwrap();
        fs::write(folder.join("sub/nested.txt"), "nested").unwrap();

        let scope = picked_scope(&folder);
        // On Unix, the picked folder's runtime scope rejects `.trash` directly
        // (`require_literal_leading_dot`), which is the bug this command fixes.
        #[cfg(unix)]
        assert!(!scope.is_allowed(folder.join(".trash/hello.md")));

        let dest1 = trash_in_folder(&folder, "hello.md", None, |p| scope.is_allowed(p), |_| false).unwrap();
        assert_eq!(dest1, folder.join(".trash/hello.md"));
        assert!(!folder.join("hello.md").exists());
        assert_eq!(fs::read_to_string(&dest1).unwrap(), "# Hello\n");

        // Second file with existing `.trash` directory.
        let dest2 = trash_in_folder(&folder, "sub/nested.txt", None, |p| scope.is_allowed(p), |_| false).unwrap();
        assert_eq!(dest2, folder.join(".trash/nested.txt"));
        assert!(!folder.join("sub/nested.txt").exists());
        assert_eq!(fs::read_to_string(&dest2).unwrap(), "nested");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn refuses_a_replacement_between_open_and_confirmation() {
        let folder = temp("replacement");
        let note = folder.join("note.md");
        fs::write(&note, "one").unwrap();
        let expected = file_identity(&note).unwrap();
        fs::rename(&note, folder.join("original.md")).unwrap();
        fs::write(&note, "two").unwrap();
        assert!(trash_in_folder(&folder, "note.md", Some(&expected), |_| true, |_| false).is_err());
        assert_eq!(fs::read_to_string(&note).unwrap(), "two");
        let fresh = file_identity(&note).unwrap();
        let dest = trash_in_folder(&folder, "note.md", Some(&fresh), |_| true, |_| false).unwrap();
        assert_eq!(fs::read_to_string(dest).unwrap(), "two");
        let _ = fs::remove_dir_all(folder);
    }

    #[test]
    fn suffixes_colliding_names_without_overwriting() {
        let base = temp("collide");
        let folder = base.join("Notes");
        fs::create_dir_all(folder.join(".trash")).unwrap();
        fs::write(folder.join(".trash/dup.md"), "first").unwrap();
        fs::write(folder.join(".trash/dup 2.md"), "second").unwrap();
        fs::write(folder.join("dup.md"), "third").unwrap();

        let scope = picked_scope(&folder);
        let dest = trash_in_folder(&folder, "dup.md", None, |p| scope.is_allowed(p), |_| false).unwrap();
        assert_eq!(dest, folder.join(".trash/dup 3.md"));
        assert_eq!(fs::read_to_string(folder.join(".trash/dup.md")).unwrap(), "first");
        assert_eq!(fs::read_to_string(folder.join(".trash/dup 2.md")).unwrap(), "second");
        assert_eq!(fs::read_to_string(&dest).unwrap(), "third");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn refuses_a_lone_opened_file_whose_parent_folder_was_not_picked() {
        let base = temp("lone");
        let folder = base.join("Notes");
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("lone.md");
        fs::write(&file, "keep me").unwrap();

        let app = tauri::test::mock_app();
        let scope = tauri::scope::fs::Scope::new(&app, &FsScope::default()).unwrap();
        scope.allow_file(&file).unwrap();

        let err = trash_in_folder(&folder, "lone.md", None, |p| scope.is_allowed(p), |_| false).unwrap_err();
        assert_eq!(err, "forbidden path");
        assert!(file.exists());
        assert!(!folder.join(".trash").exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn refuses_traversal_dots_non_note_extensions_and_denied_paths() {
        let base = temp("refuse");
        let folder = base.join("Notes");
        fs::create_dir_all(folder.join(".obsidian")).unwrap();
        fs::create_dir_all(folder.join("dir.md")).unwrap();
        fs::write(base.join("outside.md"), "outside").unwrap();
        fs::write(folder.join(".hidden.md"), "hidden").unwrap();
        fs::write(folder.join(".obsidian/a.md"), "obs").unwrap();
        fs::write(folder.join("script.sh"), "echo hi").unwrap();
        fs::write(folder.join("ok.md"), "ok").unwrap();

        let scope = picked_scope(&folder);
        for bad in ["", ".", "../outside.md", ".hidden.md", ".obsidian/a.md", "script.sh", "dir.md"] {
            assert!(
                trash_in_folder(&folder, bad, None, |p| scope.is_allowed(p), |_| false).is_err(),
                "expected refusal for {bad:?}"
            );
        }
        let abs = folder.join("ok.md");
        assert!(trash_in_folder(&folder, abs.to_str().unwrap(), None, |p| scope.is_allowed(p), |_| false).is_err());
        // Denied path refused even when inside the picked folder.
        assert!(trash_in_folder(&folder, "ok.md", None, |p| scope.is_allowed(p), |p| p == abs).is_err());
        assert!(abs.exists());

        // Relative root, root containing `..`, and a file passed as root are refused.
        assert_eq!(
            trash_in_folder(Path::new("relative/Notes"), "ok.md", None, |_| true, |_| false).unwrap_err(),
            "forbidden path"
        );
        assert_eq!(
            trash_in_folder(&folder.join("../Notes"), "ok.md", None, |_| true, |_| false).unwrap_err(),
            "forbidden path"
        );
        assert_eq!(
            trash_in_folder(&abs, "ok.md", None, |_| true, |_| false).unwrap_err(),
            "forbidden path"
        );

        #[cfg(windows)]
        {
            assert!(trash_in_folder(&folder, r"..\outside.md", None, |p| scope.is_allowed(p), |_| false).is_err());
            assert!(trash_in_folder(&folder, r"C:\Windows\win.txt", None, |p| scope.is_allowed(p), |_| false).is_err());
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_on_source_parent_or_trash_dir_and_preserves_dangling_dest() {
        let base = temp("links");
        let folder = base.join("Notes");
        let outside = base.join("Outside");
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.md"), "secret").unwrap();
        fs::write(folder.join("real.md"), "real").unwrap();

        std::os::unix::fs::symlink(outside.join("secret.md"), folder.join("link.md")).unwrap();
        std::os::unix::fs::symlink(&outside, folder.join("sub")).unwrap();

        let scope = picked_scope(&folder);
        assert!(trash_in_folder(&folder, "link.md", None, |p| scope.is_allowed(p), |_| false).is_err());
        assert!(trash_in_folder(&folder, "sub/secret.md", None, |p| scope.is_allowed(p), |_| false).is_err());

        // Symlinked `.trash` must be refused.
        std::os::unix::fs::symlink(&outside, folder.join(".trash")).unwrap();
        assert!(trash_in_folder(&folder, "real.md", None, |p| scope.is_allowed(p), |_| false).is_err());
        assert!(folder.join("real.md").exists());
        fs::remove_file(folder.join(".trash")).unwrap();

        // Regular file named `.trash` must be refused.
        fs::write(folder.join(".trash"), "not a dir").unwrap();
        assert!(trash_in_folder(&folder, "real.md", None, |p| scope.is_allowed(p), |_| false).is_err());
        fs::remove_file(folder.join(".trash")).unwrap();

        // Dangling symlink at `.trash/real.md` is not overwritten; move lands at `real 2.md`.
        fs::create_dir_all(folder.join(".trash")).unwrap();
        std::os::unix::fs::symlink("/nonexistent/target", folder.join(".trash/real.md")).unwrap();
        let dest = trash_in_folder(&folder, "real.md", None, |p| scope.is_allowed(p), |_| false).unwrap();
        assert_eq!(dest, folder.join(".trash/real 2.md"));
        assert!(fs::symlink_metadata(folder.join(".trash/real.md")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&dest).unwrap(), "real");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rename_fallback_suffixes_collisions_and_respects_deny_list() {
        let base = temp("rename-fallback");
        let trash = base.join(".trash");
        fs::create_dir_all(&trash).unwrap();
        fs::write(trash.join("note.md"), "existing").unwrap();
        let src = base.join("note.md");
        fs::write(&src, "moved").unwrap();

        let blocked = trash.join("note 2.md");
        assert_eq!(
            rename_if_free(&src, &trash, "note", ".md", "note 9999.md", |p| p == blocked).unwrap_err(),
            "forbidden path"
        );
        assert!(src.exists());

        let dest = rename_if_free(&src, &trash, "note", ".md", "note 9999.md", |_| false).unwrap();
        assert_eq!(dest, trash.join("note 2.md"));
        assert!(!src.exists());
        assert_eq!(fs::read_to_string(trash.join("note.md")).unwrap(), "existing");
        assert_eq!(fs::read_to_string(&dest).unwrap(), "moved");

        let _ = fs::remove_dir_all(&base);
    }
}
