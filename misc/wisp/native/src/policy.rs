//! Destination policy, in two stages, as finalwisp has it (server/src/policy.rs
//! and the address filter of server/src/net.rs, Apache-2.0, see ../NOTICE):
//! - request rules (`Policy::allows`) on the CONNECT, before DNS: ports, direct
//!   IP, host names (suffix match);
//! - address rules (`Filter::allowed`) on every resolved address: classes
//!   (loopback, private, embedded IPv4, the server's own addresses) and the
//!   CIDR lists.
use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// The mail submission and relay ports, TCP only (`block_smtp`).
pub const SMTP_PORTS: [u16; 3] = [25, 465, 587];

/// Longest host a CONNECT may name (no DNS name is longer).
pub const MAX_HOST: usize = 255;

/// A host that is empty, too long, or holds a NUL, a control character, a
/// space or DEL is malformed (CLOSE 0x41), not a name. Non-ASCII passes: DNS
/// fails it.
pub fn valid_host(h: &str) -> bool {
    !h.is_empty() && h.len() <= MAX_HOST && h.bytes().all(|b| b > b' ' && b != 0x7f)
}

/// An IP literal for `no_direct_ip`: what `IpAddr` parses, anything with a
/// colon (IPv6, also the scoped `ADDR%scope` form), or a name whose last label
/// is numeric (all digits, or 0x + hex digits). That catches the inet_aton
/// forms getaddrinfo turns into addresses (`127.1`, `2130706433`,
/// `0x7f000001`, `0177.0.0.1`); no DNS name has a numeric top-level label.
pub fn is_ip_literal(h: &str) -> bool {
    if h.contains(':') || h.parse::<IpAddr>().is_ok() {
        return true;
    }
    let h = h.strip_suffix('.').unwrap_or(h);
    let last = h.rsplit('.').next().unwrap_or("");
    let hex = last.strip_prefix("0x").or_else(|| last.strip_prefix("0X"));
    match hex {
        Some(x) => x.bytes().all(|b| b.is_ascii_hexdigit()),
        None => !last.is_empty() && last.bytes().all(|b| b.is_ascii_digit()),
    }
}

/// The address getaddrinfo makes of an inet_aton form (`127.1`,
/// `0x7f000001`, `0177.0.0.1`, `2130706433`), so both resolvers agree on it.
pub fn inet_aton(h: &str) -> Option<Ipv4Addr> {
    let parts: Vec<&str> = h.split('.').collect();
    if parts.is_empty() || parts.len() > 4 {
        return None;
    }
    let mut nums = Vec::with_capacity(parts.len());
    for p in &parts {
        let v = if let Some(x) = p.strip_prefix("0x").or_else(|| p.strip_prefix("0X")) {
            if x.is_empty() {
                0 // `0x` alone is 0 to glibc
            } else {
                u64::from_str_radix(x, 16).ok()?
            }
        } else if p.len() > 1 && p.starts_with('0') {
            u64::from_str_radix(&p[1..], 8).ok()?
        } else if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) {
            p.parse::<u64>().ok()?
        } else {
            return None;
        };
        nums.push(v);
    }
    let (last, head) = nums.split_last()?;
    if head.iter().any(|&n| n > 255) {
        return None;
    }
    let room = 32 - 8 * head.len() as u32;
    if *last >= 1u64 << room {
        return None;
    }
    let mut v: u64 = 0;
    for (i, n) in head.iter().enumerate() {
        v |= n << (24 - 8 * i as u32);
    }
    Some(Ipv4Addr::from((v | last) as u32))
}

/// An `allow_dest` / `block_dest` entry: `10.0.0.0/8`, `2001:db8::/32`, or a
/// bare IP (/32, /128). IPv4 is kept as its IPv4-mapped IPv6 form, so a
/// mapped address matches the IPv4 rules. Host bits are cleared.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cidr {
    net: u128,
    len: u8,
}

