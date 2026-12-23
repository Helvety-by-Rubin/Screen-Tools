//! The thread that owns Live Cursor: it replaces the cursors and draws the effects around it.

use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use tiny_skia::{Pixmap, Point};
use windows::Win32::Foundation::POINT;
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromPoint};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CURSOR_SHOWING, CURSORINFO, DispatchMessageW, GetCursorInfo, MSG, PM_REMOVE, PeekMessageW,
};

use super::chrome::{self, Look, Palette, Profile};
use super::clicks::{Button, ClickListener};
use super::effects::{self, Effect};
use super::layer::{self, Layer};
use super::system_cursors::{self, CursorLook};
use super::tail::Tail;
use crate::error::{AppError, AppResult};
use crate::settings::{AppSettings, LiveCursorStyle};

const EFFECT: Duration = Duration::from_millis(520);
const MAX_EFFECTS: usize = 6;
/// Keeps fast scrolling, and touchpads with their many small steps, from piling up arrows.
const SCROLL_INTERVAL: Duration = Duration::from_millis(160);
/// The glow follows the mouse on every screen refresh, but its colors change less often.
const GLOW_REDRAW: Duration = Duration::from_millis(33);
const RAISE_INTERVAL: Duration = Duration::from_millis(500);
const IDLE_WAIT: Duration = Duration::from_millis(50);
/// Time for the glow ring to close in on a held button, in seconds.
const HOLD_EASE: f32 = 0.12;
const HELD_RADIUS: f32 = 0.7;
const HELD_INNER_RADIUS: f32 = 0.45;
/// Width of the comet tail at the cursor, in ring radii.
const TAIL_WIDTH: f32 = 0.22;

pub enum Message {
    Apply(Config),
    Press { button: Button, x: i32, y: i32 },
    Release(Button),
    Scroll { up: bool, x: i32, y: i32 },
    Suspend(Sender<()>),
    Resume,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Config {
    /// `None` keeps the user's own cursors.
    cursor: Option<CursorLook>,
    profile: Profile,
    palette: Palette,
    glow: bool,
    pulses: bool,
    scroll: bool,
    tail: bool,
    /// Ring radius before display scaling.
    radius: f32,
}

impl Config {
    fn new(settings: &AppSettings) -> Self {
        let profile = Profile::of(settings.screenshot_border_intensity);
        let palette = match settings.live_cursor_style {
            LiveCursorStyle::Solid => crate::settings::parse_rgb(&settings.live_cursor_color_hex)
                .map_or(Palette::Aurora, Palette::Solid),
            LiveCursorStyle::Animated | LiveCursorStyle::System => Palette::Aurora,
        };
        let has_own_cursor = settings.live_cursor_style != LiveCursorStyle::System;
        let size_percent = if has_own_cursor {
            settings.live_cursor_size
        } else {
            100
        };
        Self {
            cursor: has_own_cursor.then_some(CursorLook {
                size_percent,
                palette,
                color_speed: profile.color_speed,
            }),
            profile,
            palette,
            glow: settings.live_cursor_glow_enabled,
            pulses: settings.live_cursor_pulses_enabled,
            scroll: settings.live_cursor_scroll_enabled,
            tail: settings.live_cursor_tail_enabled,
            radius: ring_radius(size_percent),
        }
    }
}

/// Matches `ringRadius` in `src/lib/live-cursor.ts`.
fn ring_radius(size_percent: i32) -> f32 {
    20.0 + 8.0 * size_percent as f32 / 100.0
}

pub struct Worker {
    sender: Sender<Message>,
    thread: JoinHandle<()>,
}

impl Worker {
    pub fn start(settings: &AppSettings) -> AppResult<Self> {
        let config = Config::new(settings);
        let (sender, receiver) = channel();
        let own_sender = sender.clone();
        let thread = std::thread::Builder::new()
            .name("helvety-live-cursor".into())
            .spawn(move || Stage::new(config, own_sender).run(&receiver))
            .map_err(|error| AppError::msg(format!("Live Cursor thread failed: {error}")))?;
        Ok(Self { sender, thread })
    }

