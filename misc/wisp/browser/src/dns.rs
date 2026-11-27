//! Name lookups. With `dns_server` the engine resolves itself, as
//! ../../native/src/dns.rs does with its built-in resolver: A and AAAA over
//! UDP to the configured servers (the host sends and receives the datagrams),
//! a cache that also keeps "no such name" answers, and one lookup per name in
//! flight however many streams ask for it. Every address then meets the
//! address rules before any connect. Without `dns_server` the browser's
//! resolver picks the address while it connects (out::OPEN_NAME), and the
//! rules judge the address it connected to.
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::rc::Rc;

use crate::metrics::Metrics;
use crate::out::{Out, DNS};

#[derive(Clone, Debug, PartialEq)]
pub enum Answer {
    Addrs(Rc<[IpAddr]>),
    /// the name has no address (NXDOMAIN, or no A / AAAA record): cached
    NoAddr,
    /// timeout, SERVFAIL, a refused query: not cached
    Fail,
}

/// Each try waits up to 1.5 s, at most 3 tries, as the native engine's resolver.
const TRY_MS: f64 = 1500.0;
const TRIES: u8 = 3;
const MIN_TTL: f64 = 5_000.0;
const MAX_TTL: f64 = 300_000.0;
const NEGATIVE_TTL: f64 = 10_000.0;
const CACHE_MAX: usize = 1 << 14;

/// A literal the resolvers would answer without asking anyone: an IP
/// address (also IPv6 with a scope) or an inet_aton form such as `127.1`.
pub fn literal(host: &str) -> Option<IpAddr> {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Some(ip);
    }
    if let Some((addr, _scope)) = host.split_once('%') {
        if let Ok(ip) = addr.parse::<Ipv6Addr>() {
            return Some(IpAddr::V6(ip));
        }
    }
    let h = host.strip_suffix('.').unwrap_or(host);
    crate::policy::inet_aton(h).map(IpAddr::V4)
}

#[derive(Default)]
struct Part {
    done: bool,
    addrs: Vec<IpAddr>,
    ttl: Option<u32>,
    failed: bool,
}

struct Lookup {
    /// stream handles waiting for the answer
    waiters: Vec<u32>,
    ids: [u16; 2],
    /// A, AAAA
    parts: [Part; 2],
    tries: u8,
    sent: f64,
    server: usize,
}

#[derive(Default)]
pub struct Dns {
    servers: Vec<SocketAddr>,
    v4_only: bool,
    cache: HashMap<Box<str>, (Answer, f64)>,
    lookups: HashMap<Box<str>, Lookup>,
    ids: HashMap<u16, (Box<str>, usize)>,
}

fn query(id: u16, name: &str, qtype: u16) -> Option<Vec<u8>> {
    let mut q = Vec::with_capacity(18 + name.len());
    q.extend_from_slice(&id.to_be_bytes());
    // recursion desired, one question
    q.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in name.split('.') {
        if label.is_empty() || label.len() > 63 {
            return None;
        }
        q.push(label.len() as u8);
        q.extend_from_slice(label.as_bytes());
    }
    q.push(0);
    q.extend_from_slice(&qtype.to_be_bytes());
    q.extend_from_slice(&[0, 1]);
    (q.len() <= 512).then_some(q)
}

fn be16(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))
}

fn skip_name(b: &[u8], mut i: usize) -> Option<usize> {
    loop {
        let l = *b.get(i)?;
        if l == 0 {
            return Some(i + 1);
        }
        if l & 0xc0 == 0xc0 {
            b.get(i + 1)?;
            return Some(i + 2);
        }
        if l & 0xc0 != 0 {
            return None;
        }
        i += 1 + l as usize;
    }
}

