//! One stream, a task on its connection's worker: resolve, check every
//! address, connect (directly, Happy Eyeballs over the addresses, or through
//! the upstream proxy), then pump both ways. Downloads land in a pooled
//! buffer with room for the frame headers in front, so each read goes to the
//! client as one frame without a copy. Uploads mostly go straight from the
//! connection's reader to the target (conn.rs); this task writes only what
//! the target could not take at once.
use std::future::poll_fn;
use std::io::{self, ErrorKind};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::rc::Rc;
use std::task::{ready, Poll};
use std::time::{Duration, Instant};

use bytes::BytesMut;
use tokio::net::{TcpSocket, TcpStream, UdpSocket};
use tokio::task::JoinSet;

use crate::config::Config;
use crate::conn::{pool, show, Chunk, Conn, Sock, Stream};
use crate::dns::Answer;
use crate::limits::Pacer;
use crate::log::info;
use crate::metrics::M;
use crate::packet::{self, *};
use crate::policy::is_public;
use crate::upstream::Target;

/// Largest read from a target, so the largest download frame.
pub const CHUNK: usize = 64 << 10;
/// After a client CLOSE, how long writing its queued data may take.
const DRAIN: Duration = Duration::from_secs(10);
/// Happy Eyeballs: the next address starts after this, while the last one still tries.
const STAGGER: Duration = Duration::from_millis(250);
/// TCP keepalive: an idle dead peer is closed after about 3 to 4 minutes.
const KEEPALIVE_IDLE: Duration = Duration::from_secs(120);
const KEEPALIVE_INTERVAL: Duration = Duration::from_secs(20);
/// A stream's target socket gets keepalive once the stream is this old.
const KEEPALIVE_AFTER: Duration = Duration::from_secs(2);

/// How a stream ended: the CLOSE reason to send (None: the client closed it,
/// or is gone) and a word for the stream log.
struct Outcome {
    close: Option<u8>,
    why: &'static str,
    dest: Option<SocketAddr>,
}

impl Outcome {
    fn close(reason: u8, why: &'static str) -> Outcome {
        Outcome { close: Some(reason), why, dest: None }
    }
    fn client() -> Outcome {
        Outcome { close: None, why: "client", dest: None }
    }
}

pub fn connect_reason(e: &io::Error) -> u8 {
    match e.kind() {
        ErrorKind::ConnectionRefused => CLOSE_REFUSED,
        ErrorKind::TimedOut => CLOSE_TIMEOUT,
        ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable | ErrorKind::AddrNotAvailable => CLOSE_UNREACHABLE,
        _ => CLOSE_NETWORK,
    }
}

/// A read or write error on an open target: a TCP timeout (keepalive,
/// retransmission, an ICMP error meanwhile) is 0x47, anything else 0x03.
pub fn data_reason(kind: ErrorKind) -> u8 {
    match kind {
        ErrorKind::TimedOut | ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable | ErrorKind::ConnectionRefused => {
            CLOSE_DATA_TIMEOUT
        }
        _ => CLOSE_NETWORK,
    }
}

/// The stream is open until this drops, also when its task is aborted.
struct Live;

impl Drop for Live {
    fn drop(&mut self) {
        M.streams.add(-1);
    }
}

pub async fn run(conn: Rc<Conn>, s: Rc<Stream>, host: String, port: u16) {
    let _live = Live;
    let started = Instant::now();
    let o = if s.udp { udp(&conn, &s, &host, port).await } else { tcp(&conn, &s, &host, port).await };
    if let Some(reason) = o.close {
        if !s.client_closed.get() {
            M.close[reason as usize].bump();
            let frame = if s.raw { packet::ws_close(1000) } else { packet::close_frame(s.sid, reason) };
            conn.out.data(Chunk::Bytes(frame), s.bulk.get());
        }
    }
    conn.ended(s.sid, s.gen);
    if conn.cfg.log_streams {
        info!(
            "stream ip={} dest={}:{} addr={} {} up={} down={} dur={:.3}s close={} why={}",
            show(conn.peer),
            host,
            port,
            o.dest.map_or_else(|| "-".into(), |d| d.to_string()),
            if s.udp { "udp" } else { "tcp" },
            s.up_total.get(),
            s.down.get(),
            started.elapsed().as_secs_f64(),
            o.close.map_or_else(|| "client".into(), |r| format!("0x{r:02x}")),
            o.why
        );
    }
}

