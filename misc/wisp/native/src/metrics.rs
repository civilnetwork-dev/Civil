//! Counters and gauges, read as Prometheus text (`metrics()`, `metrics_listen`)
//! or as one log line (`metrics_interval`).
//!
//! Each counter is split into cache-line-sized shards, one per thread (mod
//! `SHARDS`), summed on read. One shared atomic per counter made every worker
//! thread bounce the same cache lines on every packet.
use std::fmt::Write as _;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering::Relaxed};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const SHARDS: usize = 16;

#[repr(align(64))]
struct Shard(AtomicI64);

#[inline]
fn shard() -> usize {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    thread_local!(static S: usize = NEXT.fetch_add(1, Relaxed) % SHARDS);
    S.with(|s| *s)
}

struct Sharded([Shard; SHARDS]);

impl Sharded {
    const fn new() -> Sharded {
        Sharded([const { Shard(AtomicI64::new(0)) }; SHARDS])
    }
    #[inline]
    fn add(&self, n: i64) {
        self.0[shard()].0.fetch_add(n, Relaxed);
    }
    fn sum(&self) -> i64 {
        self.0.iter().map(|s| s.0.load(Relaxed)).sum()
    }
}

pub struct Counter(Sharded);

impl Counter {
    pub const fn new() -> Counter {
        Counter(Sharded::new())
    }
    #[inline]
    pub fn bump(&self) {
        self.0.add(1);
    }
    #[inline]
    pub fn add(&self, n: u64) {
        self.0.add(n as i64);
    }
    pub fn get(&self) -> u64 {
        self.0.sum() as u64
    }
}

pub struct Gauge(Sharded);

impl Gauge {
    pub const fn new() -> Gauge {
        Gauge(Sharded::new())
    }
    #[inline]
    pub fn add(&self, n: i64) {
        self.0.add(n);
    }
    pub fn get(&self) -> i64 {
        self.0.sum()
    }
}

pub struct Metrics {
    pub accepted: Counter,
    pub refuse_conns: Counter,
    pub refuse_ip_conns: Counter,
    pub refuse_ip_connrate: Counter,
    pub connections: Gauge,
    pub streams: Gauge,
    pub connects: Counter,
    pub opened: Counter,
    pub refuse_policy: Counter,
    pub refuse_limit: Counter,
    pub refuse_admit: Counter,
    pub refuse_dest_dead: Counter,
    pub upstream_fail: Counter,
    pub dns_lookups: Counter,
    pub dns_hits: Counter,
    pub dns_fail: Counter,
    pub bytes_up: Counter,
    pub bytes_down: Counter,
    /// bytes queued for clients and for targets, not yet written
    pub buffered: Gauge,
    pub close: [Counter; 256],
}

pub static M: Metrics = Metrics {
    accepted: Counter::new(),
    refuse_conns: Counter::new(),
    refuse_ip_conns: Counter::new(),
    refuse_ip_connrate: Counter::new(),
    connections: Gauge::new(),
    streams: Gauge::new(),
    connects: Counter::new(),
    opened: Counter::new(),
    refuse_policy: Counter::new(),
    refuse_limit: Counter::new(),
    refuse_admit: Counter::new(),
    refuse_dest_dead: Counter::new(),
    upstream_fail: Counter::new(),
    dns_lookups: Counter::new(),
    dns_hits: Counter::new(),
    dns_fail: Counter::new(),
    bytes_up: Counter::new(),
    bytes_down: Counter::new(),
    buffered: Gauge::new(),
    close: [const { Counter::new() }; 256],
};

fn put(out: &mut String, name: &str, kind: &str, help: &str, value: i128) {
    let _ = write!(out, "# HELP wisp_{name} {help}\n# TYPE wisp_{name} {kind}\nwisp_{name} {value}\n");
}

