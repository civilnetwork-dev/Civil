//! `upstream`: every TCP stream through one SOCKS5 (RFC 1928 / 1929) or HTTP
//! CONNECT (RFC 9110 9.3.6) proxy, as ../../native/src/upstream.rs has it,
//! with the same URL rules. The host opens the proxy connection; the
//! handshake here only turns the proxy's bytes into the bytes to answer, so
//! it runs without I/O of its own.
use std::net::{IpAddr, SocketAddr};

use crate::packet::{CLOSE_BLOCKED, CLOSE_NETWORK, CLOSE_REFUSED, CLOSE_TIMEOUT, CLOSE_UNREACHABLE};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Socks5,
    Http,
}

pub struct Upstream {
    pub kind: Kind,
    /// socks5h:// with `upstream_trust_dns`: names go to the proxy (ATYP 3), no local lookup
    pub remote_dns: bool,
    pub host: String,
    pub port: u16,
    /// RFC 1929 sub-negotiation message, when credentials are set
    socks_auth: Option<Vec<u8>>,
    /// `Proxy-Authorization: Basic ...\r\n`, when credentials are set
    http_auth: Option<String>,
    /// the URL with the userinfo replaced by `***`, for logs and errors
    pub shown: String,
}

fn hex(b: u8) -> Option<u8> {
    (b as char).to_digit(16).map(|d| d as u8)
}

/// RFC 3986 percent-decoding of the userinfo. Malformed escapes are an error.
fn pct(s: &str) -> Result<Vec<u8>, ()> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = b.get(i + 1).copied().and_then(hex).ok_or(())?;
            let l = b.get(i + 2).copied().and_then(hex).ok_or(())?;
            out.push(h << 4 | l);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    Ok(out)
}

fn split_host_port(hostport: &str) -> Result<(&str, Option<&str>), String> {
    if let Some(r) = hostport.strip_prefix('[') {
        let (h, after) = r.split_once(']').ok_or("upstream: unclosed [")?;
        let p = match after {
            "" => None,
            a => Some(a.strip_prefix(':').ok_or("upstream: junk after ]")?),
        };
        return Ok((h, p));
    }
    match hostport.rsplit_once(':') {
        Some((h, _)) if h.contains(':') => Err("upstream: an IPv6 address goes in brackets ([::1]:1080)".into()),
        Some((h, p)) => Ok((h, Some(p))),
        None => Ok((hostport, None)),
    }
}

