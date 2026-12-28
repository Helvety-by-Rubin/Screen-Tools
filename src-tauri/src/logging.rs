use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use jiff::ZonedDateTime;
use log::{LevelFilter, Log, Metadata, Record};

struct FileLogger {
    file: Mutex<File>,
}

impl Log for FileLogger {
    fn enabled(&self, metadata: &Metadata) -> bool {
        // The drawing library warns when a line is shorter than the gap between its dashes.
        metadata.level() <= log::Level::Info && !metadata.target().starts_with("tiny_skia")
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let line = format!(
            "{} [{}] {}\n",
            ZonedDateTime::now().strftime("%Y-%m-%d %H:%M:%S"),
            record.level(),
            record.args()
        );
        if let Ok(mut file) = self.file.lock() {
            let _ = file.write_all(line.as_bytes());
        }
        if cfg!(debug_assertions) {
            eprint!("{line}");
        }
    }

    fn flush(&self) {
        if let Ok(mut file) = self.file.lock() {
            let _ = file.flush();
        }
    }
}

pub fn init(log_file: PathBuf) {
    match OpenOptions::new().create(true).append(true).open(&log_file) {
        Ok(file) => {
            let logger = FileLogger {
                file: Mutex::new(file),
            };
            let logger = Box::leak(Box::new(logger));
            let _ = log::set_logger(logger);
            log::set_max_level(LevelFilter::Info);
            log::info!("Screen Tools starting.");
            if let Err(error) = jiff::tz::TimeZone::try_system() {
                log::warn!("The time zone is unknown ({error}); times are in UTC.");
            }
        }
        Err(error) => {
            eprintln!("Failed to open log file {}: {error}", log_file.display());
        }
    }
}