/// The addresses a stream may use: looked up, every address checked, then
/// the per-destination rate and `dest_failfast`.
async fn addresses(cfg: &Config, host: &str, port: u16) -> Result<Vec<IpAddr>, (u8, &'static str)> {
    let answer = tokio::time::timeout(cfg.connect_timeout, cfg.dns.resolve(host)).await.unwrap_or(Answer::Fail);
    let all = match answer {
        Answer::Addrs(v) => v,
        Answer::NoAddr => return Err((CLOSE_UNREACHABLE, "no_address")),
        Answer::Fail => return Err((CLOSE_UNREACHABLE, "dns")),
    };
    let mut v: Vec<IpAddr> = all.iter().copied().filter(|ip| cfg.filter.allowed(*ip)).collect();
    if v.is_empty() {
        M.refuse_policy.bump();
        return Err((CLOSE_BLOCKED, all.first().and_then(|ip| cfg.filter.refusal(*ip)).unwrap_or("filter")));
    }
    let eng = crate::engine();
    let first = SocketAddr::new(v[0], port);
    if let Some(r) = &cfg.stream_rate_per_dest {
        if !eng.dest_rate.try_take(first, r, 1.0) {
            M.refuse_limit.bump();
            return Err((CLOSE_THROTTLED, "stream_rate_per_dest"));
        }
    }
    if let Some(r) = &cfg.stream_rate_per_dest_minute {
        if !eng.dest_minute.try_take(first, r, 1.0) {
            M.refuse_limit.bump();
            return Err((CLOSE_THROTTLED, "stream_rate_per_dest_minute"));
        }
    }
    // a client alone on the server is never refused, and only public addresses count
    if cfg.dest_failfast && M.connections.get() > 1 {
        v.retain(|ip| !is_public(*ip) || eng.failfast.admit(SocketAddr::new(*ip, port)));
        if v.is_empty() {
            M.refuse_dest_dead.bump();
            return Err((CLOSE_TIMEOUT, "dest_dead"));
        }
    }
    Ok(v)
}

fn keepalive(cfg: &Config, s: &TcpStream) {
    let r = socket2::SockRef::from(s);
    if cfg.keepalive {
        let ka = socket2::TcpKeepalive::new().with_time(KEEPALIVE_IDLE).with_interval(KEEPALIVE_INTERVAL);
        #[cfg(any(target_os = "linux", target_os = "macos", target_os = "android"))]
        let ka = ka.with_retries(3);
        let _ = r.set_tcp_keepalive(&ka);
    }
}

async fn connect_one(a: SocketAddr) -> io::Result<TcpStream> {
    let s = if a.is_ipv4() { TcpSocket::new_v4()? } else { TcpSocket::new_v6()? };
    s.set_nodelay(true)?;
    s.connect(a).await
}

/// Connect to the first address that answers, starting the next one every
/// `STAGGER` while earlier ones still try, all within `connect_timeout`.
async fn connect_any(cfg: &Config, addrs: &[IpAddr], port: u16) -> Result<(TcpStream, SocketAddr), u8> {
    if let [ip] = addrs {
        // one address (an IP literal, a single record): no attempt set to run
        let a = SocketAddr::new(*ip, port);
        return match tokio::time::timeout(cfg.connect_timeout, connect_one(a)).await {
            Ok(Ok(s)) => {
                if cfg.dest_failfast {
                    crate::engine().failfast.opened(a);
                }
                Ok((s, a))
            }
            Ok(Err(e)) => Err(connect_reason(&e)),
            Err(_) => {
                if cfg.dest_failfast && is_public(a.ip()) {
                    crate::engine().failfast.timed_out(a);
                }
                Err(CLOSE_TIMEOUT)
            }
        };
    }
    let deadline = tokio::time::Instant::now() + cfg.connect_timeout;
    let mut set: JoinSet<(SocketAddr, io::Result<TcpStream>)> = JoinSet::new();
    let mut trying: Vec<SocketAddr> = Vec::new();
    let mut next = 0usize;
    let mut next_at = tokio::time::Instant::now();
    let mut last = CLOSE_UNREACHABLE;
    loop {
        if next < addrs.len() && (set.is_empty() || tokio::time::Instant::now() >= next_at) {
            let a = SocketAddr::new(addrs[next], port);
            next += 1;
            next_at = tokio::time::Instant::now() + STAGGER;
            trying.push(a);
            set.spawn_local(async move { (a, connect_one(a).await) });
        }
        tokio::select! {
            r = set.join_next() => match r {
                Some(Ok((a, Ok(s)))) => {
                    if cfg.dest_failfast {
                        crate::engine().failfast.opened(a);
                    }
                    return Ok((s, a));
                }
                Some(Ok((a, Err(e)))) => {
                    last = connect_reason(&e);
                    trying.retain(|t| *t != a);
                    if set.is_empty() && next >= addrs.len() {
                        return Err(last);
                    }
                }
                Some(Err(_)) => {}
                None => {
                    if next >= addrs.len() {
                        return Err(last);
                    }
                }
            },
            _ = tokio::time::sleep_until(next_at), if next < addrs.len() => {}
            _ = tokio::time::sleep_until(deadline) => {
                if cfg.dest_failfast {
                    for a in trying.iter().filter(|a| is_public(a.ip())) {
                        crate::engine().failfast.timed_out(*a);
                    }
                }
                return Err(CLOSE_TIMEOUT);
            }
        }
    }
}

