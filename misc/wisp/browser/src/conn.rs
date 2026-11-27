//! One client connection and its streams, as ../../native/src/conn.rs and
//! stream.rs run them, minus the I/O: the host (../engine.ts) feeds in what
//! the client and the targets send and carries out the commands left in the
//! outbox (out.rs). A connection is one of:
//! - a port: every message one Wisp packet, as a WebSocket message would be
//!   (the SDK's own clients, ../client.ts);
//! - a socket: raw bytes, the HTTP upgrade and then WebSocket frames (clients
//!   of `listen`, which the engine reaches over Direct Sockets);
//! - a metrics socket (`metrics_listen`): `GET /metrics` and nothing else.
//!
//! Streams have a handle besides their Wisp id, unique across connections,
//! so a target still draining after its client closed it never mixes with a
//! new stream that took the same id (the native engine's `gen`).
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::rc::Rc;

use serde::Deserialize;

use crate::config::{Config, DEBUG, INFO};
use crate::dns::{self, Answer, Dns};
use crate::ext;
use crate::limits::{ConnTable, DestHealth, Keyed, Pacer};
use crate::metrics::Metrics;
use crate::out::{self, Out};
use crate::packet::{self, CLOSE_BLOCKED, CLOSE_INVALID, CLOSE_THROTTLED, CLOSE_TIMEOUT, CLOSE_UNREACHABLE, CONNECT, DATA, INFO as INFO_PACKET, STREAM_TCP, STREAM_UDP};
use crate::policy::{self, is_public};
use crate::rates::{ip_key, IpKey};
use crate::upstream::{self, Handshake, Hs, Target};
use crate::ws;

/// Largest WebSocket frame, and largest message, a client may send.
pub const MAX_FRAME: usize = 16 << 20;
/// A stream that has sent this much to the client takes the bulk lane.
const BULK_AFTER: u64 = 64 << 10;
/// Upload bytes one stream may hold beyond what its credit allows: a client
/// over it gets CLOSE 0x49 for that stream.
const PEND_HARD: u64 = 64 << 20;
/// Datagrams one UDP stream may queue; more are dropped.
const UDP_QUEUE: u32 = 1024;
const HANDSHAKE_TIMEOUT: f64 = 30_000.0;
/// A socket client must send its request head within this, in this many bytes.
const HEAD_WAIT: f64 = 10_000.0;
const HEAD_MAX: usize = 16 << 10;
/// A socket's read buffer above this is let go once it empties.
const BUF_KEEP: usize = 256 << 10;

/// Everything the connections share.
pub struct Shared {
    /// what new connections start with; open ones keep their own
    pub cfg: Rc<Config>,
    pub out: Out,
    pub m: Metrics,
    pub table: ConnTable,
    pub conn_rate: Keyed<IpKey>,
    pub stream_rate: Keyed<IpKey>,
    pub ip_upload: Keyed<IpKey>,
    pub dest_rate: Keyed<String>,
    pub dest_minute: Keyed<String>,
    pub failfast: DestHealth,
    pub dns: Dns,
    /// 0 run, 1 drain (idle connections close, no new ones), 2 close everything
    pub stop: u8,
    pub now: f64,
    /// stream handle -> (connection, stream id)
    pub handles: HashMap<u32, (u32, u32)>,
    next_handle: u32,
    /// the headers of the host's next download frame (target_down)
    pub head: [u8; 16],
    /// how long the host should wait, from the last call that paces
    pub delay: f64,
}

impl Shared {
    pub fn new(cfg: Rc<Config>) -> Shared {
        Shared {
            dns: Dns::new(cfg.dns_servers.clone(), cfg.no_ipv6),
            cfg,
            out: Out::default(),
            m: Metrics::new(),
            table: ConnTable::default(),
            conn_rate: Keyed::default(),
            stream_rate: Keyed::default(),
            ip_upload: Keyed::default(),
            dest_rate: Keyed::default(),
            dest_minute: Keyed::default(),
            failfast: DestHealth::default(),
            stop: 0,
            now: 0.0,
            handles: HashMap::new(),
            // 0 and 1 mean something else to the host (conn_data)
            next_handle: 2,
            head: [0; 16],
            delay: 0.0,
        }
    }

    fn new_handle(&mut self, conn: u32, sid: u32) -> u32 {
        while self.next_handle < 2 || self.handles.contains_key(&self.next_handle) {
            self.next_handle = self.next_handle.wrapping_add(1);
        }
        let h = self.next_handle;
        self.next_handle = self.next_handle.wrapping_add(1);
        self.handles.insert(h, (conn, sid));
        h
    }

