//! The animated colors of the screenshot border and Live Draw, for native drawing. The palette,
//! intensity profiles, and stroke layers match `src/lib/chrome.ts`; change both together.

use std::f32::consts::{PI, TAU};

use tiny_skia::{
    Color, FillRule, GradientStop, LineCap, LineJoin, LinearGradient, Paint, Path, PathBuilder,
    Pixmap, Point, RadialGradient, Shader, SpreadMode, Stroke, StrokeDash, Transform,
};

use crate::settings::ScreenshotBorderIntensity;

type Rgb = [f32; 3];

const AURORA: [Rgb; 5] = [
    [255.0, 56.0, 146.0],
    [255.0, 198.0, 72.0],
    [56.0, 214.0, 232.0],
    [76.0, 132.0, 255.0],
    [184.0, 84.0, 255.0],
];
const GRADIENT_STOP_OFFSETS: [f32; 5] = [0.0, 0.105, 0.21, 0.315, 0.42];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Profile {
    pub stroke: f32,
    chase: f32,
    glow: f32,
    pub color_speed: f32,
    angle_speed: f32,
    pub pulse_speed: f32,
    dash_speed: f32,
    pub glow_alpha: f32,
    bloom_alpha: f32,
    chase_alpha: f32,
}

impl Profile {
    pub fn of(intensity: ScreenshotBorderIntensity) -> Self {
        match intensity {
            ScreenshotBorderIntensity::Subtle => Self {
                stroke: 1.85,
                chase: 1.0,
                glow: 4.8,
                color_speed: 1.0 / 16.0,
                angle_speed: 0.45,
                pulse_speed: 1.9,
                dash_speed: 38.0,
                glow_alpha: 0.22,
                bloom_alpha: 0.34,
                chase_alpha: 0.62,
            },
            ScreenshotBorderIntensity::Balanced => Self {
                stroke: 2.5,
                chase: 1.35,
                glow: 7.4,
                color_speed: 1.0 / 12.0,
                angle_speed: 0.62,
                pulse_speed: 2.4,
                dash_speed: 54.0,
                glow_alpha: 0.28,
                bloom_alpha: 0.42,
                chase_alpha: 0.78,
            },
            ScreenshotBorderIntensity::Bold => Self {
                stroke: 3.3,
                chase: 1.85,
                glow: 10.6,
                color_speed: 1.0 / 9.0,
                angle_speed: 0.8,
                pulse_speed: 2.9,
                dash_speed: 72.0,
                glow_alpha: 0.36,
                bloom_alpha: 0.52,
                chase_alpha: 0.9,
            },
        }
    }

