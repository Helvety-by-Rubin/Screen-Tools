//! The comet tail behind the moving cursor.

use std::collections::VecDeque;
use std::f32::consts::PI;
use std::time::{Duration, Instant};

use tiny_skia::{Path, PathBuilder, Pixmap, Point};

use super::chrome::{self, Look};
use super::layer::Layer;

/// How long the tail takes to catch up with the cursor.
const LIFE: Duration = Duration::from_millis(380);
/// Before display scaling. Keeps the window small, however fast the mouse moves.
const MAX_LENGTH: f32 = 480.0;
const SAMPLE_SPACING: f32 = 4.0;
/// The white line ends before the tip, where the tail gets thinner than the line.
const LINE_SHARE: f32 = 0.7;
const CAP_STEPS: u32 = 12;

#[derive(Default)]
pub struct Tail {
    scale: f32,
    /// Oldest first.
    points: VecDeque<((i32, i32), Instant)>,
    layer: Option<Layer>,
}

impl Tail {
    pub fn is_visible(&self) -> bool {
        !self.points.is_empty()
    }

    /// Follows `cursor`, or lets the rest of the tail run out without one.
    pub fn draw(
        &mut self,
        cursor: Option<(i32, i32)>,
        look: &Look,
        width: f32,
        now: Instant,
        seconds: f32,
    ) {
        if let Some(cursor) = cursor {
            // A resting cursor stays the head while the tail catches up.
            if self.points.back().is_some_and(|(last, _)| *last == cursor) {
                self.points.pop_back();
            }
            self.points.push_back((cursor, now));
            self.scale = look.scale;
        }
        while self
            .points
            .front()
            .is_some_and(|(_, at)| now.duration_since(*at) >= LIFE)
        {
            self.points.pop_front();
        }
        let look = Look {
            scale: self.scale,
            ..*look
        };
        if !self.show(&look, width, seconds)
            && let Some(layer) = &mut self.layer
        {
            layer.hide();
        }
    }

    pub fn raise(&self) {
        if let Some(layer) = &self.layer {
            layer.raise();
        }
    }

    fn show(&mut self, look: &Look, width: f32, seconds: f32) -> bool {
        // Newest first, measured from there so the head keeps its place on the screen.
        let Some(&(origin, _)) = self.points.back() else {
            return false;
        };
        let points: Vec<_> = self
            .points
            .iter()
            .rev()
            .map(|((x, y), _)| {
                Point::from_xy(
                    (x - origin.0) as f32 / self.scale,
                    (y - origin.1) as f32 / self.scale,
                )
            })
            .collect();
        let path = limited(&smooth(&points), MAX_LENGTH);
        let Some((left, top, right, bottom)) = bounds(&path).filter(|_| path.len() > 1) else {
            return false;
        };

        // Only as large as the tail, because this is painted for every frame.
        let margin = width + look.profile.reach() * 1.5;
        let half = |length: f32| ((length / 2.0 + margin) * self.scale).ceil();
        let (half_width, half_height) = (half(right - left), half(bottom - top));
        let size = half(MAX_LENGTH) as u32 * 2;
        // Whole pixels, so the tail does not shift against the layer.
        let center = (
            origin.0 + ((left + right) / 2.0 * self.scale).round() as i32,
            origin.1 + ((top + bottom) / 2.0 * self.scale).round() as i32,
        );
        let dx = (half_width - (center.0 - origin.0) as f32) / self.scale;
        let dy = (half_height - (center.1 - origin.1) as f32) / self.scale;
        let path: Vec<_> = path
            .iter()
            .map(|point| Point::from_xy(point.x + dx, point.y + dy))
            .collect();

        if self.layer.as_ref().is_none_or(|layer| layer.size() != size) {
            self.layer = Layer::new(size)
                .inspect_err(|error| log::warn!("Could not show the comet tail: {error}"))
                .ok();
        }
        let (Some(layer), Some(mut pixmap)) = (
            &mut self.layer,
            Pixmap::new(half_width as u32 * 2, half_height as u32 * 2),
        ) else {
            return false;
        };
        paint(&mut pixmap, look, &path, width, seconds);
        layer.show(&pixmap, center);
        true
    }
}

/// Paints a tail along `path`, which starts at the cursor.
/// Matches `drawTail` in `src/lib/live-cursor.ts`.
fn paint(pixmap: &mut Pixmap, look: &Look, path: &[Point], width: f32, seconds: f32) {
    let Some((left, top, right, bottom)) = bounds(path) else {
        return;
    };
    let center = Point::from_xy((left + right) / 2.0, (top + bottom) / 2.0);
    let extent = (right - left).hypot(bottom - top);
    let shown = (path.len() as f32 * LINE_SHARE) as usize;
    chrome::animated_ribbon(
        pixmap,
        look,
        |width| ribbon(path, width),
        line(&path[..shown]),
        width,
        center,
        extent,
        seconds,
    );
}