    pub fn log(&mut self, cfg: &Config, level: u8, text: &str) {
        if level <= cfg.log_level {
            self.out.log(level, text);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Port,
    Socket,
    Metrics,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum State {
    /// a socket's HTTP request head is not in yet
    Head,
    WaitInfo,
    Open,
    /// wsproxy: one stream, raw bytes
    Raw,
    Ended,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Phase {
    Resolving,
    Connecting,
    Handshake,
    Open,
}

/// What a port's client tells the engine, as the upgrade request would.
#[derive(Deserialize, Default)]
pub struct Meta {
    #[serde(default)]
    pub ip: Option<String>,
    #[serde(default)]
    pub protocol: Option<String>,
    #[serde(default = "root")]
    pub path: String,
    #[serde(default)]
    pub key: Option<String>,
}

fn root() -> String {
    "/".into()
}

struct Stream {
    handle: u32,
    udp: bool,
    raw: bool,
    /// DATA packets queued for the target, and their bytes
    pending: u32,
    pending_bytes: u64,
    /// DATA packets received since the last CONTINUE
    since: u32,
    /// the last CONTINUE value (the handshake's credit at first)
    granted: u32,
    /// the stream's download waits for the client: no new upload credit meanwhile (credit pacing)
    down_waiting: bool,
    bulk: bool,
    down: u64,
    up_total: u64,
    phase: Phase,
    host: String,
    port: u16,
    /// the destination as the limits key it
    dest: String,
    /// the browser's resolver picks the address: the rules judge it once connected
    by_name: bool,
    /// resolved addresses, for the upstream proxy to try in turn
    addrs: Vec<IpAddr>,
    next_addr: usize,
    hs: Option<Handshake>,
    pace: Option<Pacer>,
    started: f64,
    remote: Option<String>,
}

/// `host:port` of a wsproxy path (`/prefix/host:port`, IPv6 in brackets).
fn wsproxy_target(path: &str) -> Option<(String, u16)> {
    let last = path.split('?').next()?.rsplit('/').next()?;
    let (h, p) = last.rsplit_once(':')?;
    let h = h.strip_prefix('[').and_then(|h| h.strip_suffix(']')).unwrap_or(h);
    Some((h.to_string(), p.parse().ok().filter(|p| *p != 0)?))
}

/// Echo a client's close code when it is one an endpoint may send.
fn echo_code(code: u16) -> u16 {
    match code {
        1000..=1003 | 1007..=1011 | 3000..=4999 => code,
        _ => 1000,
    }
}

struct Request<'a> {
    method: &'a str,
    path: &'a str,
    upgrade: bool,
    key: Option<&'a str>,
    protocol: Option<&'a str>,
}

/// A request head (through the blank line), as ../../native/src/front.rs reads it.
fn parse_request(head: &[u8]) -> Option<Request<'_>> {
    let text = std::str::from_utf8(head).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, path, version) = (first.next()?, first.next()?, first.next()?);
    if first.next().is_some() || !version.starts_with("HTTP/1.") || !path.starts_with('/') {
        return None;
    }
    let mut r = Request { method, path, upgrade: false, key: None, protocol: None };
    let (mut ws, mut conn_upgrade, mut v13) = (false, false, false);
    for line in lines.take_while(|l| !l.is_empty()) {
        let (name, value) = line.split_once(':')?;
        let value = value.trim();
        let has = |token: &str| value.split(',').any(|t| t.trim().eq_ignore_ascii_case(token));
        match name.trim() {
            n if n.eq_ignore_ascii_case("upgrade") => ws = has("websocket"),
            n if n.eq_ignore_ascii_case("connection") => conn_upgrade = has("upgrade"),
            n if n.eq_ignore_ascii_case("sec-websocket-version") => v13 = value == "13",
            n if n.eq_ignore_ascii_case("sec-websocket-key") => r.key = Some(value),
            n if n.eq_ignore_ascii_case("sec-websocket-protocol") => r.protocol = Some(value),
            _ => {}
        }
    }
    r.upgrade = method == "GET" && ws && conn_upgrade && v13 && r.key.is_some();
    Some(r)
}

pub struct Conn {
    pub id: u32,
    pub kind: Kind,
    cfg: Rc<Config>,
    state: State,
    peer: Option<IpAddr>,
    /// admitted: the connection-table key to give back
    slot: Option<Option<IpKey>>,
    accepted: bool,
    buf: Vec<u8>,
    frag: Option<Vec<u8>>,
    challenge: Option<Box<ext::Challenge>>,
    streams: HashMap<u32, Stream>,
    opened: u32,
    refused: u32,
    up: u64,
    down: u64,
    started: f64,
    deadline: f64,
    pace_down: Option<Pacer>,
    pace_up: Option<Pacer>,
}

fn show(ip: Option<IpAddr>) -> String {
    ip.map_or_else(|| "-".into(), |ip| ip.to_string())
}

impl Conn {
    pub fn new(id: u32, kind: Kind, s: &Shared, peer: Option<&str>) -> Conn {
        Conn {
            id,
            kind,
            cfg: s.cfg.clone(),
            state: if kind == Kind::Port { State::Open } else { State::Head },
            peer: peer.and_then(|t| t.parse::<IpAddr>().ok()).map(|ip| ip.to_canonical()),
            slot: None,
            accepted: false,
            buf: Vec::new(),
            frag: None,
            challenge: None,
            streams: HashMap::new(),
            opened: 0,
            refused: 0,
            up: 0,
            down: 0,
            started: s.now,
            deadline: s.now + HEAD_WAIT,
            pace_down: s.cfg.download_rate.map(|r| Pacer::new(r, s.now)),
            pace_up: s.cfg.upload_rate.map(|r| Pacer::new(r, s.now)),
        }
    }

    // ---- sending

    /// A packet on the fast lane (`lane` 0) or behind a bulk stream's data (1).
    fn packet_on(&self, s: &mut Shared, lane: u32, ty: u8, sid: u32, payload: &[u8]) {
        if self.kind == Kind::Port {
            let mut h = [ty, 0, 0, 0, 0];
            h[1..].copy_from_slice(&sid.to_le_bytes());
            s.out.push(out::SEND, self.id, lane, &[&h, payload]);
        } else {
            s.out.push(out::SEND, self.id, lane, &[&packet::frame(ty, sid, payload)]);
        }
    }

    fn packet(&self, s: &mut Shared, ty: u8, sid: u32, payload: &[u8]) {
        self.packet_on(s, 0, ty, sid, payload);
    }

    fn close_packet(&self, s: &mut Shared, sid: u32, reason: u8) {
        self.packet(s, packet::CLOSE, sid, &[reason]);
    }

    fn credit(&self, s: &mut Shared, sid: u32, n: u32) {
        self.packet(s, packet::CONTINUE, sid, &n.to_le_bytes());
    }

    /// End the connection with a WebSocket close code, after what was sent.
    fn end(&mut self, s: &mut Shared, code: u16) {
        if self.state == State::Ended {
            return;
        }
        if self.kind == Kind::Socket && self.state != State::Head {
            s.out.push(out::SEND, self.id, 0, &[&packet::ws_close(code)]);
        }
        s.out.push(out::CLOSE_CONN, self.id, 0, &[&code.to_le_bytes()]);
        self.state = State::Ended;
    }

