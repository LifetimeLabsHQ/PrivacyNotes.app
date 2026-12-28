//! The live fs scope includes session-only folders. Only explicit durable
//! grants go into the saved scope, even when another file opens later.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf, MAIN_SEPARATOR};
use std::sync::Mutex;
use tauri::scope::fs::{Pattern, Scope};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_fs::FsExt;

/// tauri-plugin-persisted-scope's `SCOPE_STATE_FILENAME`, in the app data folder.
const STATE_FILE: &str = ".persisted-scope";

fn add_base(bases: &mut Vec<String>, path: &str) {
    bases.push(path.to_owned());
    if let Some(short) = path.strip_prefix(r"\\?\") {
        let name = short.strip_prefix(r"UNC\")
            .map_or_else(|| short.to_owned(), |unc| format!(r"\\{unc}"));
        bases.push(name);
    }
}

/// The patterns `allow_directory(folder, true)` adds, as the saved file spells
/// them: the folder and everything under it, as given and canonical, and the
/// Windows path without its `\\?\` prefix. `*` too, from a pick that was not
/// recursive.
pub fn grant_patterns(folder: &Path) -> Vec<String> {
    let path: PathBuf = folder.components().collect();
    let mut bases = Vec::new();
    add_base(&mut bases, &path.to_string_lossy());
    if let Ok(real) = path.canonicalize() {
        add_base(&mut bases, &real.to_string_lossy());
    }
    let mut out = Vec::new();
    for base in bases {
        let escaped = Pattern::escape(&base);
        let sep = if base.ends_with(MAIN_SEPARATOR) { String::new() } else { MAIN_SEPARATOR.to_string() };
        for pattern in [escaped.clone(), format!("{escaped}{sep}**"), format!("{escaped}{sep}*")] {
            if !out.contains(&pattern) {
                out.push(pattern);
            }
        }
    }
    out
}

// Bincode 1 writes a set in the same format as the plugin's Vec<String>.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Saved {
    allowed: BTreeSet<String>,
    forbidden: BTreeSet<String>,
}

static UPDATING: Mutex<()> = Mutex::new(());

struct StateFile(PathBuf);

impl Saved {
    fn remove(&mut self, drop: &[String], keep: &[String]) -> bool {
        let before = self.allowed.len();
        self.allowed.retain(|p| !drop.contains(p) || keep.contains(p));
        before != self.allowed.len()
    }
}

fn load(file: &Path) -> Result<Saved, String> {
    match std::fs::read(file) {
        Ok(bytes) => bincode::deserialize(&bytes).map_err(|_| "scope unreadable".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Saved::default()),
        Err(_) => Err("scope unreadable".into()),
    }
}

fn update(file: &Path, edit: impl FnOnce(&mut Saved) -> bool) -> Result<(), String> {
    let _guard = UPDATING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut saved = load(file)?;
    if !edit(&mut saved) {
        return Ok(());
    }
    let next = bincode::serialize(&saved).map_err(|_| "scope write failed")?;
    std::fs::create_dir_all(file.parent().ok_or("scope unavailable")?).map_err(|_| "scope unavailable")?;
    let staged = file.with_extension("pn-tmp");
    if std::fs::write(&staged, &next).and_then(|_| std::fs::rename(&staged, file)).is_err() {
        let _ = std::fs::remove_file(&staged);
        return Err("scope write failed".into());
    }
    if std::fs::read(file).ok() != Some(next) {
        return Err("scope changed".into());
    }
    Ok(())
}

fn rewrite(file: &Path, drop: &[String], keep: &[String]) -> Result<(), String> {
    update(file, |saved| saved.remove(drop, keep))
}

/// The folder stays reachable in memory until the app quits. Two picker
/// spellings can share canonical patterns, so keep the active folder's.
#[tauri::command]
pub fn forget_folder_scope(app: AppHandle, path: String, keep: Option<String>) -> Result<(), String> {
    let folder = Path::new(&path);
    if folder.as_os_str().is_empty() {
        return Err("invalid folder".into());
    }
    let file = app.try_state::<StateFile>().ok_or("scope unavailable")?;
    let active = keep.as_deref().map(|p| grant_patterns(Path::new(p))).unwrap_or_default();
    rewrite(&file.0, &grant_patterns(folder), &active)
}

