use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// A result the main window shows as a short message.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "level", content = "message")]
pub enum SessionNotice {
    Success(String),
    Warning(String),
    Error(String),
}

impl SessionNotice {
    pub fn show(self, app: &AppHandle) {
        let _ = app.emit("session-notice", self);
    }
}
