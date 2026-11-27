#![deny(clippy::all)]
//! A Wisp server engine for any JavaScript runtime with Node-API (Node.js,
//! Bun, Deno) on any OS, after finalwisp
//! (https://github.com/theogbob/finalwisp): Wisp v1 and v2 with UDP, password
//! and key authentication and MOTD, finalwisp's destination policy, limits,
//! upstream proxy, resolvers, logs and metrics, on one thread per core
//! (rt.rs).
//!
//! The engine takes the public port itself (`listen`, front.rs): it relays
//! each connection to the host's HTTP server on a loopback port, and takes a
//! connection over when the host calls `takeover` for a Wisp upgrade, so no
//! JavaScript runs in the data path on any runtime. A host that keeps its
//! own listener hands upgrades over as a file descriptor (`adopt`, Node.js on
//! Unix) or through the private bridge listener (`ticket` + `bridgeAddress`),
//! where the host copies raw bytes.

mod bridge;
mod config;
mod conn;
mod crypto;
mod dns;
mod ext;
mod front;
mod limits;
mod log;
mod metrics;
mod packet;
mod policy;
mod rates;
mod rt;
#[cfg(any(target_os = "linux", target_os = "android"))]
mod splice;
mod stream;
mod upstream;
mod ws;

use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use napi::bindgen_prelude::*;
use napi_derive::napi;
use parking_lot::Mutex;
use tokio::runtime::Runtime;
use tokio::sync::watch;
use tokio::task::JoinHandle;

use crate::limits::{ConnTable, DestHealth, IpKey, Keyed};
use crate::log::{info, warning};

pub struct Engine {
    pub conns: ConnTable,
    pub conn_rate: Keyed<IpKey>,
    pub stream_rate: Keyed<IpKey>,
    pub ip_upload: Keyed<IpKey>,
    pub dest_rate: Keyed<SocketAddr>,
    pub dest_minute: Keyed<SocketAddr>,
    pub failfast: DestHealth,
    pub tickets: bridge::Tickets,
    /// 0 run, 1 drain (idle connections close, no new ones), 2 close everything
    pub stop: watch::Sender<u8>,
    bridge: Mutex<Option<bridge::Addr>>,
    extras: Mutex<Extras>,
}

#[derive(Default)]
struct Extras {
    metrics: Option<(SocketAddr, JoinHandle<()>)>,
    interval: Option<(Duration, JoinHandle<()>)>,
    nofile_raised: bool,
}

impl Engine {
    pub fn stopping(&self) -> bool {
        *self.stop.borrow() > 0
    }
}

static ENGINE: LazyLock<Engine> = LazyLock::new(|| Engine {
    conns: ConnTable::default(),
    conn_rate: Keyed::default(),
    stream_rate: Keyed::default(),
    ip_upload: Keyed::default(),
    dest_rate: Keyed::default(),
    dest_minute: Keyed::default(),
    failfast: DestHealth::default(),
    tickets: bridge::Tickets::default(),
    stop: watch::channel(0).0,
    bridge: Mutex::new(None),
    extras: Mutex::new(Extras::default()),
});

pub fn engine() -> &'static Engine {
    &ENGINE
}

/// The engine's own runtime: listeners, the bridge, metrics and shutdown.
/// Connections run on the workers (rt.rs).
static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .thread_name("wisp-io")
        .build()
        .expect("failed to build the tokio runtime")
});

fn io() -> &'static Runtime {
    &RUNTIME
}

/// Start the workers, `threads` of them (default: one per CPU), once; how
/// many run.
fn workers(threads: Option<usize>) -> usize {
    rt::start(threads.unwrap_or_else(|| std::thread::available_parallelism().map_or(2, |n| n.get())))
}

/// Raise the soft open-file limit to the hard one (at most 1048576), as
/// finalwisp does: every stream is a file descriptor of this process.
#[cfg(unix)]
fn raise_nofile() {
    let mut rl = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut rl) } != 0 {
        return;
    }
    let target = rl.rlim_max.min(1 << 20);
    if rl.rlim_cur < target {
        rl.rlim_cur = target;
        if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &rl) } != 0 {
            warning!("could not raise the open-file limit to {target}");
        }
    }
}

#[cfg(not(unix))]
fn raise_nofile() {}

