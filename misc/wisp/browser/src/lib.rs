#![deny(clippy::all)]
//! The Wisp engine for the browser: the native engine's Wisp server
//! (../../native, after finalwisp) as a WebAssembly module without I/O of its
//! own. Wisp v1 and v2 with UDP, password and key authentication and MOTD,
//! the destination policy, limits, upstream proxy, resolver, logs and
//! metrics. The host (../engine.ts) owns the sockets, over Direct Sockets in
//! an Isolated Web App, and the timers: it feeds in what clients and targets
//! send, and carries out the commands each call leaves in the outbox
//! (out.rs). Payload bytes stay in the host wherever they can: a port
//! client's uploads and every download only have their headers made here.
//!
//! The policy, the extensions, the packet and WebSocket framing and the rate
//! parsing are the native engine's own files, compiled here as they are.

#[path = "../../native/src/ext.rs"]
mod ext;
// the splice headers have no use here
#[allow(dead_code)]
#[path = "../../native/src/packet.rs"]
mod packet;
// loopback_like serves the native engine's config.rs only
#[allow(dead_code)]
#[path = "../../native/src/policy.rs"]
mod policy;
#[path = "../../native/src/rates.rs"]
mod rates;
#[path = "../../native/src/ws.rs"]
mod ws;

mod config;
mod conn;
mod crypto;
mod dns;
mod host;
mod limits;
mod metrics;
mod out;
mod upstream;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use conn::{Conn, Kind, Meta, Shared};
use dns::Answer;

struct Engine {
    conns: HashMap<u32, Conn>,
    next: u32,
    s: Shared,
    /// what the host passes in (`wisp_buf`): kept at its largest size, so it
    /// is zeroed only when it grows
    input: Vec<u8>,
}

impl Engine {
    fn new() -> Engine {
        let cfg = Rc::new(config::build("").expect("the default options are valid"));
        Engine { conns: HashMap::new(), next: 1, s: Shared::new(cfg), input: Vec::new() }
    }
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new());
}

/// The engine, as it is: for the accessors the host reads after a call.
fn raw<T>(f: impl FnOnce(&mut Engine) -> T) -> T {
    ENGINE.with(|e| f(&mut e.borrow_mut()))
}

/// A call: a fresh outbox, no delay, the time now.
fn call<T>(f: impl FnOnce(&mut Engine) -> T) -> T {
    raw(|e| {
        e.s.out.0.clear();
        e.s.delay = 0.0;
        e.s.now = host::now_ms();
        f(e)
    })
}

fn on_target<T>(handle: u32, gone: T, len: usize, f: impl FnOnce(&mut Conn, &mut Shared, u32, &[u8]) -> T) -> T {
    call(|e| {
        let Engine { conns, s, input, .. } = e;
        let Some(&(conn, sid)) = s.handles.get(&handle) else { return gone };
        let Some(c) = conns.get_mut(&conn) else { return gone };
        f(c, s, sid, &input[..len.min(input.len())])
    })
}

/// Answers for streams that waited on a lookup.
fn deliver(conns: &mut HashMap<u32, Conn>, s: &mut Shared, done: Vec<(u32, Answer)>) {
    for (handle, answer) in done {
        let Some(&(conn, sid)) = s.handles.get(&handle) else { continue };
        if let Some(c) = conns.get_mut(&conn).filter(|c| c.resolving(sid)) {
            c.addresses(s, sid, answer);
        }
    }
}

/// Room for `len` bytes of input; the host writes them there before its next call.
#[no_mangle]
pub extern "C" fn wisp_buf(len: usize) -> *mut u8 {
    raw(|e| {
        if e.input.len() < len {
            e.input.resize(len.next_power_of_two(), 0);
        }
        e.input.as_mut_ptr()
    })
}

/// The outbox of the last call.
#[no_mangle]
pub extern "C" fn wisp_out() -> *const u8 {
    raw(|e| e.s.out.0.as_ptr())
}

#[no_mangle]
pub extern "C" fn wisp_out_len() -> usize {
    raw(|e| e.s.out.0.len())
}