    /// How far the widest layer of a stroke reaches from the center of its line.
    pub fn reach(&self) -> f32 {
        self.stroke / 2.0 + self.glow * 0.9
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Palette {
    Aurora,
    Solid([u8; 3]),
}

impl Palette {
    pub fn sample(self, phase: f32, alpha: f32) -> Color {
        let [r, g, b] = match self {
            Self::Solid(rgb) => rgb.map(f32::from),
            Self::Aurora => {
                let scaled = phase.rem_euclid(1.0) * AURORA.len() as f32;
                let index = scaled as usize % AURORA.len();
                let t = scaled.fract();
                let smooth = t * t * (3.0 - 2.0 * t);
                let (from, to) = (AURORA[index], AURORA[(index + 1) % AURORA.len()]);
                std::array::from_fn(|channel| {
                    from[channel] + (to[channel] - from[channel]) * smooth
                })
            }
        };
        let unit = |value: f32| value.clamp(0.0, 1.0);
        Color::from_rgba(
            unit(r / 255.0),
            unit(g / 255.0),
            unit(b / 255.0),
            unit(alpha),
        )
        .unwrap_or(Color::TRANSPARENT)
    }

    /// The palette across a line through `center`, starting at `phase`.
    pub fn gradient(
        self,
        center: Point,
        span: f32,
        angle: f32,
        phase: f32,
        alpha: f32,
    ) -> Shader<'static> {
        let (dx, dy) = (angle.cos() * span, angle.sin() * span);
        let last = (GRADIENT_STOP_OFFSETS.len() - 1) as f32;
        let stops = GRADIENT_STOP_OFFSETS
            .iter()
            .enumerate()
            .map(|(index, offset)| {
                GradientStop::new(index as f32 / last, self.sample(phase + offset, alpha))
            })
            .collect();
        LinearGradient::new(
            Point::from_xy(center.x - dx, center.y - dy),
            Point::from_xy(center.x + dx, center.y + dy),
            stops,
            SpreadMode::Pad,
            Transform::identity(),
        )
        .unwrap_or_else(|| Shader::SolidColor(self.sample(phase, alpha)))
    }
}

pub fn paint(shader: Shader<'_>) -> Paint<'_> {
    Paint {
        shader,
        anti_alias: true,
        ..Paint::default()
    }
}

/// Everything that stays the same between frames. Lengths are in unscaled pixels.
#[derive(Debug, Clone, Copy)]
pub struct Look {
    pub profile: Profile,
    pub palette: Palette,
    pub scale: f32,
}

/// A ring in the style of the animated border.
pub fn ring(
    pixmap: &mut Pixmap,
    look: &Look,
    center: Point,
    radius: f32,
    seconds: f32,
    opacity: f32,
) {
    if let Some(path) = PathBuilder::from_circle(center.x, center.y, radius) {
        animated_path(pixmap, look, &path, center, radius * 2.0, seconds, opacity);
    }
}

/// A line in the style of the animated border. `center` and `extent` place the colors.
pub fn animated_path(
    pixmap: &mut Pixmap,
    look: &Look,
    path: &Path,
    center: Point,
    extent: f32,
    seconds: f32,
    opacity: f32,
) {
    let base = look.profile.stroke;
    for (width, alpha) in look.layers(base, seconds) {
        let shader = look.shader(
            center,
            extent * std::f32::consts::SQRT_2,
            seconds,
            alpha * opacity,
        );
        stroke(pixmap, path, shader, width, None, look.scale);
    }
    look.chase(pixmap, path, base, seconds, opacity);
}

/// The same layers as filled shapes. `outline` returns the shape for a width, `line` its middle.
#[allow(clippy::too_many_arguments)]
pub fn animated_ribbon(
    pixmap: &mut Pixmap,
    look: &Look,
    outline: impl Fn(f32) -> Option<Path>,
    line: Option<Path>,
    base: f32,
    center: Point,
    extent: f32,
    seconds: f32,
) {
    for (width, alpha) in look.layers(base, seconds) {
        if let Some(path) = outline(width) {
            pixmap.fill_path(
                &path,
                &paint(look.shader(center, extent, seconds, alpha)),
                FillRule::Winding,
                Transform::from_scale(look.scale, look.scale),
                None,
            );
        }
    }
    if let Some(line) = line {
        look.chase(pixmap, &line, base, seconds, 1.0);
    }
}

impl Look {
    /// Width and opacity of the halo, the bloom, and the line itself.
    fn layers(&self, base: f32, seconds: f32) -> [(f32, f32); 3] {
        let profile = &self.profile;
        let pulse = pulse_at(seconds * profile.pulse_speed);
        let width_scale = (base / 3.0).max(1.0);
        [
            (
                base + profile.glow * (1.28 + 0.36 * pulse) * width_scale.min(1.9),
                profile.glow_alpha * (0.55 + 0.45 * pulse),
            ),
            (
                base + profile.glow * (0.58 + 0.2 * pulse) * width_scale.min(1.6),
                profile.bloom_alpha * (0.7 + 0.3 * pulse),
            ),
            (base * (0.96 + 0.08 * pulse), 1.0),
        ]
    }

    fn shader(&self, center: Point, diagonal: f32, seconds: f32, alpha: f32) -> Shader<'static> {
        self.palette.gradient(
            center,
            (diagonal * 0.55).max(90.0),
            seconds * self.profile.angle_speed,
            seconds * self.profile.color_speed,
            alpha,
        )
    }

    /// The white dashes that run along the line.
    fn chase(&self, pixmap: &mut Pixmap, path: &Path, base: f32, seconds: f32, opacity: f32) {
        let profile = &self.profile;
        let pulse = pulse_at(seconds * profile.pulse_speed);
        let dash = StrokeDash::new(
            vec![(base * 3.0).max(10.0), (base * 5.0).max(16.0)],
            -(seconds * profile.dash_speed),
        );
        let width_scale = (base / 3.0).max(1.0);
        stroke(
            pixmap,
            path,
            white(profile.chase_alpha * (0.72 + 0.28 * pulse) * opacity),
            (profile.chase * width_scale.sqrt())
                .min(base * 0.36)
                .max(1.0),
            dash,
            self.scale,
        );
    }
}

/// The soft light of the Live Draw sparkle, dimmed so the content below stays readable.
pub fn glow(pixmap: &mut Pixmap, look: &Look, center: Point, radius: f32, seconds: f32) {
    let phase = seconds * look.profile.color_speed;
    let strength = look.profile.glow_alpha;
    let shader = RadialGradient::new(
        center,
        0.0,
        center,
        radius,
        vec![
            GradientStop::new(0.0, look.palette.sample(phase, strength)),
            GradientStop::new(0.55, look.palette.sample(phase + 0.16, strength * 0.45)),
            GradientStop::new(1.0, look.palette.sample(phase + 0.16, 0.0)),
        ],
        SpreadMode::Pad,
        Transform::identity(),
    );
    if let (Some(shader), Some(path)) =
        (shader, PathBuilder::from_circle(center.x, center.y, radius))
    {
        pixmap.fill_path(
            &path,
            &paint(shader),
            FillRule::Winding,
            Transform::from_scale(look.scale, look.scale),
            None,
        );
    }
}

/// A thin white line like the ring inside the Live Draw sparkle.
pub fn white_line(pixmap: &mut Pixmap, look: &Look, path: Option<Path>, opacity: f32) {
    if let Some(path) = path {
        stroke(pixmap, &path, white(0.85 * opacity), 1.5, None, look.scale);
    }
}

pub fn white(alpha: f32) -> Shader<'static> {
    Shader::SolidColor(
        Color::from_rgba(1.0, 1.0, 1.0, alpha.clamp(0.0, 1.0)).unwrap_or(Color::WHITE),
    )
}

