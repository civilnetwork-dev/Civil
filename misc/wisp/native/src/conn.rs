//! One client connection, on one worker thread (rt.rs) with all of its
//! streams: the WebSocket handshake, then a reader task that parses frames
//! and dispatches Wisp packets, and a writer task that sends queued frames
//! in vectored writes. Nothing here is shared with another thread, so the
//! state lives in `Cell`s and `RefCell`s.
//!
//! Upload: the reader unmasks each DATA payload in its read buffer and, once
//! per read, writes the payloads of each stream straight to its target; only
//! what the target cannot take at once waits in the stream's queue.
//! Download: a stream reads into a pooled buffer with room for the frame
//! headers in front, so a read leaves as one frame without a copy. Small
//! replies take the fast lane; a stream that has sent more than `BULK_AFTER`
//! bytes moves to the bulk lane for good, so its frames never overtake each
//! other.
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::future::poll_fn;
use std::hash::{BuildHasherDefault, Hasher};
use std::io::{self, ErrorKind, IoSlice};
use std::net::IpAddr;
use std::rc::Rc;
use std::sync::Arc;
use std::task::{ready, Context, Poll, Waker};
use std::time::{Duration, Instant};

use bytes::{Buf, Bytes, BytesMut};
use serde::Deserialize;
use tokio::sync::Notify;
use tokio::task::JoinHandle;

use crate::config::Config;
use crate::ext;
use crate::limits::{ip_key, Pacer};
use crate::log::{debug, info};
use crate::metrics::M;
use crate::packet::{self, CLOSE_BLOCKED, CLOSE_INVALID, CLOSE_THROTTLED, CONNECT, DATA, INFO, STREAM_TCP, STREAM_UDP};
use crate::{policy, stream, ws};

/// Largest WebSocket frame, and largest message, a client may send.
pub const MAX_FRAME: usize = 16 << 20;
/// Bytes of frames queued for one client before its streams stop reading
/// their targets (spliced payloads count too). Small, so a slow client holds
/// little here: the rest waits in the targets' sockets, which TCP slows down.
const CONN_QUEUE: usize = 512 << 10;
/// Frames and bytes in one write to the client.
const BATCH_FRAMES: usize = 64;
const BATCH_BYTES: usize = 1 << 20;
/// The client's read buffer: it grows while reads fill it, so one read can
/// hold many frames, and shrinks back when the client goes quiet, so an idle
/// connection holds the small size.
const READ_BUF: usize = 256 << 10;
const READ_MIN: usize = 16 << 10;
/// A stream that has sent this much to the client takes the bulk lane.
const BULK_AFTER: u64 = 64 << 10;
/// Upload bytes one stream may hold beyond what its credit allows: a client
/// over it gets CLOSE 0x49 for that stream.
const PEND_HARD: u64 = 64 << 20;
/// Datagrams one UDP stream may queue; more are dropped.
const UDP_QUEUE: u32 = 1024;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(30);
/// wsproxy: client bytes buffered for the target before the client is not read.
const RAW_PAUSE: u64 = 4 << 20;
/// Payloads in one vectored write to a target.
const UP_SLICES: usize = 64;

/// What the host process tells the engine about a connection it hands over.
#[derive(Deserialize, Clone, Debug)]
pub struct Meta {
    #[serde(default)]
    pub ip: Option<String>,
    pub key: String,
    #[serde(default)]
    pub protocol: Option<String>,
    #[serde(default = "root")]
    pub path: String,
}

fn root() -> String {
    "/".into()
}