fn key(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(a) => u128::from(a.to_ipv6_mapped()),
        IpAddr::V6(a) => u128::from(a),
    }
}

fn mask(len: u8) -> u128 {
    if len == 0 {
        0
    } else {
        !0u128 << (128 - len as u32)
    }
}

impl Cidr {
    pub fn parse(s: &str) -> Option<Cidr> {
        let (ip, len) = match s.split_once('/') {
            Some((ip, l)) => (ip.parse::<IpAddr>().ok()?, Some(l.parse::<u8>().ok()?)),
            None => (s.parse::<IpAddr>().ok()?, None),
        };
        let len = match (ip, len) {
            (IpAddr::V4(_), Some(l)) if l <= 32 => l + 96,
            (IpAddr::V6(_), Some(l)) if l <= 128 => l,
            (_, Some(_)) => return None,
            (_, None) => 128,
        };
        Some(Cidr { net: key(ip) & mask(len), len })
    }
    pub fn contains(&self, ip: IpAddr) -> bool {
        key(ip) & mask(self.len) == self.net
    }
}

/// An `allow_ports` / `block_ports` entry: `N` or `N-M` (1..65535),
/// optionally `tcp:` or `udp:` (otherwise both).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PortRule {
    pub tcp: bool,
    pub udp: bool,
    pub lo: u16,
    pub hi: u16,
}

impl PortRule {
    pub fn parse(s: &str) -> Option<PortRule> {
        let (tcp, udp, r) = match s.split_once(':') {
            Some(("tcp", r)) => (true, false, r),
            Some(("udp", r)) => (false, true, r),
            Some(_) => return None,
            None => (true, true, s),
        };
        let (lo, hi) = match r.split_once('-') {
            Some((a, b)) => (a.parse::<u16>().ok()?, b.parse::<u16>().ok()?),
            None => {
                let p = r.parse::<u16>().ok()?;
                (p, p)
            }
        };
        (lo != 0 && lo <= hi).then_some(PortRule { tcp, udp, lo, hi })
    }
}

/// An `allow_host` / `block_host` entry, normalized: ASCII lowercase, one
/// trailing dot removed. It matches the name and every name below it
/// (`example.com` covers `a.b.example.com`, not `notexample.com`).
pub fn host_entry(s: &str) -> Result<String, &'static str> {
    let t = s.strip_suffix('.').unwrap_or(s).to_ascii_lowercase();
    if t.parse::<IpAddr>().is_ok() || is_ip_literal(&t) {
        return Err("an IP address: use allow_dest / block_dest");
    }
    if t.starts_with("*.") {
        return Err("no wildcards: an entry already matches every name below it");
    }
    if t.is_empty() || t.len() > MAX_HOST || t.split('.').any(|l| l.is_empty()) {
        return Err("not a host name");
    }
    if !t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.') {
        return Err("not a host name (letters, digits, '-', '_' and '.'; IDN as punycode xn--)");
    }
    Ok(t)
}

/// The request rules as configured, before folding.
#[derive(Clone, Debug, PartialEq)]
pub struct Rules {
    pub allow_hosts: Vec<String>,
    pub block_hosts: Vec<String>,
    pub allow_ports: Vec<PortRule>,
    pub block_ports: Vec<PortRule>,
    pub block_smtp: bool,
    pub direct_ip: bool,
    pub ipv6: bool,
}

impl Default for Rules {
    fn default() -> Rules {
        Rules {
            allow_hosts: Vec::new(),
            block_hosts: Vec::new(),
            allow_ports: Vec::new(),
            block_ports: Vec::new(),
            block_smtp: false,
            direct_ip: true,
            ipv6: true,
        }
    }
}