/// The frame headers `wisp_target_down` made.
#[no_mangle]
pub extern "C" fn wisp_head() -> *const u8 {
    raw(|e| e.s.head.as_ptr())
}

/// Milliseconds the host should wait, from the last call that paces.
#[no_mangle]
pub extern "C" fn wisp_delay() -> f64 {
    raw(|e| e.s.delay)
}

/// Options as JSON (config.rs), in the input. 0 = applied, and the outbox's
/// TEXT is what the host needs (Config::host_json); 1 = refused, the TEXT
/// says why, and nothing changed. Open connections keep the options they started with.
#[no_mangle]
pub extern "C" fn wisp_configure(len: usize) -> u32 {
    call(|e| {
        let text = String::from_utf8_lossy(&e.input[..len.min(e.input.len())]).into_owned();
        let cfg = match config::build(&text) {
            Ok(c) => c,
            Err(msg) => {
                e.s.out.push(out::TEXT, 0, 0, &[msg.as_bytes()]);
                return 1;
            }
        };
        if cfg.dns_servers != e.s.cfg.dns_servers || cfg.no_ipv6 != e.s.cfg.no_ipv6 {
            let old = std::mem::replace(&mut e.s.dns, dns::Dns::new(cfg.dns_servers.clone(), cfg.no_ipv6));
            let stuck = old.waiters().into_iter().map(|h| (h, Answer::Fail)).collect();
            let Engine { conns, s, .. } = e;
            deliver(conns, s, stuck);
        }
        if cfg.skipped_hosts > 0 {
            e.s.log(&cfg, config::INFO, &format!("block_host: skipped {} entries that are not host names", cfg.skipped_hosts));
        }
        if let Some(u) = &cfg.upstream {
            e.s.log(&cfg, config::INFO, &format!("every TCP stream goes through {}", u.shown));
        }
        let info = cfg.host_json();
        e.s.cfg = Rc::new(cfg);
        e.s.out.push(out::TEXT, 0, 0, &[info.as_bytes()]);
        0
    })
}

/// A new client connection; its id. `kind` 0 = a port (input: its Meta as
/// JSON, conn.rs), 1 = a socket, 2 = a metrics socket (input: the peer address).
#[no_mangle]
pub extern "C" fn wisp_conn_open(kind: u32, len: usize) -> u32 {
    call(|e| {
        while e.next == 0 || e.conns.contains_key(&e.next) {
            e.next = e.next.wrapping_add(1);
        }
        let id = e.next;
        e.next = e.next.wrapping_add(1);
        let Engine { conns, s, input, .. } = e;
        let text = std::str::from_utf8(&input[..len.min(input.len())]).unwrap_or("");
        let c = match kind {
            0 => {
                let mut c = Conn::new(id, Kind::Port, s, None);
                c.serve(s, serde_json::from_str::<Meta>(text).unwrap_or_default());
                c
            }
            1 => Conn::new(id, Kind::Socket, s, Some(text)),
            _ => Conn::new(id, Kind::Metrics, s, Some(text)),
        };
        conns.insert(id, c);
        id
    })
}

/// Bytes from a client: one message (port), or a chunk (socket).
#[no_mangle]
pub extern "C" fn wisp_conn_input(conn: u32, len: usize) {
    call(|e| {
        let Engine { conns, s, input, .. } = e;
        if let Some(c) = conns.get_mut(&conn) {
            c.input(s, &input[..len.min(input.len())]);
        }
    })
}

/// A port's DATA packet of `n` payload bytes for stream `sid` (or any
/// wsproxy message, sid 0), kept by the host. 0 = drop, 1 = pass the whole
/// packet to wisp_conn_input, otherwise the target handle to queue it for.
#[no_mangle]
pub extern "C" fn wisp_conn_data(conn: u32, sid: u32, n: usize) -> u32 {
    call(|e| {
        let Engine { conns, s, .. } = e;
        conns.get_mut(&conn).map_or(0, |c| c.data(s, sid, n))
    })
}

