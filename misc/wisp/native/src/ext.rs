//! Wisp v2 protocol extensions: the server INFO payload and the check of the
//! client's INFO. UDP (0x01), password auth (0x02), ed25519 key auth (0x03),
//! MOTD (0x04). Ported from finalwisp's server/src/ext.rs (Apache-2.0, see
//! ../NOTICE).
use std::borrow::Cow;

use rustls_pki_types::pem::PemObject;
use rustls_pki_types::SubjectPublicKeyInfoDer;

// The hash, signature check and randomness come through crypto.rs, so the
// browser engine (../../browser) compiles this file with its own backend.
use crate::crypto::{ed25519_verify, fill_random, sha256};

pub const EXT_UDP: u8 = 0x01;
pub const EXT_PASSWORD: u8 = 0x02;
pub const EXT_CERT: u8 = 0x03;
pub const EXT_MOTD: u8 = 0x04;

pub const CLOSE_INCOMPATIBLE: u8 = 0x04;
pub const CLOSE_BAD_PASSWORD: u8 = 0xc0;
pub const CLOSE_BAD_SIGNATURE: u8 = 0xc1;
pub const CLOSE_AUTH_REQUIRED: u8 = 0xc2;

/// Random bytes the client signs for key auth (the spec asks for about 512
/// bits; epoxy uses 64 bytes).
pub const CHALLENGE_LEN: usize = 64;
pub type Challenge = [u8; CHALLENGE_LEN];
const ALG_ED25519: u8 = 0b0000_0001;
const SIG_LEN: usize = 64;
const CERT_BODY: usize = 1 + 32 + SIG_LEN; // algorithm | SHA-256(public key) | signature
/// DER prefix of an ed25519 SubjectPublicKeyInfo (RFC 8410); the 32 key bytes follow.
const ED25519_SPKI_PREFIX: [u8; 12] = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];

/// Server-side extension settings. `Ext::default()` = no extensions.
#[derive(Default)]
pub struct Ext {
    /// INFO payload (version + static records), without the per-connection key-auth record.
    info: Vec<u8>,
    /// SHA-256 of each credential in the client's wire format: u8 user_len | user | password.
    passwords: Vec<[u8; 32]>,
    /// (SHA-256 of the raw key, raw ed25519 public key)
    keys: Vec<([u8; 32], [u8; 32])>,
}

/// Append one extension record: u8 id | u32 LE length | metadata.
pub fn record(out: &mut Vec<u8>, id: u8, meta: &[u8]) {
    out.push(id);
    out.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    out.extend_from_slice(meta);
}

impl Ext {
    pub fn new(udp: bool, passwords: Vec<[u8; 32]>, keys: Vec<[u8; 32]>, motd: Option<String>) -> Ext {
        let mut info = vec![2, 0]; // Wisp 2.0
        if udp {
            record(&mut info, EXT_UDP, &[]);
        }
        if !passwords.is_empty() {
            record(&mut info, EXT_PASSWORD, &[1]); // required = 1: there is no optional mode
        }
        // 0x03 key auth is appended per connection by info(): it carries a fresh challenge.
        if let Some(m) = &motd {
            record(&mut info, EXT_MOTD, m.as_bytes());
        }
        let keys = keys.into_iter().map(|k| (sha256(&k), k)).collect();
        Ext { info, passwords, keys }
    }

    /// Any auth method configured. Every configured method is advertised as required.
    pub fn auth_required(&self) -> bool {
        !self.passwords.is_empty() || !self.keys.is_empty()
    }

    pub fn key_auth(&self) -> bool {
        !self.keys.is_empty()
    }

