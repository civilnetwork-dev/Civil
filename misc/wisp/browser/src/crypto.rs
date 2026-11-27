//! The hash, signature check and randomness that ext.rs (shared with
//! ../../native) calls, here in pure Rust: ring needs a C compiler to target
//! wasm32. Random bytes come from the host's crypto.getRandomValues
//! (host.rs) in the browser, from ring in host-side tests.
use sha2::{Digest, Sha256};

pub fn sha256(b: &[u8]) -> [u8; 32] {
    Sha256::digest(b).into()
}

/// Strict RFC 8032 verification: no weak keys, no non-canonical signatures.
pub fn ed25519_verify(key: &[u8; 32], msg: &[u8], sig: &[u8]) -> bool {
    let Ok(k) = ed25519_dalek::VerifyingKey::from_bytes(key) else { return false };
    let Ok(s) = ed25519_dalek::Signature::from_slice(sig) else { return false };
    k.verify_strict(msg, &s).is_ok()
}

/// false if the random generator failed.
pub fn fill_random(b: &mut [u8]) -> bool {
    crate::host::random(b)
}
