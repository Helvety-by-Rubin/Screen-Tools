//! The cursor shapes, drawn on a 32 × 32 grid so they stay sharp at every size.

use std::f32::consts::TAU;

use tiny_skia::{
    Color, FillRule, LineCap, LineJoin, Path, PathBuilder, Pixmap, Point, Rect, Shader, Stroke,
    Transform,
};

use super::chrome::{self, Palette};

const GRID: f32 = 32.0;
const SPINNER_DOTS: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    Arrow,
    Hand,
    Text,
    Cross,
    Up,
    SizeVertical,
    SizeHorizontal,
    SizeFalling,
    SizeRising,
    Move,
    Unavailable,
    Help,
    Busy,
    Working,
}

impl Shape {
    pub const ALL: [Self; 14] = [
        Self::Arrow,
        Self::Hand,
        Self::Text,
        Self::Cross,
        Self::Up,
        Self::SizeVertical,
        Self::SizeHorizontal,
        Self::SizeFalling,
        Self::SizeRising,
        Self::Move,
        Self::Unavailable,
        Self::Help,
        Self::Busy,
        Self::Working,
    ];

    /// The point of the shape that clicks, on the grid.
    pub fn hotspot(self) -> (f32, f32) {
        match self {
            Self::Arrow | Self::Help | Self::Working => (2.0, 2.0),
            Self::Hand => (12.2, 2.0),
            Self::Up => (16.0, 3.0),
            _ => (16.0, 16.0),
        }
    }

    fn spinner(self) -> Option<(Point, f32)> {
        match self {
            Self::Busy => Some((Point::from_xy(16.0, 16.0), 9.0)),
            Self::Working => Some((Point::from_xy(23.5, 8.5), 5.0)),
            _ => None,
        }
    }

    pub fn spins(self) -> bool {
        self.spinner().is_some()
    }

    fn paths(self) -> Vec<Path> {
        let double_arrow = |head_width: f32, head_length: f32, shaft: f32, degrees: f32| {
            let (left, right) = (16.0 - head_width / 2.0, 16.0 + head_width / 2.0);
            let (shaft_left, shaft_right) = (16.0 - shaft / 2.0, 16.0 + shaft / 2.0);
            let (top, bottom) = (3.0 + head_length, 29.0 - head_length);
            polygon(&[
                (16.0, 3.0),
                (right, top),
                (shaft_right, top),
                (shaft_right, bottom),
                (right, bottom),
                (16.0, 29.0),
                (left, bottom),
                (shaft_left, bottom),
                (shaft_left, top),
                (left, top),
            ])
            .and_then(|path| path.transform(Transform::from_rotate_at(degrees, 16.0, 16.0)))
        };
        let resize = |degrees: f32| double_arrow(12.0, 7.0, 3.4, degrees);
        let slim = |degrees: f32| double_arrow(8.0, 4.6, 2.2, degrees);
        let paths = match self {
            Self::Arrow | Self::Working => vec![arrow()],
            Self::Help => vec![
                arrow(),
                outline(
                    |path| {
                        path.move_to(20.0, 7.5);
                        path.cubic_to(20.0, 2.2, 27.6, 2.2, 27.6, 7.2);
                        path.cubic_to(27.6, 10.4, 23.8, 10.2, 23.8, 14.0);
                    },
                    2.6,
                ),
                PathBuilder::from_circle(23.8, 18.4, 1.7),
            ],
            Self::Hand => vec![
                rounded(10.0, 2.0, 4.4, 18.0, 2.2),
                rounded(13.8, 10.0, 4.4, 10.0, 2.2),
                rounded(17.5, 11.0, 4.2, 10.0, 2.1),
                rounded(21.0, 12.4, 4.0, 10.0, 2.0),
                rounded(10.0, 15.5, 15.0, 13.0, 5.0),
                line(&[(5.6, 16.6), (12.0, 24.5)], 4.4),
            ],
            Self::Text => vec![
                line(&[(16.0, 6.0), (16.0, 26.0)], 2.2),
                line(&[(12.5, 5.0), (16.0, 6.4), (19.5, 5.0)], 2.2),
                line(&[(12.5, 27.0), (16.0, 25.6), (19.5, 27.0)], 2.2),
            ],
            // Open in the middle, so the target stays visible.
            Self::Cross => vec![
                line(&[(16.0, 4.0), (16.0, 12.0)], 2.2),
                line(&[(16.0, 20.0), (16.0, 28.0)], 2.2),
                line(&[(4.0, 16.0), (12.0, 16.0)], 2.2),
                line(&[(20.0, 16.0), (28.0, 16.0)], 2.2),
                PathBuilder::from_circle(16.0, 16.0, 1.0),
            ],
            Self::Up => vec![polygon(&[
                (16.0, 3.0),
                (23.0, 11.0),
                (18.0, 11.0),
                (18.0, 28.0),
                (14.0, 28.0),
                (14.0, 11.0),
                (9.0, 11.0),
            ])],
            Self::SizeVertical => vec![resize(0.0)],
            Self::SizeHorizontal => vec![resize(90.0)],
            Self::SizeFalling => vec![resize(-45.0)],
            Self::SizeRising => vec![resize(45.0)],
            Self::Move => vec![slim(0.0), slim(90.0)],
            Self::Unavailable => vec![
                PathBuilder::from_circle(16.0, 16.0, 10.0).and_then(|path| widen(&path, 3.4)),
                line(&[(9.2, 9.2), (22.8, 22.8)], 3.4),
            ],
            Self::Busy => Vec::new(),
        };
        paths.into_iter().flatten().collect()
    }
}

