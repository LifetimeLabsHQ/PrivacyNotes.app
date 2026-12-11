//! Pre-builder launch hygiene and single-instance socket rendezvous verification.

/// A second launch that asks for the Ninja box. Never one that carries the
/// app's own scheme: on Windows the single-instance forwarder joins argv with
/// a pipe and splits it again, so the link `privacynotes:x|--ninja` arrives
/// as two arguments, the second of them `--ninja` (beta issue 166).
#[cfg(desktop)]
pub(crate) fn wants_ninja_box(args: &[String]) -> bool {
    crate::ninja::wants_box(args) && !crate::opened_file::carries_app_link(args)
}

/// Whether the process holding the single-instance rendezvous is this app.
///
/// The desktop app answers "am I already running?" by seeing whether anything
/// replies at a meeting point, and on macOS that meeting point is a Unix
/// socket. The patched plugin (`patches/tauri-plugin-single-instance`, beta
/// #174) keeps it in this user's own app data folder,
/// `~/Library/Application Support/<identifier>/si.sock`, not in `/tmp`, which
/// every account on the machine can write to. This check stays as a second
/// line: the plugin's rule is that whatever replies there IS
/// the running app: it hands that listener this launch's arguments and its
/// working directory, then exits. So anything that gets there first stops the
/// app from ever starting and reads the path of the file somebody tried to
/// open with it.
///
/// Two questions, because one test cannot answer both. A socket owned by
/// another account is not ours and never can be, since nobody else can create
/// one owned by us. A socket owned by THIS user still proves nothing, because
/// a program running as the person owns whatever it creates, so the listener
/// is asked which executable it is and the answer has to be this one.
///
/// The order matters. Nothing there at all means the plugin creates the
/// socket and owns it. A socket nothing listens on is a leftover from a
/// crash, which the plugin removes before taking the rendezvous over. Past
/// that point something is listening, and anything short of proof is refused:
/// the plugin stays unregistered and the app starts. Losing second-launch
/// forwarding for one run is a far smaller cost than a run that never
/// happens.
///
/// The connection this makes carries nothing. Arguments and the working
/// directory travel on the plugin's own connect, which happens after this has
/// decided, so a listener that fails the test learns only that somebody
/// looked.
#[cfg(all(desktop, target_os = "macos"))]
pub(crate) fn rendezvous_is_ours(config: &tauri::Config) -> bool {
    let Some(home) = std::env::var_os("HOME") else { return false };
    let socket = std::path::Path::new(&home)
        .join("Library/Application Support")
        .join(&config.identifier)
        .join("si.sock");
    rendezvous_holder_matches(
        &socket.to_string_lossy(),
        std::env::current_exe()
            .and_then(std::fs::canonicalize)
            .ok(),
    )
}

/// The decision itself, with both of its inputs handed in so a test can put
/// a real socket at a real path and ask about a real process.
#[cfg(all(desktop, target_os = "macos"))]
fn rendezvous_holder_matches(path: &str, expected: Option<std::path::PathBuf>) -> bool {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    use std::os::unix::io::AsRawFd;
    use std::os::unix::net::UnixStream;

    match std::fs::symlink_metadata(path) {
        Err(_) => return true,
        Ok(meta) => {
            // SAFETY: libc::geteuid takes no pointers, cannot fail, and is thread-safe.
            if !meta.file_type().is_socket() || meta.uid() != unsafe { libc::geteuid() } {
                return false;
            }
        }
    }

    let Ok(stream) = UnixStream::connect(path) else {
        return true;
    };

    let mut pid: libc::pid_t = 0;
    let mut len = std::mem::size_of::<libc::pid_t>() as libc::socklen_t;
    // SAFETY: stream is a live Unix socket fd; pid and len are valid stack out-pointers matching LOCAL_PEERPID.
    let asked = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_LOCAL,
            libc::LOCAL_PEERPID,
            std::ptr::addr_of_mut!(pid).cast(),
            &mut len,
        )
    };
    if asked != 0 || pid <= 0 {
        return false;
    }

    let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: buf has PROC_PIDPATHINFO_MAXSIZE writable bytes and its exact length is passed to proc_pidpath.
    let written =
        unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), buf.len() as u32) };
    if written <= 0 {
        return false;
    }
    buf.truncate(written as usize);

    // Both sides are resolved before they are compared, so one of them
    // arriving through a symbolic link cannot read as a different program.
    let peer = String::from_utf8(buf)
        .ok()
        .and_then(|p| std::fs::canonicalize(p).ok());
    peer.is_some() && peer == expected
}

