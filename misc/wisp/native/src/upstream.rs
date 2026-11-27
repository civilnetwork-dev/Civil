//! `upstream`: every TCP stream through one SOCKS5 (RFC 1928 / 1929) or HTTP
//! CONNECT (RFC 9110 9.3.6) proxy, Tor included. The URL rules follow
//! finalwisp's server/src/upstream.rs (Apache-2.0, see ../NOTICE).
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::BytesMut;
use parking_lot::Mutex;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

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
    /// the proxy's addresses and when they were looked up
    addrs: Mutex<(Arc<Vec<IpAddr>>, Option<Instant>)>,
}

/// How long the proxy host's addresses are reused before a new lookup.
const REFRESH: Duration = Duration::from_secs(30);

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
    let (host, port) = if let Some(r) = hostport.strip_prefix('[') {
        let (h, after) = r.split_once(']').ok_or("upstream: unclosed [")?;
        let p = match after {
            "" => None,
            a => Some(a.strip_prefix(':').ok_or("upstream: junk after ]")?),
        };
        (h, p)
    } else {
        match hostport.rsplit_once(':') {
            Some((h, _)) if h.contains(':') => return Err("upstream: an IPv6 address goes in brackets ([::1]:1080)".into()),
            Some((h, p)) => (h, Some(p)),
            None => (hostport, None),
        }
    };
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
    Ok(Upstream {
        kind,
        remote_dns,
        host: host.to_string(),
        port,
        socks_auth,
        http_auth,
        shown,
        addrs: Mutex::new((Arc::new(Vec::new()), None)),
    })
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
pub enum Target<'a> {
    Addr(SocketAddr),
    Name(&'a str, u16),
}

