//! Log lines on stderr: `[wisp] <level>: <text>`. `log_level` picks how much.
use std::sync::atomic::{AtomicU8, Ordering};

pub const ERROR: u8 = 0;
pub const WARN: u8 = 1;
pub const INFO: u8 = 2;
pub const DEBUG: u8 = 3;

static LEVEL: AtomicU8 = AtomicU8::new(INFO);

pub fn set_level(level: u8) {
    LEVEL.store(level, Ordering::Relaxed);
}

#[inline]
pub fn enabled(level: u8) -> bool {
    level <= LEVEL.load(Ordering::Relaxed)
}

pub fn parse_level(s: &str) -> Option<u8> {
    match s {
        "error" => Some(ERROR),
        "warn" => Some(WARN),
        "info" => Some(INFO),
        "debug" => Some(DEBUG),
        _ => None,
    }
}

macro_rules! log_at {
    ($level:expr, $tag:literal, $($arg:tt)*) => {
        if $crate::log::enabled($level) {
            eprintln!(concat!("[wisp] ", $tag, ": {}"), format_args!($($arg)*));
        }
    };
}
macro_rules! warning {
    ($($arg:tt)*) => { $crate::log::log_at!($crate::log::WARN, "warn", $($arg)*) };
}
macro_rules! info {
    ($($arg:tt)*) => { $crate::log::log_at!($crate::log::INFO, "info", $($arg)*) };
}
macro_rules! debug {
    ($($arg:tt)*) => { $crate::log::log_at!($crate::log::DEBUG, "debug", $($arg)*) };
}
pub(crate) use {debug, info, log_at, warning};
