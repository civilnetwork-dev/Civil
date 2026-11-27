//! Options, as JSON: the names and forms of ../../native/src/config.rs
//! (finalwisp's long option names with `_` for `-`), so one options object
//! configures either engine. Unknown names are an error. Options only a native
//! server has (`threads`, `dns_threads`, `notsent_lowat`, `no_nofile_raise`)
//! are accepted and change nothing. The browser reads no files: `auth` holds
//! the `user:password` lines `auth_file` would, and `cert_auth_key` entries
//! are PEM text. The engine cannot list the machine's interface addresses, so
//! `allow_self` changes nothing: block_dest a public address of your own.
use std::net::{IpAddr, SocketAddr};

use serde::Deserialize;

use crate::ext::{self, Ext};
use crate::policy::{self, Cidr, Filter, Policy, PortRule, Rules};
use crate::rates::{parse_rate, parse_size, Rate};
use crate::upstream::{self, Upstream};

pub const ERROR: u8 = 0;
pub const WARN: u8 = 1;
pub const INFO: u8 = 2;
pub const DEBUG: u8 = 3;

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
    auth: Option<String>,
    auth_file: Option<String>,
    cert_auth_key: Vec<String>,
    motd: Option<String>,
    // upstream
    upstream: Option<String>,
    upstream_trust_dns: bool,
    // dns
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
    no_prio: bool,
    no_credit_pace: bool,
    // native only: accepted so one options object fits both engines
    threads: Option<usize>,
    dns_threads: Option<usize>,
    notsent_lowat: Option<u32>,
    no_nofile_raise: bool,
}