    /// A socket's HTTP answer before any upgrade, then the end.
    fn respond(&mut self, s: &mut Shared, status: &str, ty: &str, body: &str) {
        let r = format!("HTTP/1.1 {status}\r\nContent-Type: {ty}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        s.out.push(out::SEND, self.id, 0, &[r.as_bytes()]);
        self.end(s, 1000);
    }

    /// Refuse the connection before the handshake: an HTTP status on a socket, a close code on a port.
    fn refuse_conn(&mut self, s: &mut Shared, status: &str, body: &str, code: u16) {
        if self.kind == Kind::Port {
            self.end(s, code);
        } else {
            self.respond(s, status, "text/plain", body);
        }
    }

    // ---- the connection

    /// The upgrade, or a port's opening: admission, then Wisp's first packet.
    pub fn serve(&mut self, s: &mut Shared, meta: Meta) {
        let cfg = self.cfg.clone();
        if let Some(ip) = meta.ip.as_deref().and_then(|t| t.parse::<IpAddr>().ok()) {
            self.peer = Some(ip.to_canonical());
        }
        if s.stop > 0 {
            return self.refuse_conn(s, "503 Service Unavailable", "shutting down\n", 1001);
        }
        if let (Some(r), Some(ip)) = (&cfg.conn_rate_per_ip, self.peer) {
            if !s.conn_rate.try_take(ip_key(ip), r, 1.0, s.now) {
                s.m.refuse_ip_connrate += 1;
                return self.refuse_conn(s, "429 Too Many Requests", "too many connections from this address\n", 1013);
            }
        }
        let key = self.peer.map(ip_key);
        if let Err(which) = s.table.admit(key, cfg.max_conns, cfg.max_conns_per_ip) {
            if which == "conns" {
                s.m.refuse_conns += 1;
            } else {
                s.m.refuse_ip_conns += 1;
            }
            return self.refuse_conn(s, "429 Too Many Requests", "too many connections\n", 1013);
        }
        self.slot = Some(key);
        let ws_key = meta.key.as_deref().map(str::trim).unwrap_or("");
        if self.kind == Kind::Socket && (ws_key.len() != 24 || !ws_key.ends_with("==")) {
            return self.refuse_conn(s, "400 Bad Request", "bad request\n", 1002);
        }
        let raw = if meta.path.split('?').next().unwrap_or("/").ends_with('/') {
            None
        } else {
            match wsproxy_target(&meta.path) {
                Some(t) => Some(t),
                None => return self.refuse_conn(s, "400 Bad Request", "bad request\n", 1008),
            }
        };
        let protocol = meta.protocol.as_deref().and_then(|p| p.split(',').next()).map(str::trim).filter(|p| !p.is_empty());
        let v2 = raw.is_none() && (protocol.is_some() || cfg.ext.auth_required());
        if v2 && cfg.ext.key_auth() {
            match ext::new_challenge() {
                Some(c) => self.challenge = Some(c),
                None => return self.refuse_conn(s, "503 Service Unavailable", "no randomness\n", 1011),
            }
        }
        if self.kind == Kind::Socket {
            let mut hs = format!(
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n",
                ws::accept_key(ws_key)
            );
            if let Some(p) = protocol {
                hs.push_str(&format!("Sec-WebSocket-Protocol: {p}\r\n"));
            }
            hs.push_str("\r\n");
            s.out.push(out::SEND, self.id, 0, &[hs.as_bytes()]);
        } else {
            s.out.push(out::MODE, self.id, 0, &[&[raw.is_some() as u8]]);
        }
        if raw.is_none() {
            if v2 {
                let info = cfg.ext.info(self.challenge.as_deref());
                self.packet(s, INFO_PACKET, 0, &info);
            } else {
                self.credit(s, 0, cfg.buffer);
            }
        }
        s.m.accepted += 1;
        s.m.connections += 1;
        self.accepted = true;
        self.state = if raw.is_some() {
            State::Raw
        } else if v2 {
            State::WaitInfo
        } else {
            State::Open
        };
        self.deadline = s.now + HANDSHAKE_TIMEOUT;
        s.log(&cfg, DEBUG, &format!("conn open ip={} v{}", show(self.peer), if v2 { 2 } else { 1 }));
        if let Some((host, port)) = raw {
            if let Err(reason) = self.open_stream(s, 0, host, port, false, true) {
                self.end(s, if reason == CLOSE_THROTTLED { 1013 } else { 1008 });
            }
        }
    }

    /// Bytes from the client: a message on a port, a chunk on a socket.
    pub fn input(&mut self, s: &mut Shared, data: &[u8]) {
        self.up += data.len() as u64;
        match (self.kind, self.state) {
            (_, State::Ended) => {}
            (Kind::Port, _) => self.on_message(s, data),
            (_, _) => {
                self.buf.extend_from_slice(data);
                if self.state == State::Head && !self.head(s) {
                    return;
                }
                self.frames(s);
            }
        }
        if let Some((r, ip)) = self.cfg.upload_rate_per_ip.zip(self.peer) {
            s.delay = s.delay.max(s.ip_upload.debt(ip_key(ip), &r, data.len() as f64, s.now));
        }
    }

    /// A socket's request head; false while it is incomplete or after the answer.
    fn head(&mut self, s: &mut Shared) -> bool {
        let Some(end) = self.buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4) else {
            if self.buf.len() >= HEAD_MAX {
                self.end(s, 1000);
            }
            return false;
        };
        let head: Vec<u8> = self.buf.drain(..end).collect();
        let meta = match parse_request(&head) {
            Some(r) if self.kind == Kind::Metrics => {
                let ok = r.method == "GET" && (r.path == "/metrics" || r.path.starts_with("/metrics?"));
                if ok {
                    let text = s.m.prometheus();
                    self.respond(s, "200 OK", "text/plain; version=0.0.4", &text);
                } else {
                    self.respond(s, "404 Not Found", "text/plain", "not found\n");
                }
                return false;
            }
            Some(r) if r.upgrade => Meta {
                ip: None,
                key: r.key.map(str::to_string),
                protocol: r.protocol.map(str::to_string),
                path: r.path.to_string(),
            },
            Some(r) if r.method == "GET" || r.method == "HEAD" => {
                self.respond(s, "200 OK", "text/plain", "Wisp server\n");
                return false;
            }
            _ => {
                self.respond(s, "400 Bad Request", "text/plain", "bad request\n");
                return false;
            }
        };
        self.serve(s, meta);
        self.state != State::Ended
    }

