//! Rate and size options and the client address key the per-address limits
//! use: plain parsing, no clock and no locks, so the browser engine
//! (../../browser) compiles this file as it is. limits.rs has the buckets.
use std::net::IpAddr;

/// A client address as the per-address limits count it: an IPv4 address, or
/// the /64 an IPv6 address is in (one host usually has the whole /64).
pub type IpKey = u128;

pub fn ip_key(ip: IpAddr) -> IpKey {
    match ip.to_canonical() {
        IpAddr::V4(a) => u128::from(a.to_ipv6_mapped()),
        IpAddr::V6(a) => u128::from(a) & !((1u128 << 64) - 1),
    }
}

/// A size: a plain number of bytes, or one with K, M or G (powers of 1024).
pub fn parse_size(s: &str) -> Option<u64> {
    let s = s.trim();
    let (num, mul) = match s.as_bytes().last()? {
        b'K' | b'k' => (&s[..s.len() - 1], 1u64 << 10),
        b'M' | b'm' => (&s[..s.len() - 1], 1 << 20),
        b'G' | b'g' => (&s[..s.len() - 1], 1 << 30),
        b'T' | b't' => (&s[..s.len() - 1], 1 << 40),
        _ => (s, 1),
    };
    num.parse::<u64>().ok()?.checked_mul(mul)
}

/// A rate with a burst: tokens per second, and the most that may be saved up.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rate {
    pub per_sec: f64,
    pub burst: f64,
}

/// `R[/B]`: R per second with a burst of B (`default_burst(R)` without one).
/// `sizes` reads both as sizes (`1M/2M`).
pub fn parse_rate(s: &str, sizes: bool, default_burst: impl Fn(f64) -> f64) -> Option<Rate> {
    let num = |t: &str| if sizes { parse_size(t) } else { t.trim().parse::<u64>().ok() };
    let (r, b) = match s.split_once('/') {
        Some((r, b)) => (num(r)?, Some(num(b)?)),
        None => (num(s)?, None),
    };
    if r == 0 {
        return None;
    }
    let per_sec = r as f64;
    let burst = b.map_or_else(|| default_burst(per_sec), |b| b as f64);
    (burst >= 1.0).then_some(Rate { per_sec, burst })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_and_rates() {
        assert_eq!(parse_size("16K"), Some(16384));
        assert_eq!(parse_size("4M"), Some(4 << 20));
        assert_eq!(parse_size("7"), Some(7));
        assert_eq!(parse_size("x"), None);
        assert_eq!(parse_rate("10", false, |r| 2.0 * r), Some(Rate { per_sec: 10.0, burst: 20.0 }));
        assert_eq!(parse_rate("10/3", false, |r| 2.0 * r), Some(Rate { per_sec: 10.0, burst: 3.0 }));
        assert_eq!(parse_rate("1M/2M", true, |r| r), Some(Rate { per_sec: 1048576.0, burst: 2097152.0 }));
        assert_eq!(parse_rate("0", false, |r| r), None);
    }

    #[test]
    fn keys_group_ipv6_by_64() {
        let a: IpAddr = "2001:db8:1:2::1".parse().unwrap();
        let b: IpAddr = "2001:db8:1:2:ffff::9".parse().unwrap();
        let c: IpAddr = "2001:db8:1:3::1".parse().unwrap();
        assert_eq!(ip_key(a), ip_key(b));
        assert_ne!(ip_key(a), ip_key(c));
        let v4: IpAddr = "1.2.3.4".parse().unwrap();
        let mapped: IpAddr = "::ffff:1.2.3.4".parse().unwrap();
        assert_eq!(ip_key(v4), ip_key(mapped));
    }
}