/// Paints one frame. `progress` runs from 0 to 1 over the animation and joins up at the ends.
pub fn render(shape: Shape, size: u32, palette: Palette, progress: f32) -> Option<Pixmap> {
    let mut pixmap = Pixmap::new(size, size)?;
    let scale = size as f32 / GRID;
    let paths = shape.paths();

    // All outlines go below all fills, so overlapping parts join into one shape.
    let shadow = Color::from_rgba8(0, 0, 0, 90);
    for path in &paths {
        chrome::stroke(
            &mut pixmap,
            path,
            Shader::SolidColor(shadow),
            3.8,
            None,
            scale,
        );
    }
    for path in &paths {
        chrome::stroke(&mut pixmap, path, chrome::white(1.0), 2.4, None, scale);
    }
    let gradient = palette.gradient(
        Point::from_xy(14.0, 14.0),
        15.0,
        TAU / 8.0,
        if shape.spins() { 0.0 } else { progress },
        1.0,
    );
    for path in &paths {
        fill(&mut pixmap, path, gradient.clone(), scale);
    }
    if shape == Shape::Hand {
        for x in [14.1, 17.8, 21.3] {
            if let Some(path) = segment(&[(x, 15.0), (x, 19.0)]) {
                chrome::stroke(&mut pixmap, &path, chrome::white(0.9), 0.9, None, scale);
            }
        }
    }
    if let Some((center, radius)) = shape.spinner() {
        spinner(&mut pixmap, center, radius, palette, progress, scale);
    }
    Some(pixmap)
}

fn spinner(
    pixmap: &mut Pixmap,
    center: Point,
    radius: f32,
    palette: Palette,
    progress: f32,
    scale: f32,
) {
    let dots: Vec<_> = (0..SPINNER_DOTS)
        .filter_map(|index| {
            let share = index as f32 / SPINNER_DOTS as f32;
            let angle = (share + progress) * TAU;
            let path = PathBuilder::from_circle(
                center.x + angle.cos() * radius,
                center.y + angle.sin() * radius,
                radius * (0.1 + 0.18 * share),
            )?;
            Some((path, share))
        })
        .collect();
    for (path, _) in &dots {
        let shadow = Color::from_rgba8(0, 0, 0, 90);
        chrome::stroke(pixmap, path, Shader::SolidColor(shadow), 3.0, None, scale);
    }
    for (path, _) in &dots {
        chrome::stroke(pixmap, path, chrome::white(1.0), 1.8, None, scale);
    }
    for (path, share) in &dots {
        fill(
            pixmap,
            path,
            Shader::SolidColor(palette.sample(*share, 1.0)),
            scale,
        );
    }
}