    fn fail(&mut self, s: &mut Shared, code: u16) {
        self.end(s, code);
    }

    /// Handle every complete frame in the socket's buffer.
    fn frames(&mut self, s: &mut Shared) {
        let mut buf = std::mem::take(&mut self.buf);
        let mut at = 0;
        while self.state != State::Ended {
            let f = match ws::parse(&buf[at..], MAX_FRAME) {
                Ok(Some(f)) => f,
                Ok(None) => break,
                Err(ws::FrameError::TooBig) => {
                    self.fail(s, 1009);
                    break;
                }
                Err(_) => {
                    self.fail(s, 1002);
                    break;
                }
            };
            if buf.len() - at < f.hdr_len + f.len {
                break;
            }
            let Some(mask) = f.mask else {
                self.fail(s, 1002);
                break;
            };
            let (start, end) = (at + f.hdr_len, at + f.hdr_len + f.len);
            ws::unmask(&mut buf[start..end], mask);
            at = end;
            self.frame(s, f, &buf[start..end]);
        }
        buf.drain(..at);
        if buf.is_empty() && buf.capacity() > BUF_KEEP {
            buf = Vec::new();
        }
        self.buf = buf;
    }

    fn frame(&mut self, s: &mut Shared, f: ws::Frame, payload: &[u8]) {
        match f.opcode {
            ws::OP_PING => s.out.push(out::SEND, self.id, 0, &[&packet::ws_frame(ws::OP_PONG, payload)]),
            ws::OP_PONG => {}
            ws::OP_CLOSE => {
                if payload.len() == 1 {
                    return self.fail(s, 1002);
                }
                if ws::reason_not_utf8(payload) {
                    return self.fail(s, 1007);
                }
                let code = if payload.len() >= 2 { u16::from_be_bytes([payload[0], payload[1]]) } else { 1000 };
                self.end(s, echo_code(code));
            }
            ws::OP_BIN | ws::OP_TEXT => {
                if self.frag.is_some() {
                    return self.fail(s, 1002);
                }
                if f.fin {
                    self.on_message(s, payload);
                } else {
                    self.frag = Some(payload.to_vec());
                }
            }
            ws::OP_CONT => {
                let Some(mut m) = self.frag.take() else { return self.fail(s, 1002) };
                if m.len() + payload.len() > MAX_FRAME {
                    return self.fail(s, 1009);
                }
                m.extend_from_slice(payload);
                if f.fin {
                    self.on_message(s, &m);
                } else {
                    self.frag = Some(m);
                }
            }
            _ => self.fail(s, 1002),
        }
    }

    /// One message: a Wisp packet, or wsproxy bytes.
    fn on_message(&mut self, s: &mut Shared, m: &[u8]) {
        if self.state == State::Raw {
            if let Some(h) = self.accept_up(s, 0, m.len()) {
                s.out.push(out::WRITE, self.id, h, &[m]);
            }
            return;
        }
        if m.len() < 5 {
            return; // malformed: ignored, as the reference servers do
        }
        let ty = m[0];
        let sid = u32::from_le_bytes([m[1], m[2], m[3], m[4]]);
        if self.state == State::WaitInfo {
            return self.on_handshake(s, ty, sid, m);
        }
        match ty {
            DATA => {
                if let Some(h) = self.accept_up(s, sid, m.len() - 5) {
                    s.out.push(out::WRITE, self.id, h, &[&m[5..]]);
                }
            }
            CONNECT => self.on_connect(s, sid, &m[5..]),
            // its queued data still goes to the target, then the target closes
            // (drop_stream skips an id that names no stream)
            packet::CLOSE => self.drop_stream(s, sid, None, Some(0), "client"),
            _ => {} // CONTINUE or INFO after the handshake: ignored
        }
    }

    fn on_handshake(&mut self, s: &mut Shared, ty: u8, sid: u32, m: &[u8]) {
        let cfg = self.cfg.clone();
        // m[5] = the client's Wisp major version
        if ty == INFO_PACKET && sid == 0 && m.len() >= 7 && m[5] == 2 {
            let challenge = self.challenge.take();
            return match cfg.ext.check(&m[7..], challenge.as_deref()) {
                Ok(()) => {
                    self.credit(s, 0, cfg.buffer);
                    self.state = State::Open;
                }
                Err(reason) => self.reject(s, reason),
            };
        }
        if ty == INFO_PACKET && sid == 0 {
            return self.reject(s, ext::CLOSE_INCOMPATIBLE);
        }
        if ty == packet::CLOSE && sid == 0 {
            return self.end(s, 1000);
        }
        if cfg.ext.auth_required() {
            return self.reject(s, ext::CLOSE_AUTH_REQUIRED);
        }
        self.fail(s, 1002)
    }

    /// Refuse the Wisp handshake: CLOSE(0, reason), then close the WebSocket.
    fn reject(&mut self, s: &mut Shared, reason: u8) {
        self.close_packet(s, 0, reason);
        self.end(s, 1000);
    }

