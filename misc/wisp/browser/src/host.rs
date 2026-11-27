//! What the engine takes from its host: a clock and random bytes. In the
//! browser they are the module's two imports (`env.now`, `env.random`, see
//! ../engine.ts); wasm32 has no clock or OS random source of its own. On
//! the host (tests) they come from std and ring.

#[cfg(target_arch = "wasm32")]
mod imports {
    #[link(wasm_import_module = "env")]
    extern "C" {
        /// performance.now(): milliseconds, monotonic
        pub fn now() -> f64;
        /// crypto.getRandomValues over `len` bytes at `ptr`
        pub fn random(ptr: *mut u8, len: usize);
    }
}

/// Milliseconds on a monotonic clock.
#[cfg(target_arch = "wasm32")]
pub fn now_ms() -> f64 {
    // SAFETY: a plain import without arguments.
    unsafe { imports::now() }
}

#[cfg(target_arch = "wasm32")]
pub fn random(b: &mut [u8]) -> bool {
    // getRandomValues takes at most 65536 bytes per call
    for chunk in b.chunks_mut(65536) {
        // SAFETY: the host writes exactly `len` bytes at `ptr`, inside the chunk.
        unsafe { imports::random(chunk.as_mut_ptr(), chunk.len()) };
    }
    true
}

#[cfg(not(target_arch = "wasm32"))]
pub fn now_ms() -> f64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1000.0
}

#[cfg(not(target_arch = "wasm32"))]
pub fn random(b: &mut [u8]) -> bool {
    use ring::rand::SecureRandom;
    ring::rand::SystemRandom::new().fill(b).is_ok()
}
