use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use tauri::image::Image;
use tauri::{AppHandle, Manager};
use windows::core::{Interface, PCWSTR};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED, STGM_READWRITE,
};
use windows::Win32::UI::Shell::{
    IShellLinkW, SHChangeNotify, ShellLink, SHCNE_ASSOCCHANGED, SHCNF_IDLIST,
};

use super::{same_exe_name, write_bytes_if_changed_atomic, AppIconResult};

fn wide_nul(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

fn collect_lnk_files(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
            {
                out.push(path);
            }
        } else if depth > 0 && path.is_dir() {
            collect_lnk_files(&path, depth - 1, out);
        }
    }
}

fn shortcut_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let base = PathBuf::from(appdata);
        collect_lnk_files(&base.join(r"Microsoft\Windows\Start Menu\Programs"), 2, &mut out);
        collect_lnk_files(
            &base.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
            0,
            &mut out,
        );
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        collect_lnk_files(&PathBuf::from(profile).join("Desktop"), 0, &mut out);
    }
    out
}

fn update_shortcut(lnk: &Path, exe_name: &str, icon_path: &Path) -> bool {
    // SAFETY: COM is initialized on this thread by the caller; all wide
    // string buffers stay alive for the duration of each Win32 call.
    unsafe {
        let Ok(link): Result<IShellLinkW, _> =
            CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
        else {
            return false;
        };
        let Ok(persist) = link.cast::<IPersistFile>() else {
            return false;
        };
        let lnk_w = wide_nul(lnk.as_os_str());
        if persist.Load(PCWSTR(lnk_w.as_ptr()), STGM_READWRITE).is_err() {
            return false;
        }
        let mut target_buf = vec![0u16; 1024];
        if link
            .GetPath(&mut target_buf, std::ptr::null_mut(), 0)
            .is_err()
        {
            return false;
        }
        let end = target_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(target_buf.len());
        let target = String::from_utf16_lossy(&target_buf[..end]);
        if !same_exe_name(&target, exe_name) {
            return false;
        }
        let icon_w = wide_nul(icon_path.as_os_str());
        if link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0).is_err() {
            return false;
        }
        persist.Save(PCWSTR::null(), true).is_ok()
    }
}

pub(super) fn apply(
    app: &AppHandle,
    file_slug: &str,
    window_img: Option<Image<'static>>,
    ico_bytes: Option<Vec<u8>>,
) -> Result<AppIconResult, String> {
    // Update every open window (title bar, Alt-Tab, active taskbar button).
    if let Some(img) = window_img {
        for win in app.webview_windows().values() {
            let _ = win.set_icon(img.clone());
        }
    }

    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_name = exe
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("privacynotes.exe")
        .to_owned();

    let icon_path = match ico_bytes {
        Some(bytes) => {
            let dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join("icons");
            let file = dir.join(format!("{file_slug}.ico"));
            write_bytes_if_changed_atomic(&file, &bytes).map_err(|e| e.to_string())?;
            file
        }
        None => exe.clone(),
    };

    // Update matching Start Menu, Desktop, and pinned Taskbar `.lnk` files.
    let mut updated = 0usize;
    // SAFETY: CoInitializeEx initializes STA COM for this thread; CoUninitialize runs only when initialization succeeded.
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = hr.is_ok();
        for lnk in shortcut_candidates() {
            if update_shortcut(&lnk, &exe_name, &icon_path) {
                updated += 1;
            }
        }
        if updated > 0 {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
        }
        if should_uninit {
            CoUninitialize();
        }
    }

    Ok(AppIconResult {
        platform: "windows",
        persisted: updated > 0,
        note: Some(if updated > 0 {
            "windows_pinned"
        } else {
            "no_shortcuts"
        }),
    })
}