/// Parse the `upstream` URL: socks5://, socks5h:// or http://, an optional
/// user:pass@ (percent-encoded), a host (name, IPv4, [IPv6]) and an optional
/// port (default 1080 or 80). Errors never contain the userinfo.
pub fn parse_url(url: &str) -> Result<Upstream, String> {
    let (scheme, rest) = url.split_once("://").ok_or("upstream: not a URL (scheme://host[:port])")?;
    let scheme = scheme.to_ascii_lowercase();
    let (kind, remote_dns, dport) = match scheme.as_str() {
        "socks5" => (Kind::Socks5, false, 1080),
        "socks5h" => (Kind::Socks5, true, 1080),
        "http" => (Kind::Http, false, 80),
        "https" => return Err("upstream: https:// (TLS to the proxy) is not supported; use http:// or socks5://".into()),
        _ => return Err("upstream: scheme must be socks5, socks5h or http".into()),
    };
    if rest.contains(['/', '?', '#']) {
        return Err("upstream: no path, query or fragment".into());
    }
    let (userinfo, hostport) = match rest.rsplit_once('@') {
        Some((u, h)) => (Some(u), h),
        None => (None, rest),
    };
    let (host, port) = split_host_port(hostport)?;
    let port = match port {
        None => dport,
        Some(p) => p.parse::<u16>().ok().filter(|&p| p != 0).ok_or("upstream: bad port")?,
    };
    if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._:".contains(&b)) {
        return Err("upstream: bad host".into());
    }
    if hostport.starts_with('[') && host.parse::<std::net::Ipv6Addr>().is_err() {
        return Err("upstream: [..] must hold an IPv6 address".into());
    }
    let creds = match userinfo {
        None => None,
        Some(u) => {
            let (user, pass) = u.split_once(':').unwrap_or((u, ""));
            let user = pct(user).map_err(|_| "upstream: bad %-escape in the user name")?;
            let pass = pct(pass).map_err(|_| "upstream: bad %-escape in the password")?;
            if user.is_empty() || user.len() > 255 || pass.len() > 255 {
                return Err("upstream: user name 1-255 bytes, password up to 255 bytes".into());
            }
            if kind == Kind::Http && user.contains(&b':') {
                return Err("upstream: an HTTP Basic user name cannot hold ':'".into());
            }
            Some((user, pass))
        }
    };
    let socks_auth = creds.as_ref().filter(|_| kind == Kind::Socks5).map(|(u, p)| {
        let mut m = vec![1, u.len() as u8];
        m.extend_from_slice(u);
        m.push(p.len() as u8);
        m.extend_from_slice(p);
        m
    });
    let http_auth = creds.as_ref().filter(|_| kind == Kind::Http).map(|(u, p)| {
        let mut up = u.clone();
        up.push(b':');
        up.extend_from_slice(p);
        format!("Proxy-Authorization: Basic {}\r\n", crate::ws::base64(&up))
    });
    let shown_host = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    let shown = format!("{scheme}://{}{shown_host}:{port}", if creds.is_some() { "***@" } else { "" });
    Ok(Upstream { kind, remote_dns, host: host.to_string(), port, socks_auth, http_auth, shown })
}

/// socks5h:// needs `upstream_trust_dns` (the proxy resolves the names, so the
/// address checks cannot see them), and the flag needs socks5h://.
pub fn check_trust(up: Option<&Upstream>, trust_dns: bool) -> Result<(), String> {
    match (up.map(|u| u.remote_dns), trust_dns) {
        (Some(true), false) => Err("upstream socks5h://: the proxy resolves the names, so the address checks cannot see them; \
                                    add upstream_trust_dns, or use socks5://"
            .into()),
        (Some(false), true) | (None, true) => Err("upstream_trust_dns: only with upstream socks5h://...".into()),
        _ => Ok(()),
    }
}

/// Where a stream goes through the proxy.
#[derive(Clone, Debug)]
pub enum Target {
    Addr(SocketAddr),
    Name(String, u16),
}

fn socks_reason(rep: u8) -> u8 {
    match rep {
        2 => CLOSE_BLOCKED,         // not allowed by the ruleset
        3 | 4 => CLOSE_UNREACHABLE, // network or host unreachable
        5 => CLOSE_REFUSED,
        6 => CLOSE_TIMEOUT, // TTL expired
        _ => CLOSE_NETWORK,
    }
}