/// Linux keeps the rendezvous on the session bus and Windows in a named
/// mutex, and neither is reachable from another account, so there is nothing
/// here to check.
#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn rendezvous_is_ours(_config: &tauri::Config) -> bool {
    true
}

/// True when NVIDIA's own kernel driver is loaded (the closed one or the
/// open one: both are the `nvidia` module, and both pair with NVIDIA's EGL).
/// nouveau is not it: that is Mesa, like AMD and Intel.
#[cfg(any(target_os = "linux", test))]
fn nvidia_driver_loaded_at(path_exists: impl Fn(&std::path::Path) -> bool) -> bool {
    path_exists(std::path::Path::new("/sys/module/nvidia"))
        || path_exists(std::path::Path::new("/proc/driver/nvidia/version"))
}

/// True when the Linux app should disable WebKitGTK's DMA-BUF renderer at
/// launch (#806): only when NVIDIA's own driver is loaded and the user has
/// not explicitly set `WEBKIT_DISABLE_DMABUF_RENDERER`. Everywhere else
/// (AMD, Intel, Mesa/nouveau) keeps DMA-BUF on so frames stay off the CPU.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn should_disable_dmabuf(
    existing_env: Option<&std::ffi::OsStr>,
    path_exists: impl Fn(&std::path::Path) -> bool,
) -> bool {
    existing_env.is_none() && nvidia_driver_loaded_at(path_exists)
}

/// True when the Linux app should set `GTK_USE_PORTAL=1` at launch (#1250),
/// so GTK hands its file dialogs to the XDG desktop portal and the person
/// gets their desktop's own picker (KDE's on Plasma, GNOME's on GNOME). Only
/// when the user has not set the variable, and only when a running portal
/// offers a file chooser: the AppImage's GTK 3.24.33 does not fall back when
/// the portal call fails, it cancels the dialog, so without one an attach
/// button would do nothing. The portal is asked only when the variable is
/// unset.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn should_use_portal(
    existing_env: Option<&std::ffi::OsStr>,
    file_chooser_portal_running: impl FnOnce() -> bool,
) -> bool {
    existing_env.is_none() && file_chooser_portal_running()
}

/// Whether the XDG desktop portal runs on the session bus and offers a file
/// chooser: the `version` property of `org.freedesktop.portal.FileChooser`,
/// which xdg-desktop-portal exports only when one of its backends implements
/// it. The call never starts the portal and gives up after 500 ms, so a
/// missing or stuck portal costs the launch at most that and leaves GTK's own
/// dialog in place.
#[cfg(target_os = "linux")]
pub(crate) fn file_chooser_portal_running() -> bool {
    use zbus::blocking::{connection, proxy, Proxy};
    use zbus::proxy::{CacheProperties, MethodFlags};
    use zbus::zvariant::OwnedValue;

    let ask = || -> zbus::Result<bool> {
        let conn = connection::Builder::session()?
            .method_timeout(std::time::Duration::from_millis(500))
            .build()?;
        let properties: Proxy = proxy::Builder::new(&conn)
            .destination("org.freedesktop.portal.Desktop")?
            .path("/org/freedesktop/portal/desktop")?
            .interface("org.freedesktop.DBus.Properties")?
            .cache_properties(CacheProperties::No)
            .build()?;
        let version: Option<OwnedValue> = properties.call_with_flags(
            "Get",
            MethodFlags::NoAutoStart.into(),
            &("org.freedesktop.portal.FileChooser", "version"),
        )?;
        Ok(version.is_some_and(|v| u32::try_from(v).is_ok_and(|v| v >= 1)))
    };
    ask().unwrap_or(false)
}

/// The arguments to restart with when a launch argument after argv[0] is
/// not valid Unicode, or None when there is nothing to drop.
///
/// argv[0] is never examined. Every argument a restart passes on is a
/// `String`, so the restarted process always gets None here and a restart
/// can never lead to another.
#[cfg(all(desktop, unix))]
pub(crate) fn restart_without_non_unicode_args(
    args: impl Iterator<Item = std::ffi::OsString>,
) -> Option<Vec<String>> {
    let mut kept = Vec::new();
    let mut dropped = false;
    for arg in args.skip(1) {
        match arg.into_string() {
            Ok(arg) => kept.push(arg),
            Err(_) => dropped = true,
        }
    }
    dropped.then_some(kept)
}