/// A socket a connection runs on: TCP, or the bridge's Unix socket.
pub trait Sock: 'static {
    fn poll_read_ready(&self, cx: &mut Context<'_>) -> Poll<io::Result<()>>;
    fn poll_write_ready(&self, cx: &mut Context<'_>) -> Poll<io::Result<()>>;
    fn try_write_vectored(&self, bufs: &[IoSlice<'_>]) -> io::Result<usize>;
    fn shutdown_write(&self);
    /// Read once into `spare`. A read that comes up short emptied the socket,
    /// so it also clears the readiness, as an EAGAIN would: the next read
    /// waits for new data instead of making a syscall that only says EAGAIN
    /// (half of all reads under request/response load). The readiness tick
    /// is taken before the syscall, so data that arrives after it still wakes.
    fn try_recv(&self, spare: &mut [std::mem::MaybeUninit<u8>]) -> io::Result<usize>;
    /// Vectored write with MSG_MORE: a payload from the pipe follows.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn try_write_more(&self, bufs: &[IoSlice<'_>]) -> io::Result<usize>;
    /// Move up to `len` bytes from `pipe` to the socket.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn try_splice_in(&self, pipe: std::os::fd::RawFd, len: usize, more: bool) -> io::Result<usize>;
}

macro_rules! sock_impl {
    ($t:ty) => {
        impl Sock for $t {
            fn poll_read_ready(&self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
                <$t>::poll_read_ready(self, cx)
            }
            fn poll_write_ready(&self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
                <$t>::poll_write_ready(self, cx)
            }
            fn try_write_vectored(&self, bufs: &[IoSlice<'_>]) -> io::Result<usize> {
                <$t>::try_write_vectored(self, bufs)
            }
            fn shutdown_write(&self) {
                let _ = socket2::SockRef::from(self).shutdown(std::net::Shutdown::Write);
            }
            fn try_recv(&self, spare: &mut [std::mem::MaybeUninit<u8>]) -> io::Result<usize> {
                let want = spare.len();
                let mut short = 0;
                let r = self.try_io(tokio::io::Interest::READABLE, || {
                    let n = socket2::SockRef::from(self).recv(spare)?;
                    if n > 0 && n < want {
                        short = n;
                        return Err(ErrorKind::WouldBlock.into());
                    }
                    Ok(n)
                });
                match r {
                    Err(e) if e.kind() == ErrorKind::WouldBlock && short > 0 => Ok(short),
                    r => r,
                }
            }
            #[cfg(any(target_os = "linux", target_os = "android"))]
            fn try_write_more(&self, bufs: &[IoSlice<'_>]) -> io::Result<usize> {
                self.try_io(tokio::io::Interest::WRITABLE, || {
                    socket2::SockRef::from(self).send_vectored_with_flags(bufs, libc::MSG_MORE)
                })
            }
            #[cfg(any(target_os = "linux", target_os = "android"))]
            fn try_splice_in(&self, pipe: std::os::fd::RawFd, len: usize, more: bool) -> io::Result<usize> {
                use std::os::fd::AsRawFd;
                self.try_io(tokio::io::Interest::WRITABLE, || crate::splice::splice(pipe, self.as_raw_fd(), len, more))
            }
        }
    };
}

sock_impl!(tokio::net::TcpStream);
#[cfg(unix)]
sock_impl!(tokio::net::UnixStream);

/// A client socket's options: no Nagle delay, keepalive, and at most
/// `notsent_lowat` unsent bytes in its send buffer (Linux, Android, macOS),
/// so downloads wait in the target's socket rather than in memory here, and
/// what is read goes out while it is still in the CPU cache.
pub fn tune(s: socket2::SockRef<'_>, cfg: &Config) {
    let _ = s.set_tcp_nodelay(true);
    if cfg.keepalive {
        let _ = s.set_keepalive(true);
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if cfg.notsent_lowat > 0 {
        let _ = s.set_tcp_notsent_lowat(cfg.notsent_lowat);
    }
    #[cfg(target_os = "macos")]
    if cfg.notsent_lowat > 0 {
        use std::os::fd::AsRawFd;
        const TCP_NOTSENT_LOWAT: libc::c_int = 0x201;
        let v = cfg.notsent_lowat.min(i32::MAX as u32) as libc::c_int;
        // SAFETY: a plain integer option on a live socket descriptor.
        unsafe {
            libc::setsockopt(
                s.as_raw_fd(),
                libc::IPPROTO_TCP,
                TCP_NOTSENT_LOWAT,
                &v as *const _ as *const libc::c_void,
                std::mem::size_of::<libc::c_int>() as libc::socklen_t,
            )
        };
    }
}

/// Read what is there into `buf`, waiting until something is.
pub async fn read_buf<S: Sock + ?Sized>(s: &S, buf: &mut BytesMut) -> io::Result<usize> {
    if buf.capacity() == buf.len() {
        buf.reserve(4096); // an empty spare would read as the end of the stream
    }
    poll_fn(|cx| loop {
        ready!(s.poll_read_ready(cx))?;
        match s.try_recv(buf.spare_capacity_mut()) {
            Ok(n) => {
                // SAFETY: recv initialized the first n bytes of the spare room.
                unsafe { buf.set_len(buf.len() + n) };
                return Poll::Ready(Ok(n));
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
            Err(e) => return Poll::Ready(Err(e)),
        }
    })
    .await
}

pub async fn write_all<S: Sock + ?Sized>(s: &S, mut b: &[u8]) -> io::Result<()> {
    while !b.is_empty() {
        let n = poll_fn(|cx| loop {
            ready!(s.poll_write_ready(cx))?;
            match s.try_write_vectored(&[IoSlice::new(b)]) {
                Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
                r => return Poll::Ready(r),
            }
        })
        .await?;
        if n == 0 {
            return Err(ErrorKind::WriteZero.into());
        }
        b = &b[n..];
    }
    Ok(())
}

/// Download frame buffers, kept per worker thread for reuse.
pub mod pool {
    use std::cell::RefCell;

    pub const SIZE: usize = crate::packet::HEAD + crate::stream::CHUNK;
    const KEEP: usize = 64;

    thread_local!(static FREE: RefCell<Vec<Vec<u8>>> = const { RefCell::new(Vec::new()) });

    pub fn take() -> Vec<u8> {
        FREE.with(|f| f.borrow_mut().pop()).unwrap_or_else(|| Vec::with_capacity(SIZE))
    }

    pub fn give(mut v: Vec<u8>) {
        if v.capacity() != SIZE {
            return;
        }
        v.clear();
        FREE.with(|f| {
            let mut f = f.borrow_mut();
            if f.len() < KEEP {
                f.push(v);
            }
        });
    }
}

/// One piece of a frame queue.
pub enum Chunk {
    /// a pooled download frame: the buffer and where the frame starts
    Frame(Vec<u8>, usize),
    Bytes(Bytes),
    /// a download frame whose payload waits in the connection's pipe
    /// (splice.rs): its headers, their length and the payload's length
    #[cfg_attr(not(any(target_os = "linux", target_os = "android")), allow(dead_code))]
    Piped([u8; packet::HEAD], u8, u32),
}

impl Chunk {
    /// What is in memory: the whole frame, or a piped frame's headers.
    fn mem(&self) -> &[u8] {
        match self {
            Chunk::Frame(v, start) => &v[*start..],
            Chunk::Bytes(b) => b,
            Chunk::Piped(h, hl, _) => &h[..*hl as usize],
        }
    }
    fn len(&self) -> usize {
        match self {
            Chunk::Piped(_, hl, n) => *hl as usize + *n as usize,
            c => c.mem().len(),
        }
    }
    fn piped(&self) -> bool {
        matches!(self, Chunk::Piped(..))
    }
    fn done(self) {
        if let Chunk::Frame(v, _) = self {
            pool::give(v);
        }
    }
}

impl From<Bytes> for Chunk {
    fn from(b: Bytes) -> Chunk {
        Chunk::Bytes(b)
    }
}

#[derive(Default)]
struct Queue {
    /// a frame the last write ended inside: always written first
    partial: Option<(Chunk, usize, bool)>,
    fast: VecDeque<(Chunk, bool)>,
    bulk: VecDeque<(Chunk, bool)>,
    /// bytes of budgeted frames queued (a partial one whole)
    bytes: usize,
    /// the connection is over: write what is queued, then stop
    ending: bool,
    /// the writer stopped: nothing more is queued
    dead: bool,
}

impl Queue {
    fn is_empty(&self) -> bool {
        self.partial.is_none() && self.fast.is_empty() && self.bulk.is_empty()
    }
}

/// The way to the client's writer.
pub struct Out {
    q: RefCell<Queue>,
    writer: Cell<Option<Waker>>,
    room: Notify,
    /// the connection's pipe for spliced downloads, made on first use
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pipe: RefCell<Option<Option<crate::splice::Pipe>>>,
    /// payload bytes in the pipe
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub piped: Cell<usize>,
    /// downloads waiting for room in the pipe
    #[cfg(any(target_os = "linux", target_os = "android"))]
    drain: RefCell<Vec<Waker>>,
}

impl Out {
    fn new() -> Out {
        Out {
            q: RefCell::new(Queue::default()),
            writer: Cell::new(None),
            room: Notify::new(),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            pipe: RefCell::new(None),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            piped: Cell::new(0),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            drain: RefCell::new(Vec::new()),
        }
    }

    fn push(&self, c: Chunk, bulk: bool, budgeted: bool) -> bool {
        let mut q = self.q.borrow_mut();
        if q.dead || q.ending {
            drop(q);
            c.done();
            return false;
        }
        if budgeted {
            let n = c.len();
            q.bytes += n;
            M.buffered.add(n as i64);
        }
        if bulk {
            q.bulk.push_back((c, budgeted));
        } else {
            q.fast.push_back((c, budgeted));
        }
        drop(q);
        if let Some(w) = self.writer.take() {
            w.wake();
        }
        true
    }

    /// A small control frame (CONTINUE, a refusal, a pong): outside the byte budget.
    pub fn ctl(&self, b: Bytes) -> bool {
        self.push(b.into(), false, false)
    }

    /// A stream's frame, against the connection's byte budget; false = the client is gone.
    pub fn data(&self, c: Chunk, bulk: bool) -> bool {
        self.push(c, bulk, true)
    }

    pub fn full(&self) -> bool {
        self.q.borrow().bytes >= CONN_QUEUE
    }

    pub fn gone(&self) -> bool {
        self.q.borrow().dead
    }

    /// Wait until the budget has room again (or the client is gone).
    pub async fn room(&self) {
        loop {
            let n = self.room.notified();
            {
                let q = self.q.borrow();
                if q.bytes < CONN_QUEUE || q.dead {
                    return;
                }
            }
            n.await;
        }
    }

    /// The pipe's write end and its room in bytes; None = no pipe to be had.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub fn pipe_room(&self) -> Option<(std::os::fd::RawFd, usize)> {
        use std::os::fd::AsRawFd;
        let mut p = self.pipe.borrow_mut();
        let p = p.get_or_insert_with(crate::splice::Pipe::new).as_ref()?;
        Some((p.w.as_raw_fd(), p.cap.saturating_sub(self.piped.get())))
    }

    /// Wait until the writer moved some of the pipe on (or the client is gone).
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub async fn drained(&self) {
        let mut waiting = false;
        poll_fn(|cx| {
            if waiting || self.q.borrow().dead {
                return Poll::Ready(());
            }
            waiting = true;
            self.drain.borrow_mut().push(cx.waker().clone());
            Poll::Pending
        })
        .await
    }

    /// Fill `sl` with the next frames to write, at most `BATCH_BYTES`, up to
    /// and with the headers of the first piped frame. true = it ends there.
    fn gather<'a>(q: &'a Queue, sl: &mut [IoSlice<'a>; BATCH_FRAMES]) -> (usize, bool) {
        let mut k = 0;
        let mut bytes = 0;
        if let Some((c, off, _)) = &q.partial {
            sl[0] = IoSlice::new(&c.mem()[*off..]);
            bytes += sl[0].len();
            k = 1;
            if c.piped() {
                return (k, true);
            }
        }
        for (c, _) in q.fast.iter().chain(q.bulk.iter()) {
            if k == BATCH_FRAMES || bytes >= BATCH_BYTES {
                break;
            }
            let b = c.mem();
            bytes += b.len();
            sl[k] = IoSlice::new(b);
            k += 1;
            if c.piped() {
                return (k, true);
            }
        }
        (k, false)
    }

    /// `n` bytes of `gather`'s slices went out: drop what was written, give
    /// the budget back. A piped frame whose headers are out stays partial.
    fn advance(&self, mut n: usize) {
        let mut q = self.q.borrow_mut();
        let mut freed = 0usize;
        if let Some((c, off, budgeted)) = q.partial.take() {
            let m = c.mem().len();
            if n < m - off {
                q.partial = Some((c, off + n, budgeted));
                return;
            }
            n -= m - off;
            if c.piped() {
                q.partial = Some((c, m, budgeted));
                return;
            }
            if budgeted {
                freed += c.len();
            }
            c.done();
        }
        while n > 0 {
            let Some((c, budgeted)) = q.fast.pop_front().or_else(|| q.bulk.pop_front()) else { break };
            let m = c.mem().len();
            if n < m {
                q.partial = Some((c, n, budgeted));
                break;
            }
            n -= m;
            if c.piped() {
                q.partial = Some((c, m, budgeted));
                break;
            }
            if budgeted {
                freed += c.len();
            }
            c.done();
        }
        self.release(q, freed);
    }

    fn release(&self, mut q: std::cell::RefMut<'_, Queue>, freed: usize) {
        let was_full = q.bytes >= CONN_QUEUE;
        q.bytes -= freed;
        let now_room = q.bytes < CONN_QUEUE;
        drop(q);
        M.buffered.add(-(freed as i64));
        if was_full && now_room {
            self.room.notify_waiters();
        }
    }

    /// Write once without waiting: the payload of a piped frame whose headers
    /// are out, or else a batch of what is queued.
    fn write_some<S: Sock + ?Sized>(&self, sock: &S) -> io::Result<usize> {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            let left = match &self.q.borrow().partial {
                Some((c, off, _)) if c.piped() && *off >= c.mem().len() => Some(c.len() - off),
                _ => None,
            };
            if let Some(left) = left {
                return self.splice_out(sock, left);
            }
        }
        let q = self.q.borrow();
        let mut sl = [IoSlice::new(&[]); BATCH_FRAMES];
        let (k, _piped_next) = Out::gather(&q, &mut sl);
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let n = if _piped_next { sock.try_write_more(&sl[..k])? } else { sock.try_write_vectored(&sl[..k])? };
        #[cfg(not(any(target_os = "linux", target_os = "android")))]
        let n = sock.try_write_vectored(&sl[..k])?;
        drop(q);
        if n > 0 {
            self.advance(n);
        }
        Ok(n)
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn splice_out<S: Sock + ?Sized>(&self, sock: &S, left: usize) -> io::Result<usize> {
        use std::os::fd::AsRawFd;
        let fd = match &*self.pipe.borrow() {
            Some(Some(p)) => p.r.as_raw_fd(),
            _ => return Err(ErrorKind::BrokenPipe.into()),
        };
        let more = {
            let q = self.q.borrow();
            !q.fast.is_empty() || !q.bulk.is_empty()
        };
        let n = sock.try_splice_in(fd, left, more)?;
        if n == 0 {
            return Err(ErrorKind::WriteZero.into());
        }
        self.piped.set(self.piped.get() - n);
        for w in self.drain.borrow_mut().drain(..) {
            w.wake();
        }
        let mut q = self.q.borrow_mut();
        let (c, off, budgeted) = q.partial.take().expect("a piped frame is partial");
        if off + n < c.len() {
            q.partial = Some((c, off + n, budgeted));
            return Ok(n);
        }
        let freed = if budgeted { c.len() } else { 0 };
        self.release(q, freed);
        Ok(n)
    }

    /// The writer stopped: drop everything queued, wake whoever waits for room.
    fn kill(&self) {
        let mut q = self.q.borrow_mut();
        q.dead = true;
        let mut chunks: Vec<Chunk> = Vec::new();
        if let Some((c, _, _)) = q.partial.take() {
            chunks.push(c);
        }
        chunks.extend(q.fast.drain(..).map(|(c, _)| c));
        chunks.extend(q.bulk.drain(..).map(|(c, _)| c));
        M.buffered.add(-(q.bytes as i64));
        q.bytes = 0;
        drop(q);
        for c in chunks {
            c.done();
        }
        self.room.notify_waiters();
        #[cfg(any(target_os = "linux", target_os = "android"))]
        for w in self.drain.borrow_mut().drain(..) {
            w.wake();
        }
    }

    fn end(&self) {
        self.q.borrow_mut().ending = true;
        if let Some(w) = self.writer.take() {
            w.wake();
        }
    }
}

async fn writer<S: Sock>(sock: Rc<S>, out: Rc<Out>, pace: Option<Pacer>) {
    loop {
        let more = poll_fn(|cx| {
            let q = out.q.borrow();
            if !q.is_empty() {
                return Poll::Ready(true);
            }
            if q.ending || q.dead {
                return Poll::Ready(false);
            }
            out.writer.set(Some(cx.waker().clone()));
            Poll::Pending
        })
        .await;
        if !more {
            break;
        }
        let r = poll_fn(|cx| loop {
            ready!(sock.poll_write_ready(cx))?;
            match out.write_some(&*sock) {
                Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
                r => return Poll::Ready(r),
            }
        })
        .await;
        match r {
            Ok(n) if n > 0 => {
                if let Some(p) = &pace {
                    p.take(n).await;
                }
            }
            _ => break,
        }
    }
    let ended = out.q.borrow().ending;
    out.kill();
    if ended {
        sock.shutdown_write();
    }
}

// Per stream state the reader, the writer side and the stream task share.
pub struct Stream {
    pub sid: u32,
    pub gen: u32,
    pub udp: bool,
    pub raw: bool,
    /// client payloads not yet written to the target
    up: RefCell<VecDeque<BytesMut>>,
    /// DATA packets queued for the target, and their bytes
    pub pending: Cell<u32>,
    pub pending_bytes: Cell<u64>,
    /// DATA packets received since the last CONTINUE
    since: Cell<u32>,
    /// the last CONTINUE value (the handshake's credit at first)
    granted: Cell<u32>,
    /// the connected target, for the reader's direct writes
    pub target: RefCell<Option<Rc<tokio::net::TcpStream>>>,
    /// the stream task, when it waits for upload data
    pub up_wake: Cell<Option<Waker>>,
    /// direct writes failed: the stream task closes the stream
    pub up_failed: Cell<Option<ErrorKind>>,
    pub client_closed: Cell<bool>,
    pub closed: Notify,
    /// the stream's download waits for the client: no new upload credit meanwhile (credit pacing)
    pub down_waiting: Cell<bool>,
    pub bulk: Cell<bool>,
    pub down: Cell<u64>,
    pub up_total: Cell<u64>,
    /// paced uploads go only through the stream task
    pub paced: bool,
    task: RefCell<Option<JoinHandle<()>>>,
}

impl Stream {
    /// Count `n` bytes sent to the client; whether the stream now takes the bulk lane.
    pub fn sent(&self, n: usize, prio: bool) -> bool {
        let total = self.down.get() + n as u64;
        self.down.set(total);
        if prio && total > BULK_AFTER {
            self.bulk.set(true);
        }
        prio && self.bulk.get()
    }

    pub fn up_empty(&self) -> bool {
        self.up.borrow().is_empty()
    }

    pub fn take_up(&self) -> Option<BytesMut> {
        self.up.borrow_mut().pop_front()
    }

    fn wake_task(&self) {
        if let Some(w) = self.up_wake.take() {
            w.wake();
        }
    }

    /// Write queued payloads to the target without waiting. Ok(true) = the
    /// queue is empty, Ok(false) = the target is not connected or full.
    pub fn flush_up(&self, conn: &Conn) -> io::Result<bool> {
        let Some(t) = self.target.borrow().clone() else { return Ok(false) };
        loop {
            let mut q = self.up.borrow_mut();
            if q.is_empty() {
                return Ok(true);
            }
            let mut sl = [IoSlice::new(&[]); UP_SLICES];
            let k = q.len().min(UP_SLICES);
            for (s, b) in sl.iter_mut().zip(q.iter()) {
                *s = IoSlice::new(b);
            }
            let mut n = match t.try_write_vectored(&sl[..k]) {
                Ok(n) => n,
                Err(e) if e.kind() == ErrorKind::WouldBlock => return Ok(false),
                Err(e) => return Err(e),
            };
            let (mut packets, bytes) = (0u32, n);
            while n > 0 {
                let front = q.front_mut().expect("written bytes come from the queue");
                if n < front.len() {
                    front.advance(n);
                    break;
                }
                n -= front.len();
                q.pop_front();
                packets += 1;
            }
            drop(q);
            self.consumed(conn, packets, bytes);
        }
    }

    /// Bytes written to the target: count them and maybe grant more.
    pub fn consumed(&self, conn: &Conn, packets: u32, bytes: usize) {
        self.pending.set(self.pending.get() - packets);
        self.pending_bytes.set(self.pending_bytes.get() - bytes as u64);
        M.buffered.add(-(bytes as i64));
        M.bytes_up.add(bytes as u64);
        if self.raw {
            if let Some(w) = conn.raw_wake.take() {
                w.wake();
            }
        } else if packets > 0 {
            self.grant(conn);
        }
    }

    /// Wisp credit: a new CONTINUE once the client may have used half of what
    /// it was granted, for the room the queue has now. The estimate of what
    /// the client still holds (`granted - since`) never exceeds what it really
    /// holds, so a client that waits for credit always gets it.
    pub fn grant(&self, conn: &Conn) {
        if self.raw || self.udp || self.client_closed.get() {
            return;
        }
        if conn.cfg.credit_pace && self.down_waiting.get() {
            return; // echo-like traffic: no more upload while the client does not read its download
        }
        let buffer = conn.cfg.buffer;
        let since = self.since.get();
        let held = self.granted.get().saturating_sub(since);
        if held > buffer / 2 {
            return;
        }
        let room = buffer.saturating_sub(self.pending.get());
        if room <= held {
            return;
        }
        self.since.set(0);
        self.granted.set(room);
        conn.out.ctl(packet::continue_frame(self.sid, room));
    }
}

/// Stream ids hash with a per-process random key, folded so the low bits
/// (the table index) depend on every bit of the id.
#[derive(Default)]
pub struct IdHasher(u64);

static ID_KEY: std::sync::LazyLock<u64> = std::sync::LazyLock::new(|| {
    use ring::rand::SecureRandom;
    let mut k = [0u8; 8];
    let _ = ring::rand::SystemRandom::new().fill(&mut k);
    u64::from_ne_bytes(k) | 1
});

impl Hasher for IdHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.write_u32(*b as u32);
        }
    }
    fn write_u32(&mut self, n: u32) {
        let h = (self.0 ^ n as u64 ^ *ID_KEY).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        self.0 = h ^ (h >> 29);
    }
}

type Slots = HashMap<u32, Rc<Stream>, BuildHasherDefault<IdHasher>>;

#[derive(Clone, Copy, PartialEq)]
enum State {
    WaitInfo,
    Open,
    Raw,
}

pub struct Conn {
    pub cfg: Arc<Config>,
    pub peer: Option<IpAddr>,
    pub out: Rc<Out>,
    slots: RefCell<Slots>,
    next_gen: Cell<u32>,
    state: Cell<State>,
    challenge: RefCell<Option<Box<ext::Challenge>>>,
    frag: RefCell<Option<BytesMut>>,
    pub down: Cell<u64>,
    up: Cell<u64>,
    opened: Cell<u32>,
    refused: Cell<u32>,
    draining: Cell<bool>,
    /// streams that got upload data in the current read
    dirty: RefCell<Vec<Rc<Stream>>>,
    /// the reader, paused while a wsproxy target is behind
    raw_wake: Cell<Option<Waker>>,
}

async fn respond<S: Sock>(s: &S, status: &str, body: &str) {
    let r = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = tokio::time::timeout(Duration::from_secs(5), write_all(s, r.as_bytes())).await;
    s.shutdown_write();
}

/// `host:port` of a wsproxy path (`/prefix/host:port`, IPv6 in brackets).
fn wsproxy_target(path: &str) -> Option<(String, u16)> {
    let last = path.split('?').next()?.rsplit('/').next()?;
    let (h, p) = last.rsplit_once(':')?;
    let h = h.strip_prefix('[').and_then(|h| h.strip_suffix(']')).unwrap_or(h);
    Some((h.to_string(), p.parse().ok().filter(|p| *p != 0)?))
}

/// Serve one connection: `head` = bytes already read after the HTTP request.
/// Runs on a worker (rt.rs).
pub async fn serve<S: Sock>(sock: S, head: Bytes, meta: Meta) {
    let cfg = crate::config::current();
    let eng = crate::engine();
    let peer = meta.ip.as_deref().and_then(|s| s.parse::<IpAddr>().ok()).map(|ip| ip.to_canonical());
    if eng.stopping() {
        return respond(&sock, "503 Service Unavailable", "shutting down\n").await;
    }
    if let (Some(r), Some(ip)) = (&cfg.conn_rate_per_ip, peer) {
        if !eng.conn_rate.try_take(ip_key(ip), r, 1.0) {
            M.refuse_ip_connrate.bump();
            return respond(&sock, "429 Too Many Requests", "too many connections from this address\n").await;
        }
    }
    let _slot = match eng.conns.admit(peer, cfg.max_conns, cfg.max_conns_per_ip) {
        Ok(s) => s,
        Err(which) => {
            if which == "conns" {
                M.refuse_conns.bump();
            } else {
                M.refuse_ip_conns.bump();
            }
            return respond(&sock, "429 Too Many Requests", "too many connections\n").await;
        }
    };
    let key = meta.key.trim();
    if key.len() != 24 || !key.ends_with("==") {
        return respond(&sock, "400 Bad Request", "bad request\n").await;
    }
    let raw = if meta.path.split('?').next().unwrap_or("/").ends_with('/') {
        None
    } else {
        match wsproxy_target(&meta.path) {
            Some(t) => Some(t),
            None => return respond(&sock, "400 Bad Request", "bad request\n").await,
        }
    };
    let protocol = meta.protocol.as_deref().and_then(|p| p.split(',').next()).map(str::trim).filter(|p| !p.is_empty());
    let v2 = raw.is_none() && (protocol.is_some() || cfg.ext.auth_required());
    let challenge = if v2 && cfg.ext.key_auth() {
        match ext::new_challenge() {
            Some(c) => Some(c),
            None => return respond(&sock, "503 Service Unavailable", "no randomness\n").await,
        }
    } else {
        None
    };

    let mut hs = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n",
        ws::accept_key(key)
    )
    .into_bytes();
    if let Some(p) = protocol {
        hs.extend_from_slice(format!("Sec-WebSocket-Protocol: {p}\r\n").as_bytes());
    }
    hs.extend_from_slice(b"\r\n");
    if raw.is_none() {
        let first = if v2 {
            packet::frame(INFO, 0, &cfg.ext.info(challenge.as_deref()))
        } else {
            packet::continue_frame(0, cfg.buffer)
        };
        hs.extend_from_slice(&first);
    }
    if write_all(&sock, &hs).await.is_err() {
        return;
    }

    M.accepted.bump();
    M.connections.add(1);
    let started = Instant::now();
    let sock = Rc::new(sock);
    let out = Rc::new(Out::new());
    let mut writer = tokio::task::spawn_local(writer(sock.clone(), out.clone(), cfg.download_rate.map(Pacer::new)));
    let c = Rc::new(Conn {
        cfg: cfg.clone(),
        peer,
        out,
        slots: RefCell::new(Slots::default()),
        next_gen: Cell::new(0),
        state: Cell::new(if raw.is_some() {
            State::Raw
        } else if v2 {
            State::WaitInfo
        } else {
            State::Open
        }),
        challenge: RefCell::new(challenge),
        frag: RefCell::new(None),
        down: Cell::new(0),
        up: Cell::new(0),
        opened: Cell::new(0),
        refused: Cell::new(0),
        draining: Cell::new(false),
        dirty: RefCell::new(Vec::new()),
        raw_wake: Cell::new(None),
    });
    debug!("conn open ip={} v{}", show(peer), if v2 { 2 } else { 1 });
    if let Some((host, port)) = raw {
        if let Err(reason) = c.open_stream(0, host, port, false, true) {
            c.out.ctl(packet::ws_close(if reason == CLOSE_THROTTLED { 1013 } else { 1008 }));
        }
    }

    let mut want = READ_MIN;
    let mut rbuf = BytesMut::with_capacity(want.max(head.len()));
    rbuf.extend_from_slice(&head);
    // Both live across reads: a fresh wait on the shared stop signal for
    // every read took the signal's lock, from every worker thread, each time.
    let mut stop = Box::pin(stop_level(eng.stop.subscribe(), false));
    let handshake = tokio::time::sleep(HANDSHAKE_TIMEOUT);
    tokio::pin!(handshake);
    let up_pace = cfg.upload_rate.map(Pacer::new);
    let mut why = c.parse(&mut rbuf).err();
    c.flush_dirty();
    while why.is_none() {
        if c.state.get() == State::Raw && c.slots.borrow().is_empty() {
            why = Some("target_closed");
            break;
        }
        if c.draining.get() && c.slots.borrow().is_empty() {
            c.out.ctl(packet::ws_close(1001));
            why = Some("shutdown");
            break;
        }
        if rbuf.capacity() - rbuf.len() < want / 4 {
            rbuf.reserve(want);
        }
        let spare = rbuf.capacity() - rbuf.len();
        // wsproxy has no credit: the client is not read while its target is behind
        let paused = c.state.get() == State::Raw
            && c.slots.borrow().get(&0).is_some_and(|s| s.pending_bytes.get() > RAW_PAUSE);
        let resumed = poll_fn(|cx| {
            if c.slots.borrow().get(&0).is_none_or(|s| s.pending_bytes.get() <= RAW_PAUSE) {
                return Poll::Ready(());
            }
            c.raw_wake.set(Some(cx.waker().clone()));
            Poll::Pending
        });
        tokio::select! {
            biased;
            _ = &mut writer => why = Some("client_gone"),
            (level, rx) = &mut stop => {
                if level >= 2 {
                    c.out.ctl(packet::ws_close(1001));
                    why = Some("shutdown");
                } else {
                    c.draining.set(true);
                    stop = Box::pin(stop_level(rx, true));
                }
            }
            _ = &mut handshake, if c.state.get() == State::WaitInfo => {
                c.out.ctl(packet::ws_close(1002));
                why = Some("handshake_timeout");
            }
            _ = resumed, if paused => {}
            r = read_buf(&*sock, &mut rbuf), if !paused => match r {
                Ok(0) | Err(_) => why = Some("client_gone"),
                Ok(n) => {
                    c.up.set(c.up.get() + n as u64);
                    if n == spare {
                        want = (want * 2).min(READ_BUF);
                    } else if n < READ_MIN / 2 {
                        want = READ_MIN;
                    }
                    why = c.parse(&mut rbuf).err();
                    c.flush_dirty();
                    if rbuf.is_empty() && rbuf.capacity() > 2 * want {
                        rbuf = BytesMut::with_capacity(want);
                    }
                    if let Some(p) = &up_pace {
                        p.take(n).await;
                    }
                    if let (Some(r), Some(ip)) = (&cfg.upload_rate_per_ip, peer) {
                        let d = eng.ip_upload.debt(ip_key(ip), r, n as f64);
                        if !d.is_zero() {
                            tokio::time::sleep(d).await;
                        }
                    }
                }
            },
        }
    }
    let why = why.unwrap_or("server_close");

    let slots: Vec<Rc<Stream>> = c.slots.borrow_mut().drain().map(|(_, s)| s).collect();
    for s in slots {
        s.client_closed.set(true);
        if let Some(t) = s.task.borrow_mut().take() {
            t.abort();
        }
    }
    c.out.end();
    if !writer.is_finished() {
        let _ = tokio::time::timeout(Duration::from_secs(5), &mut writer).await;
        writer.abort();
    }
    M.connections.add(-1);
    if cfg.log_conns {
        info!(
            "conn ip={} dur={:.3}s up={} down={} streams={} refused={} why={}",
            show(peer),
            started.elapsed().as_secs_f64(),
            c.up.get(),
            c.down.get(),
            c.opened.get(),
            c.refused.get(),
            why
        );
    }
}

/// The engine's stop level once it is above 0 (`changed`: once it changes):
/// 1 = drain, 2 = close (also when the engine is gone).
async fn stop_level(mut rx: tokio::sync::watch::Receiver<u8>, changed: bool) -> (u8, tokio::sync::watch::Receiver<u8>) {
    let now = *rx.borrow_and_update();
    if !changed && now > 0 {
        return (now, rx);
    }
    loop {
        if rx.changed().await.is_err() {
            return (2, rx);
        }
        let level = *rx.borrow_and_update();
        if level > 0 {
            return (level, rx);
        }
    }
}

pub fn show(ip: Option<IpAddr>) -> String {
    ip.map_or_else(|| "-".into(), |ip| ip.to_string())
}

/// Echo a client's close code when it is one an endpoint may send.
fn echo_code(code: u16) -> u16 {
    match code {
        1000..=1003 | 1007..=1011 | 3000..=4999 => code,
        _ => 1000,
    }
}

impl Conn {
    /// Handle every complete frame in `rbuf`. Err = close the connection, for this reason.
    fn parse(self: &Rc<Self>, rbuf: &mut BytesMut) -> Result<(), &'static str> {
        loop {
            let f = match ws::parse(rbuf, MAX_FRAME) {
                Ok(Some(f)) => f,
                Ok(None) => return Ok(()),
                Err(ws::FrameError::TooBig) => return Err(self.fail(1009)),
                Err(_) => return Err(self.fail(1002)),
            };
            let total = f.hdr_len + f.len;
            if rbuf.len() < total {
                rbuf.reserve(total - rbuf.len());
                return Ok(());
            }
            let Some(mask) = f.mask else { return Err(self.fail(1002)) };
            rbuf.advance(f.hdr_len);
            let mut payload = rbuf.split_to(f.len);
            ws::unmask(&mut payload, mask);
            match f.opcode {
                ws::OP_PING => {
                    self.out.ctl(packet::ws_frame(ws::OP_PONG, &payload));
                }
                ws::OP_PONG => {}
                ws::OP_CLOSE => {
                    if payload.len() == 1 {
                        return Err(self.fail(1002));
                    }
                    if ws::reason_not_utf8(&payload) {
                        return Err(self.fail(1007));
                    }
                    let code = if payload.len() >= 2 { u16::from_be_bytes([payload[0], payload[1]]) } else { 1000 };
                    self.out.ctl(packet::ws_close(echo_code(code)));
                    return Err("client_close");
                }
                ws::OP_BIN | ws::OP_TEXT => {
                    if self.frag.borrow().is_some() {
                        return Err(self.fail(1002));
                    }
                    if f.fin {
                        self.on_message(payload)?;
                    } else {
                        *self.frag.borrow_mut() = Some(payload);
                    }
                }
                ws::OP_CONT => {
                    let Some(mut m) = self.frag.borrow_mut().take() else { return Err(self.fail(1002)) };
                    if m.len() + payload.len() > MAX_FRAME {
                        return Err(self.fail(1009));
                    }
                    m.extend_from_slice(&payload);
                    if f.fin {
                        self.on_message(m)?;
                    } else {
                        *self.frag.borrow_mut() = Some(m);
                    }
                }
                _ => return Err(self.fail(1002)),
            }
        }
    }

    fn fail(&self, code: u16) -> &'static str {
        self.out.ctl(packet::ws_close(code));
        "protocol_error"
    }

    /// Refuse the Wisp handshake: CLOSE(0, reason), then close the WebSocket.
    fn reject(&self, reason: u8) {
        self.out.ctl(packet::close_frame(0, reason));
        self.out.ctl(packet::ws_close(1000));
    }

    fn on_message(self: &Rc<Self>, m: BytesMut) -> Result<(), &'static str> {
        if self.state.get() == State::Raw {
            let s = self.slots.borrow().get(&0).cloned();
            if let Some(s) = s {
                self.queue(&s, m, false);
            }
            return Ok(());
        }
        if m.len() < 5 {
            return Ok(()); // malformed: ignored, as the reference servers do
        }
        let ty = m[0];
        let sid = u32::from_le_bytes([m[1], m[2], m[3], m[4]]);
        if self.state.get() == State::WaitInfo {
            return self.on_handshake(ty, sid, &m);
        }
        match ty {
            DATA => {
                let s = self.slots.borrow().get(&sid).cloned();
                let Some(s) = s else { return Ok(()) };
                let mut m = m;
                m.advance(5);
                if !self.queue(&s, m, true) {
                    // more than its credit allows: this stream is closed, the connection stays
                    self.remove(sid);
                    close_slot(&s);
                    self.out.ctl(packet::close_frame(sid, CLOSE_THROTTLED));
                    M.close[CLOSE_THROTTLED as usize].bump();
                }
            }
            CONNECT => self.on_connect(sid, &m[5..]),
            packet::CLOSE => {
                if let Some(s) = self.remove(sid) {
                    close_slot(&s);
                }
            }
            _ => {} // CONTINUE or INFO after the handshake: ignored
        }
        Ok(())
    }

    fn on_handshake(&self, ty: u8, sid: u32, m: &[u8]) -> Result<(), &'static str> {
        // m[5] = the client's Wisp major version
        if ty == INFO && sid == 0 && m.len() >= 7 && m[5] == 2 {
            let challenge = self.challenge.borrow_mut().take();
            return match self.cfg.ext.check(&m[7..], challenge.as_deref()) {
                Ok(()) => {
                    self.out.ctl(packet::continue_frame(0, self.cfg.buffer));
                    self.state.set(State::Open);
                    Ok(())
                }
                Err(reason) => {
                    self.reject(reason);
                    Err("auth")
                }
            };
        }
        if ty == INFO && sid == 0 {
            self.reject(ext::CLOSE_INCOMPATIBLE);
            return Err("protocol_error");
        }
        if ty == packet::CLOSE && sid == 0 {
            self.out.ctl(packet::ws_close(1000));
            return Err("client_close");
        }
        if self.cfg.ext.auth_required() {
            self.reject(ext::CLOSE_AUTH_REQUIRED);
            return Err("auth");
        }
        Err(self.fail(1002))
    }

    /// Queue a client payload for its stream, counted first. false = over
    /// the hard cap (`capped`: Wisp streams, whose client has credit to keep to).
    fn queue(&self, s: &Rc<Stream>, body: BytesMut, capped: bool) -> bool {
        let n = body.len() as u64;
        if s.udp && s.pending.get() >= UDP_QUEUE {
            return true; // a datagram over the queue is dropped, as the network would
        }
        let pending = s.pending.get() + 1;
        let bytes = s.pending_bytes.get() + n;
        let buffer = s.granted.get().max(1);
        if capped && !s.udp && (bytes > PEND_HARD || pending > 4 * buffer.max(128) + 16) {
            return false;
        }
        s.pending.set(pending);
        s.pending_bytes.set(bytes);
        s.since.set(s.since.get() + 1);
        s.up_total.set(s.up_total.get() + n);
        M.buffered.add(n as i64);
        let first = s.up.borrow().is_empty();
        s.up.borrow_mut().push_back(body);
        if first {
            if s.udp || s.paced || s.target.borrow().is_none() {
                s.wake_task();
            } else {
                self.dirty.borrow_mut().push(s.clone());
            }
        }
        true
    }

    /// After a read: write each stream's new payloads to its target at once.
    fn flush_dirty(&self) {
        // the list goes back afterwards, so its allocation is reused read after read
        let mut dirty = std::mem::take(&mut *self.dirty.borrow_mut());
        for s in dirty.drain(..) {
            match s.flush_up(self) {
                Ok(true) => {}
                Ok(false) => s.wake_task(),
                Err(e) => {
                    s.up_failed.set(Some(e.kind()));
                    s.wake_task();
                }
            }
        }
        *self.dirty.borrow_mut() = dirty;
    }

    fn remove(&self, sid: u32) -> Option<Rc<Stream>> {
        self.slots.borrow_mut().remove(&sid)
    }

    /// The stream task is over: forget it, unless a new stream took its id.
    pub fn ended(&self, sid: u32, gen: u32) {
        let mut slots = self.slots.borrow_mut();
        if slots.get(&sid).is_some_and(|s| s.gen == gen) {
            slots.remove(&sid);
        }
    }

    fn refuse(&self, sid: u32, reason: u8, rule: &str, host: &str, port: u16) {
        self.refused.set(self.refused.get() + 1);
        self.out.ctl(packet::close_frame(sid, reason));
        M.close[reason as usize].bump();
        if self.cfg.log_streams {
            info!("refused ip={} dest={}:{} close=0x{:02x} rule={}", show(self.peer), host, port, reason, rule);
        }
    }

    fn on_connect(self: &Rc<Self>, sid: u32, body: &[u8]) {
        if sid == 0 || self.slots.borrow().contains_key(&sid) {
            return; // an invalid or duplicate id is ignored, the live stream stays
        }
        if body.len() < 3 {
            return self.refuse(sid, CLOSE_INVALID, "invalid", "-", 0);
        }
        let stype = body[0];
        let port = u16::from_le_bytes([body[1], body[2]]);
        let udp = stype == STREAM_UDP;
        let host = match std::str::from_utf8(&body[3..]) {
            Ok(h) if port != 0 && (stype == STREAM_TCP || udp) && policy::valid_host(h) => h.to_string(),
            _ => return self.refuse(sid, CLOSE_INVALID, "invalid", "-", port),
        };
        if let Err(reason) = self.open_stream(sid, host, port, udp, false) {
            debug!("stream {sid} refused: 0x{reason:02x}");
        }
    }

    /// Admit and start a stream. Err = it was refused (the refusal is already sent).
    fn open_stream(self: &Rc<Self>, sid: u32, host: String, port: u16, udp: bool, raw: bool) -> Result<(), u8> {
        let cfg = &self.cfg;
        if udp && (!cfg.udp || cfg.upstream.is_some()) {
            M.refuse_policy.bump();
            self.refuse(sid, CLOSE_BLOCKED, "udp", &host, port);
            return Err(CLOSE_BLOCKED);
        }
        if let Some(rule) = cfg.policy.as_ref().and_then(|p| p.refusal(udp, &host, port)) {
            M.refuse_policy.bump();
            self.refuse(sid, CLOSE_BLOCKED, rule, &host, port);
            return Err(CLOSE_BLOCKED);
        }
        if cfg.max_streams_per_conn > 0 && self.slots.borrow().len() >= cfg.max_streams_per_conn as usize {
            M.refuse_limit.bump();
            self.refuse(sid, CLOSE_THROTTLED, "max_streams_per_conn", &host, port);
            return Err(CLOSE_THROTTLED);
        }
        if cfg.mem_budget > 0 && M.buffered.get().max(0) as u64 > cfg.mem_budget {
            M.refuse_admit.bump();
            self.refuse(sid, CLOSE_THROTTLED, "admission", &host, port);
            return Err(CLOSE_THROTTLED);
        }
        if let (Some(r), Some(ip)) = (&cfg.stream_rate_per_ip, self.peer) {
            if !crate::engine().stream_rate.try_take(ip_key(ip), r, 1.0) {
                M.refuse_limit.bump();
                self.refuse(sid, CLOSE_THROTTLED, "stream_rate", &host, port);
                return Err(CLOSE_THROTTLED);
            }
        }
        M.connects.bump();
        M.streams.add(1);
        self.opened.set(self.opened.get() + 1);
        let gen = self.next_gen.get();
        self.next_gen.set(gen.wrapping_add(1));
        let s = Rc::new(Stream {
            sid,
            gen,
            udp,
            raw,
            up: RefCell::new(VecDeque::new()),
            pending: Cell::new(0),
            pending_bytes: Cell::new(0),
            since: Cell::new(0),
            granted: Cell::new(cfg.buffer),
            target: RefCell::new(None),
            up_wake: Cell::new(None),
            up_failed: Cell::new(None),
            client_closed: Cell::new(false),
            closed: Notify::new(),
            down_waiting: Cell::new(false),
            bulk: Cell::new(false),
            down: Cell::new(0),
            up_total: Cell::new(0),
            paced: cfg.upload_rate_per_stream.is_some(),
            task: RefCell::new(None),
        });
        let task = tokio::task::spawn_local(stream::run(self.clone(), s.clone(), host, port));
        *s.task.borrow_mut() = Some(task);
        self.slots.borrow_mut().insert(sid, s);
        Ok(())
    }
}

