//! Name lookups: the system resolver (getaddrinfo) or the built-in one
//! (`dns_own`, `dns_server`), at most `dns_threads` at once, with a cache that
//! also keeps "no such name" answers, and one lookup per name in flight however
//! many streams ask for it.
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use hickory_resolver::config::{ConnectionConfig, LookupIpStrategy, NameServerConfig, ResolverConfig, ResolverOpts};
use hickory_resolver::net::runtime::TokioRuntimeProvider;
use hickory_resolver::{Resolver, TokioResolver};
use parking_lot::Mutex;
use tokio::sync::{OnceCell, Semaphore};

use crate::metrics::M;

#[derive(Clone, Debug, PartialEq)]
pub enum Answer {
    Addrs(Arc<[IpAddr]>),
    /// the name has no address (NXDOMAIN, or no A / AAAA record): cached
    NoAddr,
    /// timeout, SERVFAIL, a refused query: not cached
    Fail,
}

const POSITIVE_TTL: Duration = Duration::from_secs(60);
const MIN_TTL: Duration = Duration::from_secs(5);
const MAX_TTL: Duration = Duration::from_secs(300);
const NEGATIVE_TTL: Duration = Duration::from_secs(10);
const CACHE_MAX: usize = 1 << 14;

/// One lookup in flight: every stream that asks for the name waits on it.
type Pending = Arc<OnceCell<(Answer, Duration)>>;

pub struct Dns {
    own: Option<TokioResolver>,
    slots: Arc<Semaphore>,
    v4_only: bool,
    wait: Duration,
    cache: Mutex<HashMap<Box<str>, (Answer, Instant)>>,
    inflight: Mutex<HashMap<Box<str>, Pending>>,
}

fn name_server(addr: SocketAddr) -> NameServerConfig {
    let (mut udp, mut tcp) = (ConnectionConfig::udp(), ConnectionConfig::tcp());
    (udp.port, tcp.port) = (addr.port(), addr.port());
    NameServerConfig::new(addr.ip(), true, vec![udp, tcp])
}

/// Families interleaved, the first address's family first, so a connect that
/// moves on to the next address tries the other family (Happy Eyeballs).
pub fn interleave(v: &mut Vec<IpAddr>) {
    let Some(first) = v.first().copied() else { return };
    let (a, b): (Vec<IpAddr>, Vec<IpAddr>) = v.iter().partition(|ip| ip.is_ipv6() == first.is_ipv6());
    v.clear();
    let (mut a, mut b) = (a.into_iter(), b.into_iter());
    loop {
        match (a.next(), b.next()) {
            (None, None) => break,
            (x, y) => v.extend(x.into_iter().chain(y)),
        }
    }
}

/// A literal the resolvers would answer without asking anyone: an IP
/// address (also IPv6 with a scope) or an inet_aton form such as `127.1`.
fn literal(host: &str) -> Option<IpAddr> {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Some(ip);
    }
    if let Some((addr, _scope)) = host.split_once('%') {
        if let Ok(ip) = addr.parse::<std::net::Ipv6Addr>() {
            return Some(IpAddr::V6(ip));
        }
    }
    let h = host.strip_suffix('.').unwrap_or(host);
    crate::policy::inet_aton(h).map(IpAddr::V4)
}

impl Dns {
    pub fn new(threads: usize, own: bool, servers: &[SocketAddr], v4_only: bool, wait: Duration) -> Result<Dns, String> {
        let own = if own || !servers.is_empty() {
            let mut opts = ResolverOpts::default();
            // each try waits up to 1.5 s, at most 3 tries: a name whose servers never answer is given up quickly
            opts.timeout = Duration::from_millis(1500);
            opts.attempts = 3;
            opts.ip_strategy = if v4_only { LookupIpStrategy::Ipv4Only } else { LookupIpStrategy::Ipv4AndIpv6 };
            let builder = if servers.is_empty() {
                Resolver::builder_tokio().map_err(|e| format!("dns_own: no system resolver configuration: {e}"))?
            } else {
                let config = ResolverConfig::from_name_servers(servers.iter().map(|a| name_server(*a)).collect());
                Resolver::builder_with_config(config, TokioRuntimeProvider::default())
            };
            Some(builder.with_options(opts).build().map_err(|e| format!("dns_own: {e}"))?)
        } else {
            None
        };
        Ok(Dns {
            own,
            slots: Arc::new(Semaphore::new(threads.max(1))),
            v4_only,
            wait,
            cache: Mutex::new(HashMap::new()),
            inflight: Mutex::new(HashMap::new()),
        })
    }