    /// The host's fast path for a port's DATA packet: the payload stays in
    /// the host. 0 = drop it, 1 = hand the whole packet to `input`, otherwise
    /// the target handle to queue it for.
    pub fn data(&mut self, s: &mut Shared, sid: u32, n: usize) -> u32 {
        match self.state {
            State::Raw => self.accept_up(s, 0, n).unwrap_or(0),
            State::Open => self.accept_up(s, sid, n).unwrap_or(0),
            State::Ended => 0,
            _ => 1,
        }
    }

    /// Count a client payload for its stream; the stream's handle, or None:
    /// dropped (no such stream, a full UDP queue) or over the credit hard cap.
    fn accept_up(&mut self, s: &mut Shared, sid: u32, n: usize) -> Option<u32> {
        let st = self.streams.get_mut(&sid)?;
        if st.udp && st.pending >= UDP_QUEUE {
            return None; // a datagram over the queue is dropped, as the network would
        }
        let pending = st.pending + 1;
        let bytes = st.pending_bytes + n as u64;
        let buffer = st.granted.max(1);
        if !st.raw && !st.udp && (bytes > PEND_HARD || pending > 4 * buffer.max(128) + 16) {
            // more than its credit allows: this stream is closed, the connection stays
            self.drop_stream(s, sid, Some(CLOSE_THROTTLED), Some(1), "credit");
            return None;
        }
        st.pending = pending;
        st.pending_bytes = bytes;
        st.since += 1;
        st.up_total += n as u64;
        s.m.buffered += n as i64;
        Some(st.handle)
    }

    fn refuse(&mut self, s: &mut Shared, sid: u32, reason: u8, rule: &str, host: &str, port: u16) {
        self.refused += 1;
        self.close_packet(s, sid, reason);
        s.m.close[reason as usize] += 1;
        if self.cfg.log_streams {
            let cfg = self.cfg.clone();
            s.log(&cfg, INFO, &format!("refused ip={} dest={}:{} close=0x{:02x} rule={}", show(self.peer), host, port, reason, rule));
        }
    }

    fn on_connect(&mut self, s: &mut Shared, sid: u32, body: &[u8]) {
        if sid == 0 || self.streams.contains_key(&sid) {
            return; // an invalid or duplicate id is ignored, the live stream stays
        }
        if body.len() < 3 {
            return self.refuse(s, sid, CLOSE_INVALID, "invalid", "-", 0);
        }
        let stype = body[0];
        let port = u16::from_le_bytes([body[1], body[2]]);
        let udp = stype == STREAM_UDP;
        let host = match std::str::from_utf8(&body[3..]) {
            Ok(h) if port != 0 && (stype == STREAM_TCP || udp) && policy::valid_host(h) => h.to_string(),
            _ => return self.refuse(s, sid, CLOSE_INVALID, "invalid", "-", port),
        };
        let _ = self.open_stream(s, sid, host, port, udp, false);
    }

    /// The rule that refuses a new stream, in the native engine's order.
    fn admission(&self, s: &mut Shared, host: &str, port: u16, udp: bool) -> Option<(u8, &'static str)> {
        let cfg = &self.cfg;
        if udp && (!cfg.udp || cfg.upstream.is_some()) {
            s.m.refuse_policy += 1;
            return Some((CLOSE_BLOCKED, "udp"));
        }
        if let Some(rule) = cfg.policy.as_ref().and_then(|p| p.refusal(udp, host, port)) {
            s.m.refuse_policy += 1;
            return Some((CLOSE_BLOCKED, rule));
        }
        if cfg.max_streams_per_conn > 0 && self.streams.len() >= cfg.max_streams_per_conn as usize {
            s.m.refuse_limit += 1;
            return Some((CLOSE_THROTTLED, "max_streams_per_conn"));
        }
        if cfg.mem_budget > 0 && s.m.buffered.max(0) as u64 > cfg.mem_budget {
            s.m.refuse_admit += 1;
            return Some((CLOSE_THROTTLED, "admission"));
        }
        if let (Some(r), Some(ip)) = (&cfg.stream_rate_per_ip, self.peer) {
            if !s.stream_rate.try_take(ip_key(ip), r, 1.0, s.now) {
                s.m.refuse_limit += 1;
                return Some((CLOSE_THROTTLED, "stream_rate"));
            }
        }
        None
    }

    /// Admit and start a stream. Err = it was refused (the refusal is already sent).
    fn open_stream(&mut self, s: &mut Shared, sid: u32, host: String, port: u16, udp: bool, raw: bool) -> Result<(), u8> {
        let cfg = self.cfg.clone();
        if let Some((reason, rule)) = self.admission(s, &host, port, udp) {
            self.refuse(s, sid, reason, rule, &host, port);
            return Err(reason);
        }
        s.m.connects += 1;
        s.m.streams += 1;
        self.opened += 1;
        let handle = s.new_handle(self.id, sid);
        let st = Stream {
            handle,
            udp,
            raw,
            pending: 0,
            pending_bytes: 0,
            since: 0,
            granted: cfg.buffer,
            down_waiting: false,
            bulk: false,
            down: 0,
            up_total: 0,
            phase: Phase::Resolving,
            host,
            port,
            dest: String::new(),
            by_name: false,
            addrs: Vec::new(),
            next_addr: 0,
            hs: None,
            pace: cfg.upload_rate_per_stream.map(|r| Pacer::new(r, s.now)),
            started: s.now,
            remote: None,
        };
        self.streams.insert(sid, st);
        self.resolve(s, sid);
        Ok(())
    }