fn fill(pixmap: &mut Pixmap, path: &Path, shader: Shader<'_>, scale: f32) {
    pixmap.fill_path(
        path,
        &chrome::paint(shader),
        FillRule::Winding,
        Transform::from_scale(scale, scale),
        None,
    );
}

/// The points match the preview in `src/lib/live-cursor.ts`.
fn arrow() -> Option<Path> {
    polygon(&[
        (2.0, 2.0),
        (2.0, 22.6),
        (6.8, 18.3),
        (10.1, 25.8),
        (13.9, 24.1),
        (10.6, 16.8),
        (17.0, 16.4),
    ])
}

fn segment(points: &[(f32, f32)]) -> Option<Path> {
    let mut path = PathBuilder::new();
    let (first, rest) = points.split_first()?;
    path.move_to(first.0, first.1);
    for (x, y) in rest {
        path.line_to(*x, *y);
    }
    path.finish()
}

fn polygon(points: &[(f32, f32)]) -> Option<Path> {
    let mut path = PathBuilder::new();
    let (first, rest) = points.split_first()?;
    path.move_to(first.0, first.1);
    for (x, y) in rest {
        path.line_to(*x, *y);
    }
    path.close();
    path.finish()
}

fn line(points: &[(f32, f32)], width: f32) -> Option<Path> {
    segment(points).and_then(|path| widen(&path, width))
}

fn outline(build: impl FnOnce(&mut PathBuilder), width: f32) -> Option<Path> {
    let mut path = PathBuilder::new();
    build(&mut path);
    path.finish().and_then(|path| widen(&path, width))
}

fn widen(path: &Path, width: f32) -> Option<Path> {
    let stroke = Stroke {
        width,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        ..Stroke::default()
    };
    path.stroke(&stroke, 8.0)
}

fn rounded(x: f32, y: f32, width: f32, height: f32, radius: f32) -> Option<Path> {
    // A circle's quarter as a cubic curve.
    const ARC: f32 = 0.552_284_8;
    let rect = Rect::from_xywh(x, y, width, height)?;
    let r = radius.min(width / 2.0).min(height / 2.0);
    let c = r * (1.0 - ARC);
    let (l, t, rt, b) = (rect.left(), rect.top(), rect.right(), rect.bottom());
    let mut path = PathBuilder::new();
    path.move_to(l + r, t);
    path.line_to(rt - r, t);
    path.cubic_to(rt - c, t, rt, t + c, rt, t + r);
    path.line_to(rt, b - r);
    path.cubic_to(rt, b - c, rt - c, b, rt - r, b);
    path.line_to(l + r, b);
    path.cubic_to(l + c, b, l, b - c, l, b - r);
    path.line_to(l, t + r);
    path.cubic_to(l, t + c, l + c, t, l + r, t);
    path.close();
    path.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shape_is_drawn_inside_the_cursor() {
        for shape in Shape::ALL {
            let pixmap = render(shape, 64, Palette::Aurora, 0.3).expect("rendered");
            let alpha = |x: u32, y: u32| pixmap.pixel(x, y).map_or(0, |pixel| pixel.alpha());
            assert!(
                pixmap.pixels().iter().any(|pixel| pixel.alpha() == 255),
                "{shape:?} is empty"
            );
            // The tip of the arrow may touch the edge; the far sides must stay clear.
            let cut = (0..64).any(|at| alpha(63, at) > 0 || alpha(at, 63) > 0);
            assert!(!cut, "{shape:?} is cut off");
        }
    }

    #[test]
    fn animation_joins_up_at_the_ends() {
        for shape in [Shape::Arrow, Shape::Hand, Shape::Text] {
            let first = render(shape, 48, Palette::Aurora, 0.0).expect("rendered");
            let last = render(shape, 48, Palette::Aurora, 1.0).expect("rendered");
            let difference = first
                .data()
                .iter()
                .zip(last.data())
                .map(|(a, b)| a.abs_diff(*b))
                .max();
            assert!(difference <= Some(2), "{shape:?}: {difference:?}");
        }
    }
}
