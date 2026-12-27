#![cfg(test)]

use base64::Engine as _;
use tauri::image::Image;

use super::codec::{build_windows_ico_from_tile_png, decode_and_reencode_png, encode_rgba_png};
use super::desktop_entry::{
    desktop_entry_with_exec, desktop_entry_with_icon, desktop_targets_appimage,
    has_icon_marker, parse_exec_executable, replace_desktop_icon_only, DESKTOP_ICON_MARKER,
};
use super::{
    parse_theme_icon_id, prune_stale_theme_icons, same_exe_name,
    write_bytes_if_changed_atomic, IconId, IconSelection, MAX_TILE_PNG_BYTES,
};

const ALL_SLUGS: [&str; 12] = [
    "default",
    "brand-blue",
    "dark",
    "tinted",
    "liquid",
    "note-boy",
    "plain-page",
    "minimal-fold",
    "journal",
    "weather",
    "utilities",
    "camera",
];

#[cfg(desktop)]
#[test]
fn launcher_paths_round_trip_through_both_escaping_layers() {
    for path in [r#"/Apps/One\Two "Notes" $a % `b`\"#, r#"/Apps/\\"A"#, "/Apps/One\tTwo"] {
        let escaped = crate::file_assoc::escape_exec_arg(path).unwrap();
        assert!(!escaped.contains('\t'));
        assert_eq!(parse_exec_executable(&format!("\"{escaped}\" %F")).as_deref(), Some(path));
    }
    assert!(crate::file_assoc::escape_exec_arg("a\0b").is_none());
}

#[test]
fn icons_are_one_string_value_even_on_reset() {
    let entry = "[Desktop Entry]\nIcon=old\n";
    for bad in ["a\nb", "a\rb", "a\0b"] {
        assert_eq!(desktop_entry_with_icon(entry, bad), entry);
        assert_eq!(replace_desktop_icon_only(entry, bad), entry);
    }
    assert!(desktop_entry_with_icon(entry, r"/a\b").contains("Icon=/a\\\\b\n"));
}

#[cfg(desktop)]
#[test]
fn only_a_missing_generated_markdown_target_needs_repair() {
    use super::desktop_entry::{launcher_entry, needs_repair};
    let entry = crate::file_assoc::markdown_entry("/Apps/Old").unwrap();
    let updated = desktop_entry_with_icon(&entry, "/Icons/Notes.png");
    let launcher = launcher_entry("\"/Apps/Old\" %F", "/Icons/Notes.png");
    for source in [&entry, &updated, &launcher, &entry.replace("markdown;\n", "markdown\n")] {
        assert!(needs_repair(source, "/Apps/New", |p| p == "/Apps/Old"));
        assert!(!needs_repair(source, "/Apps/New", |_| false));
        assert!(!needs_repair(source, "/Apps/Old", |_| true));
    }
    assert!(!needs_repair(&launcher.replace(DESKTOP_ICON_MARKER, ""), "/Apps/New", |_| true));
    let legacy = entry.replace("/Apps/Old", r"/Apps/Old\\Notes");
    assert!(!needs_repair(&legacy, r"/Apps/Old\Notes", |_| true));
    assert!(desktop_targets_appimage(&legacy, r"/Apps/Old\Notes"));
    for other in ["[Desktop Entry]\nExec=privacynotes %F", &entry.replace("Name=PrivacyNotes", "Name=Other")] {
        assert!(!needs_repair(other, "/Apps/New", |_| true));
    }
}

#[test]
fn parses_exact_allowlist_and_refuses_unknown_or_paths() {
    for slug in ALL_SLUGS {
        let id = IconId::parse(slug).expect(slug);
        assert_eq!(id.slug(), slug);
    }
    for bad in ["", "DEFAULT", "../icon", "/etc/passwd", "plain-page.png", "custom"] {
        assert!(IconId::parse(bad).is_none(), "{bad} should be rejected");
    }
}

