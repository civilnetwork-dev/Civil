//! The commands an engine call leaves for its host (../engine.ts), in the
//! outbox: each is `op u8 | conn u32 LE | id u32 LE | len u32 LE | len bytes`.
//! `id` is the stream's handle for target commands. The outbox holds what the
//! last call produced; the host reads it right after each call.

/// Bytes for the client: one message on a port, raw bytes on a socket. `id`
/// is the lane: 0 fast, 1 behind the bulk streams' data.
pub const SEND: u8 = 1;
/// Open a target: `kind u8 (1 TCP, 2 UDP) | port u16 LE | flags u8 | host`.
pub const OPEN: u8 = 2;
/// Bytes for a target (uploads that came through the engine, proxy handshakes).
pub const WRITE: u8 = 3;
/// Close a target: `how u8`, 0 = after its queued bytes (DRAIN), 1 = now,
/// 2 = now, and the next OPEN of the same handle gets the client bytes it
/// held (the upstream proxy's next address). A handle's client bytes can
/// come before its OPEN (WRITE, `wisp_conn_data`): the host keeps them for it.
pub const CLOSE_TARGET: u8 = 4;
/// End the client connection, after what was sent: `code u16 LE` (WebSocket close code).
pub const CLOSE_CONN: u8 = 5;
/// `level u8 | text`, levels as ../../native/src/log.rs.
pub const LOG: u8 = 6;
/// A DNS query for `dns_server` number `id`: the datagram.
pub const DNS: u8 = 7;
/// A port connection's framing: `mode u8`, 0 = Wisp packets, 1 = wsproxy bytes.
pub const MODE: u8 = 8;
/// Text the host asked for (metrics).
pub const TEXT: u8 = 9;
/// Bytes for the upstream proxy's handshake: written before any client bytes the target holds.
pub const HANDSHAKE: u8 = 10;

/// OPEN flags.
pub const OPEN_NAME: u8 = 1; // `host` is a name for the browser's resolver: report the address it connects to
pub const OPEN_ADDRS: u8 = 2; // `host` is a space-separated address list: Happy Eyeballs over it
pub const OPEN_UPSTREAM: u8 = 4; // the upstream proxy: its handshake comes first (target_opened)
pub const OPEN_V4: u8 = 8; // IPv4 only (`no_ipv6_targets`)

#[derive(Default)]
pub struct Out(pub Vec<u8>);

impl Out {
    pub fn push(&mut self, op: u8, conn: u32, id: u32, parts: &[&[u8]]) {
        let len: usize = parts.iter().map(|p| p.len()).sum();
        self.0.push(op);
        self.0.extend_from_slice(&conn.to_le_bytes());
        self.0.extend_from_slice(&id.to_le_bytes());
        self.0.extend_from_slice(&(len as u32).to_le_bytes());
        for p in parts {
            self.0.extend_from_slice(p);
        }
    }

    pub fn log(&mut self, level: u8, text: &str) {
        self.push(LOG, 0, 0, &[&[level], text.as_bytes()]);
    }
}