/// Validate and apply options (JSON, see config.rs). New connections use
/// them; open ones keep the options they started with. Throws on a bad
/// option, naming it, and then nothing changes.
#[napi]
pub fn configure(options_json: String) -> Result<()> {
    let asked = serde_json::from_str::<serde_json::Value>(&options_json)
        .ok()
        .and_then(|v| v.get("threads").and_then(|t| t.as_u64()))
        .map(|t| t as usize);
    let _g = io().enter();
    let cfg = config::build(&options_json).map_err(Error::from_reason)?;
    let running = workers(Some(cfg.threads));
    if asked.is_some() && cfg.threads != running {
        warning!("threads: the engine already runs {running} threads; a restart applies the new number");
    }
    let mut extras = engine().extras.lock();
    let listener = match cfg.metrics_listen {
        Some(a) if extras.metrics.as_ref().is_none_or(|(old, _)| *old != a) => {
            let l = std::net::TcpListener::bind(a).map_err(|e| Error::from_reason(format!("metrics_listen {a}: {e}")))?;
            l.set_nonblocking(true).map_err(|e| Error::from_reason(e.to_string()))?;
            Some((a, tokio::net::TcpListener::from_std(l).map_err(|e| Error::from_reason(e.to_string()))?))
        }
        _ => None,
    };
    log::set_level(cfg.log_level);
    if cfg.nofile_raise && !extras.nofile_raised {
        raise_nofile();
        extras.nofile_raised = true;
    }
    if let Some((a, l)) = listener {
        if let Some((_, old)) = extras.metrics.take() {
            old.abort();
        }
        extras.metrics = Some((a, tokio::spawn(metrics::serve(l))));
        info!("metrics on http://{a}/metrics");
    } else if cfg.metrics_listen.is_none() {
        if let Some((_, old)) = extras.metrics.take() {
            old.abort();
        }
    }
    match cfg.metrics_interval {
        Some(d) if extras.interval.as_ref().is_none_or(|(old, _)| *old != d) => {
            if let Some((_, old)) = extras.interval.take() {
                old.abort();
            }
            extras.interval = Some((
                d,
                tokio::spawn(async move {
                    loop {
                        tokio::time::sleep(d).await;
                        info!("{}", metrics::line());
                    }
                }),
            ));
        }
        None => {
            if let Some((_, old)) = extras.interval.take() {
                old.abort();
            }
        }
        _ => {}
    }
    if cfg.skipped_hosts > 0 {
        info!("block_host: skipped {} entries that are not host names", cfg.skipped_hosts);
    }
    if let Some(u) = &cfg.upstream {
        info!("every TCP stream goes through {}", u.shown);
    }
    config::set(cfg);
    Ok(())
}

#[napi(object)]
pub struct BridgeAddress {
    /// a Unix socket path (Unix)
    pub path: Option<String>,
    /// a loopback address and port (Windows)
    pub host: Option<String>,
    pub port: Option<u32>,
}

/// Where to connect for the bridge; starts its listener on first use. The
/// result fits `net.connect()`.
#[napi]
pub fn bridge_address() -> Result<BridgeAddress> {
    let mut b = engine().bridge.lock();
    let a = match &*b {
        Some(a) => a.clone(),
        None => {
            let _g = io().enter();
            let a = bridge::start().map_err(|e| Error::from_reason(format!("bridge: {e}")))?;
            *b = Some(a.clone());
            a
        }
    };
    Ok(match a {
        bridge::Addr::Path(p) => BridgeAddress { path: Some(p), host: None, port: None },
        bridge::Addr::Port(p) => BridgeAddress { path: None, host: Some("127.0.0.1".into()), port: Some(p as u32) },
    })
}

/// A one-time ticket for one bridge connection, which must send it first.
/// `metaJson`: `{ ip, key, protocol, path }` of the upgrade request (`key` is
/// Sec-WebSocket-Key, `protocol` the Sec-WebSocket-Protocol header).
#[napi]
pub fn ticket(meta_json: String) -> Result<Buffer> {
    let meta: conn::Meta = serde_json::from_str(&meta_json).map_err(|e| Error::from_reason(format!("ticket: {e}")))?;
    let t = engine().tickets.issue(meta).ok_or_else(|| Error::from_reason("ticket: the system random generator failed"))?;
    Ok(Buffer::from(t.to_vec()))
}