    /// The INFO payload (after the Wisp header). `challenge` must be Some when key_auth().
    pub fn info(&self, challenge: Option<&Challenge>) -> Cow<'_, [u8]> {
        if self.info.is_empty() {
            return Cow::Borrowed(&[2, 0]); // Ext::default()
        }
        match challenge.filter(|_| self.key_auth()) {
            None => Cow::Borrowed(&self.info),
            Some(ch) => {
                let mut v = self.info.clone();
                let mut meta = Vec::with_capacity(2 + CHALLENGE_LEN);
                meta.extend_from_slice(&[1, ALG_ED25519]); // required = 1, algorithms = ed25519
                meta.extend_from_slice(ch);
                record(&mut v, EXT_CERT, &meta);
                Cow::Owned(v)
            }
        }
    }

    /// Decide on a v2 client's INFO extension data (the bytes after major and
    /// minor). Ok = accept (send CONTINUE); Err(reason) = send CLOSE(0, reason).
    pub fn check(&self, data: &[u8], challenge: Option<&Challenge>) -> Result<(), u8> {
        if !self.auth_required() {
            // Without auth nothing in the client's records matters, so they
            // are not inspected, malformed ones included.
            return Ok(());
        }
        let ci = parse_records(data).map_err(|()| CLOSE_INCOMPATIBLE)?;
        let mut ok = false;
        // Every method the client offers (and we support) must verify; one is enough.
        if let Some(meta) = ci.password.filter(|_| !self.passwords.is_empty()) {
            if !self.password_ok(meta) {
                return Err(CLOSE_BAD_PASSWORD);
            }
            ok = true;
        }
        if let Some(meta) = ci.cert.filter(|_| self.key_auth()) {
            if !challenge.is_some_and(|ch| self.signature_ok(meta, ch)) {
                return Err(CLOSE_BAD_SIGNATURE);
            }
            ok = true;
        }
        if ok {
            Ok(())
        } else {
            Err(CLOSE_AUTH_REQUIRED)
        }
    }

    /// Constant time with respect to the stored credentials: the client's
    /// credential is hashed once and compared with every entry without an
    /// early exit, so timing tells neither whether the user exists nor how
    /// much of the password matched.
    fn password_ok(&self, meta: &[u8]) -> bool {
        if meta.is_empty() || meta[0] as usize > meta.len() - 1 {
            return false; // a user length beyond the payload: malformed = wrong credentials
        }
        let d = sha256(meta);
        let mut hit = 0u8;
        for p in &self.passwords {
            let mut x = 0u8;
            for i in 0..32 {
                x |= p[i] ^ d[i];
            }
            hit |= (std::hint::black_box(x) == 0) as u8;
        }
        hit == 1
    }

    /// epoxy-tls sends `algorithm | hash | signature` (97 bytes); the spec puts
    /// `u8 user_len | user` in front. Both are accepted (the spec form is at
    /// least 98 bytes); the user name is ignored, as in epoxy.
    fn signature_ok(&self, meta: &[u8], challenge: &Challenge) -> bool {
        let body = if meta.len() == CERT_BODY {
            meta
        } else if !meta.is_empty() && meta.len() == 1 + meta[0] as usize + CERT_BODY {
            &meta[1 + meta[0] as usize..]
        } else {
            return false;
        };
        if body[0] != ALG_ED25519 {
            return false;
        }
        let (hash, sig) = (&body[1..33], &body[33..]);
        self.keys
            .iter()
            .filter(|(h, _)| h[..] == *hash)
            .any(|(_, k)| ed25519_verify(k, challenge, sig))
    }
}

/// Records of a client INFO that the server looks at. Unknown ids are skipped.
#[derive(Default, Debug, PartialEq)]
pub struct ClientInfo<'a> {
    pub udp: bool,
    pub password: Option<&'a [u8]>,
    pub cert: Option<&'a [u8]>,
}

/// Parse the extension records of a client INFO. Err = malformed: a truncated
/// header or payload, or a repeated id.
pub fn parse_records(mut data: &[u8]) -> Result<ClientInfo<'_>, ()> {
    let mut out = ClientInfo::default();
    let mut seen = [0u64; 4];
    while !data.is_empty() {
        if data.len() < 5 {
            return Err(());
        }
        let id = data[0];
        let len = u32::from_le_bytes([data[1], data[2], data[3], data[4]]) as usize;
        let rest = &data[5..];
        if rest.len() < len {
            return Err(());
        }
        let (meta, tail) = rest.split_at(len);
        let (w, b) = ((id >> 6) as usize, 1u64 << (id & 63));
        if seen[w] & b != 0 {
            return Err(());
        }
        seen[w] |= b;
        match id {
            EXT_UDP => out.udp = true,
            EXT_PASSWORD => out.password = Some(meta),
            EXT_CERT => out.cert = Some(meta),
            _ => {}
        }
        data = tail;
    }
    Ok(out)
}

/// A fresh key-auth challenge; None if the OS RNG fails (the caller then refuses the client).
pub fn new_challenge() -> Option<Box<Challenge>> {
    let mut ch = Box::new([0u8; CHALLENGE_LEN]);
    fill_random(&mut ch[..]).then_some(ch)
}