pub struct Config {
    pub buffer: u32,
    /// milliseconds
    pub connect_timeout: f64,
    pub drain_timeout: f64,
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
    pub dns_servers: Vec<SocketAddr>,
    pub no_ipv6: bool,
    pub log_conns: bool,
    pub log_streams: bool,
    pub log_level: u8,
    pub metrics_interval: Option<f64>,
    pub metrics_listen: Option<SocketAddr>,
    pub mem_budget: u64,
    pub graceful_close: bool,
    pub keepalive: bool,
    pub prio: bool,
    pub credit_pace: bool,
    /// `block_host` entries that were not host names, skipped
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

pub fn parse_level(s: &str) -> Option<u8> {
    match s {
        "error" => Some(ERROR),
        "warn" => Some(WARN),
        "info" => Some(INFO),
        "debug" => Some(DEBUG),
        _ => None,
    }
}

fn rules_and_filter(o: &Opts, public: bool) -> Result<(Rules, Filter, usize), String> {
    let mut allow_hosts = Vec::new();
    for h in entries(&o.allow_host) {
        allow_hosts.push(policy::host_entry(h).map_err(|e| format!("allow_host {h:?}: {e}"))?);
    }
    // block_host is lenient: an IP address there goes to block_dest, anything
    // else that is no host name is skipped (and counted)
    let (mut block_hosts, mut block_dests, mut skipped) = (Vec::new(), Vec::new(), 0);
    for h in entries(&o.block_host) {
        match policy::host_entry(h) {
            Ok(e) => block_hosts.push(e),
            Err(_) => match Cidr::parse(h) {
                Some(c) => block_dests.push(c),
                None => skipped += 1,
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
    let filter = Filter {
        allow_loopback: o.allow_loopback,
        allow_private: o.allow_private,
        allow_embedded: o.allow_embedded_v4,
        allow_self: o.allow_self,
        no_ipv6: o.no_ipv6_targets,
        own: Box::new([]),
        allow_dests: cidrs("allow_dest", &o.allow_dest)?.into(),
        block_dests: block_dests.into(),
    };
    Ok((rules, filter, skipped))
}

fn auth(o: &Opts) -> Result<Ext, String> {
    if o.auth_file.is_some() {
        return Err("auth_file: the browser engine reads no files; put the user:password lines in auth".into());
    }
    let passwords = match &o.auth {
        None => Vec::new(),
        Some(text) => ext::parse_auth_file(text).map_err(|e| format!("auth: {e}"))?,
    };
    let mut keys = Vec::new();
    for (i, pem) in o.cert_auth_key.iter().enumerate() {
        if !pem.contains("-----BEGIN") {
            return Err(format!("cert_auth_key {}: PEM text (the browser engine reads no files)", i + 1));
        }
        keys.extend(ext::parse_key_pem(pem.as_bytes()).map_err(|e| format!("cert_auth_key {}: {e}", i + 1))?);
    }
    Ok(Ext::new(!o.no_udp, passwords, keys, o.motd.clone()))
}

fn dns_servers(o: &Opts, upstream: Option<&Upstream>) -> Result<Vec<SocketAddr>, String> {
    let mut servers = Vec::new();
    for s in entries(&o.dns_server) {
        servers.push(socket_addr(s, 53).ok_or_else(|| format!("dns_server {s:?}: expected IP[:PORT] ([addr]:port for IPv6)"))?);
    }
    if servers.len() > 3 {
        return Err("dns_server: at most 3".into());
    }
    if o.dns_own == Some(false) && !servers.is_empty() {
        return Err("dns_own false and dns_server: dns_server needs the built-in resolver".into());
    }
    if upstream.is_some_and(|u| !u.remote_dns) && servers.is_empty() {
        // the proxy is told an address, and the browser's resolver gives none without connecting
        return Err("upstream: the browser engine needs dns_server to look the targets up for the proxy".into());
    }
    Ok(servers)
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
    let (rules, filter, skipped_hosts) = rules_and_filter(&o, public)?;
    let ext = auth(&o)?;
    let upstream = o.upstream.as_deref().map(upstream::parse_url).transpose()?;
    upstream::check_trust(upstream.as_ref(), o.upstream_trust_dns)?;
    let dns_servers = dns_servers(&o, upstream.as_ref())?;
    let log_level = match o.log_level.as_deref() {
        None => INFO,
        Some(l) => parse_level(l).ok_or_else(|| format!("log_level {l:?}: error, warn, info or debug"))?,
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
        None => 0,
        Some(v) => parse_size(&v.text()).ok_or_else(|| "mem_budget: expected a size".to_string())?,
    };
    let _native_only = (o.threads, o.dns_threads, o.notsent_lowat, o.no_nofile_raise);
    Ok(Config {
        buffer: o.buffer.unwrap_or(128).max(1),
        connect_timeout: o.connect_timeout.unwrap_or(10).clamp(1, 86400) as f64 * 1000.0,
        drain_timeout: o.drain_timeout.unwrap_or(30).min(86400) as f64 * 1000.0,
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
        udp: !o.no_udp,
        policy: Policy::new(&rules),
        filter,
        ext,
        upstream,
        dns_servers,
        no_ipv6: o.no_ipv6_targets,
        log_conns: o.log_conns,
        log_streams: o.log_streams,
        log_level,
        metrics_interval: o.metrics_interval.filter(|s| *s > 0).map(|s| s as f64 * 1000.0),
        metrics_listen,
        mem_budget,
        graceful_close: o.graceful_close,
        keepalive: !o.no_keepalive,
        prio: !o.no_prio,
        credit_pace: !o.no_credit_pace,
        skipped_hosts,
    })
}

impl Config {
    /// What the host needs to know, for engine.ts.
    pub fn host_json(&self) -> String {
        serde_json::json!({
            "connect_timeout": self.connect_timeout,
            "drain_timeout": self.drain_timeout,
            "keepalive": self.keepalive,
            "graceful_close": self.graceful_close,
            "metrics_interval": self.metrics_interval,
            "metrics_listen": self.metrics_listen.map(|a| a.to_string()),
            "dns_servers": self.dns_servers.iter().map(|a| a.to_string()).collect::<Vec<_>>(),
            "log_level": self.log_level,
            "upstream": self.upstream.as_ref().map(|u| u.shown.clone()),
            "skipped_hosts": self.skipped_hosts,
        })
        .to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_preset() {
        let d = build("").unwrap();
        assert_eq!((d.buffer, d.max_streams_per_conn, d.dest_failfast), (128, 0, false));
        assert!(d.policy.is_none());
        let p = build(r#"{"preset":"public","threads":4}"#).unwrap();
        assert_eq!((p.max_streams_per_conn, p.dest_failfast), (1024, true));
        assert_eq!(p.policy.as_ref().unwrap().refusal(false, "smtp.example", 25), Some("ports"));
    }

    #[test]
    fn errors_name_the_option() {
        for (json, want) in [
            (r#"{"nope":1}"#, "unknown field"),
            (r#"{"preset":"x"}"#, "preset"),
            (r#"{"allow_host":["*.a.com"]}"#, "allow_host"),
            (r#"{"block_ports":["tcp:0"]}"#, "block_ports"),
            (r#"{"download_rate":100}"#, "download_rate"),
            (r#"{"upstream":"socks5h://x"}"#, "upstream_trust_dns"),
            (r#"{"upstream":"socks5://x"}"#, "dns_server"),
            (r#"{"auth_file":"/etc/wisp"}"#, "auth_file"),
            (r#"{"cert_auth_key":["key.pem"]}"#, "cert_auth_key"),
            (r#"{"log_level":"loud"}"#, "log_level"),
        ] {
            let e = build(json).err().unwrap_or_default();
            assert!(e.contains(want), "{json}: {e}");
        }
    }

    #[test]
    fn auth_text_and_dns() {
        let c = build(r#"{"auth":"alice:pw\n","dns_server":["1.1.1.1","[2606:4700::1111]:5353"],"metrics_listen":9100}"#).unwrap();
        assert!(c.ext.auth_required());
        assert_eq!(c.dns_servers[1], "[2606:4700::1111]:5353".parse().unwrap());
        assert!(c.host_json().contains("\"metrics_listen\":\"127.0.0.1:9100\""));
    }
}