/// Take over an upgrade's socket (Unix): the engine duplicates `fd`, so the
/// caller destroys its own socket afterwards. `head` = bytes read after the
/// request. Stop the caller reading before this call.
#[napi]
pub fn adopt(fd: i32, head: Buffer, meta_json: String) -> Result<()> {
    let meta: conn::Meta = serde_json::from_str(&meta_json).map_err(|e| Error::from_reason(format!("adopt: {e}")))?;
    adopt_fd(fd, bytes::Bytes::copy_from_slice(&head), meta)
}

#[cfg(unix)]
fn adopt_fd(fd: i32, head: bytes::Bytes, meta: conn::Meta) -> Result<()> {
    use std::os::fd::FromRawFd;
    let dup = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0) };
    if dup < 0 {
        return Err(Error::from_reason(format!("adopt: dup failed: {}", std::io::Error::last_os_error())));
    }
    // SAFETY: dup is a fresh descriptor this function owns from here on.
    let s = unsafe { std::net::TcpStream::from_raw_fd(dup) };
    s.set_nonblocking(true).map_err(|e| Error::from_reason(format!("adopt: {e}")))?;
    conn::tune(socket2::SockRef::from(&s), &config::current());
    rt::spawn(move || async move {
        match tokio::net::TcpStream::from_std(s) {
            Ok(s) => conn::serve(s, head, meta).await,
            Err(e) => warning!("adopt: {e}"),
        }
    });
    Ok(())
}

#[cfg(not(unix))]
fn adopt_fd(_fd: i32, _head: bytes::Bytes, _meta: conn::Meta) -> Result<()> {
    Err(Error::from_reason("adopt: not supported on this platform; use the bridge"))
}

/// Prometheus text exposition of the engine's counters.
#[napi]
pub fn metrics() -> String {
    metrics::prometheus()
}

/// Take the public port (front.rs). `optionsJson`: `{ port, host?, forward? }`;
/// `forward` = the port of the host's HTTP server on 127.0.0.1 (or `{ host,
/// port }`): every connection is relayed there until `takeover`. Without
/// `forward` the engine answers every WebSocket upgrade as Wisp itself. The
/// port it listens on (useful with `port: 0`).
#[napi]
pub fn listen(options_json: String) -> Result<u32> {
    let _g = io().enter();
    workers(None);
    front::listen(&options_json).map(u32::from).map_err(Error::from_reason)
}

/// The front door relayed this connection (the host sees `remotePort` =
/// `port`): serve it as Wisp from now on. `head` = bytes after the upgrade
/// request; destroy the socket afterwards. false = not a relayed connection
/// (use `adopt` or the bridge).
#[napi]
pub fn takeover(port: u32, head: Buffer, meta_json: String) -> Result<bool> {
    let meta: conn::Meta = serde_json::from_str(&meta_json).map_err(|e| Error::from_reason(format!("takeover: {e}")))?;
    let Ok(port) = u16::try_from(port) else { return Ok(false) };
    Ok(front::takeover(port, bytes::Bytes::copy_from_slice(&head), meta))
}

/// The client address of a relayed connection (the host sees `remotePort` =
/// `port`), or null.
#[napi]
pub fn front_peer(port: u32) -> Option<String> {
    u16::try_from(port).ok().and_then(front::peer).map(|ip| ip.to_string())
}

pub struct Shutdown {
    drain: Duration,
}

impl Task for Shutdown {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        let e = engine();
        let drain = self.drain;
        e.stop.send_replace(1);
        io().block_on(async move {
            let open = || e.conns.total.load(Ordering::Acquire);
            let deadline = Instant::now() + drain;
            while open() > 0 && Instant::now() < deadline {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            e.stop.send_replace(2);
            let end = Instant::now() + Duration::from_secs(2);
            while open() > 0 && Instant::now() < end {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        Ok(())
    }

    fn resolve(&mut self, _env: Env, _output: ()) -> Result<()> {
        Ok(())
    }
}

/// Stop taking connections, let open ones go on for `drainSeconds` (default
/// `drain_timeout`), then close them. Runs off the JavaScript thread, so a
/// bridge's copying goes on meanwhile.
#[napi]
pub fn shutdown(drain_seconds: Option<u32>) -> AsyncTask<Shutdown> {
    let drain = drain_seconds.map_or_else(|| config::current().drain_timeout, |s| Duration::from_secs(s as u64));
    AsyncTask::new(Shutdown { drain })
}
