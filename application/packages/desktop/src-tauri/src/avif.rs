//! AVIF pictures for the Linux app. WebKitGTK on Ubuntu, Linux Mint and Debian
//! (and the AppImage bundling it) has no AVIF decoder, so the page hands the
//! bytes here and draws the PNG that comes back. dav1d is linked statically
//! (`.cargo/config.toml`), so no package needs a system library. Other
//! platforms never call this.

const MAX_INPUT_BYTES: usize = 64 * 1024 * 1024;
#[cfg(target_os = "linux")]
const MAX_SIDE_PX: u32 = 16_384;

/// The PNG of an AVIF picture. Takes the bytes as a raw body and answers raw
/// bytes, so neither side copies them through JSON.
#[tauri::command]
pub async fn decode_avif(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the picture as raw bytes".into());
    };
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("picture too large".into());
    }
    #[cfg(not(target_os = "linux"))]
    {
        Err("AVIF is decoded by the webview on this platform".into())
    }
    #[cfg(target_os = "linux")]
    {
        bounded(
            GATE.clone(),
            std::time::Duration::from_secs(30),
            bytes,
            |input| to_png(&input, MAX_PIXELS),
        )
        .await
        .map(tauri::ipc::Response::new)
    }
}

#[cfg(target_os = "linux")]
use linux::{bounded, to_png, GATE, MAX_PIXELS};

#[cfg(target_os = "linux")]
mod linux {
    use dav1d::pixel::{MatrixCoefficients as Matrix, YUVRange};
    use dav1d::{Decoder, Picture, PixelLayout, PlanarImageComponent as Channel, Settings};
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::{ExtendedColorType, ImageEncoder};
    use std::sync::{Arc, LazyLock};
    use std::time::Duration;
    use tokio::sync::Semaphore;

    pub(super) const MAX_PIXELS: u32 = 64_000_000;
    pub(super) static GATE: LazyLock<Arc<Semaphore>> =
        LazyLock::new(|| Arc::new(Semaphore::new(1)));

    pub(super) async fn bounded(
        gate: Arc<Semaphore>,
        budget: Duration,
        bytes: &[u8],
        job: impl FnOnce(Vec<u8>) -> Result<Vec<u8>, String> + Send + 'static,
    ) -> Result<Vec<u8>, String> {
        use tokio::time::{timeout_at, Instant};
        const TIMEOUT: &str = "picture took too long";
        let deadline = Instant::now() + budget;
        let permit = timeout_at(deadline, gate.acquire_owned())
            .await
            .map_err(|_| TIMEOUT)?
            .map_err(|e| e.to_string())?;
        let input = bytes.to_vec();
        let mut worker = tokio::task::spawn_blocking(move || {
            // Abort can race with dispatch. Only a job already running may outlive the wait.
            let _permit = permit;
            if Instant::now() >= deadline {
                return Err(TIMEOUT.into());
            }
            job(input)
        });
        match timeout_at(deadline, &mut worker).await {
            Ok(result) => result.map_err(|e| e.to_string())?,
            Err(_) => {
                worker.abort();
                Err(TIMEOUT.into())
            }
        }
    }

    fn check_size(width: u32, height: u32, limit: u32) -> Result<(), String> {
        if !(1..=super::MAX_SIDE_PX).contains(&width)
            || !(1..=super::MAX_SIDE_PX).contains(&height)
            || width * height > limit
        {
            return Err("invalid picture size".into());
        }
        Ok(())
    }

