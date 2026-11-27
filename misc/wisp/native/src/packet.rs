//! Wisp packets, each built as one complete server WebSocket frame, so the
//! writer sends them as they are.
use bytes::{BufMut, Bytes, BytesMut};

use crate::ws;

pub const CONNECT: u8 = 0x01;
pub const DATA: u8 = 0x02;
pub const CONTINUE: u8 = 0x03;
pub const CLOSE: u8 = 0x04;
pub const INFO: u8 = 0x05;

pub const STREAM_TCP: u8 = 0x01;
pub const STREAM_UDP: u8 = 0x02;

// Close reasons this server sends (wire values). ext.rs has the handshake and
// authentication ones (0x04, 0xc0 to 0xc2).
pub const CLOSE_VOLUNTARY: u8 = 0x02; // the target closed
pub const CLOSE_NETWORK: u8 = 0x03;
pub const CLOSE_INVALID: u8 = 0x41; // bad CONNECT: short, unknown type, port 0, bad host
pub const CLOSE_UNREACHABLE: u8 = 0x42; // no address, or the host is unreachable
pub const CLOSE_TIMEOUT: u8 = 0x43; // the connect timed out
pub const CLOSE_REFUSED: u8 = 0x44;
pub const CLOSE_DATA_TIMEOUT: u8 = 0x47; // TCP keepalive or retransmission timeout
pub const CLOSE_BLOCKED: u8 = 0x48;
pub const CLOSE_THROTTLED: u8 = 0x49;

/// Room before a payload for the largest server frame header (10 bytes) and
/// the Wisp header (5), so a read can land in place and go out as one frame.
pub const HEAD: usize = 15;

/// A Wisp packet as one binary WebSocket frame.
pub fn frame(ty: u8, sid: u32, payload: &[u8]) -> Bytes {
    let len = 5 + payload.len();
    let mut h = [0u8; 10];
    let hl = ws::write_header(&mut h, ws::OP_BIN, len);
    let mut b = BytesMut::with_capacity(hl + len);
    b.extend_from_slice(&h[..hl]);
    b.put_u8(ty);
    b.put_u32_le(sid);
    b.extend_from_slice(payload);
    b.freeze()
}

pub fn continue_frame(sid: u32, credit: u32) -> Bytes {
    frame(CONTINUE, sid, &credit.to_le_bytes())
}

pub fn close_frame(sid: u32, reason: u8) -> Bytes {
    frame(CLOSE, sid, &[reason])
}

/// `buf` holds `HEAD` reserved bytes and then the payload: write both headers
/// in place, in front of the payload. The frame starts at the returned offset.
pub fn data_head(buf: &mut [u8], sid: u32) -> usize {
    let len = 5 + buf.len() - HEAD;
    let hl = ws::header_len(len);
    let start = HEAD - 5 - hl;
    ws::write_header(&mut buf[start..], ws::OP_BIN, len);
    buf[HEAD - 5] = DATA;
    buf[HEAD - 4..HEAD].copy_from_slice(&sid.to_le_bytes());
    start
}

/// The headers of a frame whose `n` payload bytes are sent apart from them
/// (a spliced download): a DATA packet, or a plain binary message for wsproxy.
#[cfg_attr(not(any(target_os = "linux", target_os = "android")), allow(dead_code))]
pub fn headers(sid: u32, n: usize, raw: bool) -> ([u8; HEAD], u8) {
    let mut h = [0u8; HEAD];
    let hl = ws::write_header(&mut h, ws::OP_BIN, if raw { n } else { 5 + n });
    if raw {
        return (h, hl as u8);
    }
    h[hl] = DATA;
    h[hl + 1..hl + 5].copy_from_slice(&sid.to_le_bytes());
    (h, (hl + 5) as u8)
}

/// wsproxy: the payload after `HEAD` reserved bytes as a plain binary message.
pub fn binary_head(buf: &mut [u8]) -> usize {
    let len = buf.len() - HEAD;
    let hl = ws::header_len(len);
    let start = HEAD - hl;
    ws::write_header(&mut buf[start..], ws::OP_BIN, len);
    start
}

/// A WebSocket control or data frame with `payload`.
pub fn ws_frame(opcode: u8, payload: &[u8]) -> Bytes {
    let mut h = [0u8; 10];
    let hl = ws::write_header(&mut h, opcode, payload.len());
    let mut b = BytesMut::with_capacity(hl + payload.len());
    b.extend_from_slice(&h[..hl]);
    b.extend_from_slice(payload);
    b.freeze()
}

pub fn ws_close(code: u16) -> Bytes {
    ws_frame(ws::OP_CLOSE, &code.to_be_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reserved(payload: &[u8]) -> Vec<u8> {
        let mut buf = vec![0u8; HEAD];
        buf.extend_from_slice(payload);
        buf
    }

    #[test]
    fn data_head_matches_frame() {
        for n in [0usize, 1, 120, 121, 200, 65530, 65531, 70000] {
            let payload: Vec<u8> = (0..n).map(|i| i as u8).collect();
            let mut buf = reserved(&payload);
            let start = data_head(&mut buf, 7);
            assert_eq!(buf[start..], frame(DATA, 7, &payload)[..], "{n}");
        }
    }

    #[test]
    fn headers_match_frames() {
        for n in [1usize, 120, 70000] {
            let payload = vec![3u8; n];
            let (h, hl) = headers(9, n, false);
            assert_eq!([&h[..hl as usize], &payload[..]].concat(), frame(DATA, 9, &payload)[..], "{n}");
            let (h, hl) = headers(9, n, true);
            assert_eq!([&h[..hl as usize], &payload[..]].concat(), ws_frame(ws::OP_BIN, &payload)[..], "{n}");
        }
    }

    #[test]
    fn binary_head_matches_ws_frame() {
        for n in [0usize, 125, 126, 65535, 65536] {
            let payload = vec![9u8; n];
            let mut buf = reserved(&payload);
            let start = binary_head(&mut buf);
            assert_eq!(buf[start..], ws_frame(ws::OP_BIN, &payload)[..], "{n}");
        }
    }
}