/// Resolve and connect: the target socket, tunnel bytes an upstream proxy
/// sent along, and the address used.
async fn open(cfg: &Config, host: &str, port: u16) -> Result<(TcpStream, BytesMut, Option<SocketAddr>), (u8, &'static str)> {
    if let Some(up) = cfg.upstream.as_ref().filter(|u| u.remote_dns) {
        // socks5h with upstream_trust_dns: the proxy resolves, no local lookup and no address rules
        let r = tokio::time::timeout(cfg.connect_timeout, up.connect(Target::Name(host, port))).await;
        return match r {
            Ok(Ok((s, extra))) => Ok((s, extra, None)),
            Ok(Err(reason)) => {
                M.upstream_fail.bump();
                Err((reason, "upstream"))
            }
            Err(_) => Err((CLOSE_TIMEOUT, "upstream")),
        };
    }
    let addrs = addresses(cfg, host, port).await?;
    if let Some(up) = &cfg.upstream {
        let deadline = tokio::time::Instant::now() + cfg.connect_timeout;
        let mut last = CLOSE_UNREACHABLE;
        for ip in &addrs {
            let a = SocketAddr::new(*ip, port);
            match tokio::time::timeout_at(deadline, up.connect(Target::Addr(a))).await {
                Ok(Ok((s, extra))) => return Ok((s, extra, Some(a))),
                Ok(Err(r)) => last = r,
                Err(_) => {
                    M.upstream_fail.bump();
                    return Err((CLOSE_TIMEOUT, "upstream"));
                }
            }
        }
        M.upstream_fail.bump();
        return Err((last, "upstream"));
    }
    let (s, a) = connect_any(cfg, &addrs, port).await.map_err(|r| (r, "connect"))?;
    Ok((s, BytesMut::new(), Some(a)))
}

/// `payload` (after `HEAD` reserved bytes in `buf`) to the client, counted;
/// false = the client is gone.
fn send(conn: &Conn, s: &Stream, mut buf: Vec<u8>) -> bool {
    let n = buf.len() - HEAD;
    let start = if s.raw { packet::binary_head(&mut buf) } else { packet::data_head(&mut buf, s.sid) };
    M.bytes_down.add(n as u64);
    conn.down.set(conn.down.get() + n as u64);
    let bulk = s.sent(n, conn.cfg.prio);
    conn.out.data(Chunk::Frame(buf, start), bulk)
}

#[cfg(any(target_os = "linux", target_os = "android"))]
enum Spliced {
    Moved(usize),
    Eof,
    Failed(ErrorKind),
    /// the pipe was full and has room again: try again
    Again,
    /// no pipe to be had: read a copy
    Copy,
}

/// Least pipe room a download splices into, and the most one frame takes.
#[cfg(any(target_os = "linux", target_os = "android"))]
const SPLICE_MIN: usize = 16 << 10;
#[cfg(any(target_os = "linux", target_os = "android"))]
const SPLICE_MAX: usize = 64 << 10;

/// Move what the target sent into the connection's pipe (splice.rs). Piped
/// frames must share one lane, so with two lanes a stream splices once it
/// takes the bulk lane; its first bytes go as copies. A full pipe is waited
/// out, as finalwisp 1.6 does: copying instead cost half the gain.
#[cfg(any(target_os = "linux", target_os = "android"))]
async fn splice_in(conn: &Conn, s: &Stream, t: &TcpStream) -> Spliced {
    use std::os::fd::AsRawFd;
    const FULL: usize = usize::MAX;
    if conn.cfg.prio && !s.bulk.get() {
        return Spliced::Copy;
    }
    let Some((pipe, room)) = conn.out.pipe_room() else { return Spliced::Copy };
    if room < SPLICE_MIN {
        conn.out.drained().await;
        return Spliced::Again;
    }
    let len = room.min(SPLICE_MAX);
    let fd = t.as_raw_fd();
    let r = poll_fn(|cx| loop {
        ready!(t.poll_read_ready(cx))?;
        // EAGAIN means an empty socket, or a pipe out of slots (a slot per
        // page whatever its fill): the socket's queue tells which. Only the
        // first clears the readiness.
        let r = t.try_io(tokio::io::Interest::READABLE, || match crate::splice::splice(fd, pipe, len, false) {
            Err(e) if e.kind() == ErrorKind::WouldBlock && crate::splice::queued(fd) > 0 => Ok(FULL),
            r => r,
        });
        match r {
            Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
            r => return Poll::Ready(r),
        }
    })
    .await;
    match r {
        Ok(FULL) if conn.out.piped.get() > 0 => {
            conn.out.drained().await;
            Spliced::Again
        }
        Ok(FULL) => Spliced::Copy, // an empty pipe that takes nothing: copy
        Ok(0) => Spliced::Eof,
        Ok(n) => Spliced::Moved(n),
        Err(e) => Spliced::Failed(e.kind()),
    }
}