    fn take<'a, const N: usize>(input: &mut &'a [u8]) -> Result<&'a [u8; N], String> {
        let (value, rest) = input
            .split_first_chunk()
            .ok_or("truncated picture properties")?;
        *input = rest;
        Ok(value)
    }

    const INVALID: &str = "invalid picture properties";
    type Property<'a> = (&'a [u8; 4], &'a [u8]);

    fn next_box<'a>(input: &mut &'a [u8]) -> Result<Property<'a>, String> {
        let bytes = *input;
        let size = u32::from_be_bytes(*take(input)?);
        let kind = take::<4>(input)?;
        let length = match size {
            0 => bytes.len(),
            1 => usize::try_from(u64::from_be_bytes(*take(input)?)).map_err(|_| INVALID)?,
            n => n as usize,
        };
        let payload = bytes
            .get(bytes.len() - input.len()..length)
            .ok_or(INVALID)?;
        *input = &bytes[length..];
        Ok((kind, payload))
    }

    fn child<'a>(mut input: &'a [u8], name: &[u8; 4]) -> Result<&'a [u8], String> {
        while !input.is_empty() {
            let (kind, data) = next_box(&mut input)?;
            if kind == name {
                return Ok(data);
            }
        }
        Err(INVALID.into())
    }

    fn item(input: &mut &[u8], version: u8) -> Result<u32, String> {
        Ok(if version == 0 {
            u16::from_be_bytes(*take(input)?).into()
        } else {
            u32::from_be_bytes(*take(input)?)
        })
    }

    // mp4parse keeps alpha's item ID private. Mirror its auxl and auxC selection
    // so thumbnails and unrelated auxiliary images cannot supply either size.
    fn selected_extents(bytes: &[u8], has_alpha: bool, limit: u32) -> Result<(), String> {
        let meta = child(bytes, b"meta")?.get(4..).ok_or(INVALID)?;
        let mut pitm = child(meta, b"pitm")?;
        let version = take::<4>(&mut pitm)?[0];
        let primary = item(&mut pitm, version)?;
        let mut auxiliary = std::collections::HashSet::new();
        if has_alpha {
            let mut refs = child(meta, b"iref")?;
            let version = take::<4>(&mut refs)?[0];
            while !refs.is_empty() {
                let (kind, mut link) = next_box(&mut refs)?;
                if kind != b"auxl" {
                    continue;
                }
                let from = item(&mut link, version)?;
                for _ in 0..u16::from_be_bytes(*take(&mut link)?) {
                    if item(&mut link, version)? == primary && from != primary {
                        auxiliary.insert(from);
                    }
                }
            }
        }

        let mut iprp = child(meta, b"iprp")?;
        let mut ipco = child(iprp, b"ipco")?;
        let mut properties = Vec::new();
        // Associations use one-based 7- or 15-bit indices, with the high bit reserved.
        while !ipco.is_empty() && properties.len() < 0x7fff {
            properties.push(next_box(&mut ipco)?);
        }
        let mut found_primary = false;
        let mut found_alpha = false;
        while !iprp.is_empty() {
            let (kind, mut links) = next_box(&mut iprp)?;
            if kind != b"ipma" {
                continue;
            }
            let header = take::<4>(&mut links)?;
            for _ in 0..u32::from_be_bytes(*take(&mut links)?) {
                let id = item(&mut links, header[0])?;
                let mut alpha = false;
                let mut extent = None;
                for _ in 0..take::<1>(&mut links)?[0] {
                    let index = if header[3] & 1 == 0 {
                        usize::from(take::<1>(&mut links)?[0] & 0x7f)
                    } else {
                        usize::from(u16::from_be_bytes(*take(&mut links)?) & 0x7fff)
                    };
                    if index == 0 {
                        continue;
                    }
                    match *properties.get(index - 1).ok_or(INVALID)? {
                        (b"ispe", data) => extent = Some(data),
                        (b"auxC", data) => {
                            alpha = data.get(4..).is_some_and(|urn| {
                                urn.starts_with(b"urn:mpeg:mpegB:cicp:systems:auxiliary:alpha\0")
                            })
                        }
                        _ => {}
                    }
                }
                if id == primary {
                    found_primary = true;
                } else if alpha && auxiliary.contains(&id) {
                    found_alpha = true;
                } else {
                    continue;
                }
                let mut data = extent.and_then(|p| p.get(4..)).ok_or(INVALID)?;
                let width = u32::from_be_bytes(*take(&mut data)?);
                let height = u32::from_be_bytes(*take(&mut data)?);
                check_size(width, height, limit)?;
            }
        }
        if !found_primary || has_alpha != found_alpha {
            return Err("missing picture size".into());
        }
        Ok(())
    }

    fn settings(limit: u32) -> Settings {
        let mut settings = Settings::new();
        settings.set_frame_size_limit(limit);
        settings.set_n_threads(1);
        settings.set_max_frame_delay(1);
        settings
    }

    fn frame(coded: &[u8], limit: u32) -> Result<Picture, String> {
        if coded.is_empty() {
            return Err("missing frame".into());
        }
        let mut decoder = Decoder::with_settings(&settings(limit)).map_err(|e| e.to_string())?;
        // One still item, one submission and one read. Again cannot make progress
        // after the complete item has been consumed.
        decoder
            .send_data(coded.to_vec(), None, None, None)
            .map_err(|e| e.to_string())?;
        read_frame(&mut decoder, limit)
    }

    fn read_frame(decoder: &mut Decoder, limit: u32) -> Result<Picture, String> {
        let picture = decoder.get_picture().map_err(|e| e.to_string())?;
        check_size(picture.width(), picture.height(), limit)?;
        Ok(picture)
    }

    fn check_alpha(size: (u32, u32), alpha: (u32, u32), layout: PixelLayout) -> Result<(), String> {
        if layout != PixelLayout::I400 || size != alpha {
            return Err("invalid alpha plane".into());
        }
        Ok(())
    }

    pub(super) fn to_png(bytes: &[u8], limit: u32) -> Result<Vec<u8>, String> {
        let doc = mp4parse::read_avif(&mut &bytes[..], mp4parse::ParseStrictness::Normal)
            .map_err(|e| e.to_string())?;
        // mp4parse drops grid items, including an otherwise selected alpha
        // plane. Refuse the incomplete picture before starting either decoder.
        if doc.unsupported_features.contains(mp4parse::Feature::Grid) {
            return Err("unsupported picture layout".into());
        }
        selected_extents(bytes, doc.alpha_item_is_present(), limit)?;
        let primary = frame(
            doc.primary_item_coded_data().ok_or("missing picture")?,
            limit,
        )?;
        let alpha = doc
            .alpha_item_coded_data()
            .map(|data| frame(data, limit))
            .transpose()?;
        if let Some(a) = &alpha {
            check_alpha(
                (primary.width(), primary.height()),
                (a.width(), a.height()),
                a.pixel_layout(),
            )?;
        }
        drop(doc);
        encode(&primary, alpha.as_ref())
    }

    fn sample(plane: &dav1d::Plane, stride: u32, x: usize, y: usize, depth: usize) -> i32 {
        let start = y * stride as usize;
        if depth == 8 {
            i32::from(plane[start + x])
        } else {
            let i = start + 2 * x;
            i32::from(u16::from_ne_bytes([plane[i], plane[i + 1]]))
        }
    }

    // The image crate's AVIF reader opens its own unbounded decoder. Keep the
    // same matrix choices and fixed-point rounding when encoding dav1d planes.
    fn encode(picture: &Picture, alpha: Option<&Picture>) -> Result<Vec<u8>, String> {
        let (width, height) = (picture.width(), picture.height());
        let depth = picture.bit_depth();
        let layout = picture.pixel_layout();
        let matrix = picture.matrix_coefficients();
        let (kr, kb): (f32, f32) = match matrix {
            Matrix::BT709 | Matrix::Unspecified => (0.2126, 0.0722),
            Matrix::BT470M => (0.222, 0.0713),
            Matrix::BT470BG => (0.299, 0.114),
            Matrix::ST170M | Matrix::ST240M => (0.087, 0.212),
            Matrix::BT2020NonConstantLuminance => (0.2627, 0.0593),
            Matrix::Identity if layout == PixelLayout::I444 => (0., 0.),
            Matrix::YCgCo if layout != PixelLayout::I400 => (0., 0.),
            _ => return Err("unsupported color matrix".into()),
        };
        let max = (1 << depth) - 1;
        let mid = 1 << (depth - 1);
        let unit = 1 << (depth - 8);
        let (bias, y_range, uv_range) = match picture.color_range() {
            YUVRange::Full => (0, max, max),
            YUVRange::Limited => (16 * unit, 219 * unit, 224 * unit),
        };
        let scale = if layout == PixelLayout::I400 || matrix == Matrix::Identity {
            2048
        } else {
            8192
        };
        let y_gain = (max as f32 / y_range as f32 * scale as f32) as i32;
        let uv_gain = max as f32 / uv_range as f32 * scale as f32;
        let kg = 1. - kr - kb;
        let red = (2. * (1. - kr) * uv_gain) as i32;
        let blue = (2. * (1. - kb) * uv_gain) as i32;
        let green_r = (2. * ((1. - kr) * kr / kg) * uv_gain) as i32;
        let green_b = (2. * ((1. - kb) * kb / kg) * uv_gain) as i32;
        let [luma, u, v] = [Channel::Y, Channel::U, Channel::V].map(|c| picture.plane(c));
        let alpha_plane = alpha.map(|a| (a.plane(Channel::Y), a.stride(Channel::Y), a.bit_depth()));
        let mut rgba =
            Vec::with_capacity((width * height) as usize * if depth == 8 { 4 } else { 8 });
        for row in 0..height as usize {
            let cy = if layout == PixelLayout::I420 {
                row / 2
            } else {
                row
            };
            for col in 0..width as usize {
                let cx = if layout == PixelLayout::I444 {
                    col
                } else {
                    col / 2
                };
                let y =
                    (sample(&luma, picture.stride(Channel::Y), col, row, depth) - bias) * y_gain;
                let rgb = if layout == PixelLayout::I400 {
                    [y; 3]
                } else {
                    let cb = sample(&u, picture.stride(Channel::U), cx, cy, depth) - mid;
                    let cr = sample(&v, picture.stride(Channel::V), cx, cy, depth) - mid;
                    match matrix {
                        Matrix::Identity => {
                            [(cr + mid - bias) * y_gain, y, (cb + mid - bias) * y_gain]
                        }
                        Matrix::YCgCo => [
                            y + (cr - cb) * y_gain,
                            y + cb * y_gain,
                            y - (cb + cr) * y_gain,
                        ],
                        _ => [y + red * cr, y - green_r * cr - green_b * cb, y + blue * cb],
                    }
                };
                let a = alpha_plane.as_ref().map_or(max, |(plane, stride, bits)| {
                    sample(plane, *stride, col, row, *bits) * max / ((1 << bits) - 1)
                });
                for channel in rgb.into_iter().chain([a * scale]) {
                    let value = ((channel + scale / 2) / scale).clamp(0, max);
                    if depth == 8 {
                        rgba.push(value as u8);
                    } else {
                        rgba.extend_from_slice(&((value as u16) << (16 - depth)).to_ne_bytes());
                    }
                }
            }
        }
        let mut png = Vec::new();
        let encoder =
            PngEncoder::new_with_quality(&mut png, CompressionType::Fast, FilterType::Adaptive);
        let color = if depth == 8 {
            ExtendedColorType::Rgba8
        } else {
            ExtendedColorType::Rgba16
        };
        encoder
            .write_image(&rgba, width, height, color)
            .map_err(|e| e.to_string())?;
        Ok(png)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use sha2::{Digest, Sha256};

        #[test]
        fn a_drained_decoder_needs_another_item() {
            let mut decoder = Decoder::with_settings(&settings(MAX_PIXELS)).expect("decoder");
            assert!(read_frame(&mut decoder, MAX_PIXELS).is_err());
            assert!(frame(&[], MAX_PIXELS).is_err());
        }

        #[test]
        fn checks_both_dimensions_and_preserves_transparency() {
            use base64::Engine;
            assert!(check_size(16385, 1, MAX_PIXELS).is_err());
            assert!(check_size(1, 16385, MAX_PIXELS).is_err());
            assert!(check_size(8000, 8001, MAX_PIXELS).is_err());
            assert!(check_size(8000, 8000, MAX_PIXELS).is_ok());
            assert!(check_alpha((2, 3), (3, 2), PixelLayout::I400).is_err());
            assert!(check_alpha((2, 3), (2, 3), PixelLayout::I420).is_err());
            // Lossless 2x2 RGBA swatch encoded with avifenc.
            let bytes = base64::engine::general_purpose::STANDARD.decode(concat!(
            "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAGGbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAA",
            "AAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAHOAAAATwACAAAAAQAAAa4A",
            "AAAgAAAAQmlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABppbmZlAgAAAAACAABhdjAxQWxw",
            "aGEAAAAAGmlyZWYAAAAAAAAADmF1eGwAAgABAAEAAADDaXBycAAAAJ1pcGNvAAAAFGlzcGUAAAAAAAAAAgAAAAIA",
            "AAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAAgAAAAA5waXhpAAAAAAEIAAAADGF2",
            "MUOBABwAAAAAOGF1eEMAAAAAdXJuOm1wZWc6bXBlZ0I6Y2ljcDpzeXN0ZW1zOmF1eGlsaWFyeTphbHBoYQAAAAAe",
            "aXBtYQAAAAAAAAACAAEEAQKDBAACBAEFhgcAAAB3bWRhdBIACgQYADYVMhYQAIg932ROD0QtZR5IsWL8NSkbDhkY",
            "EgAKBzgANhAQ0AIyQhAAAIu7FZVuVvIg7GDsYST7r99yx91uVljmWOZyI15///////7CRh5s+bPcfxs+bPcfvH8b",
            "PcfvH7x+8fvH7x/QwA==",
        )).expect("sample");
            let png = to_png(&bytes, MAX_PIXELS).expect("transparent PNG");
            let picture =
                image::load_from_memory_with_format(&png, image::ImageFormat::Png).expect("PNG");
            assert_eq!(
                picture.to_rgba8().as_raw(),
                &[220, 0, 0, 255, 0, 220, 0, 192, 0, 0, 220, 128, 220, 220, 220, 64]
            );

            // The parser can omit an unsupported alpha item. Painting the
            // remaining color plane alone would silently lose transparency.
            let offset = bytes
                .windows(9)
                .position(|w| w == b"av01Alpha")
                .expect("alpha item");
            for kind in [b"grid", b"iovl"] {
                let mut derived = bytes.clone();
                derived[offset..offset + 4].copy_from_slice(kind);
                assert!(to_png(&derived, MAX_PIXELS).is_err(), "{kind:?}");
            }
        }

        // 3x3 limited-range 4:2:0 swatches encoded with avifenc. The previous
        // reader supplies the expected RGBA16 values, including the alpha plane.
        #[test]
        fn preserves_high_depth_samples_and_alpha_on_odd_rows() {
            use base64::Engine;
            fn check(encoded: &str, expected: &[u16]) {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(encoded)
                    .unwrap();
                let png = to_png(&bytes, MAX_PIXELS).expect("high-depth preview");
                let decoded = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
                    .expect("PNG");
                assert_eq!(decoded.color(), image::ColorType::Rgba16);
                assert_eq!(decoded.into_rgba16().as_raw(), expected);
            }
            // 10 bits per channel.
            check(
                concat!(
                    "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAA",
                    "AAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEA",
                    "AAETAAAAJgAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAA",
                    "AEtpcGNvAAAAFGlzcGUAAAAAAAAAAwAAAAMAAAAQcGl4aQAAAAADCgoKAAAADGF2MUOBAEwAAAAA",
                    "E2NvbHJuY2x4AAEADQABAAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALm1kYXQSAAoIGARpqgIa",
                    "AggyGBeHh4YhhhhhhkEAAJA9PxCnvdYop1mQNw==",
                ),
                &[
                    0, 320, 0, 65472, 640, 1408, 0, 65472, 2112, 2816, 896, 65472, 512, 1280, 0,
                    65472, 1728, 2496, 512, 65472, 3072, 3840, 1856, 65472, 4864, 1408, 448, 65472,
                    5952, 2560, 1600, 65472, 7424, 3968, 3008, 65472,
                ],
            );
            // 12 bits per channel with alpha.
            check(
                concat!(
                    "AAAAHGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZgAAAYZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABw",
                    "aWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAALGlsb2MAAAAARAAAAgABAAAAAQAAAcEA",
                    "AAAmAAIAAAABAAABqgAAABcAAABCaWluZgAAAAAAAgAAABppbmZlAgAAAAABAABhdjAxQ29sb3IA",
                    "AAAAGmluZmUCAAAAAAIAAGF2MDFBbHBoYQAAAAAaaXJlZgAAAAAAAAAOYXV4bAACAAEAAQAAAMNp",
                    "cHJwAAAAnWlwY28AAAAUaXNwZQAAAAAAAAADAAAAAwAAABBwaXhpAAAAAAMMDAwAAAAMYXYxQ4FA",
                    "bAAAAAATY29scm5jbHgAAQANAAEAAAAADnBpeGkAAAAAAQwAAAAMYXYxQ4FAfAAAAAA4YXV4QwAA",
                    "AAB1cm46bXBlZzptcGVnQjpjaWNwOnN5c3RlbXM6YXV4aWxpYXJ5OmFscGhhAAAAAB5pcG1hAAAA",
                    "AAAAAAIAAQQBAoMEAAIEAQWGBwAAAEVtZGF0EgAKBVgEaY6gMgwWQCSRAAMUJfBWgWgSAAoIWARp",
                    "rQENAWEyGBeHh4YhhhhhhkEAAJA8EQCnvdYmTEGMWA==",
                ),
                &[
                    1216, 304, 0, 1072, 2464, 1552, 0, 4512, 3952, 3056, 1392, 7424, 2256, 1344, 0,
                    1152, 3504, 2608, 944, 4608, 4944, 4032, 2384, 7520, 4208, 2256, 832, 1328,
                    5456, 3504, 2080, 4768, 6864, 4896, 3488, 7696,
                ],
            );
        }

        #[test]
        fn frame_budget_applies_before_png_conversion() {
            assert!(to_png(SAMPLE, 4095).is_err());
            assert!(to_png(SAMPLE, 4096).is_ok());
            let config = settings(4096);
            assert_eq!(config.get_frame_size_limit(), 4096);
            assert_eq!(config.get_n_threads(), 1);
            assert_eq!(config.get_max_frame_delay(), 1);
        }

        #[test]
        fn decoder_enforces_the_limit_without_container_or_output_checks() {
            let doc = mp4parse::read_avif(&mut &SAMPLE[..], mp4parse::ParseStrictness::Normal)
                .expect("test image");
            let coded = doc.primary_item_coded_data().expect("picture");
            let decode = |limit| {
                let mut decoder = Decoder::with_settings(&settings(limit)).expect("decoder");
                decoder.send_data(coded.to_vec(), None, None, None)?;
                decoder.get_picture()
            };
            assert!(decode(4095).is_err());
            assert!(decode(4096).is_ok());
        }

        #[test]
        fn only_primary_and_linked_alpha_require_bounded_extents() {
            fn atom(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
                [&((8 + data.len()) as u32).to_be_bytes()[..], kind, data].concat()
            }
            // The two items can share property 1. Item 3 is unrelated.
            let check = |primary, alpha, other| {
                let size = |n: u32| atom(b"ispe", &[0u32, n, n].map(u32::to_be_bytes).concat());
                let aux = atom(
                    b"auxC",
                    b"\0\0\0\0urn:mpeg:mpegB:cicp:systems:auxiliary:alpha\0",
                );
                let props = atom(b"ipco", &[size(2), size(3), aux].concat());
                let links = atom(
                    b"ipma",
                    &[
                        0, 0, 0, 0, 0, 0, 0, 3, 0, 1, 1, primary, 0, 2, 2, alpha, 3, 0, 3, 1, other,
                    ],
                );
                let iprp = atom(b"iprp", &[props, links].concat());
                let pitm = atom(b"pitm", &[0, 0, 0, 0, 0, 1]);
                let link = atom(b"auxl", &[0, 2, 0, 1, 0, 1]);
                let iref = atom(b"iref", &[vec![0; 4], link].concat());
                let meta = atom(b"meta", &[vec![0; 4], pitm, iref, iprp].concat());
                selected_extents(&meta, true, 4)
            };
            assert!(check(1, 1, 2).is_ok());
            assert!(check(1, 2, 1).is_err());
            assert!(check(2, 1, 1).is_err());
            assert!(check(1, 0, 1).is_err());
            assert!(check(0, 1, 1).is_err());
        }

        #[tokio::test]
        async fn overlapping_pictures_share_one_decoder_and_both_finish() {
            let gate = GATE.clone();
            let budget = Duration::from_secs(5);
            let (started, running) = tokio::sync::oneshot::channel();
            let (release, wait) = std::sync::mpsc::channel();
            let first = tokio::spawn(bounded(gate.clone(), budget, SAMPLE, move |input| {
                started.send(()).expect("entered first job");
                wait.recv_timeout(budget).expect("released");
                to_png(&input, MAX_PIXELS)
            }));
            running.await.expect("first worker");
            let mut second = Box::pin(bounded(gate.clone(), budget, SAMPLE, |input| {
                to_png(&input, MAX_PIXELS)
            }));
            assert!(
                tokio::time::timeout(Duration::from_millis(100), &mut second)
                    .await
                    .is_err(),
                "second job finished before release"
            );
            assert_eq!(gate.available_permits(), 0);
            release.send(()).expect("release");
            let a = first.await.expect("worker").expect("first picture");
            assert_eq!(second.await.expect("second picture"), a);
            assert_eq!(gate.available_permits(), 1);
        }

        #[tokio::test]
        async fn queued_work_times_out_before_the_slot_is_free() {
            let gate = Arc::new(Semaphore::new(1));
            let _permit = gate.acquire().await.expect("occupied");
            let queued = bounded(gate.clone(), Duration::from_millis(20), &[], |_| Ok(vec![]));
            let result = tokio::time::timeout(Duration::from_secs(1), queued)
                .await
                .expect("queue wait must count toward the deadline");
            assert_eq!(result, Err("picture took too long".into()));
        }

        #[test]
        fn expired_job_never_starts_when_the_blocking_pool_drains() {
            use std::sync::atomic::{AtomicBool, Ordering};
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_time()
                .max_blocking_threads(1)
                .build()
                .expect("runtime");
            runtime.block_on(async {
                let (release, wait) = std::sync::mpsc::channel();
                let (ready, occupied) = tokio::sync::oneshot::channel();
                let blocker = tokio::task::spawn_blocking(move || {
                    ready.send(()).expect("announce");
                    wait.recv_timeout(Duration::from_secs(5)).expect("release");
                });
                occupied.await.expect("pool occupied");
                let gate = Arc::new(Semaphore::new(1));
                let started = Arc::new(AtomicBool::new(false));
                let marker = started.clone();
                let queued = bounded(gate.clone(), Duration::from_millis(30), &[], move |_| {
                    marker.store(true, Ordering::SeqCst);
                    Ok(vec![])
                });
                tokio::pin!(queued);
                tokio::select! {
                    biased;
                    _ = &mut queued => panic!("blocking pool is occupied"),
                    _ = std::future::ready(()) => {}
                }
                assert_eq!(gate.available_permits(), 0);
                assert_eq!(queued.await, Err("picture took too long".into()));
                release.send(()).expect("unblock");
                blocker.await.expect("blocker");
                // A later task on the sole thread proves the queue drained.
                tokio::task::spawn_blocking(|| ()).await.expect("drained");
                assert!(!started.load(Ordering::SeqCst));
                assert_eq!(gate.available_permits(), 1);
            });
        }

        #[tokio::test]
        async fn timeout_does_not_release_a_running_workers_permit() {
            let gate = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
            let (send, receive) = std::sync::mpsc::channel();
            let (started, running) = tokio::sync::oneshot::channel();
            let result = bounded(gate.clone(), Duration::from_millis(200), &[], move |_| {
                started.send(()).expect("started");
                receive
                    .recv_timeout(Duration::from_secs(5))
                    .expect("release");
                Ok(Vec::new())
            })
            .await;
            running.await.expect("running before timeout");
            let permits = gate.available_permits();
            let _ = send.send(());
            assert!(result.is_err());
            assert_eq!(permits, 0);
            let _permit = gate.acquire().await.expect("worker exits");
        }

        /// A 64x64 AVIF (SVT-AV1, one frame of ffmpeg's testsrc).
        const SAMPLE: &[u8] = include_bytes!("../tests/fixtures/sample.avif");

        #[test]
        fn avif_decodes_to_png() {
            let png = to_png(SAMPLE, MAX_PIXELS).expect("decodes");
            assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
            let picture = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
                .expect("png reads back");
            assert_eq!((picture.width(), picture.height()), (64, 64));
            let digest = Sha256::digest(picture.to_rgba8().as_raw());
            assert_eq!(
                digest.iter().map(|b| format!("{b:02x}")).collect::<String>(),
                "7fce09189ef98835b89cfcfb598ed4985abe2b1f57768e3db6810d0aa87631a9"
            );
        }

        #[test]
        fn other_bytes_are_refused() {
            assert!(to_png(b"not a picture at all", MAX_PIXELS).is_err());
        }
    }
}
