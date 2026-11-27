//! WebSocket framing (RFC 6455), server side: client frames are masked, ours
//! are not, and we never fragment. Ported from finalwisp's server/src/ws.rs
//! (Apache-2.0, see ../NOTICE), with the header writer taking a slice.

pub const OP_CONT: u8 = 0x0;
pub const OP_TEXT: u8 = 0x1;
pub const OP_BIN: u8 = 0x2;
pub const OP_CLOSE: u8 = 0x8;
pub const OP_PING: u8 = 0x9;
pub const OP_PONG: u8 = 0xA;

#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub fin: bool,
    pub opcode: u8,
    pub mask: Option<[u8; 4]>,
    pub hdr_len: usize,
    pub len: usize,
}

#[derive(Debug)]
pub enum FrameError {
    Reserved,
    BadControl,
    TooBig,
}

/// Parse a frame header. Ok(None) = need more bytes.
#[inline]
pub fn parse(b: &[u8], max: usize) -> Result<Option<Frame>, FrameError> {
    if b.len() < 2 {
        return Ok(None);
    }
    let b0 = b[0];
    let b1 = b[1];
    if b0 & 0x70 != 0 {
        return Err(FrameError::Reserved); // no extensions negotiated
    }
    let fin = b0 & 0x80 != 0;
    let opcode = b0 & 0x0f;
    let masked = b1 & 0x80 != 0;
    let mut len = (b1 & 0x7f) as usize;
    let mut hdr = 2;
    if len == 126 {
        if b.len() < 4 {
            return Ok(None);
        }
        len = u16::from_be_bytes([b[2], b[3]]) as usize;
        hdr = 4;
    } else if len == 127 {
        if b.len() < 10 {
            return Ok(None);
        }
        let l = u64::from_be_bytes(b[2..10].try_into().unwrap());
        if l > max as u64 {
            return Err(FrameError::TooBig);
        }
        len = l as usize;
        hdr = 10;
    }
    if opcode >= 0x8 && (!fin || len > 125) {
        return Err(FrameError::BadControl);
    }
    if !matches!(opcode, 0 | 1 | 2 | 8 | 9 | 10) {
        return Err(FrameError::Reserved);
    }
    if len > max {
        return Err(FrameError::TooBig);
    }
    let mask = if masked {
        if b.len() < hdr + 4 {
            return Ok(None);
        }
        let m = [b[hdr], b[hdr + 1], b[hdr + 2], b[hdr + 3]];
        hdr += 4;
        Some(m)
    } else {
        None
    };
    Ok(Some(Frame { fin, opcode, mask, hdr_len: hdr, len }))
}

/// RFC 6455 7.1.6 and 8.1: a client's Close payload whose reason (the bytes
/// after the status code) is not UTF-8 fails the connection with 1007.
pub fn reason_not_utf8(p: &[u8]) -> bool {
    std::str::from_utf8(p.get(2..).unwrap_or_default()).is_err()
}

/// Server frame header for a FIN frame with `len` payload bytes, written to
/// the start of `dst` (at least 10 bytes). Returns the header length.
#[inline(always)]
pub fn write_header(dst: &mut [u8], opcode: u8, len: usize) -> usize {
    dst[0] = 0x80 | opcode;
    if len <= 125 {
        dst[1] = len as u8;
        2
    } else if len <= 0xffff {
        dst[1] = 126;
        dst[2..4].copy_from_slice(&(len as u16).to_be_bytes());
        4
    } else {
        dst[1] = 127;
        dst[2..10].copy_from_slice(&(len as u64).to_be_bytes());
        10
    }
}

/// Length of the header `write_header` writes for `len` payload bytes.
#[inline(always)]
pub fn header_len(len: usize) -> usize {
    if len <= 125 {
        2
    } else if len <= 0xffff {
        4
    } else {
        10
    }
}