/// The rendezvous decision, every branch of it, against real sockets in a
/// real directory and a real listening process.
///
/// The positive case is the one worth having: the listener is this test
/// binary, so the peer the kernel names IS the executable asked about, which
/// is the same proof the app makes of a running copy of itself.
#[cfg(test)]
#[cfg(all(desktop, target_os = "macos"))]
mod rendezvous_tests {
    use super::rendezvous_holder_matches;
    use std::os::unix::net::UnixListener;
    use std::path::PathBuf;

    fn me() -> Option<PathBuf> {
        std::env::current_exe().and_then(std::fs::canonicalize).ok()
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join("pn-rendezvous-tests");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn nothing_there_is_ours_to_take() {
        let path = scratch("absent.sock");
        assert!(rendezvous_holder_matches(path.to_str().unwrap(), me()));
    }

    #[test]
    fn a_plain_file_is_not_a_rendezvous() {
        let path = scratch("plain");
        std::fs::write(&path, b"").unwrap();
        assert!(!rendezvous_holder_matches(path.to_str().unwrap(), me()));
    }

    #[test]
    fn a_symbolic_link_is_not_a_rendezvous() {
        let target = scratch("link-target.sock");
        let link = scratch("link");
        let _listener = UnixListener::bind(&target).unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        // The link points at a socket this process is listening on, so only
        // reading the link itself rather than its target refuses it.
        assert!(!rendezvous_holder_matches(link.to_str().unwrap(), me()));
    }

    #[test]
    fn a_socket_nobody_listens_on_is_a_leftover() {
        let path = scratch("stale.sock");
        drop(UnixListener::bind(&path).unwrap());
        // The file outlives the listener, and the plugin removes it before it
        // takes the rendezvous over.
        assert!(rendezvous_holder_matches(path.to_str().unwrap(), me()));
    }

    #[test]
    fn a_listener_that_is_this_executable_is_ours() {
        let path = scratch("live.sock");
        let _listener = UnixListener::bind(&path).unwrap();
        assert!(rendezvous_holder_matches(path.to_str().unwrap(), me()));
    }

    #[test]
    fn a_listener_that_is_another_executable_is_not() {
        let path = scratch("impostor.sock");
        let _listener = UnixListener::bind(&path).unwrap();
        assert!(!rendezvous_holder_matches(
            path.to_str().unwrap(),
            Some(PathBuf::from("/bin/sh")),
        ));
    }

    #[test]
    fn an_unknowable_executable_is_not_ours() {
        let path = scratch("unknown.sock");
        let _listener = UnixListener::bind(&path).unwrap();
        // Nothing to compare against is not the same as a match, and the
        // wrong answer here hands a stranger this launch's arguments.
        assert!(!rendezvous_holder_matches(path.to_str().unwrap(), None));
    }
}

#[cfg(test)]
#[cfg(desktop)]
mod tests {
    use super::*;
    /// What `readDir` reports for a symlink, which is the fact the folder
    /// scan's refusal rests on.
    ///
    /// The plugin derives `isFile`, `isDirectory` and `isSymlink` from one
    /// `DirEntry::file_type()` call and returns false for all three when it
    /// cannot stat the entry (tauri-plugin-fs-2.6.0/src/commands.rs:486-499).
    /// `file_type()` does not traverse a link, so a link reports itself
    /// rather than its target - which is why the frontend asks for a proven
    /// file rather than for "not a symlink". Asserted against a real link on
    /// a real filesystem, because it is an operating-system behaviour and
    /// the whole guard depends on it.
    #[test]
    fn a_symlink_reports_itself_and_not_its_target() {
        let dir = std::env::temp_dir().join("pn-symlink-filetype-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("target.md");
        std::fs::write(&target, "real bytes").unwrap();
        let link = dir.join("link.md");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &link).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(&target, &link).unwrap();

        let mut seen = 0;
        for entry in std::fs::read_dir(&dir).unwrap() {
            let entry = entry.unwrap();
            let file_type = entry.file_type().unwrap();
            match entry.file_name().to_str().unwrap() {
                "target.md" => {
                    assert!(file_type.is_file());
                    assert!(!file_type.is_symlink());
                    seen += 1;
                }
                "link.md" => {
                    // The two the scan reads: a link is not a file, so asking
                    // for a proven file refuses it.
                    assert!(file_type.is_symlink());
                    assert!(!file_type.is_file());
                    assert!(!file_type.is_dir());
                    seen += 1;
                }
                other => panic!("unexpected entry {other}"),
            }
        }
        assert_eq!(seen, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The restart decision `run()` acts on before the builder exists, one
    /// case per outcome.
    #[cfg(unix)]
    #[test]
    fn a_restart_drops_only_non_unicode_arguments_after_argv_zero() {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;

        // argv[0] is never examined, so a restart cannot lead to another.
        assert_eq!(
            restart_without_non_unicode_args(
                [OsString::from_vec(b"/opt/caf\xe9/privacynotes".to_vec())].into_iter(),
            ),
            None,
        );
        // The argument that will not convert is dropped, argv[0] is not
        // passed on, and the rest keep their order.
        assert_eq!(
            restart_without_non_unicode_args(
                [
                    OsString::from("/usr/bin/privacynotes"),
                    OsString::from_vec(b"/home/anna/caf\xe9.md".to_vec()),
                    OsString::from("/home/wang/文档/note.md"),
                    OsString::from("/home/anna/second.md"),
                ]
                .into_iter(),
            ),
            Some(vec![
                "/home/wang/文档/note.md".to_string(),
                "/home/anna/second.md".to_string(),
            ]),
        );
        // Nothing to drop, no restart.
        assert_eq!(
            restart_without_non_unicode_args(
                [
                    OsString::from("/usr/bin/privacynotes"),
                    OsString::from("/home/wang/文档/note.md"),
                ]
                .into_iter(),
            ),
            None,
        );
    }

    /// Beta issue 166: a link that the Windows forwarder split into two
    /// arguments must not open the Ninja box. The Wayland key still does.
    #[test]
    fn a_split_link_never_opens_the_ninja_box() {
        let argv = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(wants_ninja_box(&argv(&["privacynotes", "--ninja"])));
        assert!(!wants_ninja_box(&argv(&["privacynotes", "privacynotes:x", "--ninja"])));
        assert!(!wants_ninja_box(&argv(&["privacynotes", "PRIVACYNOTES://x", "--ninja"])));
        assert!(!wants_ninja_box(&argv(&["privacynotes", "notes.md"])));
    }

    /// Issue #806: disabling DMA-BUF globally falls back to CPU frame copies
    /// and makes the Linux app stutter on AMD/Intel GPUs. Only NVIDIA's own
    /// kernel driver should disable it, and a user-supplied env value always wins.
    #[test]
    fn dmabuf_renderer_stays_enabled_unless_nvidia_driver_is_loaded() {
        use std::ffi::OsStr;
        use std::path::Path;

        let none = |_: &Path| false;
        let sys_nvidia = |p: &Path| p == Path::new("/sys/module/nvidia");
        let proc_nvidia = |p: &Path| p == Path::new("/proc/driver/nvidia/version");
        let nouveau_only = |p: &Path| p == Path::new("/sys/module/nouveau");

        // AMD, Intel, and Mesa/nouveau keep the fast DMA-BUF path.
        assert!(!should_disable_dmabuf(None, none));
        assert!(!should_disable_dmabuf(None, nouveau_only));

        // NVIDIA's kernel driver disables DMA-BUF unless the user overrides it.
        assert!(should_disable_dmabuf(None, sys_nvidia));
        assert!(should_disable_dmabuf(None, proc_nvidia));

        // User-supplied env value always wins (0, 1, or even empty).
        assert!(!should_disable_dmabuf(Some(OsStr::new("0")), sys_nvidia));
        assert!(!should_disable_dmabuf(Some(OsStr::new("1")), sys_nvidia));
        assert!(!should_disable_dmabuf(Some(OsStr::new("")), proc_nvidia));
    }

    /// Issue #1250: the desktop's own file picker through the XDG portal,
    /// only when a portal offers one (GTK 3.24.33 cancels a dialog whose
    /// portal call fails), and a value the user set always wins without the
    /// portal being asked.
    #[test]
    fn file_dialogs_use_the_portal_only_when_one_runs_and_the_user_did_not_choose() {
        use std::ffi::OsStr;

        let never_asked = || -> bool { panic!("the portal must not be asked") };

        assert!(should_use_portal(None, || true));
        assert!(!should_use_portal(None, || false));

        assert!(!should_use_portal(Some(OsStr::new("0")), never_asked));
        assert!(!should_use_portal(Some(OsStr::new("1")), never_asked));
        assert!(!should_use_portal(Some(OsStr::new("")), never_asked));
    }
}
