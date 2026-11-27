//! The front door: the engine listens on the public port itself, so a Wisp
//! client's bytes never pass through JavaScript, whatever the runtime (Node,
//! Bun, Deno) or the OS.
//!
//! - Relay mode (`forward`: the host's own HTTP server, on a loopback port):
//!   each connection goes to the host as it is, so the host keeps every
//!   route, session check and ban. When the host sees a Wisp upgrade it
//!   calls `takeover(port)` with the port the connection came from; the
//!   engine stops relaying, lets the host's last bytes out, and serves the
//!   client socket itself. `peer(port)` tells the host who the client is.
//! - Direct mode (no `forward`): the engine answers every WebSocket upgrade
//!   as Wisp (wsproxy for a `/host:port` path) and nothing else, a server on
//!   its own like finalwisp.
use std::collections::HashMap;
use std::future::{poll_fn, Future};
use std::io::{self, ErrorKind};
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::LazyLock;
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::{Buf, Bytes, BytesMut};
use parking_lot::Mutex;
use serde::Deserialize;
use tokio::net::TcpStream;
use tokio::sync::oneshot;

use crate::conn::{self, read_buf, write_all, Meta, Sock};
use crate::log::warning;

const RELAY_BUF: usize = 64 << 10;
/// Direct mode: the most an HTTP request head may take, in bytes and time.
const HEAD_MAX: usize = 16 << 10;
const HEAD_WAIT: Duration = Duration::from_secs(10);
/// After a takeover, how long the host's last bytes may take to arrive.
const HANDOVER_WAIT: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
#[serde(untagged)]
enum Forward {
    Port(u16),
    Addr { host: String, port: u16 },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Options {
    port: u16,
    /// default: every address, IPv6 and IPv4
    host: Option<String>,
    forward: Option<Forward>,
}

pub struct Handover {
    head: Bytes,
    meta: Meta,
}

struct Relay {
    id: u64,
    peer: SocketAddr,
    handover: Option<oneshot::Sender<Handover>>,
}

/// Relayed connections, by the port they come to the host from.
static RELAYS: LazyLock<Mutex<HashMap<u16, Relay>>> = LazyLock::new(Default::default);
static NEXT_ID: AtomicU64 = AtomicU64::new(0);

/// A relay's entry. It must go before the relay's socket to the host closes:
/// a later relay may get the freed port, and its entry must stay.
struct Entry {
    port: u16,
    id: u64,
}

impl Entry {
    fn new(port: u16, r: Relay) -> Entry {
        let id = r.id;
        RELAYS.lock().insert(port, r);
        Entry { port, id }
    }
}

impl Drop for Entry {
    fn drop(&mut self) {
        let mut m = RELAYS.lock();
        if m.get(&self.port).is_some_and(|r| r.id == self.id) {
            m.remove(&self.port);
        }
    }
}

/// Who a relayed connection's client is.
pub fn peer(port: u16) -> Option<IpAddr> {
    RELAYS.lock().get(&port).map(|r| r.peer.ip().to_canonical())
}

/// Serve the relayed connection from `port` as Wisp from now on. false = no
/// such connection (it did not come through the front door, or is gone).
pub fn takeover(port: u16, head: Bytes, meta: Meta) -> bool {
    let tx = RELAYS.lock().get_mut(&port).and_then(|r| r.handover.take());
    tx.is_some_and(|tx| tx.send(Handover { head, meta }).is_ok())
}

fn bind(host: Option<&str>, port: u16) -> io::Result<std::net::TcpListener> {
    let addrs: Vec<SocketAddr> = match host {
        Some(h) => match h.parse::<IpAddr>() {
            Ok(ip) => vec![SocketAddr::new(ip, port)],
            Err(_) => std::net::ToSocketAddrs::to_socket_addrs(&(h, port))?.collect(),
        },
        None => vec![SocketAddr::new(Ipv6Addr::UNSPECIFIED.into(), port), SocketAddr::from(([0, 0, 0, 0], port))],
    };
    let mut last = io::Error::new(ErrorKind::AddrNotAvailable, "no address to listen on");
    for a in addrs {
        let s = socket2::Socket::new(socket2::Domain::for_address(a), socket2::Type::STREAM, Some(socket2::Protocol::TCP))?;
        if a.is_ipv6() && host.is_none() {
            let _ = s.set_only_v6(false); // one socket for IPv6 and IPv4, as Node's default listen
        }
        // not on Windows, where SO_REUSEADDR lets another socket take the port
        #[cfg(unix)]
        s.set_reuse_address(true)?;
        match s.bind(&a.into()).and_then(|_| s.listen(4096)) {
            Ok(()) => {
                s.set_nonblocking(true)?;
                return Ok(s.into());
            }
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// Start listening (in the engine runtime's context); the port it took.
pub fn listen(options_json: &str) -> Result<u16, String> {
    let o: Options = serde_json::from_str(options_json).map_err(|e| format!("listen: {e}"))?;
    let to = match o.forward {
        None => None,
        Some(Forward::Port(p)) => Some(SocketAddr::from(([127, 0, 0, 1], p))),
        Some(Forward::Addr { host, port }) => Some(
            std::net::ToSocketAddrs::to_socket_addrs(&(host.as_str(), port))
                .map_err(|e| format!("listen: forward: {e}"))?
                .next()
                .ok_or("listen: forward: no address")?,
        ),
    };
    let l = bind(o.host.as_deref(), o.port).map_err(|e| format!("listen on port {}: {e}", o.port))?;
    let port = l.local_addr().map_err(|e| e.to_string())?.port();
    let l = tokio::net::TcpListener::from_std(l).map_err(|e| e.to_string())?;
    tokio::spawn(accept(l, to));
    Ok(port)
}

async fn accept(l: tokio::net::TcpListener, to: Option<SocketAddr>) {
    let mut stop = crate::engine().stop.subscribe();
    loop {
        tokio::select! {
            r = l.accept() => match r {
                Ok((s, peer)) => {
                    let Ok(s) = s.into_std() else { continue };
                    crate::rt::spawn(move || async move {
                        let Ok(s) = TcpStream::from_std(s) else { return };
                        conn::tune(socket2::SockRef::from(&s), &crate::config::current());
                        match to {
                            Some(to) => relay(s, peer, to).await,
                            None => direct(s, peer).await,
                        }
                    });
                }
                Err(e) => {
                    // out of file descriptors, most likely: back off a moment
                    warning!("accept: {e}");
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            },
            r = stop.changed() => if r.is_err() || *stop.borrow() >= 1 {
                break;
            },
        }
    }
}

#[derive(Default)]
struct Pipe {
    buf: BytesMut,
    eof: bool,
}

impl Pipe {
    fn done(&self) -> bool {
        self.eof && self.buf.is_empty()
    }
}

/// Move bytes `from` -> `to` without waiting. Ok(true) = something moved
/// (try again), Ok(false) = everything waits for readiness. `shut`: pass an
/// end of stream on as a FIN.
fn step(from: &TcpStream, to: &TcpStream, p: &mut Pipe, shut: bool, cx: &mut Context<'_>) -> io::Result<bool> {
    let mut moved = false;
    if p.buf.is_empty() && !p.eof {
        if let Poll::Ready(r) = from.poll_read_ready(cx) {
            r?;
            p.buf.clear();
            p.buf.reserve(RELAY_BUF);
            match from.try_read_buf(&mut p.buf) {
                Ok(0) => {
                    p.eof = true;
                    if shut {
                        to.shutdown_write();
                    }
                }
                Ok(_) => {}
                // nothing to relay now: an idle keep-alive connection holds no buffer
                Err(e) if e.kind() == ErrorKind::WouldBlock => p.buf = BytesMut::new(),
                Err(e) => return Err(e),
            }
            moved = true;
        }
    }
    if !p.buf.is_empty() {
        if let Poll::Ready(r) = to.poll_write_ready(cx) {
            r?;
            match to.try_write(&p.buf) {
                Ok(n) => p.buf.advance(n),
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(e) => return Err(e),
            }
            moved = true;
        }
    }
    Ok(moved)
}

/// Turns of `step` before a relay lets the worker's other tasks run.
const TURNS: usize = 16;

async fn relay(client: TcpStream, peer: SocketAddr, to: SocketAddr) {
    let host = match TcpStream::connect(to).await {
        Ok(s) => s,
        Err(e) => {
            warning!("front door: the host at {to} is not there: {e}");
            return;
        }
    };
    let _ = host.set_nodelay(true);
    let Ok(local) = host.local_addr() else { return };
    let (tx, mut rx) = oneshot::channel();
    let id = NEXT_ID.fetch_add(1, Relaxed);
    let entry = Entry::new(local.port(), Relay { id, peer, handover: Some(tx) });
    let (mut up, mut down) = (Pipe::default(), Pipe::default());
    let handover = poll_fn(|cx| {
        if let Poll::Ready(h) = Pin::new(&mut rx).poll(cx) {
            return Poll::Ready(h.ok());
        }
        for _ in 0..TURNS {
            let a = step(&client, &host, &mut up, true, cx);
            let b = step(&host, &client, &mut down, true, cx);
            match (a, b) {
                (Ok(a), Ok(b)) => {
                    if up.done() && down.done() {
                        return Poll::Ready(None);
                    }
                    if !a && !b {
                        return Poll::Pending;
                    }
                }
                _ => return Poll::Ready(None),
            }
        }
        cx.waker().wake_by_ref();
        Poll::Pending
    })
    .await;
    let Some(h) = handover else { return };
    // The host answered its last request before this upgrade and sends
    // nothing more: let what it sent out, until it closes its side.
    let drained = tokio::time::timeout(
        HANDOVER_WAIT,
        poll_fn(|cx| loop {
            match step(&host, &client, &mut down, false, cx) {
                Ok(true) if down.done() => return Poll::Ready(true),
                Ok(true) => continue,
                Ok(false) => return Poll::Pending,
                Err(_) => return Poll::Ready(down.buf.is_empty()),
            }
        }),
    )
    .await
    .unwrap_or(false);
    drop(entry);
    drop(host);
    if !drained {
        return;
    }
    // bytes read from the client that the host never got come after its head
    let head = if up.buf.is_empty() {
        h.head
    } else {
        let mut b = BytesMut::from(&h.head[..]);
        b.extend_from_slice(&up.buf);
        b.freeze()
    };
    conn::serve(client, head, h.meta).await;
}

struct Request<'a> {
    method: &'a str,
    path: &'a str,
    upgrade: bool,
    key: Option<&'a str>,
    protocol: Option<&'a str>,
}

/// A request head (through the blank line): the parts direct mode needs.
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

async fn answer(s: &TcpStream, status: &str, body: &str) {
    let r = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = tokio::time::timeout(Duration::from_secs(5), write_all(s, r.as_bytes())).await;
    s.shutdown_write();
}

async fn direct(s: TcpStream, peer: SocketAddr) {
    let mut buf = BytesMut::with_capacity(4096);
    let end = tokio::time::timeout(HEAD_WAIT, async {
        loop {
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                return Some(i + 4);
            }
            if buf.len() >= HEAD_MAX {
                return None;
            }
            match read_buf(&s, &mut buf).await {
                Ok(0) | Err(_) => return None,
                Ok(_) => {}
            }
        }
    })
    .await;
    let Ok(Some(end)) = end else { return };
    let meta = match parse_request(&buf[..end]) {
        Some(r) if r.upgrade => Meta {
            ip: Some(peer.ip().to_canonical().to_string()),
            key: r.key.unwrap_or_default().to_string(),
            protocol: r.protocol.map(str::to_string),
            path: r.path.to_string(),
        },
        Some(r) if r.method == "GET" || r.method == "HEAD" => return answer(&s, "200 OK", "Wisp server\n").await,
        _ => return answer(&s, "400 Bad Request", "bad request\n").await,
    };
    let head = buf.split_off(end).freeze();
    conn::serve(s, head, meta).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const UPGRADE: &[u8] = b"GET /wisp/ HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";

    async fn head_of(s: &mut tokio::net::TcpStream) -> Vec<u8> {
        let mut got = Vec::new();
        let mut b = [0u8; 1];
        while !got.ends_with(b"\r\n\r\n") {
            assert_eq!(s.read(&mut b).await.unwrap(), 1, "closed after {:?}", String::from_utf8_lossy(&got));
            got.push(b[0]);
        }
        got
    }

    /// A host that answers `GET /x` and hands any upgrade to the engine.
    async fn host(l: tokio::net::TcpListener, peers: tokio::sync::mpsc::UnboundedSender<Option<IpAddr>>) {
        let (mut s, from) = l.accept().await.unwrap();
        loop {
            let req = head_of(&mut s).await;
            // the relay registers before it passes the first byte on
            peers.send(peer(from.port())).unwrap();
            if req.starts_with(b"GET /x ") {
                s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok").await.unwrap();
                continue;
            }
            let meta = Meta { ip: None, key: "dGhlIHNhbXBsZSBub25jZQ==".into(), protocol: None, path: "/wisp/".into() };
            assert!(takeover(from.port(), Bytes::new(), meta));
            assert!(!takeover(from.port(), Bytes::new(), Meta { ip: None, key: String::new(), protocol: None, path: "/".into() }));
            return; // dropping the socket closes the host's side
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_keep_alive_connection_is_taken_over_after_a_plain_request() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let fwd = l.local_addr().unwrap().port();
        let (tx, mut peers) = tokio::sync::mpsc::unbounded_channel();
        tokio::spawn(host(l, tx));
        let port = listen(&format!(r#"{{"port":0,"host":"127.0.0.1","forward":{fwd}}}"#)).unwrap();
        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        c.write_all(b"GET /x HTTP/1.1\r\nHost: x\r\n\r\n").await.unwrap();
        assert!(head_of(&mut c).await.starts_with(b"HTTP/1.1 200 OK"));
        let mut ok = [0u8; 2];
        c.read_exact(&mut ok).await.unwrap();
        assert_eq!(&ok, b"ok");
        assert_eq!(peers.recv().await.unwrap(), Some(IpAddr::from([127, 0, 0, 1])));
        c.write_all(UPGRADE).await.unwrap();
        let hs = head_of(&mut c).await;
        assert!(hs.starts_with(b"HTTP/1.1 101 Switching Protocols"), "{}", String::from_utf8_lossy(&hs));
        // Wisp v1: the engine's first CONTINUE (stream 0) follows the handshake
        let mut f = [0u8; 11];
        c.read_exact(&mut f).await.unwrap();
        assert_eq!((f[0], f[1], f[2]), (0x82, 9, 0x03));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn direct_mode_answers_upgrades_itself() {
        let port = listen(r#"{"port":0,"host":"127.0.0.1"}"#).unwrap();
        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        c.write_all(UPGRADE).await.unwrap();
        assert!(head_of(&mut c).await.starts_with(b"HTTP/1.1 101"));
        let mut plain = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        plain.write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").await.unwrap();
        assert!(head_of(&mut plain).await.starts_with(b"HTTP/1.1 200 OK"));
        assert!(listen(r#"{"port":0,"nope":1}"#).is_err());
    }

    #[test]
    fn parses_an_upgrade() {
        let h = b"GET /wisp/ HTTP/1.1\r\nHost: x\r\nUpgrade: WebSocket\r\nConnection: keep-alive, Upgrade\r\n\
Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: wisp-v2\r\n\r\n";
        let r = parse_request(h).unwrap();
        assert!(r.upgrade);
        assert_eq!(r.path, "/wisp/");
        assert_eq!(r.key, Some("dGhlIHNhbXBsZSBub25jZQ=="));
        assert_eq!(r.protocol, Some("wisp-v2"));
    }

    #[test]
    fn plain_and_bad_requests() {
        let r = parse_request(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        assert!(!r.upgrade);
        assert!(parse_request(b"GET / HTTP/1.1\r\nUpgrade: websocket\r\nConnection: upgrade\r\nSec-WebSocket-Key: k\r\n\r\n")
            .is_some_and(|r| !r.upgrade)); // no version 13
        assert!(parse_request(b"GET nopath HTTP/1.1\r\n\r\n").is_none());
        assert!(parse_request(b"GET / HTTP/1.1\r\nbroken\r\n\r\n").is_none());
        assert!(parse_request(b"GET / SPDY\r\n\r\n").is_none());
    }
}