/// The outline of a line that starts round and `width` wide and ends in a point.
fn ribbon(points: &[Point], width: f32) -> Option<Path> {
    let last = points.len().checked_sub(1).filter(|last| *last > 0)?;
    let side = |index: usize, sign: f32| {
        let (before, after) = (
            points[index.saturating_sub(1)],
            points[(index + 1).min(last)],
        );
        let (dx, dy) = (after.x - before.x, after.y - before.y);
        let length = dx.hypot(dy).max(f32::EPSILON);
        let half = sign * width / 2.0 * (1.0 - index as f32 / last as f32);
        let point = points[index];
        (point.x - dy / length * half, point.y + dx / length * half)
    };
    let mut path = PathBuilder::new();
    let (x, y) = side(0, 1.0);
    path.move_to(x, y);
    for index in 1..=last {
        let (x, y) = side(index, 1.0);
        path.line_to(x, y);
    }
    for index in (0..last).rev() {
        let (x, y) = side(index, -1.0);
        path.line_to(x, y);
    }
    let (head, next) = (points[0], points[1]);
    let angle = (next.y - head.y).atan2(next.x - head.x);
    for step in 1..CAP_STEPS {
        let turn = angle - PI / 2.0 - PI * step as f32 / CAP_STEPS as f32;
        path.line_to(
            head.x + turn.cos() * width / 2.0,
            head.y + turn.sin() * width / 2.0,
        );
    }
    path.close();
    path.finish()
}

fn line(points: &[Point]) -> Option<Path> {
    let (first, rest) = points.split_first()?;
    let mut path = PathBuilder::new();
    path.move_to(first.x, first.y);
    for point in rest {
        path.line_to(point.x, point.y);
    }
    path.finish()
}

/// Follows the same curve as `smoothPoints` in `src/livedraw/outro.ts`.
fn smooth(points: &[Point]) -> Vec<Point> {
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return Vec::new();
    };
    let mut result = vec![*first];
    let mut from = *first;
    for pair in points[1..].windows(2) {
        let control = pair[0];
        let to = Point::from_xy((control.x + pair[1].x) / 2.0, (control.y + pair[1].y) / 2.0);
        let steps = ((to.x - from.x).hypot(to.y - from.y) / SAMPLE_SPACING)
            .ceil()
            .max(1.0) as u32;
        for step in 1..=steps {
            let t = step as f32 / steps as f32;
            let u = 1.0 - t;
            result.push(Point::from_xy(
                u * u * from.x + 2.0 * u * t * control.x + t * t * to.x,
                u * u * from.y + 2.0 * u * t * control.y + t * t * to.y,
            ));
        }
        from = to;
    }
    // The last piece is straight, but needs points of its own to taper evenly.
    let steps = ((last.x - from.x).hypot(last.y - from.y) / SAMPLE_SPACING).ceil() as u32;
    for step in 1..=steps {
        let t = step as f32 / steps as f32;
        result.push(Point::from_xy(
            from.x + (last.x - from.x) * t,
            from.y + (last.y - from.y) * t,
        ));
    }
    result
}

fn limited(points: &[Point], max_length: f32) -> Vec<Point> {
    let mut length = 0.0;
    let mut result: Vec<Point> = Vec::with_capacity(points.len());
    for point in points {
        if let Some(last) = result.last() {
            length += (point.x - last.x).hypot(point.y - last.y);
        }
        if length > max_length {
            break;
        }
        result.push(*point);
    }
    result
}

/// Left, top, right, and bottom.
fn bounds(points: &[Point]) -> Option<(f32, f32, f32, f32)> {
    let first = points.first()?;
    Some(points.iter().fold(
        (first.x, first.y, first.x, first.y),
        |(left, top, right, bottom), point| {
            (
                left.min(point.x),
                top.min(point.y),
                right.max(point.x),
                bottom.max(point.y),
            )
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_moves_are_cut_to_the_window() {
        let fast = [Point::from_xy(0.0, 0.0), Point::from_xy(4000.0, 0.0)];
        let path = limited(&smooth(&fast), MAX_LENGTH);
        let (left, _, right, _) = bounds(&path).expect("points");
        assert!(right - left <= MAX_LENGTH && right - left > MAX_LENGTH - 10.0);
    }

    #[test]
    fn tail_starts_wide_at_the_cursor_and_ends_in_a_point() {
        let points = smooth(&[Point::from_xy(0.0, 0.0), Point::from_xy(100.0, 0.0)]);
        let path = ribbon(&points, 10.0).expect("ribbon");
        let first = path.points().first().expect("first");
        assert!(first.x.abs() < 0.01 && (first.y.abs() - 5.0).abs() < 0.01);
        assert!((path.bounds().right() - 100.0).abs() < 0.01);
        assert!(
            (path.bounds().left() + 5.0).abs() < 0.01,
            "round at the cursor"
        );
    }

    #[test]
    fn a_resting_cursor_has_no_tail() {
        assert!(ribbon(&smooth(&[Point::from_xy(3.0, 4.0)]), 10.0).is_none());
    }
}
