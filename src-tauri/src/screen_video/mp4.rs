//! Reads the size and length of an MP4 file without decoding it.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VideoInfo {
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
}

/// Far more than hours of video need for their index.
const MAX_INDEX_SIZE: u64 = 64 * 1024 * 1024;

pub fn read_info(path: &Path) -> Option<VideoInfo> {
    parse_movie(&read_movie_box(&mut File::open(path).ok()?)?)
}

/// Finds the `moov` box, which can be before or after the video data.
fn read_movie_box(file: &mut File) -> Option<Vec<u8>> {
    let end = file.metadata().ok()?.len();
    let mut start = 0;
    while start < end {
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut header = [0; 8];
        file.read_exact(&mut header).ok()?;
        let (header_size, size) = match u32_at(&header, 0)? {
            0 => (8, end - start),
            1 => {
                let mut large = [0; 8];
                file.read_exact(&mut large).ok()?;
                (16, u64::from_be_bytes(large))
            }
            size => (8, u64::from(size)),
        };
        let content = size.checked_sub(header_size)?;
        if &header[4..] == b"moov" {
            if content > MAX_INDEX_SIZE {
                return None;
            }
            let mut movie = Vec::new();
            file.take(content).read_to_end(&mut movie).ok()?;
            return Some(movie);
        }
        start = start.checked_add(size)?;
    }
    None
}

fn parse_movie(movie: &[u8]) -> Option<VideoInfo> {
    let header = boxes(movie).find(|(kind, _)| kind == b"mvhd")?.1;
    let (scale, duration) = if header.first()? == &1 {
        (u32_at(header, 20)?, u64_at(header, 24)?)
    } else {
        (u32_at(header, 12)?, u64::from(u32_at(header, 16)?))
    };
    // Audio tracks have no size.
    let (width, height) = boxes(movie)
        .filter(|(kind, _)| kind == b"trak")
        .filter_map(|(_, track)| boxes(track).find(|(kind, _)| kind == b"tkhd"))
        .filter_map(|(_, track)| {
            let size = track.len().checked_sub(8)?;
            // Fixed-point numbers with 16 bits after the point.
            Some((u32_at(track, size)? >> 16, u32_at(track, size + 4)? >> 16))
        })
        .find(|&(width, height)| width > 0 && height > 0)?;
    Some(VideoInfo {
        width,
        height,
        duration_ms: u64::try_from(u128::from(duration) * 1000 / u128::from(scale.max(1))).ok()?,
    })
}

/// The boxes inside another one, up to the first broken one.
fn boxes(mut data: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    std::iter::from_fn(move || {
        let size = u32_at(data, 0)? as usize;
        let (kind, content) = (data.get(4..8)?, data.get(8..size)?);
        data = &data[size..];
        Some((kind, content))
    })
}

fn u32_at(data: &[u8], start: usize) -> Option<u32> {
    let bytes = data.get(start..start.checked_add(4)?)?;
    Some(u32::from_be_bytes(bytes.try_into().ok()?))
}

fn u64_at(data: &[u8], start: usize) -> Option<u64> {
    let bytes = data.get(start..start.checked_add(8)?)?;
    Some(u64::from_be_bytes(bytes.try_into().ok()?))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    fn mp4_box(kind: &[u8; 4], content: &[u8]) -> Vec<u8> {
        let mut data = (content.len() as u32 + 8).to_be_bytes().to_vec();
        data.extend(kind);
        data.extend(content);
        data
    }

    /// The parts of a video file that `read_info` looks at.
    pub fn sample(width: u32, height: u32, duration_ms: u32) -> Vec<u8> {
        let mut movie_header = vec![0; 100];
        movie_header[12..16].copy_from_slice(&1000u32.to_be_bytes());
        movie_header[16..20].copy_from_slice(&duration_ms.to_be_bytes());
        let mut track_header = vec![0; 84];
        track_header[76..80].copy_from_slice(&(width << 16).to_be_bytes());
        track_header[80..84].copy_from_slice(&(height << 16).to_be_bytes());
        let audio = mp4_box(b"trak", &mp4_box(b"tkhd", &[0; 84]));
        let video = mp4_box(b"trak", &mp4_box(b"tkhd", &track_header));
        let movie = [mp4_box(b"mvhd", &movie_header), audio, video].concat();
        [
            mp4_box(b"ftyp", b"isom"),
            mp4_box(b"mdat", &[7; 50]),
            mp4_box(b"moov", &movie),
        ]
        .concat()
    }

    #[test]
    fn reads_size_and_length() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp4");
        std::fs::write(&path, sample(1280, 720, 4200)).unwrap();
        let expected = VideoInfo {
            width: 1280,
            height: 720,
            duration_ms: 4200,
        };
        assert_eq!(read_info(&path), Some(expected));
    }

    #[test]
    fn broken_files_are_not_a_problem() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp4");
        let video = sample(1280, 720, 4200);
        for length in 0..video.len() {
            std::fs::write(&path, &video[..length]).unwrap();
            assert_eq!(read_info(&path), None, "{length}");
        }
        std::fs::write(&path, [0xff; 64]).unwrap();
        assert_eq!(read_info(&path), None);
    }
}