    /// The per-destination rate and `dest_failfast` for a destination named before the connect.
    fn dest_limits(&self, s: &mut Shared, dest: &str, public: bool) -> Result<(), (u8, &'static str)> {
        let cfg = &self.cfg;
        if let Some(r) = &cfg.stream_rate_per_dest {
            if !s.dest_rate.try_take(dest.to_string(), r, 1.0, s.now) {
                s.m.refuse_limit += 1;
                return Err((CLOSE_THROTTLED, "stream_rate_per_dest"));
            }
        }
        if let Some(r) = &cfg.stream_rate_per_dest_minute {
            if !s.dest_minute.try_take(dest.to_string(), r, 1.0, s.now) {
                s.m.refuse_limit += 1;
                return Err((CLOSE_THROTTLED, "stream_rate_per_dest_minute"));
            }
        }
        // a client alone on the server is never refused, and only public addresses count
        if cfg.dest_failfast && s.m.connections > 1 && public && !s.failfast.admit(dest, s.now) {
            s.m.refuse_dest_dead += 1;
            return Err((CLOSE_TIMEOUT, "dest_dead"));
        }
        Ok(())
    }

    fn emit_open(&self, s: &mut Shared, sid: u32, flags: u8, host: &str, port: u16) {
        let Some(st) = self.streams.get(&sid) else { return };
        let kind = if st.udp { 2u8 } else { 1 };
        let flags = flags | if self.cfg.no_ipv6 { out::OPEN_V4 } else { 0 };
        s.out.push(out::OPEN, self.id, st.handle, &[&[kind], &port.to_le_bytes(), &[flags], host.as_bytes()]);
    }

    /// Look the target up: a literal, the engine's resolver (`dns_server`),
    /// the upstream proxy (socks5h), or the browser's resolver as it connects.
    fn resolve(&mut self, s: &mut Shared, sid: u32) {
        let cfg = self.cfg.clone();
        let Some(st) = self.streams.get_mut(&sid) else { return };
        if cfg.upstream.as_ref().is_some_and(|u| u.remote_dns) {
            // socks5h with upstream_trust_dns: the proxy resolves, no local lookup and no address rules
            st.dest = format!("{}:{}", st.host, st.port);
            return self.connect_upstream(s, sid);
        }
        if let Some(ip) = dns::literal(&st.host) {
            return self.addresses(s, sid, Answer::Addrs(Rc::from([ip])));
        }
        if s.dns.enabled() {
            let (host, handle) = (st.host.clone(), st.handle);
            if let Some(a) = s.dns.resolve(&host, handle, s.now, &mut s.out, &mut s.m) {
                self.addresses(s, sid, a);
            }
            return;
        }
        st.by_name = true;
        st.dest = format!("{}:{}", st.host, st.port);
        let (dest, host, port) = (st.dest.clone(), st.host.clone(), st.port);
        if let Err((reason, why)) = self.dest_limits(s, &dest, true) {
            return self.drop_stream(s, sid, Some(reason), Some(1), why);
        }
        if let Some(st) = self.streams.get_mut(&sid) {
            st.phase = Phase::Connecting;
        }
        self.emit_open(s, sid, out::OPEN_NAME, &host, port);
    }

    /// The addresses a stream may use: every address checked, then the
    /// per-destination rate and `dest_failfast`; then the connect.
    pub fn addresses(&mut self, s: &mut Shared, sid: u32, answer: Answer) {
        let cfg = self.cfg.clone();
        let Some(port) = self.streams.get(&sid).filter(|st| st.phase == Phase::Resolving).map(|st| st.port) else { return };
        let all = match answer {
            Answer::Addrs(v) => v,
            Answer::NoAddr => return self.drop_stream(s, sid, Some(CLOSE_UNREACHABLE), Some(1), "no_address"),
            Answer::Fail => return self.drop_stream(s, sid, Some(CLOSE_UNREACHABLE), Some(1), "dns"),
        };
        let mut v: Vec<IpAddr> = all.iter().copied().filter(|ip| cfg.filter.allowed(*ip)).collect();
        if v.is_empty() {
            s.m.refuse_policy += 1;
            let why = all.first().and_then(|ip| cfg.filter.refusal(*ip)).unwrap_or("filter");
            return self.drop_stream(s, sid, Some(CLOSE_BLOCKED), Some(1), why);
        }
        let first = SocketAddr::new(v[0], port).to_string();
        if let Err((reason, why)) = self.dest_limits(s, &first, false) {
            return self.drop_stream(s, sid, Some(reason), Some(1), why);
        }
        if cfg.dest_failfast && s.m.connections > 1 {
            v.retain(|ip| !is_public(*ip) || s.failfast.admit(&SocketAddr::new(*ip, port).to_string(), s.now));
            if v.is_empty() {
                s.m.refuse_dest_dead += 1;
                return self.drop_stream(s, sid, Some(CLOSE_TIMEOUT), Some(1), "dest_dead");
            }
        }
        let Some(st) = self.streams.get_mut(&sid) else { return };
        st.dest = SocketAddr::new(v[0], port).to_string();
        let list = v.iter().map(|ip| ip.to_string()).collect::<Vec<_>>().join(" ");
        st.addrs = v;
        if cfg.upstream.is_some() {
            return self.connect_upstream(s, sid);
        }
        st.phase = Phase::Connecting;
        self.emit_open(s, sid, out::OPEN_ADDRS, &list, port);
    }

    /// Open the proxy connection; its handshake follows in target_opened.
    fn connect_upstream(&mut self, s: &mut Shared, sid: u32) {
        let Some(up) = self.cfg.upstream.as_ref() else { return };
        let (host, port) = (up.host.clone(), up.port);
        let Some(st) = self.streams.get_mut(&sid) else { return };
        st.phase = Phase::Connecting;
        let flags = out::OPEN_UPSTREAM | if dns::literal(&host).is_some() { out::OPEN_ADDRS } else { out::OPEN_NAME };
        self.emit_open(s, sid, flags, &host, port);
    }