/// The request rules, folded for the CONNECT path.
pub struct Policy {
    /// blocked ports, one bit each: [tcp, udp] (allow and block lists folded; block wins)
    ports: [Box<[u64; 1024]>; 2],
    allow_hosts: HashSet<Box<str>>,
    block_hosts: HashSet<Box<str>>,
    direct_ip: bool,
    ipv6: bool,
    /// only port rules: a request whose port passes is allowed without looking at the host
    ports_only: bool,
}

fn set_bits(map: &mut [u64; 1024], lo: u16, hi: u16, on: bool) {
    for p in lo..=hi {
        let (w, b) = (p as usize / 64, p % 64);
        if on {
            map[w] |= 1 << b;
        } else {
            map[w] &= !(1 << b);
        }
    }
}

/// Any suffix of `name` at a label boundary (the whole name too) in `set`.
fn any_suffix(set: &HashSet<Box<str>>, name: &str) -> bool {
    let mut s = name;
    loop {
        if set.contains(s) {
            return true;
        }
        match s.find('.') {
            Some(i) => s = &s[i + 1..],
            None => return false,
        }
    }
}

/// A CONNECT's host as the rules compare it: ASCII lowercase, without one trailing dot.
fn rule_name(host: &str) -> String {
    host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase()
}

fn literal_is_v6(host: &str) -> bool {
    // a scoped literal counts as IPv6, an IPv4-mapped one as IPv4
    host.contains(':')
        && !matches!(host.split('%').next().unwrap_or("").parse::<IpAddr>(), Ok(IpAddr::V6(a)) if a.to_ipv4_mapped().is_some())
}

impl Policy {
    /// None when no request rule is set.
    pub fn new(r: &Rules) -> Option<Policy> {
        if *r == Rules::default() {
            return None;
        }
        let mut ports = [Box::new([0u64; 1024]), Box::new([0u64; 1024])];
        for (i, map) in ports.iter_mut().enumerate() {
            let mine = |p: &&PortRule| if i == 0 { p.tcp } else { p.udp };
            if r.allow_ports.iter().any(|p| mine(&p)) {
                set_bits(map, 0, u16::MAX, true); // an allow list: everything else is refused
                for p in r.allow_ports.iter().filter(mine) {
                    set_bits(map, p.lo, p.hi, false);
                }
            }
            for p in r.block_ports.iter().filter(mine) {
                set_bits(map, p.lo, p.hi, true);
            }
            if i == 0 && r.block_smtp {
                for p in SMTP_PORTS {
                    set_bits(map, p, p, true);
                }
            }
        }
        let set = |v: &[String]| v.iter().map(|h| h.as_str().into()).collect::<HashSet<Box<str>>>();
        Some(Policy {
            ports,
            allow_hosts: set(&r.allow_hosts),
            block_hosts: set(&r.block_hosts),
            direct_ip: r.direct_ip,
            ipv6: r.ipv6,
            ports_only: r.direct_ip && r.ipv6 && r.allow_hosts.is_empty() && r.block_hosts.is_empty(),
        })
    }

    #[inline]
    pub fn port_blocked(&self, udp: bool, port: u16) -> bool {
        self.ports[udp as usize][port as usize / 64] & (1 << (port % 64)) != 0
    }

    /// The rule that refuses this CONNECT (CLOSE 0x48), None = allowed. Order:
    /// ports, direct IP (a literal skips the name rules: the address rules
    /// judge it), names (block wins; a non-empty allow list refuses every
    /// other name). Before DNS, so a refused name is never looked up.
    pub fn refusal(&self, udp: bool, host: &str, port: u16) -> Option<&'static str> {
        if self.port_blocked(udp, port) {
            return Some("ports");
        }
        if self.ports_only {
            return None;
        }
        if is_ip_literal(host) {
            return if !self.direct_ip {
                Some("direct_ip")
            } else if !self.ipv6 && literal_is_v6(host) {
                Some("ipv6")
            } else {
                None
            };
        }
        if self.allow_hosts.is_empty() && self.block_hosts.is_empty() {
            return None;
        }
        let name = rule_name(host);
        if any_suffix(&self.block_hosts, &name) {
            return Some("block_host");
        }
        (!self.allow_hosts.is_empty() && !any_suffix(&self.allow_hosts, &name)).then_some("allow_host")
    }
}

