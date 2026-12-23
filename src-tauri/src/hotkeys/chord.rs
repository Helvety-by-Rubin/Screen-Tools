use std::time::{Duration, Instant};

pub const SEQUENCE_STEP_TIMEOUT: Duration = Duration::from_millis(700);
pub const VK_SHIFT: u32 = 0x10;
pub const VK_CONTROL: u32 = 0x11;
pub const VK_MENU: u32 = 0x12;
pub const VK_LWIN: u32 = 0x5B;
pub const VK_RWIN: u32 = 0x5C;
pub const VK_LSHIFT: u32 = 0xA0;
pub const VK_RSHIFT: u32 = 0xA1;
pub const VK_LCONTROL: u32 = 0xA2;
pub const VK_RCONTROL: u32 = 0xA3;
pub const VK_LMENU: u32 = 0xA4;
pub const VK_RMENU: u32 = 0xA5;
pub const VK_ESCAPE: u32 = 0x1B;
pub const MOD_ALT: u32 = 0x0001;
pub const MOD_CONTROL: u32 = 0x0002;
pub const MOD_SHIFT: u32 = 0x0004;
pub const MOD_WIN: u32 = 0x0008;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChordBinding {
    pub modifiers: u32,
    pub sequence: Vec<u32>,
    pub display: String,
}

#[derive(Debug, Default)]
pub struct ChordMatcher {
    match_index: usize,
    pressed_key: Option<u32>,
    last_matched_at: Option<Instant>,
}

impl ChordMatcher {
    pub fn reset(&mut self) {
        self.match_index = 0;
        self.pressed_key = None;
        self.last_matched_at = None;
    }

    pub fn on_key_down(
        &mut self,
        virtual_key: u32,
        current_modifiers: u32,
        binding: &ChordBinding,
    ) {
        if binding.sequence.is_empty() || is_modifier_key(virtual_key) {
            return;
        }
        if current_modifiers != binding.modifiers {
            self.reset();
            return;
        }
        let expected = binding.sequence[self.match_index.min(binding.sequence.len() - 1)];
        if self.pressed_key == Some(virtual_key) {
            return;
        }
        if self.pressed_key.is_none() && virtual_key == expected {
            self.pressed_key = Some(virtual_key);
            return;
        }
        self.reset();
    }

    pub fn on_key_up(
        &mut self,
        virtual_key: u32,
        current_modifiers: u32,
        binding: &ChordBinding,
        now: Instant,
    ) -> bool {
        if binding.sequence.is_empty() {
            return false;
        }
        if is_modifier_key(virtual_key) {
            if current_modifiers != binding.modifiers {
                self.reset();
            }
            return false;
        }
        if self.pressed_key != Some(virtual_key) {
            return false;
        }
        if current_modifiers != binding.modifiers {
            self.reset();
            return false;
        }
        if self.match_index > 0
            && self
                .last_matched_at
                .is_some_and(|last| now.duration_since(last) > SEQUENCE_STEP_TIMEOUT)
        {
            self.reset();
            return false;
        }
        if virtual_key != binding.sequence[self.match_index] {
            self.reset();
            return false;
        }
        self.pressed_key = None;
        self.match_index += 1;
        self.last_matched_at = Some(now);
        if self.match_index < binding.sequence.len() {
            return false;
        }
        self.reset();
        true
    }
}

pub fn is_modifier_key(virtual_key: u32) -> bool {
    matches!(
        virtual_key,
        VK_SHIFT
            | VK_CONTROL
            | VK_MENU
            | VK_LWIN
            | VK_RWIN
            | VK_LSHIFT
            | VK_RSHIFT
            | VK_LCONTROL
            | VK_RCONTROL
            | VK_LMENU
            | VK_RMENU
    )
}

pub fn modifiers_from_key_states(ctrl: bool, alt: bool, shift: bool, win: bool) -> u32 {
    let mut modifiers = 0;
    if ctrl {
        modifiers |= MOD_CONTROL;
    }
    if alt {
        modifiers |= MOD_ALT;
    }
    if shift {
        modifiers |= MOD_SHIFT;
    }
    if win {
        modifiers |= MOD_WIN;
    }
    modifiers
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::HotkeySettings;

    const VK_S: u32 = 0x53;

    fn binding() -> ChordBinding {
        let hotkey = HotkeySettings::screenshot_default();
        ChordBinding {
            modifiers: hotkey.modifiers,
            sequence: hotkey.sequence,
            display: hotkey.display,
        }
    }

    #[test]
    fn shift_s_s_s_completes() {
        let chord = binding();
        let mut matcher = ChordMatcher::default();
        let start = Instant::now();
        for _ in 0..3 {
            matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
            let done = matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start);
            if done {
                matcher.reset();
            }
        }
        let mut matcher = ChordMatcher::default();
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
    }

    #[test]
    fn wrong_modifier_resets() {
        let chord = binding();
        let mut matcher = ChordMatcher::default();
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_CONTROL, &chord, Instant::now()));
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_SHIFT, &chord, Instant::now()));
    }

    #[test]
    fn side_specific_modifier_repeat_does_not_reset_chord() {
        let chord = binding();
        let mut matcher = ChordMatcher::default();
        let start = Instant::now();
        matcher.on_key_down(VK_LSHIFT, MOD_SHIFT, &chord);
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
        matcher.on_key_down(VK_LSHIFT, MOD_SHIFT, &chord);
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(!matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
        matcher.on_key_down(VK_LSHIFT, MOD_SHIFT, &chord);
        matcher.on_key_down(VK_S, MOD_SHIFT, &chord);
        assert!(matcher.on_key_up(VK_S, MOD_SHIFT, &chord, start));
    }
}
