//! Puts the sound of several devices on one timeline and mixes it.

use std::collections::VecDeque;

pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: usize = 2;

/// The left and right sample of one moment.
pub type Frame = [f32; CHANNELS];

/// Device clocks run slightly fast or slow. From 5 ms on, one frame per packet corrects that, which
/// is inaudible.
const DRIFT: i64 = SAMPLE_RATE as i64 / 200;
/// From 40 ms on, it is a pause or a gap instead.
const GAP: i64 = SAMPLE_RATE as i64 / 25;
/// Louder sound is compressed instead of cut off.
const LIMIT_FROM: f32 = 0.8;

/// The sound of one device that is not mixed yet. Positions count frames from the start of the
/// recording.
#[derive(Default)]
pub struct Track {
    frames: VecDeque<Frame>,
    /// Position of the first frame, which is also the end of what was mixed.
    start: i64,
}

impl Track {
    /// Adds what a device recorded at a position. Without one, it continues the sound before it.
    pub fn push(&mut self, position: Option<i64>, frames: &[Frame]) {
        let end = self.start + self.frames.len() as i64;
        let ahead = position.map_or(0, |position| position - end);
        // The first sound, also after a pause, goes exactly where it belongs.
        let gap = if self.frames.is_empty() { 0 } else { GAP };
        let mut skipped = 0;
        if ahead > gap {
            let silence = self.frames.len() + ahead as usize;
            self.frames.resize(silence, [0.0; CHANNELS]);
        } else if ahead < -gap {
            skipped = ahead.unsigned_abs() as usize;
        } else if ahead > DRIFT {
            self.frames.extend(frames.first());
        } else if ahead < -DRIFT {
            skipped = 1;
        }
        self.frames.extend(frames.iter().skip(skipped));
    }

    /// Adds the next frames to the mix. What the device has not delivered is silent.
    pub fn mix_into(&mut self, mix: &mut [Frame]) {
        let available = self.frames.len().min(mix.len());
        for (mixed, frame) in mix.iter_mut().zip(self.frames.drain(..available)) {
            for (sum, sample) in mixed.iter_mut().zip(frame) {
                *sum += sample;
            }
        }
        self.start += mix.len() as i64;
    }
}

/// The 16-bit samples that the encoder reads.
pub fn to_pcm(mix: &[Frame]) -> impl Iterator<Item = i16> + '_ {
    mix.iter()
        .flatten()
        .map(|sample| (limit(*sample) * f32::from(i16::MAX)) as i16)
}

fn limit(sample: f32) -> f32 {
    let over = sample.abs() - LIMIT_FROM;
    if over <= 0.0 {
        return sample;
    }
    let room = 1.0 - LIMIT_FROM;
    (LIMIT_FROM + room * (over / room).tanh()).copysign(sample)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mixed(track: &mut Track, length: usize) -> Vec<f32> {
        let mut mix = vec![[0.0; CHANNELS]; length];
        track.mix_into(&mut mix);
        mix.iter().map(|frame| frame[0]).collect()
    }

    #[test]
    fn sound_lands_at_its_position() {
        let mut track = Track::default();
        track.push(Some(5000), &[[0.5; 2]; 10]);
        let mix = mixed(&mut track, 6000);
        assert!(mix[..5000].iter().all(|sample| *sample == 0.0));
        assert!(mix[5000..5010].iter().all(|sample| *sample == 0.5));
        assert!(mix[5010..].iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn a_small_delay_at_the_start_is_kept() {
        let mut track = Track::default();
        track.push(Some(1000), &[[0.5; 2]; 480]);
        track.push(Some(1480), &[[0.5; 2]; 480]);
        let mix = mixed(&mut track, 1960);
        assert!(mix[..1000].iter().all(|sample| *sample == 0.0));
        assert!(mix[1000..].iter().all(|sample| *sample == 0.5));
    }

    #[test]
    fn sound_from_before_the_start_or_the_last_mix_is_dropped() {
        let mut track = Track::default();
        track.push(Some(-6000), &[[0.5; 2]; 4000]);
        track.push(Some(-3000), &[[0.25; 2]; 4000]);
        let mix = mixed(&mut track, 8000);
        assert!(mix[..1000].iter().all(|sample| *sample == 0.25));
        assert!(mix[1000..].iter().all(|sample| *sample == 0.0));
        track.push(Some(5000), &[[0.5; 2]; 3000]);
        assert!(mixed(&mut track, 100).iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn a_drifting_clock_stays_close_without_gaps() {
        for (packet, step) in [(480, 481), (480, 479)] {
            let mut track = Track::default();
            for index in 0..2000 {
                track.push(Some(index * step), &vec![[0.5; 2]; packet]);
            }
            assert!(track.frames.iter().all(|frame| frame[0] == 0.5));
            let error = track.frames.len() as i64 - 2000 * step;
            assert!(error.abs() <= DRIFT + 1, "{error}");
        }
    }

    #[test]
    fn devices_are_added_up_and_never_overflow() {
        let mut mix = [[0.0; CHANNELS]; 1];
        for _ in 0..2 {
            let mut track = Track::default();
            track.push(None, &[[0.25, -0.9]]);
            track.mix_into(&mut mix);
        }
        assert_eq!(mix, [[0.5, -1.8]]);
        let pcm: Vec<i16> = to_pcm(&mix).collect();
        assert_eq!(pcm[0], i16::MAX / 2);
        assert!(pcm[1] < -32_000);
    }
}
