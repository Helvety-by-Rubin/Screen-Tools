use std::path::{Path, PathBuf};

/// True when a `portable` marker file sits next to the executable.
pub fn is_portable() -> bool {
    portable_marker_path().is_some_and(|path| path.is_file())
}

pub fn portable_data_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    if dir.join("portable").is_file() {
        Some(dir.join("data"))
    } else {
        None
    }
}

fn portable_marker_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join("portable"))
}

pub fn ensure_dir(path: &Path) -> std::io::Result<()> {
    if !path.exists() {
        std::fs::create_dir_all(path)?;
    }
    Ok(())
}