/// The client closed the stream: its queued data still goes to the target,
/// then the target connection closes. Nothing more goes to the client.
fn close_slot(s: &Stream) {
    s.client_closed.set(true);
    s.closed.notify_one();
    s.wake_task();
}

impl Drop for Stream {
    fn drop(&mut self) {
        let left = self.pending_bytes.get() as i64;
        if left > 0 {
            M.buffered.add(-left);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsproxy_targets() {
        assert_eq!(wsproxy_target("/wisp/example.com:443"), Some(("example.com".into(), 443)));
        assert_eq!(wsproxy_target("/p/[::1]:22?x"), Some(("::1".into(), 22)));
        assert_eq!(wsproxy_target("/wisp/example.com"), None);
        assert_eq!(wsproxy_target("/wisp/x:0"), None);
    }

    #[test]
    fn close_codes() {
        assert_eq!(echo_code(1000), 1000);
        assert_eq!(echo_code(1005), 1000);
        assert_eq!(echo_code(4001), 4001);
    }

    fn chunk(n: usize, fill: u8) -> Chunk {
        Chunk::Bytes(Bytes::from(vec![fill; n]))
    }

    fn written(out: &Out, limit: usize) -> Vec<u8> {
        let q = out.q.borrow();
        let mut sl = [IoSlice::new(&[]); BATCH_FRAMES];
        let (k, _) = Out::gather(&q, &mut sl);
        let all: Vec<u8> = sl[..k].iter().flat_map(|s| s.iter().copied()).collect();
        all[..limit.min(all.len())].to_vec()
    }

    #[test]
    fn partial_writes_keep_frames_whole_and_in_order() {
        let out = Out::new();
        assert!(out.data(chunk(10, 1), true));
        assert!(out.data(chunk(10, 2), true));
        // 15 bytes go out: frame 1 whole, 5 bytes of frame 2
        let first = written(&out, 15);
        out.advance(first.len());
        // a fast frame queued now must not cut into frame 2
        assert!(out.ctl(Bytes::from_static(&[9, 9])));
        let next = written(&out, 100);
        assert_eq!(next, [vec![2u8; 5], vec![9, 9]].concat());
        out.advance(next.len());
        assert!(out.q.borrow().is_empty());
        assert_eq!(out.q.borrow().bytes, 0);
    }

    #[test]
    fn the_budget_fills_and_drains() {
        let out = Out::new();
        while !out.full() {
            out.data(chunk(1 << 20, 0), false);
        }
        let n: usize = written(&out, usize::MAX).len();
        out.advance(n);
        assert!(!out.full());
        out.kill();
        assert!(!out.data(chunk(1, 0), false));
        assert_eq!(out.q.borrow().bytes, 0);
    }

    #[test]
    fn id_hash_spreads_high_bit_ids() {
        use std::hash::BuildHasher;
        let b = BuildHasherDefault::<IdHasher>::default();
        let low: std::collections::HashSet<u64> = (0..1024u32).map(|k| b.hash_one(k << 16) & 1023).collect();
        assert!(low.len() > 500, "{}", low.len());
    }
}