fn http_reason(status: u16) -> u8 {
    match status {
        403 | 407 => CLOSE_BLOCKED,
        502 => CLOSE_UNREACHABLE,
        504 => CLOSE_TIMEOUT,
        _ => CLOSE_NETWORK,
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Step {
    Greeting,
    Auth,
    Reply,
    HttpHead,
}

/// One stream's proxy handshake: what to write, and the proxy's reply.
pub struct Handshake {
    step: Step,
    target: Target,
    buf: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub enum Hs {
    More,
    /// the tunnel is open: tunnel bytes the proxy sent along with its reply
    Done(Vec<u8>),
    /// a Wisp close reason
    Fail(u8),
}

fn socks_request(target: &Target) -> Vec<u8> {
    let mut req = vec![5, 1, 0];
    match target {
        Target::Addr(SocketAddr::V4(a)) => {
            req.push(1);
            req.extend_from_slice(&a.ip().octets());
            req.extend_from_slice(&a.port().to_be_bytes());
        }
        Target::Addr(SocketAddr::V6(a)) => {
            req.push(4);
            req.extend_from_slice(&a.ip().octets());
            req.extend_from_slice(&a.port().to_be_bytes());
        }
        Target::Name(h, p) => {
            let h = h.strip_suffix('.').unwrap_or(h);
            req.push(3);
            req.push(h.len().min(255) as u8);
            req.extend_from_slice(&h.as_bytes()[..h.len().min(255)]);
            req.extend_from_slice(&p.to_be_bytes());
        }
    }
    req
}

impl Handshake {
    /// Start on an open proxy connection: the handshake and its first bytes to write.
    pub fn start(up: &Upstream, target: Target) -> (Handshake, Vec<u8>) {
        let (step, first) = match up.kind {
            Kind::Socks5 => (Step::Greeting, vec![5, 1, if up.socks_auth.is_some() { 2 } else { 0 }]),
            Kind::Http => {
                let authority = match &target {
                    Target::Addr(a) => a.to_string(),
                    Target::Name(h, p) if h.contains(':') => format!("[{h}]:{p}"),
                    Target::Name(h, p) => format!("{h}:{p}"),
                };
                let auth = up.http_auth.as_deref().unwrap_or("");
                (Step::HttpHead, format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n{auth}\r\n").into_bytes())
            }
        };
        (Handshake { step, target, buf: Vec::new() }, first)
    }

    /// The proxy sent `data`: what to write back goes to `writes`.
    pub fn input(&mut self, up: &Upstream, data: &[u8], writes: &mut Vec<Vec<u8>>) -> Hs {
        self.buf.extend_from_slice(data);
        loop {
            match self.step {
                Step::Greeting | Step::Auth => {
                    if self.buf.len() < 2 {
                        return Hs::More;
                    }
                    let r: Vec<u8> = self.buf.drain(..2).collect();
                    if self.step == Step::Greeting {
                        let method = if up.socks_auth.is_some() { 2 } else { 0 };
                        if r[0] != 5 || r[1] != method {
                            return Hs::Fail(CLOSE_NETWORK);
                        }
                        if let Some(auth) = &up.socks_auth {
                            writes.push(auth.clone());
                            self.step = Step::Auth;
                            continue;
                        }
                    } else if r[1] != 0 {
                        return Hs::Fail(CLOSE_BLOCKED);
                    }
                    writes.push(socks_request(&self.target));
                    self.step = Step::Reply;
                }
                Step::Reply => return self.socks_reply(),
                Step::HttpHead => return self.http_reply(),
            }
        }
    }

    fn socks_reply(&mut self) -> Hs {
        if self.buf.len() < 4 {
            return Hs::More;
        }
        if self.buf[0] != 5 {
            return Hs::Fail(CLOSE_NETWORK);
        }
        if self.buf[1] != 0 {
            return Hs::Fail(socks_reason(self.buf[1]));
        }
        let total = match self.buf[3] {
            1 => 4 + 4 + 2,
            4 => 4 + 16 + 2,
            3 if self.buf.len() >= 5 => 5 + self.buf[4] as usize + 2,
            3 => return Hs::More,
            _ => return Hs::Fail(CLOSE_NETWORK),
        };
        if self.buf.len() < total {
            return Hs::More;
        }
        Hs::Done(self.buf.split_off(total))
    }

    fn http_reply(&mut self) -> Hs {
        let Some(i) = self.buf.windows(4).position(|w| w == b"\r\n\r\n") else {
            return if self.buf.len() >= 8192 { Hs::Fail(CLOSE_NETWORK) } else { Hs::More };
        };
        let extra = self.buf.split_off(i + 4);
        let status = std::str::from_utf8(&self.buf)
            .ok()
            .and_then(|t| t.split_whitespace().nth(1))
            .and_then(|c| c.parse::<u16>().ok());
        match status {
            Some(s) if (200..300).contains(&s) => Hs::Done(extra),
            Some(s) => Hs::Fail(http_reason(s)),
            None => Hs::Fail(CLOSE_NETWORK),
        }
    }
}

/// An address the proxy may reach for a resolved stream (socks5://, http://).
pub fn addr_target(ip: IpAddr, port: u16) -> Target {
    Target::Addr(SocketAddr::new(ip, port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        let u = parse_url("socks5h://user:p%40ss@[::1]:9050").unwrap();
        assert_eq!((u.kind, u.remote_dns, u.host.as_str(), u.port), (Kind::Socks5, true, "::1", 9050));
        assert_eq!(u.shown, "socks5h://***@[::1]:9050");
        assert_eq!(u.socks_auth.as_deref(), Some(&[1, 4, b'u', b's', b'e', b'r', 4, b'p', b'@', b's', b's'][..]));
        let h = parse_url("HTTP://proxy.example").unwrap();
        assert_eq!((h.kind, h.port), (Kind::Http, 80));
        assert!(parse_url("http://a:b:c@x").is_ok());
        for bad in ["ftp://x", "socks5://x/", "socks5://::1:9", "http://a%3Ab:c@x", "socks5://x:0", "https://x", "socks5://a%zz@x"] {
            assert!(parse_url(bad).is_err(), "{bad}");
        }
        assert!(check_trust(Some(&u), false).is_err());
        assert!(check_trust(Some(&u), true).is_ok());
        assert!(check_trust(None, true).is_err());
    }

    #[test]
    fn socks5_with_auth() {
        let up = parse_url("socks5://u:p@127.0.0.1:1080").unwrap();
        let (mut hs, first) = Handshake::start(&up, addr_target("203.0.113.7".parse().unwrap(), 443));
        assert_eq!(first, vec![5, 1, 2]);
        let mut w = Vec::new();
        assert_eq!(hs.input(&up, &[5, 2], &mut w), Hs::More);
        assert_eq!(w, vec![vec![1, 1, b'u', 1, b'p']]);
        w.clear();
        assert_eq!(hs.input(&up, &[1, 0], &mut w), Hs::More);
        assert_eq!(w, vec![vec![5, 1, 0, 1, 203, 0, 113, 7, 1, 187]]);
        assert_eq!(hs.input(&up, &[5, 0, 0, 1, 0, 0, 0, 0, 0], &mut w), Hs::More);
        assert_eq!(hs.input(&up, &[0, b'x'], &mut w), Hs::Done(vec![b'x']));
        let (mut refused, _) = Handshake::start(&up, Target::Name("a.example".into(), 80));
        assert_eq!(refused.input(&up, &[5, 2, 1, 0, 5, 5, 0, 1], &mut w), Hs::Fail(CLOSE_REFUSED));
    }

    #[test]
    fn http_connect() {
        let up = parse_url("http://user:pw@proxy.example:3128").unwrap();
        let (mut hs, first) = Handshake::start(&up, Target::Name("a.example".into(), 443));
        let req = String::from_utf8(first).unwrap();
        assert!(req.starts_with("CONNECT a.example:443 HTTP/1.1\r\nHost: a.example:443\r\nProxy-Authorization: Basic dXNlcjpwdw==\r\n\r\n"), "{req}");
        let mut w = Vec::new();
        assert_eq!(hs.input(&up, b"HTTP/1.1 200 OK\r\n", &mut w), Hs::More);
        assert_eq!(hs.input(&up, b"\r\nhello", &mut w), Hs::Done(b"hello".to_vec()));
        let (mut no, _) = Handshake::start(&up, Target::Name("a.example".into(), 443));
        assert_eq!(no.input(&up, b"HTTP/1.1 407 Auth\r\n\r\n", &mut w), Hs::Fail(CLOSE_BLOCKED));
    }
}
