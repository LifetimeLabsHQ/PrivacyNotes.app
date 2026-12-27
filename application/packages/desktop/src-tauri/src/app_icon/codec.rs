use base64::Engine as _;
#[cfg(any(target_os = "windows", test))]
use tauri::image::Image;

#[cfg(any(desktop, test))]
pub(super) fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Invalid icon dimensions.".to_owned())?;
    if rgba.len() != expected {
        return Err("Invalid icon pixel buffer.".to_owned());
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| "Could not encode icon image.".to_owned())?;
        writer
            .write_image_data(rgba)
            .map_err(|_| "Could not encode icon image.".to_owned())?;
    }
    Ok(out)
}

#[cfg(any(desktop, test))]
pub(super) fn validate_and_reencode_png_bytes(raw: &[u8], expected_side: u32) -> Result<Vec<u8>, String> {
    let bytes = (expected_side as usize).pow(2) * 4;
    let mut decoder = png::Decoder::new_with_limits(std::io::Cursor::new(raw), png::Limits { bytes });
    let header = decoder.read_header_info().map_err(|_| "Invalid icon image.".to_owned())?;
    if header.width != expected_side || header.height != expected_side {
        return Err("Icon image has unexpected dimensions.".to_owned());
    }
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    decoder.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let invalid = || "Invalid icon image.".to_owned();
    let mut reader = decoder.read_info().map_err(|_| invalid())?;
    let mut rgba = vec![0; bytes];
    let frame = reader.next_frame(&mut rgba).map_err(|_| invalid())?;
    if frame.width != expected_side || frame.height != expected_side {
        return Err(invalid());
    }
    match frame.color_type {
        png::ColorType::Rgba => {}
        png::ColorType::GrayscaleAlpha => {
            // Expand backwards to keep unread grayscale samples intact.
            for i in (0..bytes / 4).rev() {
                let (gray, alpha) = (rgba[2 * i], rgba[2 * i + 1]);
                rgba[4 * i..4 * i + 4].copy_from_slice(&[gray, gray, gray, alpha]);
            }
        }
        _ => return Err(invalid()),
    }
    encode_rgba_png(&rgba, expected_side, expected_side)
}

#[cfg(any(desktop, test))]
pub(super) fn decode_and_reencode_png(
    b64: &str,
    expected_side: u32,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let b64_cap = max_bytes / 3 * 4 + 16;
    if b64.len() > b64_cap {
        return Err("Icon image is too large.".to_owned());
    }
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|_| "Invalid icon image encoding.".to_owned())?;
    if raw.len() > max_bytes {
        return Err("Icon image is too large.".to_owned());
    }
    validate_and_reencode_png_bytes(&raw, expected_side)
}

/// Box-filter downsample a square RGBA image (`src_side` >= `dst_side`) for
/// multi-size Windows ICO generation.
#[cfg(any(target_os = "windows", test))]
fn downsample_rgba_square(src: &[u8], src_side: u32, dst_side: u32) -> Vec<u8> {
    if src_side == dst_side {
        return src.to_vec();
    }
    let s = src_side as usize;
    let d = dst_side as usize;
    let mut out = vec![0u8; d * d * 4];
    for dy in 0..d {
        let y0 = dy * s / d;
        let y1 = ((dy + 1) * s / d).max(y0 + 1).min(s);
        for dx in 0..d {
            let x0 = dx * s / d;
            let x1 = ((dx + 1) * s / d).max(x0 + 1).min(s);
            let mut r = 0u64;
            let mut g = 0u64;
            let mut b = 0u64;
            let mut a = 0u64;
            let mut count = 0u64;
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = (sy * s + sx) * 4;
                    let alpha = u64::from(src[i + 3]);
                    // Premultiplied average prevents dark fringes around transparent corners.
                    r += u64::from(src[i]) * alpha;
                    g += u64::from(src[i + 1]) * alpha;
                    b += u64::from(src[i + 2]) * alpha;
                    a += alpha;
                    count += 1;
                }
            }
            let o = (dy * d + dx) * 4;
            let avg_a = (a + count / 2) / count;
            out[o + 3] = avg_a.min(255) as u8;
            if a > 0 {
                out[o] = ((r + a / 2) / a).min(255) as u8;
                out[o + 1] = ((g + a / 2) / a).min(255) as u8;
                out[o + 2] = ((b + a / 2) / a).min(255) as u8;
            }
        }
    }
    out
}

/// Build a multi-resolution Windows ICO (Vista+ PNG-in-ICO frames) from a
/// validated 256x256 RGBA tile PNG.
#[cfg(any(target_os = "windows", test))]
pub(super) fn build_windows_ico_from_tile_png(tile_png: &[u8]) -> Result<Vec<u8>, String> {
    let img = Image::from_bytes(tile_png).map_err(|_| "Invalid tile PNG.".to_owned())?;
    if img.width() != 256 || img.height() != 256 {
        return Err("Tile PNG must be 256x256.".to_owned());
    }
    const SIZES: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];
    let mut frames: Vec<(u32, Vec<u8>)> = Vec::with_capacity(SIZES.len());
    for size in SIZES {
        let png_bytes = if size == 256 {
            tile_png.to_vec()
        } else {
            let scaled = downsample_rgba_square(img.rgba(), 256, size);
            encode_rgba_png(&scaled, size, size)?
        };
        frames.push((size, png_bytes));
    }
    let count = frames.len() as u16;
    let header_len = 6 + frames.len() * 16;
    let payload_len: usize = frames.iter().map(|(_, b)| b.len()).sum();
    let mut ico = Vec::with_capacity(header_len + payload_len);
    // ICONDIR: reserved (0), type (1 = ICO), image count
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&count.to_le_bytes());
    let mut offset = header_len as u32;
    for (size, bytes) in &frames {
        let dim = if *size >= 256 { 0u8 } else { *size as u8 };
        let len = u32::try_from(bytes.len()).map_err(|_| "ICO frame too large.".to_owned())?;
        ico.push(dim); // width (0 = 256)
        ico.push(dim); // height (0 = 256)
        ico.push(0); // color palette
        ico.push(0); // reserved
        ico.extend_from_slice(&1u16.to_le_bytes()); // color planes
        ico.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
        ico.extend_from_slice(&len.to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset = offset
            .checked_add(len)
            .ok_or_else(|| "ICO payload overflow.".to_owned())?;
    }
    for (_, bytes) in frames {
        ico.extend_from_slice(&bytes);
    }
    Ok(ico)
}