/// The address rules, applied to every resolved address.
#[derive(Clone, Default)]
pub struct Filter {
    pub allow_loopback: bool,
    pub allow_private: bool,
    /// IPv6 forms that carry or reach an IPv4 address
    pub allow_embedded: bool,
    /// the server's own interface addresses (`own`)
    pub allow_self: bool,
    /// cleared by `no_ipv6_targets`: IPv6 addresses are dropped (an IPv4-mapped one counts as IPv4)
    pub no_ipv6: bool,
    /// the interface addresses when the config was built, loopback ones left out
    pub own: Box<[IpAddr]>,
    pub allow_dests: Box<[Cidr]>,
    pub block_dests: Box<[Cidr]>,
}

// address classes (bits): loopback-like, private or reserved, an IPv6 form embedding or reaching IPv4
const LOOP: u8 = 1;
const PRIV: u8 = 2;
const EMB: u8 = 4;

fn v4_class(a: Ipv4Addr) -> u8 {
    let o = a.octets();
    // 0.0.0.0/8 is loopback-like: connect() to 0.0.0.0 reaches the local host on Linux
    let loop_like = a.is_loopback() || o[0] == 0;
    let private = a.is_private()
        || a.is_link_local()
        || a.is_broadcast()
        || a.is_multicast()
        || (o[0] == 100 && (o[1] & 0xc0) == 64) // 100.64/10 CGNAT
        || o[0] >= 240
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 198 && (o[1] & 0xfe) == 18);
    (loop_like as u8 * LOOP) | (private as u8 * PRIV)
}

fn v6_class(a: Ipv6Addr) -> u8 {
    if let Some(v4) = a.to_ipv4_mapped() {
        return v4_class(v4);
    }
    let s = a.segments();
    let v4 = |hi: u16, lo: u16| v4_class(Ipv4Addr::from((hi as u32) << 16 | lo as u32));
    if s[..6] == [0; 6] {
        if s[6] == 0 && s[7] <= 1 {
            return LOOP; // :: and ::1 (connect to :: reaches the local host)
        }
        return EMB | v4(s[6], s[7]); // ::/96 IPv4-compatible
    }
    if s[0] == 0x2002 {
        return EMB | v4(s[1], s[2]); // 6to4: the IPv4 address is segments 1-2
    }
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        // the NAT64 well-known prefix is judged by the IPv4 address it carries:
        // an IPv6-only host with DNS64 gets every IPv4 target in this form
        return v4(s[6], s[7]);
    }
    if (s[0] == 0x64 && s[1] == 0xff9b) || (s[0] == 0x2001 && s[1] == 0) {
        // local-use NAT64 and Teredo: the IPv4 address cannot be checked, so private as well
        return EMB | PRIV;
    }
    let loop_like = a.is_loopback() || a.is_unspecified();
    let private = (s[0] & 0xfe00) == 0xfc00 // ULA
        || (s[0] & 0xffc0) == 0xfe80 // link-local
        || (s[0] & 0xffc0) == 0xfec0 // site-local (deprecated, still routable on Linux)
        || (s[0] & 0xff00) == 0xff00 // multicast
        || s[..4] == [0x100, 0, 0, 0]; // discard-only 100::/64
    (loop_like as u8 * LOOP) | (private as u8 * PRIV)
}

/// The IPv4 address an IPv6 form carries in a checkable place (mapped, ::/96,
/// 6to4, the NAT64 well-known prefix).
fn embedded_v4(a: Ipv6Addr) -> Option<Ipv4Addr> {
    let s = a.segments();
    let v4 = |hi: u16, lo: u16| Some(Ipv4Addr::from((hi as u32) << 16 | lo as u32));
    if let Some(v) = a.to_ipv4_mapped() {
        Some(v)
    } else if s[..6] == [0; 6] || s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        v4(s[6], s[7])
    } else if s[0] == 0x2002 {
        v4(s[1], s[2])
    } else {
        None
    }
}

