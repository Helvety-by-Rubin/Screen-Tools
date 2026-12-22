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
    fn clamps_to_bounds() {
        let bounds = Rect {
            x: 0,
            y: 0,
            width: 100,
            height: 80,
        };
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