#[inline(always)]
fn unmask_body(buf: &mut [u8], mask: [u8; 4]) {
    let m32 = u32::from_ne_bytes(mask) as u64;
    let m64 = m32 | (m32 << 32);
    let (chunks, rest) = buf.as_chunks_mut::<8>();
    for c in chunks {
        *c = (u64::from_ne_bytes(*c) ^ m64).to_ne_bytes();
    }
    for (i, b) in rest.iter_mut().enumerate() {
        *b ^= mask[i & 3];
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
unsafe fn unmask_avx2(buf: &mut [u8], mask: [u8; 4]) {
    unmask_body(buf, mask)
}

/// In-place unmask. AVX2 when the CPU has it, otherwise the baseline
/// autovectorised loop (SSE2 on x86_64, NEON on aarch64).
#[inline]
pub fn unmask(buf: &mut [u8], mask: [u8; 4]) {
    #[cfg(target_arch = "x86_64")]
    {
        if buf.len() >= 64 && std::is_x86_feature_detected!("avx2") {
            // SAFETY: AVX2 support was detected at runtime on the line above.
            unsafe { return unmask_avx2(buf, mask) }
        }
    }
    unmask_body(buf, mask)
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn accept_key(key: &str) -> String {
    let mut h = sha1_smol::Sha1::new();
    h.update(key.trim().as_bytes());
    h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    base64(&h.digest().bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc_accept_key() {
        assert_eq!(accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
        assert_eq!(accept_key(" dGhlIHNhbXBsZSBub25jZQ== "), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn unmask_roundtrip() {
        for n in [0usize, 1, 7, 8, 9, 63, 64, 65, 1000, 70000] {
            let orig: Vec<u8> = (0..n).map(|i| (i * 31) as u8).collect();
            let m = [0x12, 0x34, 0x56, 0x78];
            let mut v: Vec<u8> = orig.iter().enumerate().map(|(i, b)| b ^ m[i & 3]).collect();
            unmask(&mut v, m);
            assert_eq!(v, orig);
        }
    }

    #[test]
    fn parse_table() {
        type Want = (bool, u8, bool, usize, usize);
        let ok: &[(&[u8], usize, Want)] = &[
            (&[0x82, 0x00], 10, (true, OP_BIN, false, 2, 0)),
            (&[0x02, 0x7d], 1000, (false, OP_BIN, false, 2, 125)),
            (&[0x81, 0x80 | 0x05, 9, 8, 7, 6], 10, (true, OP_TEXT, true, 6, 5)),
            (&[0x00, 126, 0x00, 0x7e], 1000, (false, OP_CONT, false, 4, 126)),
            (&[0x82, 126, 0xff, 0xff], 0xffff, (true, OP_BIN, false, 4, 0xffff)),
            (&[0x82, 0x80 | 127, 0, 0, 0, 0, 0, 1, 0, 0, 9, 8, 7, 6], 1 << 16, (true, OP_BIN, true, 14, 1 << 16)),
            (&[0x88, 0x80 | 125, 9, 8, 7, 6], 10_000, (true, OP_CLOSE, true, 6, 125)),
            (&[0x89, 0x80, 9, 8, 7, 6], 0, (true, OP_PING, true, 6, 0)),
            (&[0x8a, 0x00], 0, (true, OP_PONG, false, 2, 0)),
        ];
        for (b, max, (fin, op, masked, hdr, len)) in ok {
            let f = parse(b, *max).unwrap().unwrap_or_else(|| panic!("{b:02x?}"));
            assert_eq!((f.fin, f.opcode, f.mask.is_some(), f.hdr_len, f.len), (*fin, *op, *masked, *hdr, *len));
            for cut in 0..b.len() {
                assert!(parse(&b[..cut], *max).unwrap().is_none(), "{b:02x?} cut at {cut}");
            }
        }
        let bad: &[(&[u8], usize, &str)] = &[
            (&[0xc2, 0x00], 10, "Reserved"),
            (&[0x83, 0x00], 10, "Reserved"),
            (&[0x08, 0x00], 10, "BadControl"),
            (&[0x8a, 126, 0, 126], 1000, "BadControl"),
            (&[0x82, 0x0b], 10, "TooBig"),
            (&[0x82, 127, 0x80, 0, 0, 0, 0, 0, 0, 0], 1 << 24, "TooBig"),
        ];
        for (b, max, e) in bad {
            let name = match parse(b, *max) {
                Err(e) => format!("{e:?}"),
                Ok(f) => format!("{f:?}"),
            };
            assert_eq!(name, *e, "{b:02x?}");
        }
    }

    #[test]
    fn write_header_round_trip() {
        for len in [0usize, 1, 125, 126, 127, 0xffff, 0x1_0000, 1 << 24] {
            let mut h = [0u8; 10];
            let hl = write_header(&mut h, OP_BIN, len);
            assert_eq!(hl, header_len(len));
            let f = parse(&h[..hl], usize::MAX).unwrap().unwrap();
            assert_eq!((f.fin, f.opcode, f.mask, f.hdr_len, f.len), (true, OP_BIN, None, hl, len));
        }
    }

    #[test]
    fn close_reason_utf8() {
        assert!(!reason_not_utf8(b"\x03\xe8bye"));
        assert!(reason_not_utf8(b"\x03\xe8\xff"));
        assert!(!reason_not_utf8(&[0x03]));
    }
}