fn class(ip: IpAddr) -> u8 {
    match ip {
        IpAddr::V4(a) => v4_class(a),
        IpAddr::V6(a) => v6_class(a),
    }
}

/// A public unicast address: not loopback, private, link-local, CGNAT or reserved.
pub fn is_public(ip: IpAddr) -> bool {
    class(ip) & (LOOP | PRIV) == 0
}

impl Filter {
    /// The rule that refuses `ip`, None = allowed. Order: `block_dest`, then
    /// `no_ipv6_targets`, then `allow_dest` (an explicit range beats every
    /// class), then the classes, then the own addresses. Host allows never lift
    /// any of this (DNS rebinding).
    pub fn refusal(&self, ip: IpAddr) -> Option<&'static str> {
        let ip = match ip {
            IpAddr::V6(a) => a.to_ipv4_mapped().map_or(ip, IpAddr::V4),
            v4 => v4,
        };
        // an IPv4 block_dest also covers the checkable IPv6 forms of that address
        let emb = match ip {
            IpAddr::V6(a) => embedded_v4(a).map(IpAddr::V4),
            _ => None,
        };
        if self.block_dests.iter().any(|c| c.contains(ip) || emb.is_some_and(|e| c.contains(e))) {
            return Some("block_dest");
        }
        if self.no_ipv6 && ip.is_ipv6() {
            return Some("ipv6");
        }
        if self.allow_dests.iter().any(|c| c.contains(ip)) {
            return None;
        }
        let c = class(ip);
        if c & LOOP != 0 && !self.allow_loopback {
            return Some("loopback");
        }
        if c & PRIV != 0 && !self.allow_private {
            return Some("private");
        }
        if c & EMB != 0 && !self.allow_embedded {
            return Some("embedded_v4");
        }
        (!self.allow_self && self.own.iter().any(|o| *o == ip || Some(*o) == emb)).then_some("own")
    }

    pub fn allowed(&self, ip: IpAddr) -> bool {
        self.refusal(ip).is_none()
    }
}