/// `auth_file`: one `user:password` per line (split at the first ':', so a
/// password may hold ':'). Blank lines and lines starting with '#' are
/// skipped. Error messages never echo a secret.
pub fn parse_auth_file(text: &str) -> Result<Vec<[u8; 32]>, String> {
    let mut out = Vec::new();
    for (n, line) in text.lines().enumerate() {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((user, pass)) = line.split_once(':') else {
            return Err(format!("line {}: expected user:password", n + 1));
        };
        if user.is_empty() || user.len() > 255 {
            return Err(format!("line {}: user name must be 1..=255 bytes", n + 1));
        }
        let mut wire = Vec::with_capacity(1 + line.len());
        wire.push(user.len() as u8);
        wire.extend_from_slice(user.as_bytes());
        wire.extend_from_slice(pass.as_bytes());
        out.push(sha256(&wire));
    }
    if out.is_empty() {
        return Err("no user:password lines".into());
    }
    Ok(out)
}

/// `cert_auth_key`: ed25519 public keys as PEM "PUBLIC KEY" (SPKI) blocks, as
/// `openssl pkey -in key.pem -pubout` writes them. A file may hold several.
pub fn parse_key_pem(pem: &[u8]) -> Result<Vec<[u8; 32]>, String> {
    let mut out = Vec::new();
    for der in SubjectPublicKeyInfoDer::pem_slice_iter(pem) {
        let der = der.map_err(|e| format!("bad PEM: {e}"))?;
        let d: &[u8] = der.as_ref();
        match d.strip_prefix(&ED25519_SPKI_PREFIX[..]) {
            Some(k) if k.len() == 32 => out.push(k.try_into().unwrap()),
            _ => return Err("not an ed25519 public key".into()),
        }
    }
    if out.is_empty() {
        return Err("no PUBLIC KEY block".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn cred(user: &str, pass: &str) -> Vec<u8> {
        let mut v = vec![user.len() as u8];
        v.extend_from_slice(user.as_bytes());
        v.extend_from_slice(pass.as_bytes());
        v
    }

    #[test]
    fn info_records() {
        let e = Ext::new(true, Vec::new(), Vec::new(), Some("hi".into()));
        assert_eq!(&*e.info(None), &[2, 0, 1, 0, 0, 0, 0, 4, 2, 0, 0, 0, b'h', b'i']);
        assert_eq!(&*Ext::default().info(None), &[2, 0]);
    }

    #[test]
    fn password_auth() {
        let e = Ext::new(false, parse_auth_file("# x\nalice:s:ecret\n").unwrap(), Vec::new(), None);
        let mut rec = Vec::new();
        record(&mut rec, EXT_PASSWORD, &cred("alice", "s:ecret"));
        assert_eq!(e.check(&rec, None), Ok(()));
        let mut bad = Vec::new();
        record(&mut bad, EXT_PASSWORD, &cred("alice", "nope"));
        assert_eq!(e.check(&bad, None), Err(CLOSE_BAD_PASSWORD));
        assert_eq!(e.check(&[], None), Err(CLOSE_AUTH_REQUIRED));
        assert_eq!(e.check(&[1, 9, 0], None), Err(CLOSE_INCOMPATIBLE));
    }

    #[test]
    fn key_auth() {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let public: [u8; 32] = kp.public_key().as_ref().try_into().unwrap();
        let e = Ext::new(false, Vec::new(), vec![public], None);
        let ch = new_challenge().unwrap();
        let mut body = vec![ALG_ED25519];
        body.extend_from_slice(&sha256(&public));
        body.extend_from_slice(kp.sign(&ch[..]).as_ref());
        let mut rec = Vec::new();
        record(&mut rec, EXT_CERT, &body);
        assert_eq!(e.check(&rec, Some(&ch)), Ok(()));
        let other = new_challenge().unwrap();
        assert_eq!(e.check(&rec, Some(&other)), Err(CLOSE_BAD_SIGNATURE));
        assert!(e.info(Some(&ch)).len() > 2 + 5 + 2 + CHALLENGE_LEN - 1);
    }

    #[test]
    fn records_reject_repeats_and_truncation() {
        let mut rec = Vec::new();
        record(&mut rec, EXT_UDP, &[]);
        record(&mut rec, EXT_UDP, &[]);
        assert!(parse_records(&rec).is_err());
        assert!(parse_records(&[2, 5, 0, 0, 0, 1]).is_err());
        assert!(parse_records(&[9, 0, 0, 0, 0]).is_ok());
    }
}