    pub fn apply(&self, settings: &AppSettings) {
        let _ = self.sender.send(Message::Apply(Config::new(settings)));
    }

    pub fn suspend(&self) {
        let (done, wait) = channel();
        if self.sender.send(Message::Suspend(done)).is_ok() {
            let _ = wait.recv_timeout(Duration::from_secs(1));
        }
    }

    pub fn resume(&self) {
        let _ = self.sender.send(Message::Resume);
    }

    pub fn stop(self) {
        let _ = self.sender.send(Message::Stop);
        if self.thread.join().is_err() {
            log::error!("Live Cursor ended unexpectedly.");
            system_cursors::restore();
        }
    }
}

struct ActiveEffect {
    effect: Effect,
    center: (i32, i32),
    scale: f32,
    started: Instant,
    layer: Layer,
}

struct Hold {
    button: Button,
    since: Instant,
}

struct Stage {
    config: Config,
    sender: Sender<Message>,
    /// The cursor look that is installed right now.
    installed: Option<CursorLook>,
    clicks: Option<ClickListener>,
    suspended: bool,
    started: Instant,
    glow: Option<Layer>,
    glow_drawn: Option<Instant>,
    raised: Instant,
    hold: Option<Hold>,
    effects: Vec<ActiveEffect>,
    tail: Tail,
}

impl Stage {
    fn new(config: Config, sender: Sender<Message>) -> Self {
        Self {
            config,
            sender,
            installed: None,
            clicks: None,
            suspended: false,
            started: Instant::now(),
            glow: None,
            glow_drawn: None,
            raised: Instant::now(),
            hold: None,
            effects: Vec::new(),
            tail: Tail::default(),
        }
    }

    fn run(mut self, receiver: &Receiver<Message>) {
        self.refresh();
        loop {
            let mut changed = false;
            let wait = if self.is_drawing() {
                Duration::ZERO
            } else {
                IDLE_WAIT
            };
            let mut next = match receiver.recv_timeout(wait) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            while let Some(message) = next {
                match message {
                    Message::Stop => {
                        self.clear();
                        self.install(None);
                        return;
                    }
                    Message::Apply(config) => {
                        // Applied once below, so dragging a slider does not queue up work.
                        self.config = config;
                        changed = true;
                    }
                    Message::Suspend(done) => {
                        self.suspended = true;
                        self.refresh();
                        // Wait until the screen no longer shows the layers.
                        let _ = unsafe { DwmFlush() };
                        let _ = done.send(());
                    }
                    Message::Resume => {
                        self.suspended = false;
                        changed = true;
                    }
                    Message::Press { button, x, y } => self.press(button, (x, y)),
                    Message::Release(button) => self.release(button),
                    Message::Scroll { up, x, y } => self.scroll(up, (x, y)),
                }
                next = receiver.try_recv().ok();
            }
            pump_window_messages();
            if layer::take_display_change() {
                // Windows may have reloaded its own cursors, and the scaling may differ.
                self.installed = None;
                changed = true;
            }
            if changed {
                self.refresh();
            }
            if self.is_drawing() {
                self.draw();
                if let Err(error) = unsafe { DwmFlush() } {
                    log::debug!("Could not wait for the compositor: {error}");
                    std::thread::sleep(Duration::from_millis(8));
                }
            } else {
                self.glow = None;
            }
        }
        self.clear();
        self.install(None);
    }

    fn is_drawing(&self) -> bool {
        !self.suspended
            && (self.config.glow
                || self.hold.is_some()
                || self.config.tail
                || self.tail.is_visible()
                || !self.effects.is_empty())
    }

    /// Brings cursors, layers, and the click listener in line with the configuration.
    fn refresh(&mut self) {
        self.glow_drawn = None;
        if self.suspended {
            self.clear();
            self.clicks = None;
            self.install(None);
            return;
        }
        self.install(self.config.cursor);
        if !(self.config.pulses || self.config.scroll) {
            self.clicks = None;
        } else if self.clicks.is_none() {
            self.clicks = ClickListener::start(self.sender.clone());
        }
    }