pub fn pulse_at(angle: f32) -> f32 {
    0.5 + 0.5 * (angle % TAU).sin()
}

pub fn stroke(
    pixmap: &mut Pixmap,
    path: &Path,
    shader: Shader<'_>,
    width: f32,
    dash: Option<StrokeDash>,
    scale: f32,
) {
    let stroke = Stroke {
        width,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        dash,
        ..Stroke::default()
    };
    pixmap.stroke_path(
        path,
        &paint(shader),
        &stroke,
        Transform::from_scale(scale, scale),
        None,
    );
}

/// Starts fast and settles, like the closing animation of Live Draw.
pub fn ease_out(t: f32) -> f32 {
    ((t.clamp(0.0, 1.0) * PI) / 2.0).sin()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aurora_starts_with_the_first_color_and_wraps() {
        let first = Palette::Aurora.sample(0.0, 1.0).to_color_u8();
        assert_eq!((first.red(), first.green(), first.blue()), (255, 56, 146));
        assert_eq!(Palette::Aurora.sample(1.0, 1.0).to_color_u8(), first);
        assert_eq!(Palette::Aurora.sample(-1.0, 1.0).to_color_u8(), first);
    }

    #[test]
    fn ring_stays_within_its_reach() {
        for intensity in [
            ScreenshotBorderIntensity::Subtle,
            ScreenshotBorderIntensity::Balanced,
            ScreenshotBorderIntensity::Bold,
        ] {
            let look = Look {
                profile: Profile::of(intensity),
                palette: Palette::Aurora,
                scale: 1.0,
            };
            let radius = 20.0;
            let half = (radius + look.profile.reach()).ceil() + 1.0;
            let size = half as u32 * 2;
            for step in 0..20 {
                let mut pixmap = Pixmap::new(size, size).expect("pixmap");
                let center = Point::from_xy(half, half);
                ring(&mut pixmap, &look, center, radius, step as f32 * 0.2, 1.0);
                let clipped = (0..size).any(|x| pixmap.pixel(x, 0).is_some_and(|p| p.alpha() > 0));
                assert!(!clipped, "{intensity:?} at step {step}");
            }
        }
    }
}
