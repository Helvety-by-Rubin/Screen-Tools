/** Global hotkeys, Screen Video, and Live Cursor exist only on Windows for now. */
export const IS_WINDOWS = navigator.userAgent.includes("Windows")

/** The modifier key as it is written in front of a shortcut. */
export const MOD_KEY = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl+"