/// A response: its id, rcode, the A / AAAA addresses of the answer section and their least TTL.
fn parse(b: &[u8]) -> Option<(u16, u8, Vec<IpAddr>, Option<u32>)> {
    let id = be16(b, 0)?;
    let flags = be16(b, 2)?;
    if flags & 0x8000 == 0 {
        return None;
    }
    let (qd, an) = (be16(b, 4)?, be16(b, 6)?);
    let mut i = 12;
    for _ in 0..qd {
        i = skip_name(b, i)? + 4;
    }
    let (mut addrs, mut ttl) = (Vec::new(), None::<u32>);
    for _ in 0..an {
        i = skip_name(b, i)?;
        let ty = be16(b, i)?;
        let class = be16(b, i + 2)?;
        let t = u32::from_be_bytes(b.get(i + 4..i + 8)?.try_into().ok()?);
        let len = be16(b, i + 8)? as usize;
        let data = b.get(i + 10..i + 10 + len)?;
        i += 10 + len;
        let ip = match (class, ty, len) {
            (1, 1, 4) => IpAddr::V4(Ipv4Addr::from(<[u8; 4]>::try_from(data).ok()?)),
            (1, 28, 16) => IpAddr::V6(Ipv6Addr::from(<[u8; 16]>::try_from(data).ok()?)),
            _ => continue,
        };
        addrs.push(ip);
        ttl = Some(ttl.map_or(t, |x| x.min(t)));
    }
    Some((id, (flags & 0xf) as u8, addrs, ttl))
}

impl Dns {
    pub fn new(servers: Vec<SocketAddr>, v4_only: bool) -> Dns {
        Dns { servers, v4_only, ..Dns::default() }
    }

    pub fn enabled(&self) -> bool {
        !self.servers.is_empty()
    }

    fn fresh_id(&self) -> u16 {
        loop {
            let mut b = [0u8; 2];
            crate::host::random(&mut b);
            let id = u16::from_ne_bytes(b);
            if !self.ids.contains_key(&id) {
                return id;
            }
        }
    }

    fn send(&mut self, key: &str, out: &mut Out) {
        let Some(l) = self.lookups.get(key) else { return };
        let server = l.server;
        let todo: Vec<usize> = (0..if self.v4_only { 1 } else { 2 }).filter(|&p| !l.parts[p].done).collect();
        for p in todo {
            let id = self.fresh_id();
            let qtype = if p == 0 { 1 } else { 28 };
            let Some(q) = query(id, key, qtype) else { continue };
            let l = self.lookups.get_mut(key).expect("checked above");
            self.ids.remove(&l.ids[p]);
            l.ids[p] = id;
            self.ids.insert(id, (key.into(), p));
            out.push(DNS, 0, server as u32, &[&q]);
        }
    }

    /// The cached answer, or None: `waiter` gets it from `answer` or `tick` later.
    pub fn resolve(&mut self, host: &str, waiter: u32, now: f64, out: &mut Out, m: &mut Metrics) -> Option<Answer> {
        let key: Box<str> = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase().into();
        if let Some((a, until)) = self.cache.get(&key) {
            if *until > now {
                m.dns_hits += 1;
                return Some(a.clone());
            }
        }
        if query(0, &key, 1).is_none() {
            return Some(Answer::Fail);
        }
        if let Some(l) = self.lookups.get_mut(&key) {
            l.waiters.push(waiter);
            return None;
        }
        m.dns_lookups += 1;
        let l = Lookup { waiters: vec![waiter], ids: [0, 0], parts: Default::default(), tries: 1, sent: now, server: 0 };
        self.lookups.insert(key.clone(), l);
        self.send(&key, out);
        None
    }

    /// A datagram from a server: the waiters whose lookup it completed.
    pub fn answer(&mut self, data: &[u8], now: f64, m: &mut Metrics) -> Vec<(u32, Answer)> {
        let Some((id, rcode, addrs, ttl)) = parse(data) else { return Vec::new() };
        let Some((key, p)) = self.ids.remove(&id) else { return Vec::new() };
        let Some(l) = self.lookups.get_mut(&key) else { return Vec::new() };
        // NOERROR (with or without records) and NXDOMAIN are answers; the rest is a failure
        l.parts[p] = Part { done: true, failed: rcode != 0 && rcode != 3, addrs, ttl };
        let need = if self.v4_only { 1 } else { 2 };
        if l.parts[..need].iter().all(|p| p.done) {
            return self.finish(&key, now, m);
        }
        Vec::new()
    }

