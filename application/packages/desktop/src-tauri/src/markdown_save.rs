//! The file and its exact sibling already have grants. Keep the created
//! handle through replacement so a failed save can also be retried.

use crate::opened_file::{deny_scope, in_fs_scope, is_editable_text, DenyPath};
use same_file::Handle;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path};
use tauri::ipc::CommandScope;

fn owns_stage(path: &Path, created: &Handle) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.is_file())
        && Handle::from_path(path).is_ok_and(|current| &current == created)
}

fn replace(
    path: &Path,
    allowed: impl Fn(&Path) -> bool,
    write: impl FnOnce(&File) -> io::Result<()>,
    rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    let refused = || io::Error::from(ErrorKind::PermissionDenied);
    if !editable(path, &allowed) {
        return Err(refused());
    }
    let stage = path.with_added_extension("pn-tmp");
    if !allowed(&stage) {
        return Err(refused());
    }
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.permissions().readonly() {
        return Err(refused());
    }
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        options.mode(meta.permissions().mode() & 0o777);
    }
    // A collision or an unidentifiable handle gives us no cleanup rights.
    // Pinned by retry_with_only_the_picker_grants.
    let created = Handle::from_file(options.open(&stage)?)?;
    let result = write(created.as_file()).and_then(|()| {
        if !owns_stage(&stage, &created) {
            return Err(refused());
        }
        rename(&stage, path)
    });
    if result.is_err() && owns_stage(&stage, &created) {
        let _ = fs::remove_file(&stage);
    }
    result
}

fn editable(path: &Path, allowed: impl Fn(&Path) -> bool) -> bool {
    path.is_absolute()
        && !path.components().any(|c| c == Component::ParentDir)
        && path.to_str().is_some_and(is_editable_text)
        && allowed(path)
}

fn same_path(left: &Path, right: &Path, allowed: impl Fn(&Path) -> bool) -> io::Result<bool> {
    for path in [left, right] {
        if !editable(path, &allowed) || !path.symlink_metadata()?.is_file() {
            return Err(ErrorKind::PermissionDenied.into());
        }
    }
    same_file::is_same_file(left, right)
}

// The identifier lives only through an open or a confirmation. A replacement
// can preserve both the byte count and the modification time.
pub(crate) fn file_identity(path: &Path) -> io::Result<String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let handle = Handle::from_path(path)?;
    let mut hash = DefaultHasher::new();
    handle.hash(&mut hash);
    handle.as_file().metadata()?.created().ok().hash(&mut hash);
    Ok(format!("{:016x}", hash.finish()))
}

#[tauri::command(async)]
pub fn same_markdown_file(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    deny: CommandScope<DenyPath>,
    path: String,
    other: String,
    identity: Option<bool>,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("forbidden path".to_owned());
    }
    let denied = deny_scope(&app, &deny).ok_or_else(|| "forbidden path".to_owned())?;
    let allowed = |p: &Path| in_fs_scope(&app, p) && !denied.is_forbidden(p);
    let path = Path::new(&path);
    if identity == Some(true) {
        if !editable(path, allowed) || !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err("forbidden path".to_owned());
        }
        return file_identity(path).map(Into::into).map_err(|_| "failed".to_owned());
    }
    same_path(path, Path::new(&other), allowed).map(Into::into).map_err(|_| "failed".to_owned())
}

#[tauri::command(async)]
pub fn replace_markdown_file(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    deny: CommandScope<DenyPath>,
    path: String,
    text: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("forbidden path".to_owned());
    }
    let denied = deny_scope(&app, &deny).ok_or_else(|| "forbidden path".to_owned())?;
    replace(
        Path::new(&path),
        |p| in_fs_scope(&app, p) && !denied.is_forbidden(p),
        |mut file| {
            file.write_all(text.as_bytes())?;
            file.sync_all()
        },
        |a, b| fs::rename(a, b),
    )
    .map_err(|_| "failed".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell_gate::picker_staging;
    use tauri::utils::config::FsScope;

    #[test]
    fn compares_existing_granted_files_on_this_volume() {
        let dir = std::env::temp_dir().join(format!("pn-identity-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let note = dir.join("Note.md");
        let lower = dir.join("note.md");
        let other = dir.join("second.txt");
        fs::write(&note, "one").unwrap();
        fs::write(&other, "one").unwrap();
        let same = lower.exists();
        if !same {
            fs::write(&lower, "two").unwrap();
        }
        assert_eq!(same_path(&note, &lower, |_| true).unwrap(), same);
        assert!(!same_path(&note, &other, |_| true).unwrap());
        assert!(same_path(&note, &other, |p| p == note).is_err());
        assert!(same_path(&note, &other, |p| p == other).is_err());
        assert!(same_path(&note, &dir.join("missing.md"), |_| true).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn retry_with_only_the_picker_grants() {
        let dir = std::env::temp_dir().join(format!("pn-markdown-save-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let note = dir.join("picked.md");
        fs::write(&note, "first").unwrap();
        let stage = picker_staging(&note, false, |p| p.symlink_metadata().map(|_| ())).unwrap();
        let app = tauri::test::mock_app();
        let scope = tauri::scope::fs::Scope::new(&app, &FsScope::default()).unwrap();
        scope.allow_file(&note).unwrap();
        let allowed = |path: &Path| scope.is_allowed(path);
        assert!(replace(&note, allowed, |_| Ok(()), |a, b| fs::rename(a, b)).is_err());
        scope.allow_file(&stage).unwrap();
        assert!(!allowed(&dir.join("another.md")));
        let write = |mut file: &File| file.write_all(b"last");
        let rename = |a: &Path, b: &Path| fs::rename(a, b);
        let fail = |mut file: &File| {
            file.write_all(b"la")?;
            Err(ErrorKind::WriteZero.into())
        };
        assert!(replace(&note, allowed, fail, rename).is_err());
        assert!(!stage.exists());
        assert_eq!(fs::read_to_string(&note).unwrap(), "first");
        assert!(replace(&note, allowed, write, |_, _| Err(ErrorKind::PermissionDenied.into())).is_err());
        assert!(!stage.exists());
        assert_eq!(fs::read_to_string(&note).unwrap(), "first");
        replace(&note, allowed, write, rename).unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "last");
        assert!(!stage.exists());

        fs::write(&stage, "another file").unwrap();
        assert!(replace(&note, allowed, write, rename).is_err());
        assert_eq!(fs::read_to_string(&stage).unwrap(), "another file");
        fs::remove_file(&stage).unwrap();

        let moved = dir.join("moved");
        let swapped = |_: &File| {
            fs::rename(&stage, &moved)?;
            fs::write(&stage, "replacement")
        };
        assert!(replace(&note, allowed, swapped, rename).is_err());
        assert_eq!(fs::read_to_string(&stage).unwrap(), "replacement");
        assert_eq!(fs::read_to_string(&note).unwrap(), "last");
        fs::remove_dir_all(dir).unwrap();
    }
}
