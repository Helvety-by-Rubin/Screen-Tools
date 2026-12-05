use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    #[must_use]
    #[allow(dead_code)]
    pub const fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }

    pub fn intersection(&self, other: &Rect) -> Option<Rect> {
        let x = self.x.max(other.x);
        let y = self.y.max(other.y);
        let right = (self.x + self.width).min(other.x + other.width);
        let bottom = (self.y + self.height).min(other.y + other.height);
        let width = right - x;
        let height = bottom - y;
        if width <= 0 || height <= 0 {
            None
        } else {
            Some(Rect {
                x,
                y,
                width,
                height,
            })
        }
    }

    pub fn clamp_to(&self, bounds: &Rect) -> Rect {
        self.intersection(bounds).unwrap_or(Rect {
            x: bounds.x,
            y: bounds.y,
            width: 0,
            height: 0,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::Rect;

    #[test]
    fn contains_and_clamp() {
        let bounds = Rect {
            x: 0,
            y: 0,
            width: 100,
            height: 80,
        };
        assert!(bounds.contains(0, 0));
        assert!(!bounds.contains(100, 0));
        let clipped = Rect {
            x: -10,
            y: 10,
            width: 40,
            height: 20,
        }
        .clamp_to(&bounds);
        assert_eq!(
            clipped,
            Rect {
                x: 0,
                y: 10,
                width: 30,
                height: 20
            }
        );
    }
}