/// The client is gone, or closed after CLOSE_CONN: free it, close its targets.
#[no_mangle]
pub extern "C" fn wisp_conn_closed(conn: u32) {
    call(|e| {
        if let Some(mut c) = e.conns.remove(&conn) {
            c.closed(&mut e.s);
        }
    })
}

/// A target connected; the input holds the address it connected to.
/// 0 = pump both ways, 1 = refused (close it), 2 = proxy handshake first.
#[no_mangle]
pub extern "C" fn wisp_target_opened(handle: u32, len: usize) -> u32 {
    on_target(handle, 1, len, |c, s, sid, input| c.target_opened(s, sid, std::str::from_utf8(input).unwrap_or("")))
}

/// Proxy handshake bytes from a target. 0 = more, 1 = open, 2 = failed.
#[no_mangle]
pub extern "C" fn wisp_target_input(handle: u32, len: usize) -> u32 {
    on_target(handle, 2, len, |c, s, sid, input| c.target_input(s, sid, input))
}

/// `n` bytes read from a target: their frame headers in wisp_head. Returns
/// the headers' length, | 1 << 8 for the bulk lane; 0x10000 = drop them.
#[no_mangle]
pub extern "C" fn wisp_target_down(handle: u32, n: usize) -> u32 {
    on_target(handle, 0x10000, 0, |c, s, sid, _| c.target_down(s, sid, n))
}

#[no_mangle]
pub extern "C" fn wisp_target_written(handle: u32, packets: u32, bytes: f64) {
    on_target(handle, (), 0, |c, s, sid, _| c.target_written(s, sid, packets, bytes as u64))
}

#[no_mangle]
pub extern "C" fn wisp_target_waiting(handle: u32, waiting: u32) {
    on_target(handle, (), 0, |c, s, sid, _| c.target_waiting(s, sid, waiting != 0))
}

/// Milliseconds to wait before writing `n` more bytes to the target.
#[no_mangle]
pub extern "C" fn wisp_target_pace(handle: u32, n: usize) -> f64 {
    on_target(handle, 0.0, 0, |c, s, sid, _| c.target_pace(s, sid, n))
}

#[no_mangle]
pub extern "C" fn wisp_target_failed(handle: u32, reason: u32, timed_out: u32) {
    on_target(handle, (), 0, |c, s, sid, _| c.target_failed(s, sid, reason as u8, timed_out != 0))
}

#[no_mangle]
pub extern "C" fn wisp_target_closed(handle: u32, reason: u32) {
    on_target(handle, (), 0, |c, s, sid, _| c.target_closed(s, sid, reason as u8))
}

/// A datagram from a `dns_server`.
#[no_mangle]
pub extern "C" fn wisp_dns_answer(len: usize) {
    call(|e| {
        let Engine { conns, s, input, .. } = e;
        let done = s.dns.answer(&input[..len.min(input.len())], s.now, &mut s.m);
        deliver(conns, s, done);
    })
}

/// Timers, about every half second while anything is open: handshake
/// deadlines, DNS retries, the drain. How many connections and lookups remain.
#[no_mangle]
pub extern "C" fn wisp_tick() -> u32 {
    call(|e| {
        let Engine { conns, s, .. } = e;
        let done = s.dns.tick(s.now, &mut s.out, &mut s.m);
        deliver(conns, s, done);
        for c in conns.values_mut() {
            c.tick(s);
        }
        (conns.len() + s.dns.pending() as usize) as u32
    })
}

/// 0 run, 1 drain (idle connections close, no new ones), 2 close everything.
#[no_mangle]
pub extern "C" fn wisp_stop(level: u32) {
    call(|e| {
        e.s.stop = level.min(2) as u8;
        let Engine { conns, s, .. } = e;
        for c in conns.values_mut() {
            c.tick(s);
        }
    })
}

/// The counters as TEXT: 0 = Prometheus text, 1 = one log line.
#[no_mangle]
pub extern "C" fn wisp_metrics(kind: u32) {
    call(|e| {
        let t = if kind == 0 { e.s.m.prometheus() } else { e.s.m.line() };
        e.s.out.push(out::TEXT, 0, 0, &[t.as_bytes()]);
    })
}