    pub async fn resolve(&self, host: &str) -> Answer {
        if let Some(ip) = literal(host) {
            return Answer::Addrs(Arc::from([ip]));
        }
        let key: Box<str> = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase().into();
        let now = Instant::now();
        if let Some((a, until)) = self.cache.lock().get(&key) {
            if *until > now {
                M.dns_hits.bump();
                return a.clone();
            }
        }
        let cell = self.inflight.lock().entry(key.clone()).or_default().clone();
        let (answer, ttl) = cell.get_or_init(|| self.lookup(&key)).await.clone();
        {
            let mut f = self.inflight.lock();
            if f.get(&key).is_some_and(|c| Arc::ptr_eq(c, &cell)) {
                f.remove(&key);
            }
        }
        if !ttl.is_zero() {
            let mut c = self.cache.lock();
            if c.len() >= CACHE_MAX {
                let now = Instant::now();
                c.retain(|_, (_, until)| *until > now);
                if c.len() >= CACHE_MAX {
                    c.clear();
                }
            }
            c.insert(key, (answer.clone(), Instant::now() + ttl));
        }
        answer
    }

    async fn lookup(&self, name: &str) -> (Answer, Duration) {
        M.dns_lookups.bump();
        let Ok(permit) = self.slots.clone().acquire_owned().await else { return (Answer::Fail, Duration::ZERO) };
        // absolute, so no search domain is appended to a short name
        let fqdn = format!("{name}.");
        let r = match &self.own {
            Some(r) => match tokio::time::timeout(self.wait, r.lookup_ip(fqdn.as_str())).await {
                Ok(Ok(l)) => {
                    let ttl = l.valid_until().saturating_duration_since(Instant::now()).clamp(MIN_TTL, MAX_TTL);
                    let mut v: Vec<IpAddr> = l.into_iter().collect();
                    v.dedup();
                    interleave(&mut v);
                    if v.is_empty() {
                        (Answer::NoAddr, NEGATIVE_TTL)
                    } else {
                        (Answer::Addrs(v.into()), ttl)
                    }
                }
                Ok(Err(e)) if e.is_nx_domain() || e.is_no_records_found() => (Answer::NoAddr, NEGATIVE_TTL),
                _ => (Answer::Fail, Duration::ZERO),
            },
            None => {
                let v4_only = self.v4_only;
                // the permit goes into the blocking call, so a lookup that outlives
                // its waiter still holds its slot, as a fixed pool of threads would
                let job = tokio::task::spawn_blocking(move || {
                    let r = system_lookup(&fqdn, v4_only);
                    drop(permit);
                    r
                });
                match tokio::time::timeout(self.wait, job).await {
                    Ok(Ok(Ok(mut v))) => {
                        interleave(&mut v);
                        (Answer::Addrs(v.into()), POSITIVE_TTL)
                    }
                    Ok(Ok(Err(true))) => (Answer::NoAddr, NEGATIVE_TTL),
                    _ => (Answer::Fail, Duration::ZERO),
                }
            }
        };
        if matches!(r.0, Answer::Fail) {
            M.dns_fail.bump();
        }
        r
    }
}