fn grant(scope: &Scope, path: &Path, folder: Option<bool>) -> tauri::Result<()> {
    match folder {
        Some(recursive) => scope.allow_directory(path, recursive),
        None => scope.allow_file(path),
    }
}

// Build just this grant with Tauri's own path handling. A snapshot of the
// live scope would save unrelated session grants too (session_folder_stays_local).
fn remember<R: Runtime>(app: &AppHandle<R>, file: &Path, scope: &Scope, path: &Path, folder: Option<bool>) -> Result<(), String> {
    let one = Scope::new(app, &Default::default()).map_err(|_| "scope unavailable")?;
    grant(&one, path, folder).map_err(|_| "scope unavailable")?;
    update(file, |saved| {
        saved.allowed.extend(one.allowed_patterns().into_iter().map(|p| p.to_string()));
        saved.forbidden.extend(scope.forbidden_patterns().into_iter().map(|p| p.to_string()));
        true
    })
}

pub fn allow<R: Runtime>(app: &AppHandle<R>, scope: &Scope, path: &Path, folder: Option<bool>, session_only: bool) -> tauri::Result<()> {
    grant(scope, path, folder)?;
    if !session_only {
        if let Some(file) = app.try_state::<StateFile>() {
            let _ = remember(app, &file.0, scope, path, folder);
        }
    }
    Ok(())
}

