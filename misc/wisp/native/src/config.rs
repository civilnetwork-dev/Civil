//! Options, as JSON from `configure()`: finalwisp's long option names with `_`
//! for `-` (`max_streams_per_conn`), lists as arrays (an entry may also hold
//! comma-separated values), sizes and rates as numbers or strings (`"4M"`,
//! `"10/20"`). Unknown names are an error. The `public` preset is finalwisp's,
//! minus the settings that only a standalone server has.
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::RwLock;
use serde::Deserialize;

use crate::dns::Dns;
use crate::ext::{self, Ext};
use crate::limits::{parse_rate, parse_size, Rate};
use crate::policy::{self, Cidr, Filter, Policy, PortRule, Rules};
use crate::upstream::{self, Upstream};

#[derive(Deserialize, Clone)]
#[serde(untagged)]
enum Val {
    Num(u64),
    Str(String),
}

impl Val {
    fn text(&self) -> String {
        match self {
            Val::Num(n) => n.to_string(),
            Val::Str(s) => s.clone(),
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Opts {
    preset: Option<String>,
    threads: Option<usize>,
    // limits
    connect_timeout: Option<u64>,
    drain_timeout: Option<u64>,
    max_conns: Option<u32>,
    max_streams_per_conn: Option<u32>,
    max_conns_per_ip: Option<u32>,
    stream_rate_per_ip: Option<Val>,
    conn_rate_per_ip: Option<Val>,
    stream_rate_per_dest: Option<Val>,
    stream_rate_per_dest_minute: Option<u32>,
    download_rate: Option<Val>,
    upload_rate_per_stream: Option<Val>,
    upload_rate: Option<Val>,
    upload_rate_per_ip: Option<Val>,
    dest_failfast: Option<bool>,
    // destinations
    allow_loopback: bool,
    allow_private: bool,
    no_udp: bool,
    allow_host: Vec<String>,
    block_host: Vec<String>,
    allow_ports: Vec<String>,
    block_ports: Vec<String>,
    allow_dest: Vec<String>,
    block_dest: Vec<String>,
    block_smtp: Option<bool>,
    no_direct_ip: bool,
    no_ipv6_targets: bool,
    allow_self: bool,
    allow_embedded_v4: bool,
    // auth
    auth_file: Option<String>,
    cert_auth_key: Vec<String>,
    motd: Option<String>,
    // upstream
    upstream: Option<String>,
    upstream_trust_dns: bool,
    // dns
    dns_threads: Option<usize>,
    dns_own: Option<bool>,
    dns_server: Vec<String>,
    // logs
    log_level: Option<String>,
    log_conns: bool,
    log_streams: bool,
    metrics_interval: Option<u64>,
    metrics_listen: Option<Val>,
    // memory
    mem_budget: Option<Val>,
    // advanced
    buffer: Option<u32>,
    graceful_close: bool,
    no_keepalive: bool,
    notsent_lowat: Option<u32>,
    no_prio: bool,
    no_credit_pace: bool,
    no_nofile_raise: bool,
}

pub struct Config {
    pub threads: usize,
    pub buffer: u32,
    pub connect_timeout: Duration,
    pub drain_timeout: Duration,
    pub max_conns: u32,
    pub max_streams_per_conn: u32,
    pub max_conns_per_ip: u32,
    pub stream_rate_per_ip: Option<Rate>,
    pub conn_rate_per_ip: Option<Rate>,
    pub stream_rate_per_dest: Option<Rate>,
    pub stream_rate_per_dest_minute: Option<Rate>,
    pub download_rate: Option<Rate>,
    pub upload_rate_per_stream: Option<Rate>,
    pub upload_rate: Option<Rate>,
    pub upload_rate_per_ip: Option<Rate>,
    pub dest_failfast: bool,
    pub udp: bool,
    pub policy: Option<Policy>,
    pub filter: Filter,
    pub ext: Ext,
    pub upstream: Option<Upstream>,
    pub dns: Dns,
    pub log_conns: bool,
    pub log_streams: bool,
    pub log_level: u8,
    pub metrics_interval: Option<Duration>,
    pub metrics_listen: Option<SocketAddr>,
    pub mem_budget: u64,
    pub graceful_close: bool,
    pub keepalive: bool,
    /// TCP_NOTSENT_LOWAT on client sockets (Linux, Android, macOS; conn::tune)
    #[cfg_attr(not(unix), allow(dead_code))]
    pub notsent_lowat: u32,
    pub prio: bool,
    pub credit_pace: bool,
    pub nofile_raise: bool,
    /// `block_host` entries that were not host names, skipped (a blocklist
    /// from elsewhere may hold some)
    pub skipped_hosts: usize,
}

fn entries(v: &[String]) -> impl Iterator<Item = &str> {
    v.iter().flat_map(|s| s.split(',')).map(str::trim).filter(|s| !s.is_empty())
}

fn rate(name: &str, v: &Option<Val>, sizes: bool, burst: impl Fn(f64) -> f64) -> Result<Option<Rate>, String> {
    match v {
        None => Ok(None),
        Some(v) => parse_rate(&v.text(), sizes, burst).map(Some).ok_or_else(|| format!("{name}: expected R or R/B")),
    }
}

fn bandwidth(name: &str, v: &Option<Val>) -> Result<Option<Rate>, String> {
    match v {
        None => Ok(None),
        Some(v) => {
            let r = parse_size(&v.text()).filter(|r| *r >= 16 << 10).ok_or_else(|| format!("{name}: expected a rate of 16K or more"))?;
            // a burst of 1/20 s keeps the pace smooth without a timer per packet
            Ok(Some(Rate { per_sec: r as f64, burst: (r as f64 / 20.0).max(65536.0) }))
        }
    }
}

fn socket_addr(s: &str, default_port: u16) -> Option<SocketAddr> {
    if let Ok(a) = s.parse::<SocketAddr>() {
        return Some(a);
    }
    s.parse::<IpAddr>().ok().map(|ip| SocketAddr::new(ip, default_port))
}

/// The memory the server plans to stay under when nothing is set: the cgroup
/// limit, else half the RAM (Linux; elsewhere no budget).
fn auto_budget() -> u64 {
    #[cfg(target_os = "linux")]
    {
        let read = |p: &str| std::fs::read_to_string(p).ok().and_then(|s| s.trim().parse::<u64>().ok());
        if let Some(v) = read("/sys/fs/cgroup/memory.max").or_else(|| read("/sys/fs/cgroup/memory/memory.limit_in_bytes")) {
            if v < 1 << 50 {
                return v;
            }
        }
        if let Ok(m) = std::fs::read_to_string("/proc/meminfo") {
            if let Some(kb) = m.lines().find_map(|l| l.strip_prefix("MemTotal:")).and_then(|r| r.trim().trim_end_matches("kB").trim().parse::<u64>().ok()) {
                return kb * 1024 / 2;
            }
        }
    }
    0
}

/// The interface addresses, minus loopback-class ones. A public address that
/// is not on an interface (cloud 1:1 NAT) is not here: block_dest it.
fn own_addrs() -> std::io::Result<Vec<IpAddr>> {
    let mut out: Vec<IpAddr> = Vec::new();
    for i in if_addrs::get_if_addrs()? {
        let ip = i.ip();
        if !policy::loopback_like(ip) && !out.contains(&ip) {
            out.push(ip);
        }
    }
    Ok(out)
}

pub fn build(json: &str) -> Result<Config, String> {
    let o: Opts = if json.trim().is_empty() || json.trim() == "null" {
        Opts::default()
    } else {
        serde_json::from_str(json).map_err(|e| format!("options: {e}"))?
    };
    let public = match o.preset.as_deref() {
        None | Some("none") => false,
        Some("public") => true,
        Some(p) => return Err(format!("preset {p:?}: the presets are public and none")),
    };

    let mut allow_hosts = Vec::new();
    for h in entries(&o.allow_host) {
        allow_hosts.push(policy::host_entry(h).map_err(|e| format!("allow_host {h:?}: {e}"))?);
    }
    // block_host is lenient: an IP address there goes to block_dest, anything
    // else that is no host name is skipped (and counted)
    let (mut block_hosts, mut block_dests, mut skipped_hosts) = (Vec::new(), Vec::new(), 0);
    for h in entries(&o.block_host) {
        match policy::host_entry(h) {
            Ok(e) => block_hosts.push(e),
            Err(_) => match Cidr::parse(h) {
                Some(c) => block_dests.push(c),
                None => skipped_hosts += 1,
            },
        }
    }
    let ports = |name: &str, v: &[String]| -> Result<Vec<PortRule>, String> {
        entries(v).map(|p| PortRule::parse(p).ok_or_else(|| format!("{name} {p:?}: expected [tcp:|udp:]N[-M]"))).collect()
    };
    let cidrs = |name: &str, v: &[String]| -> Result<Vec<Cidr>, String> {
        entries(v).map(|c| Cidr::parse(c).ok_or_else(|| format!("{name} {c:?}: expected an address or a CIDR range"))).collect()
    };
    let rules = Rules {
        allow_hosts,
        block_hosts,
        allow_ports: ports("allow_ports", &o.allow_ports)?,
        block_ports: ports("block_ports", &o.block_ports)?,
        block_smtp: o.block_smtp.unwrap_or(public),
        direct_ip: !o.no_direct_ip,
        ipv6: !o.no_ipv6_targets,
    };
    block_dests.extend(cidrs("block_dest", &o.block_dest)?);
    let own = if o.allow_self {
        Vec::new()
    } else {
        // without the own addresses the protection would be gone silently
        own_addrs().map_err(|e| format!("the interface addresses could not be read ({e}); set allow_self to go on without them"))?
    };
    let filter = Filter {
        allow_loopback: o.allow_loopback,
        allow_private: o.allow_private,
        allow_embedded: o.allow_embedded_v4,
        allow_self: o.allow_self,
        no_ipv6: o.no_ipv6_targets,
        own: own.into(),
        allow_dests: cidrs("allow_dest", &o.allow_dest)?.into(),
        block_dests: block_dests.into(),
    };

    let passwords = match &o.auth_file {
        None => Vec::new(),
        Some(p) => {
            let text = std::fs::read_to_string(p).map_err(|e| format!("auth_file {p}: {e}"))?;
            ext::parse_auth_file(&text).map_err(|e| format!("auth_file {p}: {e}"))?
        }
    };
    let mut keys = Vec::new();
    for p in &o.cert_auth_key {
        let pem = std::fs::read(p).map_err(|e| format!("cert_auth_key {p}: {e}"))?;
        keys.extend(ext::parse_key_pem(&pem).map_err(|e| format!("cert_auth_key {p}: {e}"))?);
    }
    let udp = !o.no_udp;
    let ext = Ext::new(udp, passwords, keys, o.motd.clone());

    let upstream = o.upstream.as_deref().map(upstream::parse_url).transpose()?;
    upstream::check_trust(upstream.as_ref(), o.upstream_trust_dns)?;

    let connect_timeout = Duration::from_secs(o.connect_timeout.unwrap_or(10).clamp(1, 86400));
    let mut servers = Vec::new();
    for s in entries(&o.dns_server) {
        let a = socket_addr(s, 53).ok_or_else(|| format!("dns_server {s:?}: expected IP[:PORT] ([addr]:port for IPv6)"))?;
        servers.push(a);
    }
    if servers.len() > 3 {
        return Err("dns_server: at most 3".into());
    }
    if o.dns_own == Some(false) && !servers.is_empty() {
        return Err("dns_own false and dns_server: dns_server needs the built-in resolver".into());
    }
    let dns = Dns::new(
        o.dns_threads.unwrap_or(16),
        o.dns_own.unwrap_or(public),
        &servers,
        o.no_ipv6_targets,
        connect_timeout,
    )?;

    let log_level = match o.log_level.as_deref() {
        None => crate::log::INFO,
        Some(l) => crate::log::parse_level(l).ok_or_else(|| format!("log_level {l:?}: error, warn, info or debug"))?,
    };
    let metrics_listen = match &o.metrics_listen {
        None => None,
        Some(v) => {
            let t = v.text();
            let a = match t.parse::<u16>() {
                Ok(p) => Some(SocketAddr::from(([127, 0, 0, 1], p))),
                Err(_) => t.parse::<SocketAddr>().ok(),
            };
            Some(a.ok_or_else(|| format!("metrics_listen {t:?}: expected [ADDR:]PORT"))?)
        }
    };
    let mem_budget = match &o.mem_budget {
        None => auto_budget(),
        Some(v) => parse_size(&v.text()).ok_or_else(|| "mem_budget: expected a size".to_string())?,
    };

    Ok(Config {
        threads: o.threads.unwrap_or_else(|| std::thread::available_parallelism().map_or(2, |n| n.get())).max(1),
        buffer: o.buffer.unwrap_or(128).max(1),
        connect_timeout,
        drain_timeout: Duration::from_secs(o.drain_timeout.unwrap_or(30).min(86400)),
        max_conns: o.max_conns.unwrap_or(0),
        max_streams_per_conn: o.max_streams_per_conn.unwrap_or(if public { 1024 } else { 0 }),
        max_conns_per_ip: o.max_conns_per_ip.unwrap_or(0),
        stream_rate_per_ip: rate("stream_rate_per_ip", &o.stream_rate_per_ip, false, |r| 2.0 * r)?,
        conn_rate_per_ip: rate("conn_rate_per_ip", &o.conn_rate_per_ip, false, |r| 2.0 * r)?,
        stream_rate_per_dest: rate("stream_rate_per_dest", &o.stream_rate_per_dest, false, |r| 2.0 * r)?,
        stream_rate_per_dest_minute: o
            .stream_rate_per_dest_minute
            .filter(|n| *n > 0)
            .map(|n| Rate { per_sec: n as f64 / 60.0, burst: n as f64 }),
        download_rate: bandwidth("download_rate", &o.download_rate)?,
        upload_rate_per_stream: bandwidth("upload_rate_per_stream", &o.upload_rate_per_stream)?,
        upload_rate: rate("upload_rate", &o.upload_rate, true, |r| r.max(16384.0))?,
        upload_rate_per_ip: rate("upload_rate_per_ip", &o.upload_rate_per_ip, true, |r| r.max(16384.0))?,
        dest_failfast: o.dest_failfast.unwrap_or(public),
        udp,
        policy: Policy::new(&rules),
        filter,
        ext,
        upstream,
        dns,
        log_conns: o.log_conns,
        log_streams: o.log_streams,
        log_level,
        metrics_interval: o.metrics_interval.filter(|s| *s > 0).map(Duration::from_secs),
        metrics_listen,
        mem_budget,
        graceful_close: o.graceful_close,
        keepalive: !o.no_keepalive,
        notsent_lowat: o.notsent_lowat.unwrap_or(131072),
        prio: !o.no_prio,
        credit_pace: !o.no_credit_pace,
        nofile_raise: !o.no_nofile_raise,
        skipped_hosts,
    })
}

static CURRENT: RwLock<Option<Arc<Config>>> = RwLock::new(None);

/// The config new connections use: the last one `configure()` set, or the defaults.
pub fn current() -> Arc<Config> {
    if let Some(c) = CURRENT.read().as_ref() {
        return c.clone();
    }
    let mut w = CURRENT.write();
    w.get_or_insert_with(|| Arc::new(build("").expect("the default options are valid"))).clone()
}

pub fn set(c: Config) -> Arc<Config> {
    let c = Arc::new(c);
    *CURRENT.write() = Some(c.clone());
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(json: &str) -> Result<Config, String> {
        build(json)
    }

    #[test]
    fn defaults_and_preset() {
        let d = cfg("{\"allow_self\":true}").unwrap();
        assert_eq!((d.buffer, d.max_streams_per_conn, d.dest_failfast), (128, 0, false));
        assert!(d.policy.is_none());
        let p = cfg("{\"preset\":\"public\",\"allow_self\":true}").unwrap();
        assert_eq!((p.max_streams_per_conn, p.dest_failfast), (1024, true));
        assert_eq!(p.policy.as_ref().unwrap().refusal(false, "smtp.example", 25), Some("ports"));
        let undo = cfg("{\"preset\":\"public\",\"block_smtp\":false,\"max_streams_per_conn\":0,\"dns_own\":false,\"allow_self\":true}").unwrap();
        assert!(undo.policy.is_none() && undo.max_streams_per_conn == 0);
    }

    #[test]
    fn errors_name_the_option() {
        for (json, want) in [
            ("{\"nope\":1}", "unknown field"),
            ("{\"preset\":\"x\"}", "preset"),
            ("{\"allow_host\":[\"*.a.com\"],\"allow_self\":true}", "allow_host"),
            ("{\"block_ports\":[\"tcp:0\"],\"allow_self\":true}", "block_ports"),
            ("{\"stream_rate_per_ip\":\"x\",\"allow_self\":true}", "stream_rate_per_ip"),
            ("{\"download_rate\":100,\"allow_self\":true}", "download_rate"),
            ("{\"upstream\":\"socks5h://x\",\"allow_self\":true}", "upstream_trust_dns"),
            ("{\"log_level\":\"loud\",\"allow_self\":true}", "log_level"),
        ] {
            let e = cfg(json).err().unwrap_or_default();
            assert!(e.contains(want), "{json}: {e}");
        }
    }

    #[test]
    fn lenient_block_host() {
        let c = cfg("{\"block_host\":[\"bad.example,0.0.0.0\",\"x y\",\"10.0.0.0/8\"],\"allow_self\":true}").unwrap();
        assert_eq!(c.skipped_hosts, 1);
        assert_eq!(c.policy.as_ref().unwrap().refusal(false, "www.bad.example", 443), Some("block_host"));
        assert_eq!(c.filter.refusal("0.0.0.0".parse().unwrap()), Some("block_dest"));
    }

    #[test]
    fn sizes_rates_and_addresses() {
        let c = cfg("{\"upload_rate\":\"1M/2M\",\"download_rate\":\"8M\",\"metrics_listen\":9100,\"dns_server\":[\"10.0.0.53\",\"[::1]:5353\"],\"mem_budget\":\"1G\",\"allow_self\":true}").unwrap();
        assert_eq!(c.upload_rate, Some(Rate { per_sec: 1048576.0, burst: 2097152.0 }));
        assert_eq!(c.download_rate.unwrap().per_sec, 8388608.0);
        assert_eq!(c.metrics_listen, Some("127.0.0.1:9100".parse().unwrap()));
        assert_eq!(c.mem_budget, 1 << 30);
    }
}