/// getaddrinfo that keeps the error kind. Err(true) = no such name
/// (EAI_NONAME), Err(false) = anything else, never cached. `v4_only` asks for
/// AF_INET, so no AAAA query is sent.
#[cfg(unix)]
fn system_lookup(host: &str, v4_only: bool) -> Result<Vec<IpAddr>, bool> {
    use std::mem::zeroed;
    use std::net::{Ipv4Addr, Ipv6Addr};
    if host.len() > 256 {
        return Err(false);
    }
    let Ok(name) = std::ffi::CString::new(host) else { return Err(false) };
    let mut hints: libc::addrinfo = unsafe { zeroed() };
    hints.ai_socktype = libc::SOCK_STREAM;
    if v4_only {
        hints.ai_family = libc::AF_INET;
    }
    let mut res: *mut libc::addrinfo = std::ptr::null_mut();
    let r = unsafe { libc::getaddrinfo(name.as_ptr(), std::ptr::null(), &hints, &mut res) };
    if r != 0 {
        return Err(r == libc::EAI_NONAME);
    }
    let mut out = Vec::new();
    let mut p = res;
    // SAFETY: getaddrinfo succeeded, so res is a valid list until freeaddrinfo
    // below; each ai_addr is null-checked and has the type its family names.
    while !p.is_null() {
        let ai = unsafe { &*p };
        if ai.ai_family == libc::AF_INET && !ai.ai_addr.is_null() {
            let sa = unsafe { &*(ai.ai_addr as *const libc::sockaddr_in) };
            out.push(IpAddr::V4(Ipv4Addr::from(u32::from_be(sa.sin_addr.s_addr))));
        } else if ai.ai_family == libc::AF_INET6 && !ai.ai_addr.is_null() {
            let sa = unsafe { &*(ai.ai_addr as *const libc::sockaddr_in6) };
            out.push(IpAddr::V6(Ipv6Addr::from(sa.sin6_addr.s6_addr)));
        }
        p = ai.ai_next;
    }
    unsafe { libc::freeaddrinfo(res) };
    let mut seen = Vec::with_capacity(out.len());
    out.retain(|ip| {
        let new = !seen.contains(ip);
        seen.push(*ip);
        new
    });
    if out.is_empty() {
        return Err(false);
    }
    Ok(out)
}

#[cfg(not(unix))]
fn system_lookup(host: &str, v4_only: bool) -> Result<Vec<IpAddr>, bool> {
    use std::net::ToSocketAddrs;
    // WSAHOST_NOT_FOUND and WSANO_DATA: the name has no address
    const NO_NAME: [i32; 2] = [11001, 11004];
    match (host, 0u16).to_socket_addrs() {
        Ok(it) => {
            let mut out: Vec<IpAddr> = Vec::new();
            for a in it {
                if (!v4_only || a.is_ipv4()) && !out.contains(&a.ip()) {
                    out.push(a.ip());
                }
            }
            if out.is_empty() {
                Err(v4_only)
            } else {
                Ok(out)
            }
        }
        Err(e) => Err(e.raw_os_error().is_some_and(|c| NO_NAME.contains(&c))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ips(v: &[&str]) -> Vec<IpAddr> {
        v.iter().map(|s| s.parse().unwrap()).collect()
    }

    #[test]
    fn interleaves_families() {
        let mut v = ips(&["::1", "::2", "1.1.1.1", "::3", "2.2.2.2"]);
        interleave(&mut v);
        assert_eq!(v, ips(&["::1", "1.1.1.1", "::2", "2.2.2.2", "::3"]));
    }

    #[test]
    fn literals_skip_the_resolver() {
        assert_eq!(literal("127.1"), Some("127.0.0.1".parse().unwrap()));
        assert_eq!(literal("fe80::1%eth0"), Some("fe80::1".parse().unwrap()));
        assert_eq!(literal("[::1]"), None);
        assert_eq!(literal("example.com"), None);
    }

    #[tokio::test]
    async fn literal_answers() {
        let d = Dns::new(1, false, &[], false, Duration::from_secs(1)).unwrap();
        assert_eq!(d.resolve("10.0.0.1").await, Answer::Addrs(Arc::from(ips(&["10.0.0.1"]))));
    }
}