    fn finish(&mut self, key: &str, now: f64, m: &mut Metrics) -> Vec<(u32, Answer)> {
        let Some(l) = self.lookups.remove(key) else { return Vec::new() };
        for id in l.ids {
            self.ids.remove(&id);
        }
        let (v4, v6) = (&l.parts[0].addrs, &l.parts[1].addrs);
        let mut all = Vec::with_capacity(v4.len() + v6.len());
        // families interleaved, IPv4 first, so a connect that moves on tries the other family
        for i in 0..v4.len().max(v6.len()) {
            all.extend(v4.get(i).copied());
            all.extend(v6.get(i).copied());
        }
        let (answer, ttl) = if !all.is_empty() {
            let t = l.parts.iter().filter_map(|p| p.ttl).min().unwrap_or(60);
            (Answer::Addrs(all.into()), (t as f64 * 1000.0).clamp(MIN_TTL, MAX_TTL))
        } else if l.parts.iter().any(|p| p.failed) {
            m.dns_fail += 1;
            (Answer::Fail, 0.0)
        } else {
            (Answer::NoAddr, NEGATIVE_TTL)
        };
        if ttl > 0.0 {
            if self.cache.len() >= CACHE_MAX {
                self.cache.retain(|_, (_, until)| *until > now);
                if self.cache.len() >= CACHE_MAX {
                    self.cache.clear();
                }
            }
            self.cache.insert(key.into(), (answer.clone(), now + ttl));
        }
        l.waiters.into_iter().map(|w| (w, answer.clone())).collect()
    }

    /// Retries on the next server, and the lookups that ran out of tries.
    pub fn tick(&mut self, now: f64, out: &mut Out, m: &mut Metrics) -> Vec<(u32, Answer)> {
        let due: Vec<Box<str>> = self.lookups.iter().filter(|(_, l)| now - l.sent >= TRY_MS).map(|(k, _)| k.clone()).collect();
        let mut done = Vec::new();
        for key in due {
            let l = self.lookups.get_mut(&key).expect("listed above");
            if l.tries >= TRIES {
                for p in &mut l.parts {
                    if !p.done {
                        (p.done, p.failed) = (true, true);
                    }
                }
                // what did answer still counts: an AAAA timeout leaves the A records usable
                let usable = l.parts.iter().any(|p| !p.addrs.is_empty());
                if !usable {
                    l.parts[0].failed = true;
                }
                done.extend(self.finish(&key, now, m));
                continue;
            }
            l.tries += 1;
            l.sent = now;
            l.server = (l.server + 1) % self.servers.len();
            self.send(&key, out);
        }
        done
    }

    pub fn pending(&self) -> bool {
        !self.lookups.is_empty()
    }