#[test]
fn every_non_default_tile_png_decodes_cleanly() {
    for slug in ALL_SLUGS {
        let id = IconId::parse(slug).unwrap();
        match id {
            IconId::Default | IconId::BrandBlue => assert!(id.tile_png().is_none()),
            other => {
                let bytes = other.tile_png().expect(slug);
                let img = Image::from_bytes(bytes).expect(slug);
                assert_eq!(img.width(), 256, "{slug}");
                assert_eq!(img.height(), 256, "{slug}");
            }
        }
    }
}

#[cfg(target_os = "macos")]
#[test]
fn every_non_default_mac_png_decodes_cleanly() {
    for slug in ALL_SLUGS {
        let id = IconId::parse(slug).unwrap();
        match id {
            IconId::Default => assert!(id.mac_png().is_none()),
            other => {
                let bytes = other.mac_png().expect(slug);
                let img = Image::from_bytes(bytes).expect(slug);
                assert_eq!(img.width(), 512, "{slug}");
                assert_eq!(img.height(), 512, "{slug}");
            }
        }
    }
}

#[test]
fn rewrites_linux_desktop_icon_without_touching_other_sections() {
    let src = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=privacynotes %F\nIcon=privacynotes\nStartupWMClass=privacynotes\n\n[Desktop Action New]\nIcon=other\n";
    let updated = desktop_entry_with_icon(src, "/home/u/.local/share/icons/calc.png");
    assert!(has_icon_marker(&updated));
    assert!(updated.contains("Icon=/home/u/.local/share/icons/calc.png\n"));
    // Action section icon must stay untouched.
    assert!(updated.contains("[Desktop Action New]\nIcon=other\n"));
    assert_eq!(updated.matches(DESKTOP_ICON_MARKER).count(), 1);
}

#[test]
fn inserts_icon_line_when_desktop_entry_had_none() {
    let src = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\n";
    let updated = desktop_entry_with_icon(src, "/tmp/a.png");
    assert!(updated.contains("Icon=/tmp/a.png\n"));
}

#[test]
fn windows_shortcut_matcher_only_matches_our_exe() {
    assert!(same_exe_name(
        r"C:\Users\alice\AppData\Local\PrivacyNotes\privacynotes.exe",
        "privacynotes.exe",
    ));
    assert!(same_exe_name(
        r"C:\Users\alice\pn\PrivacyNotes.EXE",
        "privacynotes.exe",
    ));
    assert!(!same_exe_name(r"C:\Windows\System32\calc.exe", "privacynotes.exe"));
    assert!(!same_exe_name("", "privacynotes.exe"));
}

