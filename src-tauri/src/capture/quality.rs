use image::{Rgba, RgbaImage};

use crate::settings::ScreenshotQualityMode;

const MAX_ENHANCED_OUTPUT_PIXELS: u64 = 7680 * 4320;

pub fn apply_quality(image: RgbaImage, mode: ScreenshotQualityMode) -> RgbaImage {
    let requested_scale = match mode {
        ScreenshotQualityMode::Fast => 1,
        ScreenshotQualityMode::Optimized => 2,
        ScreenshotQualityMode::Heavy => 3,
    };
    let mut scale = requested_scale;
    while scale > 1
        && u64::from(image.width()) * u64::from(image.height()) * u64::from(scale * scale)
            > MAX_ENHANCED_OUTPUT_PIXELS
    {
        scale -= 1;
    }
    if scale < 2 {
        return image;
    }
    match mode {
        ScreenshotQualityMode::Heavy => apply_heavy(image, scale),
        ScreenshotQualityMode::Optimized => apply_optimized(image, scale),
        ScreenshotQualityMode::Fast => image,
    }
}

fn apply_optimized(image: RgbaImage, scale: u32) -> RgbaImage {
    let upscaled = upscale_bilinear(&image, scale);
    let mut sharpened = unsharp_mask(&upscaled, 0.45, 1);
    apply_contrast(&mut sharpened, 1.08);
    sharpened
}

fn apply_heavy(image: RgbaImage, scale: u32) -> RgbaImage {
    let upscaled = upscale_bilinear(&image, scale);
    let denoised = box_blur(&upscaled, 1);
    let mut sharpened = unsharp_mask(&denoised, 0.75, 2);
    apply_contrast(&mut sharpened, 1.14);
    sharpened
}

fn upscale_bilinear(source: &RgbaImage, scale: u32) -> RgbaImage {
    let target_width = (source.width() * scale).max(1);
    let target_height = (source.height() * scale).max(1);
    let mut destination = RgbaImage::new(target_width, target_height);
    let max_x = source.width().saturating_sub(1) as f32;
    let max_y = source.height().saturating_sub(1) as f32;
    for y in 0..target_height {
        let source_y = (y as f32 + 0.5) / scale as f32 - 0.5;
        let y0 = source_y.floor();
        let y1 = (y0 + 1.0).clamp(0.0, max_y);
        let y_lerp = source_y - y0;
        let y0 = y0.clamp(0.0, max_y);
        for x in 0..target_width {
            let source_x = (x as f32 + 0.5) / scale as f32 - 0.5;
            let x0 = source_x.floor();
            let x1 = (x0 + 1.0).clamp(0.0, max_x);
            let x_lerp = source_x - x0;
            let x0 = x0.clamp(0.0, max_x);
            let pixel = sample_bilinear(source, x0, y0, x1, y1, x_lerp, y_lerp);
            destination.put_pixel(x, y, pixel);
        }
    }
    destination
}

fn sample_bilinear(
    source: &RgbaImage,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    x_lerp: f32,
    y_lerp: f32,
) -> Rgba<u8> {
    let p00 = source.get_pixel(x0 as u32, y0 as u32).0;
    let p10 = source.get_pixel(x1 as u32, y0 as u32).0;
    let p01 = source.get_pixel(x0 as u32, y1 as u32).0;
    let p11 = source.get_pixel(x1 as u32, y1 as u32).0;
    let mut out = [0u8; 4];
    for channel in 0..4 {
        let top = p00[channel] as f32 + (p10[channel] as f32 - p00[channel] as f32) * x_lerp;
        let bottom = p01[channel] as f32 + (p11[channel] as f32 - p01[channel] as f32) * x_lerp;
        out[channel] = (top + (bottom - top) * y_lerp).round().clamp(0.0, 255.0) as u8;
    }
    Rgba(out)
}

fn box_blur(source: &RgbaImage, radius: i32) -> RgbaImage {
    if radius <= 0 {
        return source.clone();
    }
    let mut destination = source.clone();
    let width = source.width() as i32;
    let height = source.height() as i32;
    let kernel = (radius * 2 + 1) as f32;
    for y in 0..height {
        for x in 0..width {
            let mut acc = [0f32; 4];
            let mut count = 0f32;
            for oy in -radius..=radius {
                for ox in -radius..=radius {
                    let sx = (x + ox).clamp(0, width - 1) as u32;
                    let sy = (y + oy).clamp(0, height - 1) as u32;
                    let pixel = source.get_pixel(sx, sy).0;
                    for channel in 0..4 {
                        acc[channel] += pixel[channel] as f32;
                    }
                    count += 1.0;
                }
            }
            let _ = kernel;
            destination.put_pixel(
                x as u32,
                y as u32,
                Rgba([
                    (acc[0] / count).round() as u8,
                    (acc[1] / count).round() as u8,
                    (acc[2] / count).round() as u8,
                    (acc[3] / count).round() as u8,
                ]),
            );
        }
    }
    destination
}

fn unsharp_mask(source: &RgbaImage, amount: f32, radius: i32) -> RgbaImage {
    let blurred = box_blur(source, radius);
    let mut destination = source.clone();
    for (source_pixel, blur_pixel, dest_pixel) in source
        .pixels()
        .zip(blurred.pixels())
        .zip(destination.pixels_mut())
        .map(|((a, b), c)| (a, b, c))
    {
        let mut out = [0u8; 4];
        for (channel, dest) in out.iter_mut().enumerate().take(3) {
            let value = source_pixel.0[channel] as f32
                + (source_pixel.0[channel] as f32 - blur_pixel.0[channel] as f32) * amount;
            *dest = value.round().clamp(0.0, 255.0) as u8;
        }
        out[3] = source_pixel.0[3];
        *dest_pixel = Rgba(out);
    }
    destination
}

fn apply_contrast(image: &mut RgbaImage, factor: f32) {
    for pixel in image.pixels_mut() {
        for channel in pixel.0.iter_mut().take(3) {
            let centered = *channel as f32 - 128.0;
            *channel = (centered * factor + 128.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}
