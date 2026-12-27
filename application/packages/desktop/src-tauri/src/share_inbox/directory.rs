//! All names below the inbox and catalog are single components from readdir,
//! UUID validation or constants. Keep the directory open across each operation.
//! Tests: share_inbox::tests::requires_real_inbox_and_metadata_directories.
use std::fs::File;
use std::io::{self, Write};
use std::path::Path;

#[cfg(unix)]
use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd};

pub(crate) struct Dir {
    #[cfg(unix)]
    pub file: File,
    #[cfg(not(unix))]
    path: std::path::PathBuf,
}

pub(crate) struct Regular {
    pub len: u64,
    #[cfg(unix)]
    pub dev: u64,
    #[cfg(unix)]
    pub ino: u64,
    pub revision: String,
}

#[cfg(unix)]
fn name_of(name: &str) -> io::Result<std::ffi::CString> {
    if name.is_empty() || matches!(name, "." | "..") || name.contains('/') {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(std::ffi::CString::new(name)?)
}

#[cfg(unix)]
const DIRECTORY: i32 = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW;

impl Dir {
    pub fn open(path: &Path) -> io::Result<Self> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let file = File::options().read(true).custom_flags(DIRECTORY).open(path)?;
            Ok(Self { file })
        }
        #[cfg(not(unix))]
        {
            if !path.symlink_metadata()?.is_dir() {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            Ok(Self { path: path.to_owned() })
        }
    }

    #[cfg(unix)]
    fn open_at(&self, name: &str, flags: i32) -> io::Result<File> {
        let name = name_of(name)?;
        // SAFETY: the borrowed directory and NUL-terminated name live through openat.
        let fd = unsafe {
            libc::openat(self.file.as_raw_fd(), name.as_ptr(),
                flags | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK, 0o600 as libc::c_int)
        };
        if fd < 0 { return Err(io::Error::last_os_error()); }
        // SAFETY: openat gave us sole ownership of this descriptor.
        Ok(unsafe { File::from_raw_fd(fd) })
    }

    pub fn child(&self, name: &str) -> io::Result<Self> {
        #[cfg(unix)]
        return Ok(Self { file: self.open_at(name, DIRECTORY)? });
        #[cfg(not(unix))]
        Self::open(&self.path.join(name))
    }

    pub fn read(&self, name: &str) -> io::Result<File> {
        #[cfg(unix)]
        return self.open_at(name, libc::O_RDONLY);
        #[cfg(not(unix))]
        File::open(self.path.join(name))
    }

    #[cfg(unix)]
    pub fn stat(&self, name: &str) -> io::Result<libc::stat> {
        let name = name_of(name)?;
        let mut result = std::mem::MaybeUninit::uninit();
        // SAFETY: fstatat initializes the output on success and borrows both inputs.
        unsafe {
            if libc::fstatat(self.file.as_raw_fd(), name.as_ptr(), result.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(result.assume_init())
        }
    }

    #[cfg(not(unix))]
    pub fn stat(&self, name: &str) -> io::Result<std::fs::Metadata> {
        self.path.join(name).symlink_metadata()
    }

    pub fn regular(&self, name: &str) -> io::Result<Option<Regular>> {
        let meta = self.stat(name)?;
        // Each IPC read reopens the file. A replacement or a rewrite must
        // invalidate an in-progress read, even if the length did not change.
        #[cfg(unix)]
        // st_mode is u32 on 32-bit Android while S_IFMT/S_IFREG are mode_t (u16).
        return Ok((u64::from(meta.st_mode) & u64::from(libc::S_IFMT) == u64::from(libc::S_IFREG)).then(|| Regular {
            len: meta.st_size as u64,
            dev: meta.st_dev as u64,
            ino: meta.st_ino,
            revision: format!("{}:{}:{}:{}:{}:{}:{}", meta.st_dev, meta.st_ino, meta.st_size,
                meta.st_mtime, meta.st_mtime_nsec, meta.st_ctime, meta.st_ctime_nsec),
        }));
        #[cfg(not(unix))]
        Ok(meta.is_file().then(|| Regular {
            len: meta.len(),
            revision: format!("{}:{:?}", meta.len(), meta.modified().ok()),
        }))
    }

    pub fn old(&self, name: &str) -> bool {
        let Ok(meta) = self.stat(name) else { return false };
        #[cfg(unix)]
        let modified = std::time::UNIX_EPOCH.checked_add(std::time::Duration::from_secs(meta.st_mtime as u64));
        #[cfg(not(unix))]
        let modified = meta.modified().ok();
        modified.and_then(|t| t.elapsed().ok()).is_some_and(|age| age > super::STALE_TMP)
    }

    pub fn names(&self, limit: usize) -> io::Result<Vec<String>> {
        Stream::open(self)?.next_names(limit)
    }

    pub fn unlink(&self, name: &str, dir: bool) -> io::Result<()> {
        #[cfg(unix)]
        {
            let name = name_of(name)?;
            let flag = if dir { libc::AT_REMOVEDIR } else { 0 };
            // SAFETY: name and directory live through unlinkat.
            if unsafe { libc::unlinkat(self.file.as_raw_fd(), name.as_ptr(), flag) } != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
        #[cfg(not(unix))]
        if dir { std::fs::remove_dir(self.path.join(name)) } else { std::fs::remove_file(self.path.join(name)) }
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        self.remove_tree(name, 0)
    }

    fn remove_tree(&self, name: &str, depth: usize) -> io::Result<()> {
        if depth > 32 { return Err(io::ErrorKind::InvalidData.into()); }
        if let Ok(dir) = self.child(name) {
            for child in dir.names(usize::MAX)? {
                dir.remove_tree(&child, depth + 1)?;
            }
            self.unlink(name, true)
        } else {
            self.unlink(name, false)
        }
    }

    pub fn clear_staging(&self) -> io::Result<()> {
        self.clear_staging_with_prefix(".share-")
    }

    pub fn clear_staging_with_prefix(&self, prefix: &str) -> io::Result<()> {
        let mut failed = false;
        for name in self.names(usize::MAX)? {
            let nonce = name.strip_prefix(prefix).and_then(|s| s.strip_suffix(".tmp"));
            if nonce.is_some_and(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit())) {
                failed |= super::removal_failed(self.unlink(&name, false));
            }
        }
        if failed { Err(io::ErrorKind::Other.into()) } else { Ok(()) }
    }

    pub fn replace(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        self.replace_with_prefix(name, bytes, ".share-")
    }

    pub fn replace_with_prefix(&self, name: &str, bytes: &[u8], prefix: &str) -> io::Result<()> {
        use ring::rand::{SecureRandom, SystemRandom};
        let mut nonce = [0u8; 16];
        SystemRandom::new().fill(&mut nonce).map_err(|_| io::ErrorKind::Other)?;
        let tmp = format!("{prefix}{:032x}.tmp", u128::from_ne_bytes(nonce));
        #[cfg(unix)]
        let mut file = self.open_at(&tmp, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL)?;
        #[cfg(not(unix))]
        let mut file = File::create_new(self.path.join(&tmp))?;
        let mut write = || -> io::Result<()> {
            #[cfg(target_os = "ios")]
            super::catalog::protect_complete_ios(&file)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            #[cfg(unix)]
            {
                let fd = self.file.as_raw_fd();
                let (from, to) = (name_of(&tmp)?, name_of(name)?);
                // SAFETY: both names and the common directory live through renameat.
                if unsafe { libc::renameat(fd, from.as_ptr(), fd, to.as_ptr()) } != 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            }
            #[cfg(not(unix))]
            std::fs::rename(self.path.join(&tmp), self.path.join(name))
        };
        let result = write();
        if result.is_err() { let _ = self.unlink(&tmp, false); }
        result
    }
}

#[cfg(unix)]
pub(super) struct Stream(*mut libc::DIR);

// SAFETY: the stream has one owner. Only &mut self advances it, under the
// inbox mutex when shared. No dirent or pointer escapes the call.
#[cfg(unix)]
unsafe impl Send for Stream {}

#[cfg(unix)]
impl Drop for Stream {
    fn drop(&mut self) {
        // SAFETY: a successful fdopendir transferred ownership to this stream.
        unsafe { libc::closedir(self.0); }
    }
}

#[cfg(unix)]
impl Stream {
    pub fn open(dir: &Dir) -> io::Result<Self> {
        let fd = dir.file.try_clone()?.into_raw_fd();
        // SAFETY: fd is a fresh owned duplicate. Only a successful fdopendir takes it.
        let raw = unsafe { libc::fdopendir(fd) };
        if raw.is_null() {
            let error = io::Error::last_os_error();
            // SAFETY: fdopendir failed, so the duplicate remains ours.
            unsafe { drop(File::from_raw_fd(fd)); }
            return Err(error);
        }
        Ok(Self(raw))
    }

    pub fn next_names(&mut self, limit: usize) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        while names.len() < limit {
            let mut entry = std::mem::MaybeUninit::uninit();
            let mut result = std::ptr::null_mut();
            // SAFETY: one live stream and output buffers for a single dirent and pointer.
            let error = unsafe { libc::readdir_r(self.0, entry.as_mut_ptr(), &mut result) };
            if error != 0 { return Err(io::Error::from_raw_os_error(error)); }
            if result.is_null() { break; }
            // SAFETY: readdir_r wrote a terminated name into the caller's buffer.
            let name = unsafe { std::ffi::CStr::from_ptr((*result).d_name.as_ptr()) };
            let name = name.to_str().map_err(|_| io::ErrorKind::InvalidData)?;
            if name != "." && name != ".." { names.push(name.to_owned()); }
        }
        Ok(names)
    }

}

#[cfg(not(unix))]
pub(super) struct Stream(std::fs::ReadDir);

#[cfg(not(unix))]
impl Stream {
    pub fn open(dir: &Dir) -> io::Result<Self> {
        std::fs::read_dir(&dir.path).map(Self)
    }

    pub fn next_names(&mut self, limit: usize) -> io::Result<Vec<String>> {
        self.0.by_ref().take(limit).map(|e| {
            e?.file_name().into_string().map_err(|_| io::ErrorKind::InvalidData.into())
        }).collect()
    }
}