    fn install(&mut self, look: Option<CursorLook>) {
        if self.installed == look {
            return;
        }
        match &look {
            Some(look) => system_cursors::replace(look),
            None => system_cursors::restore(),
        }
        self.installed = look;
    }

    fn clear(&mut self) {
        self.glow = None;
        self.glow_drawn = None;
        self.hold = None;
        self.effects.clear();
        self.tail = Tail::default();
    }

    fn press(&mut self, button: Button, center: (i32, i32)) {
        // Nothing to point out while an app hides the cursor, for example in a game or video.
        if self.suspended || visible_cursor().is_none() {
            return;
        }
        if self.config.pulses {
            self.hold = Some(Hold {
                button,
                since: Instant::now(),
            });
            self.glow_drawn = None;
            self.add_effect(Effect::Click(button), center);
        }
    }

    fn release(&mut self, button: Button) {
        if self.hold.as_ref().is_some_and(|hold| hold.button == button) {
            self.hold = None;
        }
    }

    fn scroll(&mut self, up: bool, center: (i32, i32)) {
        let effect = if up {
            Effect::ScrollUp
        } else {
            Effect::ScrollDown
        };
        let recent = self
            .effects
            .iter()
            .any(|active| active.effect == effect && active.started.elapsed() < SCROLL_INTERVAL);
        if self.suspended || !self.config.scroll || recent || visible_cursor().is_none() {
            return;
        }
        self.add_effect(effect, center);
    }

    fn add_effect(&mut self, effect: Effect, center: (i32, i32)) {
        if self.effects.len() >= MAX_EFFECTS {
            self.effects.remove(0);
        }
        let scale = display_scale(center);
        let reach = effects::reach(effect, self.config.radius) + self.config.profile.reach();
        match Layer::new(layer_size(reach, scale)) {
            Ok(layer) => self.effects.push(ActiveEffect {
                effect,
                center,
                scale,
                started: Instant::now(),
                layer,
            }),
            Err(error) => log::warn!("Could not show {effect:?}: {error}"),
        }
    }

    fn look(&self, scale: f32) -> Look {
        Look {
            profile: self.config.profile,
            palette: self.config.palette,
            scale,
        }
    }

    fn draw(&mut self) {
        let now = Instant::now();
        if self.hold.is_some() && !any_button_down() {
            // The release can be missed, for example when an administrator window opens.
            self.hold = None;
            self.glow_drawn = None;
        }
        self.draw_glow(now);
        self.draw_effects(now);
        self.draw_tail(now);
        if now.duration_since(self.raised) >= RAISE_INTERVAL {
            self.raised = now;
            if let Some(glow) = &self.glow {
                glow.raise();
            }
            self.tail.raise();
        }
    }

    fn draw_tail(&mut self, now: Instant) {
        if !self.config.tail && !self.tail.is_visible() {
            return;
        }
        let position = visible_cursor();
        let look = self.look(position.map_or(1.0, display_scale));
        let seconds = now.duration_since(self.started).as_secs_f32();
        let width = self.config.radius * TAIL_WIDTH;
        self.tail.draw(
            position.filter(|_| self.config.tail),
            &look,
            width,
            now,
            seconds,
        );
    }