fn socks_reason(rep: u8) -> u8 {
    match rep {
        2 => CLOSE_BLOCKED,                     // not allowed by the ruleset
        3 | 4 => CLOSE_UNREACHABLE,             // network or host unreachable
        5 => CLOSE_REFUSED,
        6 => CLOSE_TIMEOUT,                     // TTL expired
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

impl Upstream {
    async fn proxy_addrs(&self) -> Result<Arc<Vec<IpAddr>>, u8> {
        if let Ok(ip) = self.host.parse::<IpAddr>() {
            return Ok(Arc::new(vec![ip]));
        }
        {
            let a = self.addrs.lock();
            if a.1.is_some_and(|t| t.elapsed() < REFRESH) && !a.0.is_empty() {
                return Ok(a.0.clone());
            }
        }
        match tokio::net::lookup_host((self.host.as_str(), self.port)).await {
            Ok(it) => {
                let mut v: Vec<IpAddr> = Vec::new();
                for a in it {
                    if !v.contains(&a.ip()) {
                        v.push(a.ip());
                    }
                }
                if v.is_empty() {
                    return Err(CLOSE_UNREACHABLE);
                }
                let v = Arc::new(v);
                *self.addrs.lock() = (v.clone(), Some(Instant::now()));
                Ok(v)
            }
            // a failed lookup keeps the last good list: never a fall back to direct egress
            Err(_) => {
                let a = self.addrs.lock();
                if a.0.is_empty() {
                    Err(CLOSE_UNREACHABLE)
                } else {
                    Ok(a.0.clone())
                }
            }
        }
    }

    /// Open a tunnel to `target`. Returns the stream and any tunnel bytes the
    /// proxy sent along with its reply, or a Wisp close reason.
    pub async fn connect(&self, target: Target<'_>) -> Result<(TcpStream, BytesMut), u8> {
        let addrs = self.proxy_addrs().await?;
        let mut last = CLOSE_UNREACHABLE;
        let mut tcp = None;
        for ip in addrs.iter() {
            match TcpStream::connect(SocketAddr::new(*ip, self.port)).await {
                Ok(s) => {
                    tcp = Some(s);
                    break;
                }
                Err(e) => last = crate::stream::connect_reason(&e),
            }
        }
        let mut s = tcp.ok_or(last)?;
        let _ = s.set_nodelay(true);
        let r = match self.kind {
            Kind::Socks5 => self.socks5(&mut s, &target).await,
            Kind::Http => self.http(&mut s, &target).await,
        };
        match r {
            Ok(extra) => Ok((s, extra)),
            Err(Fail::Io) => Err(CLOSE_NETWORK),
            Err(Fail::Reason(r)) => Err(r),
        }
    }

    async fn socks5(&self, s: &mut TcpStream, target: &Target<'_>) -> Result<BytesMut, Fail> {
        let method = if self.socks_auth.is_some() { 2 } else { 0 };
        s.write_all(&[5, 1, method]).await?;
        let mut r = [0u8; 2];
        s.read_exact(&mut r).await?;
        if r[0] != 5 || r[1] != method {
            return Err(Fail::Reason(CLOSE_NETWORK));
        }
        if let Some(auth) = &self.socks_auth {
            s.write_all(auth).await?;
            s.read_exact(&mut r).await?;
            if r[1] != 0 {
                return Err(Fail::Reason(CLOSE_BLOCKED));
            }
        }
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
        s.write_all(&req).await?;
        let mut head = [0u8; 4];
        s.read_exact(&mut head).await?;
        if head[0] != 5 {
            return Err(Fail::Reason(CLOSE_NETWORK));
        }
        if head[1] != 0 {
            return Err(Fail::Reason(socks_reason(head[1])));
        }
        let rest = match head[3] {
            1 => 4 + 2,
            4 => 16 + 2,
            3 => {
                let mut l = [0u8; 1];
                s.read_exact(&mut l).await?;
                l[0] as usize + 2
            }
            _ => return Err(Fail::Reason(CLOSE_NETWORK)),
        };
        let mut skip = vec![0u8; rest];
        s.read_exact(&mut skip).await?;
        Ok(BytesMut::new())
    }

    async fn http(&self, s: &mut TcpStream, target: &Target<'_>) -> Result<BytesMut, Fail> {
        let authority = match target {
            Target::Addr(a) => a.to_string(),
            Target::Name(h, p) if h.contains(':') => format!("[{h}]:{p}"),
            Target::Name(h, p) => format!("{h}:{p}"),
        };
        let req = format!(
            "CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n{}\r\n",
            self.http_auth.as_deref().unwrap_or("")
        );
        s.write_all(req.as_bytes()).await?;
        let mut buf = BytesMut::with_capacity(1024);
        let end = loop {
            if buf.len() >= 8192 {
                return Err(Fail::Reason(CLOSE_NETWORK));
            }
            if s.read_buf(&mut buf).await? == 0 {
                return Err(Fail::Io);
            }
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break i + 4;
            }
        };
        let head = buf.split_to(end);
        let status = std::str::from_utf8(&head)
            .ok()
            .and_then(|t| t.split_whitespace().nth(1))
            .and_then(|c| c.parse::<u16>().ok())
            .ok_or(Fail::Reason(CLOSE_NETWORK))?;
        if !(200..300).contains(&status) {
            return Err(Fail::Reason(http_reason(status)));
        }
        Ok(buf)
    }
}

enum Fail {
    Io,
    Reason(u8),
}

impl From<std::io::Error> for Fail {
    fn from(_: std::io::Error) -> Fail {
        Fail::Io
    }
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
        // (the password may hold ':', an HTTP Basic user name may not)
        assert!(parse_url("http://a:b:c@x").is_ok());
        for bad in ["ftp://x", "socks5://x/", "socks5://::1:9", "http://a%3Ab:c@x", "socks5://x:0", "https://x", "socks5://a%zz@x"] {
            assert!(parse_url(bad).is_err(), "{bad}");
        }
        assert!(check_trust(Some(&u), false).is_err());
        assert!(check_trust(Some(&u), true).is_ok());
        assert!(check_trust(None, true).is_err());
    }
}