    /// The target (or the proxy) connected, at `remote`. 0 = pump both ways,
    /// 1 = refused (closed already), 2 = the proxy's handshake comes first.
    pub fn target_opened(&mut self, s: &mut Shared, sid: u32, remote: &str) -> u32 {
        let cfg = self.cfg.clone();
        let Some(st) = self.streams.get_mut(&sid) else { return 1 };
        st.remote = Some(remote.to_string());
        if let Some(up) = cfg.upstream.as_ref().filter(|_| st.phase == Phase::Connecting) {
            let target = match st.addrs.get(st.next_addr) {
                Some(ip) if !up.remote_dns => upstream::addr_target(*ip, st.port),
                _ => Target::Name(st.host.clone(), st.port),
            };
            let (hs, first) = Handshake::start(up, target);
            st.hs = Some(hs);
            st.phase = Phase::Handshake;
            s.out.push(out::HANDSHAKE, self.id, st.handle, &[&first]);
            return 2;
        }
        if st.by_name {
            let refusal = match remote.parse::<IpAddr>() {
                Ok(ip) => cfg.filter.refusal(ip.to_canonical()),
                Err(_) => Some("filter"),
            };
            if let Some(rule) = refusal {
                s.m.refuse_policy += 1;
                self.drop_stream(s, sid, Some(CLOSE_BLOCKED), Some(1), rule);
                return 1;
            }
        }
        self.opened_now(s, sid);
        0
    }

    fn opened_now(&mut self, s: &mut Shared, sid: u32) {
        let Some(st) = self.streams.get_mut(&sid) else { return };
        if self.cfg.dest_failfast {
            s.failfast.opened(&st.dest);
        }
        s.m.opened += 1;
        st.phase = Phase::Open;
    }

    /// The proxy's handshake bytes. 0 = more to come, 1 = the tunnel is open, 2 = failed.
    pub fn target_input(&mut self, s: &mut Shared, sid: u32, data: &[u8]) -> u32 {
        let cfg = self.cfg.clone();
        let Some(up) = cfg.upstream.as_ref() else { return 2 };
        let Some(st) = self.streams.get_mut(&sid) else { return 2 };
        let Some(hs) = st.hs.as_mut() else { return 2 };
        let mut writes = Vec::new();
        let r = hs.input(up, data, &mut writes);
        let handle = st.handle;
        for w in writes {
            s.out.push(out::HANDSHAKE, self.id, handle, &[&w]);
        }
        match r {
            Hs::More => 0,
            Hs::Done(extra) => {
                st.hs = None;
                self.opened_now(s, sid);
                if !extra.is_empty() {
                    self.send_down(s, sid, &extra);
                }
                1
            }
            Hs::Fail(reason) => {
                s.m.upstream_fail += 1;
                // the next resolved address through the proxy, as the native engine tries them in turn
                if !up.remote_dns && st.next_addr + 1 < st.addrs.len() {
                    st.next_addr += 1;
                    st.hs = None;
                    // 2: the client bytes the target holds go to the next OPEN
                    s.out.push(out::CLOSE_TARGET, self.id, handle, &[&[2]]);
                    self.connect_upstream(s, sid);
                    return 0;
                }
                self.drop_stream(s, sid, Some(reason), Some(1), "upstream");
                2
            }
        }
    }

    /// Bytes for the client the engine holds (a proxy's tunnel bytes).
    fn send_down(&mut self, s: &mut Shared, sid: u32, data: &[u8]) {
        let r = self.target_down(s, sid, data.len());
        let head = s.head;
        s.out.push(out::SEND, self.id, r >> 8 & 1, &[&head[..(r & 0xff) as usize], data]);
    }

    /// `n` bytes read from the target: count them. The frame headers land in
    /// `Shared::head`; returns their length, and 1 << 8 for the bulk lane.
    /// 0x10000 = no such stream: drop the bytes.
    pub fn target_down(&mut self, s: &mut Shared, sid: u32, n: usize) -> u32 {
        let prio = self.cfg.prio;
        let Some(st) = self.streams.get_mut(&sid) else { return 0x10000 };
        let h = &mut s.head;
        let hl = match (self.kind, st.raw) {
            (Kind::Port, true) => 0,
            (Kind::Port, false) => {
                h[0] = DATA;
                h[1..5].copy_from_slice(&sid.to_le_bytes());
                5
            }
            (_, true) => ws::write_header(h, ws::OP_BIN, n),
            (_, false) => {
                let hl = ws::write_header(h, ws::OP_BIN, 5 + n);
                h[hl] = DATA;
                h[hl + 1..hl + 5].copy_from_slice(&sid.to_le_bytes());
                hl + 5
            }
        };
        s.m.bytes_down += n as u64;
        self.down += n as u64;
        st.down += n as u64;
        if prio && st.down > BULK_AFTER {
            st.bulk = true;
        }
        let bulk = prio && st.bulk;
        s.delay = self.pace_down.as_mut().map_or(0.0, |p| p.take(n, s.now));
        hl as u32 | (bulk as u32) << 8
    }

    /// Bytes written to the target: count them and maybe grant more.
    pub fn target_written(&mut self, s: &mut Shared, sid: u32, packets: u32, bytes: u64) {
        let Some(st) = self.streams.get_mut(&sid) else { return };
        st.pending = st.pending.saturating_sub(packets);
        st.pending_bytes = st.pending_bytes.saturating_sub(bytes);
        s.m.buffered -= bytes as i64;
        s.m.bytes_up += bytes;
        if !st.raw && packets > 0 {
            self.grant(s, sid);
        }
    }

    /// Wisp credit: a new CONTINUE once the client may have used half of what
    /// it was granted, for the room the queue has now. The estimate of what
    /// the client still holds (`granted - since`) never exceeds what it really
    /// holds, so a client that waits for credit always gets it.
    fn grant(&mut self, s: &mut Shared, sid: u32) {
        let (buffer, pace) = (self.cfg.buffer, self.cfg.credit_pace);
        let Some(st) = self.streams.get_mut(&sid) else { return };
        if st.raw || st.udp || (pace && st.down_waiting) {
            return; // echo-like traffic: no more upload while the client does not read its download
        }
        let held = st.granted.saturating_sub(st.since);
        if held > buffer / 2 {
            return;
        }
        let room = buffer.saturating_sub(st.pending);
        if room <= held {
            return;
        }
        st.since = 0;
        st.granted = room;
        self.credit(s, sid, room);
    }