#[test]
fn atomic_write_skips_when_unchanged_and_cleans_up_temp() {
    let dir = std::env::temp_dir().join(format!("pn-icon-atomic-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("PrivacyNotes.desktop");
    assert!(write_bytes_if_changed_atomic(&file, b"hello").unwrap());
    assert!(!write_bytes_if_changed_atomic(&file, b"hello").unwrap());
    assert!(write_bytes_if_changed_atomic(&file, b"world").unwrap());
    assert_eq!(std::fs::read(&file).unwrap(), b"world");
    let entries: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(entries, vec!["PrivacyNotes.desktop"]);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn matches_third_party_appimage_launchers_and_skips_nodisplay_handlers() {
    let appimage = "/home/u/AppImages/PrivacyNotes 0.864.AppImage";
    let gear_lever = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=\"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" %U\nIcon=/home/u/AppImages/.icons/privacynotes.png\nStartupWMClass=privacynotes\n";
    assert!(desktop_targets_appimage(gear_lever, appimage));

    let unquoted = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=/home/u/AppImages/privacynotes.appimage %U\n";
    assert!(desktop_targets_appimage(unquoted, "/home/u/AppImages/privacynotes.appimage"));

    let escaped_pct = "[Desktop Entry]\nType=Application\nExec=\"/home/u/PrivacyNotes%%20arm64.AppImage\" %F\n";
    assert_eq!(
        parse_exec_executable("\"/home/u/PrivacyNotes%%20arm64.AppImage\" %F").as_deref(),
        Some("/home/u/PrivacyNotes%20arm64.AppImage")
    );
    assert!(desktop_targets_appimage(escaped_pct, "/home/u/PrivacyNotes%20arm64.AppImage"));

    // Gear Lever with env vars and Python shlex single-quoted path.
    let gear_lever_env = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nExec=env DESKTOPINTEGRATION=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 '/home/u/AppImages/PrivacyNotes 0.864.AppImage' %F\nIcon=/home/u/AppImages/.icons/privacynotes.png\n";
    assert!(desktop_targets_appimage(gear_lever_env, appimage));

    let usr_env_flags = "[Desktop Entry]\nType=Application\nExec=/usr/bin/env -u FOO BAR=1 \"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" --flag\n";
    assert!(desktop_targets_appimage(usr_env_flags, appimage));

    // TryExec match even when Exec uses an external wrapper.
    let try_exec = "[Desktop Entry]\nType=Application\nTryExec=/home/u/AppImages/PrivacyNotes 0.864.AppImage\nExec=/usr/bin/gamemoderun /home/u/AppImages/PrivacyNotes\\ 0.864.AppImage\n";
    assert!(desktop_targets_appimage(try_exec, appimage));

    // Scheme handler has NoDisplay=true and must not be treated as a launcher.
    let handler = "[Desktop Entry]\nType=Application\nName=PrivacyNotes\nNoDisplay=true\nExec=\"/home/u/AppImages/PrivacyNotes 0.864.AppImage\" %u\n";
    assert!(!desktop_targets_appimage(handler, appimage));

    // Replacing Icon= on a third-party entry keeps it unmarked.
    let updated = replace_desktop_icon_only(gear_lever, "/home/u/.local/share/icons/calc.png");
    assert!(!has_icon_marker(&updated));
    assert!(updated.contains("Icon=/home/u/.local/share/icons/calc.png\n"));

    // Updating Exec= on a managed entry preserves the marker and Icon=.
    let managed = desktop_entry_with_icon(unquoted, "/tmp/calc.png");
    let moved = desktop_entry_with_exec(&managed, "\"/home/u/new.AppImage\" %F");
    assert!(has_icon_marker(&moved));
    assert!(moved.contains("Exec=\"/home/u/new.AppImage\" %F\n"));
    assert!(moved.contains("Icon=/tmp/calc.png\n"));
}

#[test]
fn parses_theme_icon_ids_strictly_and_rejects_traversal() {
    assert_eq!(parse_theme_icon_id("theme:darthvader00"), Some("darthvader00"));
    assert_eq!(parse_theme_icon_id("theme:dracula00000"), Some("dracula00000"));
    assert_eq!(
        IconSelection::parse("theme:koipond00000"),
        Some(IconSelection::Theme("koipond00000".to_owned()))
    );
    for bad in [
        "theme:",
        "theme:short",
        "theme:toolongid1234",
        "theme:DarthVader00",
        "theme:../etc/passw",
        "theme:darth-vader0",
        "theme:darth_vader0",
        "theme:darth/vader0",
        "darthvader00",
    ] {
        assert!(parse_theme_icon_id(bad).is_none(), "{bad} should be rejected");
        assert!(IconSelection::parse(bad).is_none(), "{bad} should be rejected");
    }
}

#[test]
fn decodes_reencodes_png_checks_dimensions_and_builds_windows_ico() {
    let rgba_256 = vec![0x42u8; 256 * 256 * 4];
    let tile = encode_rgba_png(&rgba_256, 256, 256).unwrap();
    let b64 = base64::engine::general_purpose::STANDARD.encode(&tile);

    let clean = decode_and_reencode_png(&b64, 256, MAX_TILE_PNG_BYTES).unwrap();
    let decoded = Image::from_bytes(&clean).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (256, 256));

    // Wrong dimensions and bad base64/bytes must fail.
    assert!(decode_and_reencode_png(&b64, 512, MAX_TILE_PNG_BYTES).is_err());
    assert!(decode_and_reencode_png("not!base64!", 256, MAX_TILE_PNG_BYTES).is_err());
    let bad_png = base64::engine::general_purpose::STANDARD.encode(b"not a png");
    assert!(decode_and_reencode_png(&bad_png, 256, MAX_TILE_PNG_BYTES).is_err());

    // Windows multi-res ICO contains 7 valid PNG frames (16..256).
    let ico = build_windows_ico_from_tile_png(&clean).unwrap();
    assert_eq!(&ico[0..6], &[0, 0, 1, 0, 7, 0]);
    let expected_sizes: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];
    for (idx, &size) in expected_sizes.iter().enumerate() {
        let entry = &ico[6 + idx * 16..6 + (idx + 1) * 16];
        let dim = if size == 256 { 0u8 } else { size as u8 };
        assert_eq!(entry[0], dim);
        assert_eq!(entry[1], dim);
        let len = u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
        let offset = u32::from_le_bytes(entry[12..16].try_into().unwrap()) as usize;
        let frame = Image::from_bytes(&ico[offset..offset + len]).unwrap();
        assert_eq!((frame.width(), frame.height()), (size, size));
    }
}

#[test]
fn prunes_stale_theme_icons_without_touching_presets_or_active_theme() {
    let dir = std::env::temp_dir().join(format!("pn-icon-prune-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    for name in [
        "dark.ico",
        "theme-oldtheme0000.png",
        "theme-oldtheme0000-mac.png",
        "theme-oldtheme0000.ico",
        "theme-koipond00000.png",
        "theme-koipond00000-mac.png",
        "theme-koipond00000.ico",
        "theme-v2-koipond00000.png",
        "theme-v2-koipond00000-mac.png",
        "theme-v2-koipond00000.ico",
    ] {
        std::fs::write(dir.join(name), b"x").unwrap();
    }
    assert_ne!(
        super::theme_tile_cache_path(&dir, "koipond00000"),
        dir.join("theme-koipond00000.png")
    );
    prune_stale_theme_icons(&dir, Some("koipond00000"));
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(
        names,
        vec![
            "dark.ico",
            "theme-v2-koipond00000-mac.png",
            "theme-v2-koipond00000.ico",
            "theme-v2-koipond00000.png",
        ]
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn maps_every_preset_to_and_from_its_ios_asset_name() {
    assert_eq!(IconId::Default.ios_asset_name(), None);
    assert_eq!(IconId::from_ios_asset_name("AppIcon"), None);
    assert_eq!(IconId::from_ios_asset_name("AppIcon-default"), None);
    assert_eq!(IconId::from_ios_asset_name("Unknown"), None);

    let all = [
        IconId::BrandBlue,
        IconId::Dark,
        IconId::Tinted,
        IconId::Liquid,
        IconId::NoteBoy,
        IconId::PlainPage,
        IconId::MinimalFold,
        IconId::Journal,
        IconId::Weather,
        IconId::Utilities,
        IconId::Camera,
    ];
    for id in all {
        let asset = id.ios_asset_name().expect("non-default preset needs iOS asset");
        assert_eq!(asset, format!("AppIcon-{}", id.slug()));
        assert_eq!(IconId::from_ios_asset_name(asset), Some(id));
    }
}

#[test]
fn icon_dimensions_are_checked_before_reading_pixels() {
    use super::codec::validate_and_reencode_png_bytes as validate;
    let png = encode_rgba_png(&[0; 24], 3, 2).unwrap();
    let header = &png[..33];
    assert_eq!(validate(header, 256).unwrap_err(), "Icon image has unexpected dimensions.");
    assert!(validate(b"plain text", 256).is_err());
    for color in [png::ColorType::Rgb, png::ColorType::Grayscale, png::ColorType::GrayscaleAlpha] {
        let mut input = Vec::new();
        let mut encoder = png::Encoder::new(&mut input, 256, 256);
        encoder.set_color(color);
        encoder.write_header().unwrap().write_image_data(&vec![42; 256 * 256 * color.samples()]).unwrap();
        let clean = validate(&input, 256).unwrap();
        assert_eq!(Image::from_bytes(&clean).unwrap().rgba(), Image::from_bytes(&input).unwrap().rgba());
    }
    for side in [256, 512] {
        let rgba = vec![127; (side * side * 4) as usize];
        let encoded = encode_rgba_png(&rgba, side, side).unwrap();
        let clean = validate(&encoded, side).unwrap();
        assert_eq!(Image::from_bytes(&clean).unwrap().rgba(), &rgba);
    }
}
