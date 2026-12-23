//! Short animations that show which mouse button was pressed or where the wheel turned. They
//! match the preview in `src/lib/live-cursor.ts`; change both together.

use std::f32::consts::PI;

use tiny_skia::{Path, PathBuilder, Pixmap, Point};

use super::chrome::{self, Look};
use super::clicks::Button;

/// The second wave follows the first after this share of the animation.
const SECOND_WAVE_DELAY: f32 = 0.22;
const SECOND_WAVE_SIZE: f32 = 0.7;
const START_RADIUS: f32 = 0.4;
const END_RADIUS: f32 = 1.7;
/// The part of a circle that a wave to one side covers.
const SIDE_SWEEP: f32 = PI * 0.8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    Click(Button),
    ScrollUp,
    ScrollDown,
}

/// How far an effect reaches from its center, without its glow.
pub fn reach(effect: Effect, radius: f32) -> f32 {
    match effect {
        Effect::Click(_) => radius * END_RADIUS,
        Effect::ScrollUp | Effect::ScrollDown => arrow_start(effect, radius) + radius,
    }
}

/// Where the first arrow starts. Scrolling down starts below the cursor, which grows by 3.25
/// units for each unit of the ring radius.
fn arrow_start(effect: Effect, radius: f32) -> f32 {
    let outside_ring = radius * 1.55;
    if effect == Effect::ScrollDown {
        outside_ring.max((radius - 20.0) * 3.25 + radius * 0.35)
    } else {
        outside_ring
    }
}

pub fn draw(
    pixmap: &mut Pixmap,
    look: &Look,
    center: Point,
    radius: f32,
    effect: Effect,
    progress: f32,
    seconds: f32,
) {
    match effect {
        Effect::Click(button) => {
            wave(pixmap, look, center, radius, button, progress, seconds);
            if button != Button::Middle {
                let second = (progress - SECOND_WAVE_DELAY) / (1.0 - SECOND_WAVE_DELAY);
                let radius = radius * SECOND_WAVE_SIZE;
                wave(pixmap, look, center, radius, button, second, seconds);
            }
        }
        Effect::ScrollUp | Effect::ScrollDown => {
            arrows(pixmap, look, center, radius, effect, progress, seconds);
        }
    }
}

/// The outline of a button: the left or right side of a circle, or all of it for the wheel.
pub fn button_path(center: Point, radius: f32, button: Button) -> Option<Path> {
    const STEPS: u32 = 32;
    let middle = match button {
        Button::Left => PI,
        Button::Right => 0.0,
        Button::Middle => return PathBuilder::from_circle(center.x, center.y, radius),
    };
    let mut path = PathBuilder::new();
    for step in 0..=STEPS {
        let angle = middle + SIDE_SWEEP * (step as f32 / STEPS as f32 - 0.5);
        let (x, y) = (
            center.x + angle.cos() * radius,
            center.y + angle.sin() * radius,
        );
        if step == 0 {
            path.move_to(x, y);
        } else {
            path.line_to(x, y);
        }
    }
    path.finish()
}

fn wave(
    pixmap: &mut Pixmap,
    look: &Look,
    center: Point,
    radius: f32,
    button: Button,
    progress: f32,
    seconds: f32,
) {
    if !(0.0..1.0).contains(&progress) {
        return;
    }
    let eased = chrome::ease_out(progress);
    let current = radius * (START_RADIUS + (END_RADIUS - START_RADIUS) * eased);
    let opacity = 1.0 - progress * progress;
    if let Some(path) = button_path(center, current, button) {
        chrome::animated_path(pixmap, look, &path, center, current * 2.0, seconds, opacity);
    }
    if button == Button::Middle {
        chrome::white_line(
            pixmap,
            look,
            button_path(center, current * 0.6, button),
            opacity * 0.6,
        );
    }
}

/// Two arrow heads that move up or down.
fn arrows(
    pixmap: &mut Pixmap,
    look: &Look,
    center: Point,
    radius: f32,
    effect: Effect,
    progress: f32,
    seconds: f32,
) {
    if !(0.0..1.0).contains(&progress) {
        return;
    }
    let opacity = 1.0 - progress * progress;
    let start = arrow_start(effect, radius);
    let direction = if effect == Effect::ScrollDown {
        1.0
    } else {
        -1.0
    };
    let (half_width, height) = (radius * 0.4, radius * 0.26);
    for index in [0.0, 1.0] {
        let distance = start + radius * (0.6 * chrome::ease_out(progress) + 0.4 * index);
        let tip = center.y + direction * distance;
        let mut path = PathBuilder::new();
        path.move_to(center.x - half_width, tip - direction * height);
        path.line_to(center.x, tip);
        path.line_to(center.x + half_width, tip - direction * height);
        if let Some(path) = path.finish() {
            let middle = Point::from_xy(center.x, tip);
            let fade = opacity * (1.0 - 0.4 * index);
            chrome::animated_path(pixmap, look, &path, middle, half_width * 2.0, seconds, fade);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live_cursor::chrome::{Palette, Profile};
    use crate::settings::ScreenshotBorderIntensity;

    /// Drawn opacity left, right, above, and below the center.
    fn weights(effect: Effect) -> [u64; 4] {
        let look = Look {
            profile: Profile::of(ScreenshotBorderIntensity::Bold),
            palette: Palette::Aurora,
            scale: 1.0,
        };
        let radius = 36.0;
        let half = (reach(effect, radius) + look.profile.reach()).ceil() + 2.0;
        let size = half as u32 * 2;
        let mut sums = [0; 4];
        for step in 0..20 {
            let mut pixmap = Pixmap::new(size, size).expect("pixmap");
            let center = Point::from_xy(half, half);
            draw(
                &mut pixmap,
                &look,
                center,
                radius,
                effect,
                step as f32 / 20.0,
                1.0,
            );
            for (index, pixel) in pixmap.pixels().iter().enumerate() {
                let (x, y) = (index as u32 % size, index as u32 / size);
                let alpha = u64::from(pixel.alpha());
                let edge = x == 0 || y == 0 || x == size - 1 || y == size - 1;
                assert!(!edge || alpha == 0, "{effect:?} is cut off at step {step}");
                sums[usize::from(x >= size / 2)] += alpha;
                sums[2 + usize::from(y >= size / 2)] += alpha;
            }
        }
        sums
    }

    #[test]
    fn every_effect_points_to_its_side() {
        let [left, right, ..] = weights(Effect::Click(Button::Left));
        assert!(left > right * 5, "{left} {right}");
        let [left, right, ..] = weights(Effect::Click(Button::Right));
        assert!(right > left * 5, "{left} {right}");
        let [left, right, up, down] = weights(Effect::Click(Button::Middle));
        assert!(left.abs_diff(right) < left / 10 && up.abs_diff(down) < up / 10);
        let [.., up, down] = weights(Effect::ScrollUp);
        assert!(up > 0 && down == 0, "{up} {down}");
        let [.., up, down] = weights(Effect::ScrollDown);
        assert!(down > 0 && up == 0, "{up} {down}");
    }
}
