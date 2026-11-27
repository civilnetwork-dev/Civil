//! The hash, signature check and randomness ext.rs uses, from ring. The
//! browser engine (../../browser/src/crypto.rs) has the same three functions
//! on its own backend, so both compile ext.rs unchanged.
use ring::rand::SecureRandom;
use ring::signature::{UnparsedPublicKey, ED25519};

pub fn sha256(b: &[u8]) -> [u8; 32] {
    ring::digest::digest(&ring::digest::SHA256, b).as_ref().try_into().unwrap()
}

pub fn ed25519_verify(key: &[u8; 32], msg: &[u8], sig: &[u8]) -> bool {
    UnparsedPublicKey::new(&ED25519, key).verify(msg, sig).is_ok()
}

/// false if the OS random generator failed.
pub fn fill_random(b: &mut [u8]) -> bool {
    ring::rand::SystemRandom::new().fill(b).is_ok()
}