/// Prometheus text exposition format 0.0.4.
pub fn prometheus() -> String {
    let m = &M;
    let mut o = String::with_capacity(4096);
    let c = |o: &mut String, name: &str, help: &str, v: &Counter| put(o, name, "counter", help, v.get() as i128);
    let g = |o: &mut String, name: &str, help: &str, v: &Gauge| put(o, name, "gauge", help, v.get() as i128);
    c(&mut o, "accepted_total", "client connections upgraded to Wisp", &m.accepted);
    c(&mut o, "refuse_conns_total", "connections refused by max_conns", &m.refuse_conns);
    c(&mut o, "refuse_ip_conns_total", "connections refused by max_conns_per_ip", &m.refuse_ip_conns);
    c(&mut o, "refuse_ip_connrate_total", "connections refused by conn_rate_per_ip", &m.refuse_ip_connrate);
    g(&mut o, "connections", "open client connections", &m.connections);
    g(&mut o, "streams", "open streams", &m.streams);
    c(&mut o, "connects_total", "streams admitted to resolve and connect", &m.connects);
    c(&mut o, "opened_total", "streams whose target connection opened", &m.opened);
    c(&mut o, "refuse_policy_total", "CONNECTs refused by the destination policy", &m.refuse_policy);
    c(&mut o, "refuse_limit_total", "CONNECTs refused by a stream count or rate limit", &m.refuse_limit);
    c(&mut o, "refuse_admit_total", "CONNECTs refused over the memory budget", &m.refuse_admit);
    c(&mut o, "refuse_dest_dead_total", "CONNECTs refused by dest_failfast", &m.refuse_dest_dead);
    c(&mut o, "upstream_fail_total", "connects through the upstream proxy that failed", &m.upstream_fail);
    c(&mut o, "dns_lookups_total", "names looked up", &m.dns_lookups);
    c(&mut o, "dns_cache_hits_total", "names answered from the cache", &m.dns_hits);
    c(&mut o, "dns_fail_total", "lookups that failed or timed out", &m.dns_fail);
    c(&mut o, "upload_bytes_total", "bytes written to targets", &m.bytes_up);
    c(&mut o, "download_bytes_total", "bytes read from targets", &m.bytes_down);
    g(&mut o, "buffered_bytes", "bytes queued and not yet written", &m.buffered);
    o.push_str("# HELP wisp_close_total stream CLOSE packets sent to clients, by reason\n# TYPE wisp_close_total counter\n");
    for (reason, n) in m.close.iter().enumerate() {
        let n = n.get();
        if n > 0 {
            let _ = writeln!(o, "wisp_close_total{{reason=\"0x{reason:02x}\"}} {n}");
        }
    }
    o
}

/// The one line `metrics_interval` prints.
pub fn line() -> String {
    let m = &M;
    format!(
        "metrics conns={} streams={} accepted={} connects={} opened={} up={} down={} buffered={} refused_policy={} refused_limit={} refused_admit={}",
        m.connections.get(),
        m.streams.get(),
        m.accepted.get(),
        m.connects.get(),
        m.opened.get(),
        m.bytes_up.get(),
        m.bytes_down.get(),
        m.buffered.get(),
        m.refuse_policy.get(),
        m.refuse_limit.get(),
        m.refuse_admit.get(),
    )
}

/// `metrics_listen`: `GET /metrics` on its own listener, nothing else.
pub async fn serve(listener: TcpListener) {
    loop {
        let Ok((mut s, _)) = listener.accept().await else { continue };
        tokio::spawn(async move {
            let mut buf = vec![0u8; 4096];
            let mut n = 0;
            let read = tokio::time::timeout(std::time::Duration::from_secs(5), async {
                while n < buf.len() {
                    match s.read(&mut buf[n..]).await {
                        Ok(0) | Err(_) => return false,
                        Ok(k) => n += k,
                    }
                    if buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
                        return true;
                    }
                }
                false
            })
            .await;
            if !matches!(read, Ok(true)) {
                return;
            }
            let ok = buf[..n].starts_with(b"GET /metrics ") || buf[..n].starts_with(b"GET /metrics?");
            let (status, body, ty) = if ok {
                ("200 OK", prometheus(), "text/plain; version=0.0.4")
            } else {
                ("404 Not Found", "not found\n".to_string(), "text/plain")
            };
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {ty}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.write_all(body.as_bytes()).await;
            let _ = s.shutdown().await;
        });
    }
}