    fn draw_glow(&mut self, now: Instant) {
        let position = visible_cursor();
        let (Some(position), true) = (position, self.config.glow || self.hold.is_some()) else {
            if let Some(glow) = &mut self.glow {
                glow.hide();
            }
            self.glow_drawn = None;
            return;
        };
        let holding = self
            .hold
            .as_ref()
            .is_some_and(|hold| now.duration_since(hold.since).as_secs_f32() < HOLD_EASE);
        let due = self
            .glow_drawn
            .is_none_or(|drawn| holding || now.duration_since(drawn) >= GLOW_REDRAW);
        if !due {
            if let Some(glow) = &mut self.glow {
                glow.move_to(position);
            }
            return;
        }

        let scale = display_scale(position);
        let radius = self.config.radius;
        let size = layer_size(
            (radius * 1.5).max(radius + self.config.profile.reach()),
            scale,
        );
        if self.glow.as_ref().is_none_or(|glow| glow.size() != size) {
            self.glow = Layer::new(size)
                .inspect_err(|error| log::warn!("Could not show the cursor glow: {error}"))
                .ok();
        }
        self.glow_drawn = Some(now);
        let look = self.look(scale);
        let (Some(layer), Some(mut pixmap)) = (&mut self.glow, Pixmap::new(size, size)) else {
            return;
        };
        let middle = size as f32 / 2.0 / scale;
        let center = Point::from_xy(middle, middle);
        let seconds = now.duration_since(self.started).as_secs_f32();
        if self.config.glow {
            chrome::glow(&mut pixmap, &look, center, radius * 1.5, seconds);
        }
        let breath = 1.0 + 0.04 * chrome::pulse_at(seconds * self.config.profile.pulse_speed);
        match &self.hold {
            Some(hold) => {
                let held = now.duration_since(hold.since).as_secs_f32() / HOLD_EASE;
                let share = chrome::ease_out(held);
                let ring = radius * (1.0 - (1.0 - HELD_RADIUS) * share);
                if let Some(path) = effects::button_path(center, ring, hold.button) {
                    chrome::animated_path(
                        &mut pixmap,
                        &look,
                        &path,
                        center,
                        ring * 2.0,
                        seconds,
                        1.0,
                    );
                }
                let inner = effects::button_path(center, radius * HELD_INNER_RADIUS, hold.button);
                chrome::white_line(&mut pixmap, &look, inner, share);
            }
            None => {
                // The full ring makes room for the waves, so the side of a click stays clear.
                let click = self
                    .effects
                    .iter()
                    .rev()
                    .find(|active| matches!(active.effect, Effect::Click(_)))
                    .map_or(1.0, |active| {
                        now.duration_since(active.started).as_secs_f32() / EFFECT.as_secs_f32()
                    });
                let opacity = click.min(1.0).powi(2);
                chrome::ring(
                    &mut pixmap,
                    &look,
                    center,
                    radius * breath,
                    seconds,
                    opacity,
                );
            }
        }
        layer.show(&pixmap, position);
    }

    fn draw_effects(&mut self, now: Instant) {
        self.effects
            .retain(|active| now.duration_since(active.started) < EFFECT);
        let seconds = now.duration_since(self.started).as_secs_f32();
        let mut look = self.look(1.0);
        for active in &mut self.effects {
            let size = active.layer.size();
            let Some(mut pixmap) = Pixmap::new(size, size) else {
                continue;
            };
            look.scale = active.scale;
            let middle = size as f32 / 2.0 / active.scale;
            effects::draw(
                &mut pixmap,
                &look,
                Point::from_xy(middle, middle),
                self.config.radius,
                active.effect,
                now.duration_since(active.started).as_secs_f32() / EFFECT.as_secs_f32(),
                seconds,
            );
            active.layer.show(&pixmap, active.center);
        }
    }
}

/// Edge length of a square layer that shows everything within `reach` of its center.
fn layer_size(reach: f32, scale: f32) -> u32 {
    ((reach + 2.0) * scale).ceil() as u32 * 2
}

fn display_scale(point: (i32, i32)) -> f32 {
    let (mut dpi, mut dpi_y) = (96, 96);
    let result = unsafe {
        let monitor = MonitorFromPoint(
            POINT {
                x: point.0,
                y: point.1,
            },
            MONITOR_DEFAULTTONEAREST,
        );
        GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y)
    };
    if result.is_err() {
        return 1.0;
    }
    dpi as f32 / 96.0
}

/// The cursor position, or `None` while an app or touch input hides the cursor.
fn visible_cursor() -> Option<(i32, i32)> {
    let mut info = CURSORINFO {
        cbSize: size_of::<CURSORINFO>() as u32,
        ..Default::default()
    };
    unsafe { GetCursorInfo(&mut info) }.ok()?;
    (info.flags == CURSOR_SHOWING).then_some((info.ptScreenPos.x, info.ptScreenPos.y))
}

fn any_button_down() -> bool {
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
        .iter()
        .any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0)
}

fn pump_window_messages() {
    let mut message = MSG::default();
    unsafe {
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            DispatchMessageW(&message);
        }
    }
}