    /// Every stream still waiting, for a resolver that is replaced.
    pub fn waiters(self) -> Vec<u32> {
        self.lookups.into_values().flat_map(|l| l.waiters).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(q: &[u8], rcode: u8, answers: &[(u16, &[u8], u32)]) -> Vec<u8> {
        let mut r = q.to_vec();
        r[2] = 0x81;
        r[3] = 0x80 | rcode;
        r[6..8].copy_from_slice(&(answers.len() as u16).to_be_bytes());
        for (ty, data, ttl) in answers {
            r.extend_from_slice(&[0xc0, 12]);
            r.extend_from_slice(&ty.to_be_bytes());
            r.extend_from_slice(&[0, 1]);
            r.extend_from_slice(&ttl.to_be_bytes());
            r.extend_from_slice(&(data.len() as u16).to_be_bytes());
            r.extend_from_slice(data);
        }
        r
    }

    /// (server, datagram) of each DNS command
    fn sent(out: &Out) -> Vec<(u32, Vec<u8>)> {
        let (mut v, mut i) = (Vec::new(), 0);
        while i < out.0.len() {
            let server = u32::from_le_bytes(out.0[i + 5..i + 9].try_into().unwrap());
            let len = u32::from_le_bytes(out.0[i + 9..i + 13].try_into().unwrap()) as usize;
            v.push((server, out.0[i + 13..i + 13 + len].to_vec()));
            i += 13 + len;
        }
        v
    }

    fn queries(out: &Out) -> Vec<Vec<u8>> {
        sent(out).into_iter().map(|(_, q)| q).collect()
    }

    #[test]
    fn literals() {
        assert_eq!(literal("127.1"), Some("127.0.0.1".parse().unwrap()));
        assert_eq!(literal("fe80::1%eth0"), Some("fe80::1".parse().unwrap()));
        assert_eq!(literal("example.com"), None);
    }

    #[test]
    fn lookup_both_families_then_cache() {
        let mut d = Dns::new(vec!["192.0.2.53:53".parse().unwrap()], false);
        let (mut out, mut m) = (Out::default(), Metrics::new());
        assert_eq!(d.resolve("Example.COM.", 7, 0.0, &mut out, &mut m), None);
        assert_eq!(d.resolve("example.com", 8, 0.0, &mut out, &mut m), None);
        let qs = queries(&out);
        assert_eq!(qs.len(), 2);
        assert!(d.answer(&reply(&qs[0], 0, &[(1, &[93, 184, 216, 34], 300)]), 1.0, &mut m).is_empty());
        let got = d.answer(&reply(&qs[1], 0, &[(28, &[0x26, 6, 0x28, 0, 2, 0x20, 0, 1, 2, 0x48, 0x18, 0x93, 0x25, 0xc8, 0x19, 0x46], 60)]), 2.0, &mut m);
        assert_eq!(got.iter().map(|(w, _)| *w).collect::<Vec<_>>(), vec![7, 8]);
        let Answer::Addrs(a) = &got[0].1 else { panic!("{got:?}") };
        assert_eq!(a[0], "93.184.216.34".parse::<IpAddr>().unwrap());
        assert!(a[1].is_ipv6());
        assert!(matches!(d.resolve("example.com", 9, 3.0, &mut out, &mut m), Some(Answer::Addrs(_))));
        assert_eq!(m.dns_hits, 1);
    }

    #[test]
    fn nxdomain_is_cached_and_timeouts_fail() {
        let mut d = Dns::new(vec!["192.0.2.53:53".parse().unwrap(), "192.0.2.54:53".parse().unwrap()], true);
        let (mut out, mut m) = (Out::default(), Metrics::new());
        assert_eq!(d.resolve("nope.example", 1, 0.0, &mut out, &mut m), None);
        let q = queries(&out).remove(0);
        assert_eq!(d.answer(&reply(&q, 3, &[]), 1.0, &mut m), vec![(1, Answer::NoAddr)]);
        assert_eq!(d.resolve("nope.example", 2, 2.0, &mut out, &mut m), Some(Answer::NoAddr));
        out.0.clear();
        assert_eq!(d.resolve("slow.example", 3, 0.0, &mut out, &mut m), None);
        assert!(d.tick(1600.0, &mut out, &mut m).is_empty());
        assert!(d.tick(3200.0, &mut out, &mut m).is_empty());
        assert_eq!(d.tick(4800.0, &mut out, &mut m), vec![(3, Answer::Fail)]);
        // one query per try, the retries on the next server in turn
        assert_eq!(sent(&out).iter().map(|(s, _)| *s).collect::<Vec<_>>(), vec![0, 1, 0]);
        assert!(!d.pending());
    }
}