/// `n` bytes went into the pipe: their frame goes into the queue, counted.
/// It goes in even for a stream the client closed, so the pipe's bytes and
/// the queue's piped frames stay in step.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn send_piped(conn: &Conn, s: &Stream, n: usize) -> bool {
    conn.out.piped.set(conn.out.piped.get() + n);
    let (h, hl) = packet::headers(s.sid, n, s.raw);
    M.bytes_down.add(n as u64);
    conn.down.set(conn.down.get() + n as u64);
    let bulk = s.sent(n, conn.cfg.prio);
    conn.out.data(Chunk::Piped(h, hl, n as u32), bulk)
}

async fn download(conn: &Conn, s: &Stream, t: &TcpStream) -> Option<u8> {
    loop {
        if conn.out.full() {
            s.down_waiting.set(true);
            conn.out.room().await;
            s.down_waiting.set(false);
            if conn.out.gone() {
                return None;
            }
            if conn.cfg.credit_pace {
                s.grant(conn); // a CONTINUE held back while the download waited
            }
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        match splice_in(conn, s, t).await {
            Spliced::Moved(n) => {
                if !send_piped(conn, s, n) || s.client_closed.get() {
                    return None;
                }
                continue;
            }
            Spliced::Eof => return Some(CLOSE_VOLUNTARY),
            Spliced::Failed(k) => return Some(data_reason(k)),
            Spliced::Again => {
                if s.client_closed.get() || conn.out.gone() {
                    return None;
                }
                continue;
            }
            Spliced::Copy => {}
        }
        // A buffer only once there is something to read: an idle stream (most
        // of a browser's) holds none.
        if let Err(e) = poll_fn(|cx| t.poll_read_ready(cx)).await {
            return Some(data_reason(e.kind()));
        }
        let mut buf = pool::take();
        buf.resize(HEAD, 0);
        match Sock::try_recv(t, buf.spare_capacity_mut()) {
            Ok(0) => {
                pool::give(buf);
                return Some(CLOSE_VOLUNTARY);
            }
            Ok(n) => {
                // SAFETY: recv initialized the first n bytes of the spare room.
                unsafe { buf.set_len(HEAD + n) };
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                pool::give(buf);
                continue;
            }
            Err(e) => return Some(data_reason(e.kind())),
        }
        if s.client_closed.get() || !send(conn, s, buf) {
            return None;
        }
    }
}

/// Wait for queued upload data; false = the client closed the stream and
/// everything it sent is written.
async fn queued(s: &Stream) -> bool {
    poll_fn(|cx| {
        if !s.up_empty() || s.up_failed.get().is_some() {
            return Poll::Ready(true);
        }
        if s.client_closed.get() {
            return Poll::Ready(false);
        }
        s.up_wake.set(Some(cx.waker().clone()));
        Poll::Pending
    })
    .await
}

async fn upload(conn: &Conn, s: &Stream, t: &TcpStream) -> Option<u8> {
    let pace = conn.cfg.upload_rate_per_stream.map(Pacer::new);
    loop {
        if !queued(s).await {
            return None;
        }
        if let Some(k) = s.up_failed.take() {
            return if s.client_closed.get() { None } else { Some(data_reason(k)) };
        }
        if let Some(p) = &pace {
            p.take(s.pending_bytes.get() as usize).await;
        }
        let write = poll_fn(|cx| loop {
            match s.flush_up(conn) {
                Ok(true) => return Poll::Ready(Ok(())),
                Ok(false) => ready!(t.poll_write_ready(cx))?,
                Err(e) => return Poll::Ready(Err(e)),
            }
        });
        let r = if s.client_closed.get() {
            tokio::time::timeout(DRAIN, write).await.unwrap_or_else(|_| Err(ErrorKind::TimedOut.into()))
        } else {
            write.await
        };
        if let Err(e) = r {
            return if s.client_closed.get() { None } else { Some(data_reason(e.kind())) };
        }
    }
}

async fn tcp(conn: &Rc<Conn>, s: &Rc<Stream>, host: &str, port: u16) -> Outcome {
    let opened = tokio::select! {
        biased;
        _ = s.closed.notified() => return Outcome::client(),
        r = open(&conn.cfg, host, port) => r,
    };
    let (sock, extra, dest) = match opened {
        Ok(v) => v,
        Err((reason, why)) => return Outcome::close(reason, why),
    };
    M.opened.bump();
    let t = Rc::new(sock);
    *s.target.borrow_mut() = Some(t.clone());
    if !extra.is_empty() {
        let mut buf = Vec::with_capacity(HEAD + extra.len());
        buf.resize(HEAD, 0);
        buf.extend_from_slice(&extra);
        if !send(conn, s, buf) {
            *s.target.borrow_mut() = None;
            return Outcome { dest, ..Outcome::client() };
        }
    }
    let mut o = {
        let down = download(conn, s, &t);
        let up = upload(conn, s, &t);
        // Keepalive (four setsockopt calls) only for a stream that lives
        // long enough to need it, as finalwisp's idle sweep does: most
        // streams of a page are over within a second.
        let keep = async {
            tokio::time::sleep(KEEPALIVE_AFTER).await;
            keepalive(&conn.cfg, &t);
            std::future::pending::<()>().await
        };
        tokio::pin!(down, up, keep);
        // biased: no random branch order (a thread-local RNG draw) on every poll
        tokio::select! {
            biased;
            _ = &mut keep => unreachable!("keep never ends"),
            r = &mut down => match r {
                Some(reason) => Outcome::close(reason, if reason == CLOSE_VOLUNTARY { "target_closed" } else { "read" }),
                None => {
                    let _ = (&mut up).await;
                    Outcome::client()
                }
            },
            r = &mut up => match r {
                Some(reason) => Outcome::close(reason, "write"),
                None => Outcome::client(),
            },
        }
    };
    o.dest = dest;
    *s.target.borrow_mut() = None;
    if o.close.is_none() && !conn.cfg.graceful_close {
        // a reset is faster under churn than a FIN and leaves no TIME_WAIT behind
        let _ = socket2::SockRef::from(&*t).set_linger(Some(Duration::ZERO));
    }
    o
}

async fn udp(conn: &Rc<Conn>, s: &Rc<Stream>, host: &str, port: u16) -> Outcome {
    let addrs = tokio::select! {
        biased;
        _ = s.closed.notified() => return Outcome::client(),
        r = addresses(&conn.cfg, host, port) => match r {
            Ok(v) => v,
            Err((reason, why)) => return Outcome::close(reason, why),
        },
    };
    let dest = SocketAddr::new(addrs[0], port);
    let bind: SocketAddr = if dest.is_ipv4() { (Ipv4Addr::UNSPECIFIED, 0).into() } else { (Ipv6Addr::UNSPECIFIED, 0).into() };
    let sock = match UdpSocket::bind(bind).await {
        Ok(s) => s,
        Err(_) => return Outcome::close(CLOSE_NETWORK, "udp_bind"),
    };
    if let Err(e) = sock.connect(dest).await {
        return Outcome::close(connect_reason(&e), "udp_connect");
    }
    M.opened.bump();
    let mut buf = vec![0u8; 65536];
    let mut o = loop {
        tokio::select! {
            r = sock.recv(&mut buf) => match r {
                Ok(n) => {
                    if s.client_closed.get() {
                        break Outcome::client();
                    }
                    let mut f = Vec::with_capacity(HEAD + n);
                    f.resize(HEAD, 0);
                    f.extend_from_slice(&buf[..n]);
                    if !send(conn, s, f) {
                        break Outcome::client();
                    }
                }
                // an ICMP port unreachable for an earlier datagram: the next one may arrive
                Err(e) if matches!(e.kind(), ErrorKind::ConnectionRefused | ErrorKind::ConnectionReset) => {}
                Err(_) => break Outcome::close(CLOSE_NETWORK, "udp_recv"),
            },
            more = queued(s) => {
                if !more {
                    break Outcome::client();
                }
                s.up_failed.take();
                while let Some(d) = s.take_up() {
                    let _ = sock.send(&d).await;
                    s.consumed(conn, 1, d.len());
                }
            }
        }
    };
    o.dest = Some(dest);
    o
}