/// Loopback or loopback-like (0.0.0.0/8, ::): config.rs leaves these out of
/// the own addresses. This file stays free of OS calls, so the browser engine
/// (../../browser) compiles it as it is.
pub fn loopback_like(ip: IpAddr) -> bool {
    class(ip) & LOOP != 0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn literals() {
        for h in ["127.1", "2130706433", "0x7f000001", "0177.0.0.1", "::1", "fe80::1%eth0", "1.2.3.4"] {
            assert!(is_ip_literal(h), "{h}");
        }
        for h in ["example.com", "a.b-c.org.", "node7.example"] {
            assert!(!is_ip_literal(h), "{h}");
        }
        assert_eq!(inet_aton("127.1"), Some(Ipv4Addr::new(127, 0, 0, 1)));
        assert_eq!(inet_aton("2130706433"), Some(Ipv4Addr::new(127, 0, 0, 1)));
        assert_eq!(inet_aton("0x7f.1"), Some(Ipv4Addr::new(127, 0, 0, 1)));
        assert_eq!(inet_aton("0177.0.0.1"), Some(Ipv4Addr::new(127, 0, 0, 1)));
        assert_eq!(inet_aton("10.1.256"), Some(Ipv4Addr::new(10, 1, 1, 0)));
        assert_eq!(inet_aton("256.1"), None);
        assert_eq!(inet_aton("example.com"), None);
    }

    #[test]
    fn rules() {
        let r = Rules {
            block_hosts: vec![host_entry("Bad.Example.").unwrap()],
            block_ports: vec![PortRule::parse("udp:53").unwrap()],
            block_smtp: true,
            ..Rules::default()
        };
        let p = Policy::new(&r).unwrap();
        assert_eq!(p.refusal(false, "x.bad.example", 443), Some("block_host"));
        assert_eq!(p.refusal(false, "BAD.EXAMPLE.", 443), Some("block_host"));
        assert_eq!(p.refusal(false, "notbad.example", 443), None);
        assert_eq!(p.refusal(false, "mail.example", 25), Some("ports"));
        assert_eq!(p.refusal(true, "dns.example", 53), Some("ports"));
        assert_eq!(p.refusal(false, "dns.example", 53), None);
        let allow = Policy::new(&Rules { allow_hosts: vec!["ok.example".into()], direct_ip: false, ..Rules::default() }).unwrap();
        assert_eq!(allow.refusal(false, "a.ok.example", 80), None);
        assert_eq!(allow.refusal(false, "other.example", 80), Some("allow_host"));
        assert_eq!(allow.refusal(false, "1.2.3.4", 80), Some("direct_ip"));
        assert!(Policy::new(&Rules::default()).is_none());
        assert!(host_entry("1.2.3.4").is_err() && host_entry("*.x.com").is_err() && host_entry("a..b").is_err());
    }

    #[test]
    fn filter_classes() {
        let f = Filter { own: vec![ip("203.0.113.9")].into(), ..Filter::default() };
        for a in ["127.0.0.1", "0.0.0.0", "::1", "::"] {
            assert_eq!(f.refusal(ip(a)), Some("loopback"), "{a}");
        }
        for a in ["10.0.0.1", "192.168.1.1", "100.64.0.1", "169.254.1.1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"] {
            assert_eq!(f.refusal(ip(a)), Some("private"), "{a}");
        }
        assert_eq!(f.refusal(ip("2002:0a00:0001::")), Some("private"));
        assert_eq!(f.refusal(ip("2002:0808:0808::")), Some("embedded_v4"));
        assert_eq!(f.refusal(ip("64:ff9b::808:808")), None);
        assert_eq!(f.refusal(ip("203.0.113.9")), Some("own"));
        assert_eq!(f.refusal(ip("8.8.8.8")), None);
        let g = Filter {
            allow_dests: vec![Cidr::parse("10.1.0.0/16").unwrap()].into(),
            block_dests: vec![Cidr::parse("8.8.8.0/24").unwrap()].into(),
            no_ipv6: true,
            ..Filter::default()
        };
        assert_eq!(g.refusal(ip("10.1.2.3")), None);
        assert_eq!(g.refusal(ip("8.8.8.8")), Some("block_dest"));
        assert_eq!(g.refusal(ip("64:ff9b::808:808")), Some("block_dest"));
        assert_eq!(g.refusal(ip("2606:4700::1")), Some("ipv6"));
        assert_eq!(g.refusal(ip("::ffff:1.1.1.1")), None);
    }

    #[test]
    fn port_rules() {
        assert_eq!(PortRule::parse("tcp:25"), Some(PortRule { tcp: true, udp: false, lo: 25, hi: 25 }));
        assert_eq!(PortRule::parse("1-1024"), Some(PortRule { tcp: true, udp: true, lo: 1, hi: 1024 }));
        assert_eq!(PortRule::parse("0"), None);
        assert_eq!(PortRule::parse("9-8"), None);
        assert_eq!(PortRule::parse("sctp:1"), None);
        let p = Policy::new(&Rules { allow_ports: vec![PortRule::parse("tcp:443").unwrap()], ..Rules::default() }).unwrap();
        assert_eq!(p.refusal(false, "a.example", 80), Some("ports"));
        assert_eq!(p.refusal(false, "a.example", 443), None);
        assert_eq!(p.refusal(true, "a.example", 80), None); // only tcp: entries leave UDP ports open
    }
}