// Only a raw wildcard component denotes a folder. Decode literal names once
// so [*] survives as itself (literal_wildcard_picks_restore_only_the_exact_file).
fn restore(scope: &Scope, saved: Saved) {
    let escapes = aho_corasick::AhoCorasick::new([
        r"[[]", r"[]]", r"[?]", r"[*]", r"\?\?", r"\\?\\?\", r"\\?\\\?\",
    ]).expect("fixed escape patterns");
    for (paths, allowed) in [(saved.allowed, true), (saved.forbidden, false)] {
        for pattern in paths {
            let folder = match pattern.rsplit_once(std::path::is_separator) {
                Some((_, "**")) => Some(true),
                Some((_, "*")) => Some(false),
                _ => None,
            };
            let pattern = escapes.replace_all(&pattern, &["[", "]", "?", "*", r"\?", r"\\?\", r"\\?\"]);
            let path = Path::new(&pattern);
            let result = if let Some(recursive) = folder {
                let folder = path.parent().unwrap_or(path);
                if allowed { scope.allow_directory(folder, recursive) } else { scope.forbid_directory(folder, recursive) }
            } else if allowed { scope.allow_file(path) } else { scope.forbid_file(path) };
            let _ = result;
        }
    }
}

pub fn restore_saved<R: Runtime>(app: &AppHandle<R>) {
    let (Some(scope), Ok(dir)) = (app.try_fs_scope(), app.path().app_data_dir()) else { return };
    let file = dir.join(STATE_FILE);
    let _ = scope.forbid_file(&file);
    restore_file(&scope, &file);
    app.manage(StateFile(file));
}

// A recursive pick has both a directory and an unescaped wildcard. A file
// grant has neither suffix, even for a literal asterisk in its name.
fn retire_legacy_folders(saved: &mut Saved) -> bool {
    let mut remove = BTreeSet::new();
    for pattern in &saved.allowed {
        let Some(prefix) = pattern.strip_suffix("**") else { continue };
        let Some(parent) = prefix.strip_suffix(MAIN_SEPARATOR) else { continue };
        let folder = if saved.allowed.contains(prefix) { prefix } else { parent };
        if saved.allowed.contains(folder) {
            remove.insert(pattern.clone());
            remove.insert(folder.to_owned());
        }
    }
    saved.allowed.retain(|p| !remove.contains(p));
    !remove.is_empty()
}

fn restore_file(scope: &Scope, file: &Path) {
    let marker = file.with_extension("folders-upgraded");
    if !marker.exists() && update(file, retire_legacy_folders).is_ok() {
        if let Some(dir) = marker.parent() {
            let _ = std::fs::create_dir_all(dir).and_then(|_| std::fs::File::create_new(marker));
        }
    }
    if let Ok(saved) = load(file) {
        restore(scope, saved);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn without(bytes: &[u8], drop: &[String], keep: &[String]) -> Option<Vec<u8>> {
        let mut saved: Saved = bincode::deserialize(bytes).ok()?;
        saved.remove(drop, keep);
        bincode::serialize(&saved).ok()
    }

    fn saved(allowed: &[&str], forbidden: &[&str]) -> Vec<u8> {
        bincode::serialize(&(allowed, forbidden)).unwrap()
    }

    fn read(bytes: &[u8]) -> (Vec<String>, Vec<String>) {
        bincode::deserialize(bytes).unwrap()
    }

    /// The patterns the fs scope itself adds for a pick, read back the way
    /// the persisted-scope plugin saves them (`Pattern::to_string`).
    fn scope_grant(folder: &Path) -> Vec<String> {
        let app = tauri::test::mock_app();
        let scope = tauri::scope::fs::Scope::new(&app, &Default::default()).unwrap();
        scope.allow_directory(folder, true).unwrap();
        scope.allowed_patterns().into_iter().map(|p| p.to_string()).collect()
    }

    #[cfg(unix)]
    #[test]
    fn literal_wildcard_picks_restore_only_the_exact_file() {
        let app = tauri::test::mock_app();
        let scope = || Scope::new(&app, &Default::default()).unwrap();
        let dir = std::env::temp_dir().join(format!("pn-literal-{}", std::process::id()));
        let file = dir.join(STATE_FILE);
        app.manage(StateFile(file.clone()));
        for name in ["*", "**", "[*]", "[*][*]", "[*]/note.md"] {
            let picked = dir.join(name);
            allow(app.handle(), &scope(), &picked, None, false).unwrap();
            let (fs, assets) = (scope(), scope());
            restore_file(&fs, &file);
            crate::asset_scope::copy(&fs, &assets);
            std::fs::remove_file(&file).unwrap();
            for grants in [fs, assets] {
                assert!(grants.is_allowed(&picked), "{name}");
                assert!(!grants.is_allowed(dir.join("other")), "{name}");
                assert!(!grants.is_allowed(dir.join("nested/other")), "{name}");
                assert_eq!(grants.is_allowed(dir.join("*")), name == "*");
            }
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_the_shared_patterns_after_reopening_a_saved_scope() {
        let retired = vec!["Shortcut/**".to_owned(), "Notes/**".to_owned()];
        let saved = saved(&["Shortcut/**", "Notes/**", "other"], &["private"]);
        let disk = without(&saved, &retired, &["Notes/**".to_owned()]).unwrap();
        let (allowed, denied) = read(&disk);
        assert_eq!(allowed, ["Notes/**", "other"]);
        assert_eq!(denied, ["private"]);
    }

    #[test]
    fn simplified_paths_cover_canonical_windows_names() {
        let mut paths = Vec::new();
        add_base(&mut paths, r"\\?\C:\Docs\Notes");
        add_base(&mut paths, r"\\?\UNC\host\Docs");
        assert!(paths.contains(&r"C:\Docs\Notes".to_owned()));
        assert!(paths.contains(&r"\\host\Docs".to_owned()));
    }

    #[test]
    fn failed_rewrite_is_reported_for_retry() {
        let dir = std::env::temp_dir().join(format!("folder-retry-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(STATE_FILE);
        std::fs::write(&file, [1, 2, 3]).unwrap();
        let drop = vec!["/Docs/**".to_owned()];
        assert!(rewrite(&file, &drop, &[]).is_err());
        let saved = saved(&["/Docs/**"], &["/Private/**"]);
        std::fs::write(&file, &saved).unwrap();
        std::fs::create_dir(file.with_extension("pn-tmp")).unwrap();
        assert!(rewrite(&file, &drop, &[]).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), saved);
        std::fs::remove_dir(file.with_extension("pn-tmp")).unwrap();
        rewrite(&file, &drop, &[]).unwrap();
        assert_eq!(read(&std::fs::read(&file).unwrap()), (vec![], vec!["/Private/**".to_owned()]));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn names_every_pattern_the_picker_grants() {
        let dir = std::env::temp_dir().join("pn folder [scope] test");
        std::fs::create_dir_all(&dir).unwrap();
        let ours = grant_patterns(&dir);
        for pattern in scope_grant(&dir) {
            assert!(ours.contains(&pattern), "{pattern} is not taken back");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drops_the_folder_and_keeps_everything_else() {
        let folder = Path::new("/Users/someone/Notes");
        let drop = grant_patterns(folder);
        let file = saved(
            &["/Users/someone/Notes", "/Users/someone/Notes/**", "/Users/someone/Other/**", "/Users/someone/Notes/opened.md"],
            &["/Users/someone/.persisted-scope"],
        );
        let (allowed, forbidden) = read(&without(&file, &drop, &[]).unwrap());
        assert_eq!(allowed, ["/Users/someone/Notes/opened.md", "/Users/someone/Other/**"]);
        assert_eq!(forbidden, ["/Users/someone/.persisted-scope"]);
    }

    #[test]
    fn leaves_a_file_it_cannot_read() {
        assert_eq!(without(&[1, 2, 3], &grant_patterns(Path::new("/x")), &[]), None);
        let mut cut = saved(&["/x"], &[]);
        cut.truncate(cut.len() - 1);
        assert_eq!(without(&cut, &grant_patterns(Path::new("/x")), &[]), None);
    }

    #[test]
    fn upgrade_retires_recursive_picks_once_and_preserves_files() {
        let dir = std::env::temp_dir().join(format!("pn-folder-upgrade-{}", std::process::id()));
        let former = dir.join("Archive [old]");
        let current = dir.join("Current");
        std::fs::create_dir_all(&former).unwrap();
        std::fs::create_dir_all(&current).unwrap();
        let file = dir.join(STATE_FILE);
        let app = tauri::test::mock_app();
        app.manage(StateFile(file.clone()));
        let grants = Scope::new(&app, &Default::default()).unwrap();
        let inside = former.join("picked.md");
        let staging = former.join("picked.md.pn-tmp");
        let other = dir.join("Other.txt");
        for path in [&inside, &staging, &other] {
            grants.allow_file(path).unwrap();
        }
        let exact: BTreeSet<_> = grants.allowed_patterns().iter().map(ToString::to_string).collect();
        for path in [&former, &current] {
            grants.allow_directory(path, true).unwrap();
        }
        let allowed: Vec<_> = grants.allowed_patterns().iter().map(ToString::to_string).collect();
        let old = bincode::serialize(&(allowed, vec!["private".to_owned()])).unwrap();
        std::fs::write(&file, old).unwrap();
        let live = Scope::new(&app, &Default::default()).unwrap();
        restore_file(&live, &file);
        assert!(!live.is_allowed(former.join("other.md")));
        assert!(!live.is_allowed(current.join("other.md")));
        assert!(live.is_allowed(&inside) && live.is_allowed(&staging) && live.is_allowed(&other));
        let (left, denied) = read(&std::fs::read(&file).unwrap());
        assert_eq!(left, exact.into_iter().collect::<Vec<_>>());
        assert_eq!(denied, ["private"]);
        allow(app.handle(), &live, &current, Some(true), false).unwrap();
        let fresh = Scope::new(&app, &Default::default()).unwrap();
        restore_file(&fresh, &file);
        assert!(fresh.is_allowed(current.join("after.md")));
        assert!(!fresh.is_allowed(former.join("after.md")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn upgrade_retries_after_a_failed_scope_rewrite() {
        let dir = std::env::temp_dir().join(format!("pn-upgrade-retry-{}", std::process::id()));
        let file = dir.join(STATE_FILE);
        let staged = file.with_extension("pn-tmp");
        std::fs::create_dir_all(&staged).unwrap();
        let old = bincode::serialize(&(scope_grant(&dir), Vec::<String>::new())).unwrap();
        std::fs::write(&file, &old).unwrap();
        let app = tauri::test::mock_app();
        let scope = || Scope::new(&app, &Default::default()).unwrap();
        restore_file(&scope(), &file);
        assert_eq!(std::fs::read(&file).unwrap(), old);
        std::fs::remove_dir(staged).unwrap();
        let fresh = scope();
        restore_file(&fresh, &file);
        assert!(!fresh.is_allowed(dir.join("note.md")));
        assert!(load(&file).unwrap().allowed.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn session_folder_stays_local() {
        let dir = std::env::temp_dir().join(format!("pn-folder-session-{}", std::process::id()));
        let trusted = dir.join("Existing [notes]");
        let temporary = dir.join("Temporary");
        let other = dir.join("Opened.md");
        std::fs::create_dir_all(&trusted).unwrap();
        std::fs::create_dir_all(&temporary).unwrap();
        let file = dir.join(STATE_FILE);
        let app = tauri::test::mock_app();
        app.manage(StateFile(file.clone()));
        let live = Scope::new(&app, &Default::default()).unwrap();
        restore_file(&live, &file);
        let old = bincode::serialize(&(scope_grant(&trusted), vec!["private".to_owned()])).unwrap();
        std::fs::write(&file, &old).unwrap();
        restore_file(&live, &file);
        assert!(live.is_allowed(trusted.join("before.md")));
        allow(app.handle(), &live, &temporary, Some(true), true).unwrap();
        assert!(live.is_allowed(temporary.join("sub/note.md")));
        assert_eq!(std::fs::read(&file).unwrap(), old);
        allow(app.handle(), &live, &other, None, false).unwrap();
        let (allowed, denied) = read(&std::fs::read(&file).unwrap());
        assert!(denied.contains(&"private".to_owned()));
        assert!(allowed.iter().all(|p| !p.contains("Temporary")));
        let fresh = Scope::new(&app, &Default::default()).unwrap();
        restore_file(&fresh, &file);
        assert!(fresh.is_allowed(trusted.join("after.md")));
        assert!(fresh.is_allowed(&other));
        assert!(!fresh.is_allowed(temporary.join("sub/note.md")));
        allow(app.handle(), &live, &temporary, Some(true), false).unwrap();
        restore_file(&fresh, &file);
        assert!(fresh.is_allowed(temporary.join("sub/note.md")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rewrites_the_saved_file_and_a_new_pick_keeps_the_folder() {
        let dir = std::env::temp_dir().join(format!("pn-folder-scope-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(STATE_FILE);
        let folder = dir.join("Notes");
        std::fs::create_dir_all(&folder).unwrap();
        let mut allowed = scope_grant(&folder);
        allowed.push("/elsewhere/**".to_owned());
        let allowed: Vec<&str> = allowed.iter().map(String::as_str).collect();
        std::fs::write(&file, saved(&allowed, &[])).unwrap();

        rewrite(&file, &grant_patterns(&folder), &[]).unwrap();
        let (left, _) = read(&std::fs::read(&file).unwrap());
        assert_eq!(left, ["/elsewhere/**"]);
        assert!(!file.with_extension("pn-tmp").exists(), "no staged file is left");

        let app = tauri::test::mock_app();
        app.manage(StateFile(file.clone()));
        let scope = Scope::new(&app, &Default::default()).unwrap();
        allow(app.handle(), &scope, &folder, Some(true), false).unwrap();
        let restored = load(&file).unwrap();
        for pattern in scope_grant(&folder) {
            assert!(restored.allowed.contains(&pattern));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