    /// The stream's download waits for the client (credit pacing), or goes on.
    pub fn target_waiting(&mut self, s: &mut Shared, sid: u32, waiting: bool) {
        let Some(st) = self.streams.get_mut(&sid) else { return };
        st.down_waiting = waiting;
        if !waiting && self.cfg.credit_pace {
            self.grant(s, sid); // a CONTINUE held back while the download waited
        }
    }

    /// Milliseconds to wait before writing `n` more bytes to the target
    /// (upload_rate_per_stream, upload_rate).
    pub fn target_pace(&mut self, s: &mut Shared, sid: u32, n: usize) -> f64 {
        let Some(st) = self.streams.get_mut(&sid) else { return 0.0 };
        let a = st.pace.as_mut().map_or(0.0, |p| p.take(n, s.now));
        let b = self.pace_up.as_mut().map_or(0.0, |p| p.take(n, s.now));
        a.max(b)
    }

    /// The connect failed (`timed_out`: within connect_timeout).
    pub fn target_failed(&mut self, s: &mut Shared, sid: u32, reason: u8, timed_out: bool) {
        let cfg = self.cfg.clone();
        let Some(st) = self.streams.get(&sid) else { return };
        if cfg.upstream.is_some() {
            s.m.upstream_fail += 1;
        }
        let public = st.by_name || st.addrs.first().is_some_and(|ip| is_public(*ip));
        if timed_out && cfg.dest_failfast && public && !st.dest.is_empty() {
            let dest = st.dest.clone();
            s.failfast.timed_out(&dest, s.now);
        }
        self.drop_stream(s, sid, Some(reason), None, if cfg.upstream.is_some() { "upstream" } else { "connect" });
    }

    /// The target closed (0x02) or failed (0x03, 0x47).
    pub fn target_closed(&mut self, s: &mut Shared, sid: u32, reason: u8) {
        if self.streams.contains_key(&sid) {
            self.drop_stream(s, sid, Some(reason), None, if reason == packet::CLOSE_VOLUNTARY { "target_closed" } else { "read" });
        }
    }

    /// Forget a stream. `close`: the CLOSE reason the client gets (a wsproxy
    /// client gets its connection closed); `target`: what to do with the
    /// target, if the host still holds it (0 = after its queued bytes, 1 = now).
    fn drop_stream(&mut self, s: &mut Shared, sid: u32, close: Option<u8>, target: Option<u8>, why: &str) {
        let Some(st) = self.streams.remove(&sid) else { return };
        s.handles.remove(&st.handle);
        s.m.streams -= 1;
        s.m.buffered -= st.pending_bytes as i64;
        if let Some(how) = target {
            s.out.push(out::CLOSE_TARGET, self.id, st.handle, &[&[how]]);
        }
        if let Some(reason) = close {
            s.m.close[reason as usize] += 1;
            if !st.raw {
                // on the stream's own lane, so it never overtakes the stream's data
                self.packet_on(s, st.bulk as u32, packet::CLOSE, sid, &[reason]);
            }
        }
        if self.cfg.log_streams {
            let cfg = self.cfg.clone();
            let line = format!(
                "stream ip={} dest={}:{} addr={} {} up={} down={} dur={:.3}s close={} why={}",
                show(self.peer),
                st.host,
                st.port,
                st.remote.as_deref().unwrap_or("-"),
                if st.udp { "udp" } else { "tcp" },
                st.up_total,
                st.down,
                (s.now - st.started) / 1000.0,
                close.map_or_else(|| "client".into(), |r| format!("0x{r:02x}")),
                why
            );
            s.log(&cfg, INFO, &line);
        }
        if st.raw {
            self.end(s, 1000);
        } else if s.stop > 0 && self.streams.is_empty() {
            self.end(s, 1001);
        }
    }

    /// The client is gone: every target closes, the slot is given back.
    pub fn closed(&mut self, s: &mut Shared) {
        let sids: Vec<u32> = self.streams.keys().copied().collect();
        for sid in sids {
            if let Some(st) = self.streams.remove(&sid) {
                s.handles.remove(&st.handle);
                s.m.streams -= 1;
                s.m.buffered -= st.pending_bytes as i64;
                s.out.push(out::CLOSE_TARGET, self.id, st.handle, &[&[1]]);
            }
        }
        if let Some(key) = self.slot.take() {
            s.table.release(key);
        }
        if self.accepted {
            self.accepted = false;
            s.m.connections -= 1;
            if self.cfg.log_conns {
                let cfg = self.cfg.clone();
                let line = format!(
                    "conn ip={} dur={:.3}s up={} down={} streams={} refused={}",
                    show(self.peer),
                    (s.now - self.started) / 1000.0,
                    self.up,
                    self.down,
                    self.opened,
                    self.refused
                );
                s.log(&cfg, INFO, &line);
            }
        }
        self.state = State::Ended;
    }

    /// Timers: the handshake deadline, and the drain.
    pub fn tick(&mut self, s: &mut Shared) {
        match self.state {
            State::Head if s.now > self.deadline => self.end(s, 1000),
            State::WaitInfo if s.now > self.deadline => self.fail(s, 1002),
            State::Ended => {}
            _ if s.stop >= 2 || (s.stop == 1 && self.streams.is_empty()) => self.end(s, 1001),
            _ => {}
        }
    }

    pub fn resolving(&self, sid: u32) -> bool {
        self.streams.get(&sid).is_some_and(|st| st.phase == Phase::Resolving)
    }
}

#[cfg(test)]
mod tests;
