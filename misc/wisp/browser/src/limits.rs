//! Rates and counts as ../../native/src/limits.rs has them, on the engine's
//! millisecond clock (host.rs) instead of `Instant`, which wasm32 lacks: token
//! buckets, bandwidth pacers, the connection table and the dead-destination
//! memory of `dest_failfast`. The engine runs on one thread, so no locks.
//! Destinations are keyed by their text (`addr:port`, or `name:port` when the
//! browser's resolver picks the address).
use std::collections::HashMap;
use std::hash::Hash;

use crate::rates::{IpKey, Rate};

#[derive(Clone, Copy)]
struct Bucket {
    tokens: f64,
    last: f64,
}

impl Bucket {
    fn full(r: &Rate, now: f64) -> Bucket {
        Bucket { tokens: r.burst, last: now }
    }
    fn refill(&mut self, r: &Rate, now: f64) {
        let dt = (now - self.last).max(0.0) / 1000.0;
        self.tokens = (self.tokens + dt * r.per_sec).min(r.burst);
        self.last = now;
    }
    /// Take `n` whatever the balance; milliseconds until it is back at 0.
    fn debt(&mut self, r: &Rate, n: f64, now: f64) -> f64 {
        self.refill(r, now);
        self.tokens -= n;
        if self.tokens >= 0.0 {
            0.0
        } else {
            -self.tokens / r.per_sec * 1000.0
        }
    }
}

/// One bucket per key, created full on first use.
pub struct Keyed<K> {
    map: HashMap<K, Bucket>,
}

impl<K> Default for Keyed<K> {
    fn default() -> Self {
        Keyed { map: HashMap::new() }
    }
}

impl<K: Hash + Eq> Keyed<K> {
    fn with<T>(&mut self, k: K, r: &Rate, now: f64, f: impl FnOnce(&mut Bucket) -> T) -> T {
        if self.map.len() >= 1 << 16 {
            // a full bucket is the same as no bucket: drop those
            self.map.retain(|_, b| {
                b.refill(r, now);
                b.tokens < r.burst
            });
        }
        f(self.map.entry(k).or_insert_with(|| Bucket::full(r, now)))
    }

    /// Take `n` tokens if they are there.
    pub fn try_take(&mut self, k: K, r: &Rate, n: f64, now: f64) -> bool {
        self.with(k, r, now, |b| {
            b.refill(r, now);
            let ok = b.tokens >= n;
            if ok {
                b.tokens -= n;
            }
            ok
        })
    }

    /// Take `n` tokens on credit; how many milliseconds to wait.
    pub fn debt(&mut self, k: K, r: &Rate, n: f64, now: f64) -> f64 {
        self.with(k, r, now, |b| b.debt(r, n, now))
    }
}

/// A bandwidth limit for one connection or stream: bytes taken on credit,
/// the debt waited off, so the average stays at the rate.
pub struct Pacer {
    rate: Rate,
    b: Bucket,
}

impl Pacer {
    pub fn new(rate: Rate, now: f64) -> Pacer {
        Pacer { rate, b: Bucket::full(&rate, now) }
    }
    /// Milliseconds to wait before the next `n` bytes.
    pub fn take(&mut self, n: usize, now: f64) -> f64 {
        self.b.debt(&self.rate, n as f64, now)
    }
}

/// Open client connections, in total and per client address.
#[derive(Default)]
pub struct ConnTable {
    pub total: u32,
    per_ip: HashMap<IpKey, u32>,
}

impl ConnTable {
    /// Reserve a slot, or the refusal: `conns` over `max_conns`, `ip_conns`
    /// over `max_conns_per_ip` (0 = no limit).
    pub fn admit(&mut self, key: Option<IpKey>, max_conns: u32, max_per_ip: u32) -> Result<(), &'static str> {
        if max_conns > 0 && self.total >= max_conns {
            return Err("conns");
        }
        if let Some(k) = key {
            let n = self.per_ip.entry(k).or_insert(0);
            if max_per_ip > 0 && *n >= max_per_ip {
                return Err("ip_conns");
            }
            *n += 1;
        }
        self.total += 1;
        Ok(())
    }

    pub fn release(&mut self, key: Option<IpKey>) {
        self.total = self.total.saturating_sub(1);
        if let Some(k) = key {
            if let Some(n) = self.per_ip.get_mut(&k) {
                *n -= 1;
                if *n == 0 {
                    self.per_ip.remove(&k);
                }
            }
        }
    }
}

/// `dest_failfast`: destinations whose connects time out. Eight timeouts
/// within 10 seconds, with no connect opening since, mark one dead for 30
/// seconds: new streams to it fail at once (CLOSE 0x43), except one probe per
/// second. The first connect that opens clears it.
#[derive(Default)]
pub struct DestHealth {
    map: HashMap<String, Dest>,
}

struct Dest {
    timeouts: u32,
    since: f64,
    dead_until: Option<f64>,
    probe_at: Option<f64>,
}

const DEAD_AFTER: u32 = 8;
const WINDOW: f64 = 10_000.0;
const DEAD_FOR: f64 = 30_000.0;
const PROBE_EVERY: f64 = 1_000.0;

impl DestHealth {
    /// false = refuse at once: the destination is dead and this is not the probe.
    pub fn admit(&mut self, d: &str, now: f64) -> bool {
        let Some(e) = self.map.get_mut(d) else { return true };
        match e.dead_until {
            Some(t) if t > now => {
                if e.probe_at.is_none_or(|p| now - p >= PROBE_EVERY) {
                    e.probe_at = Some(now);
                    true
                } else {
                    false
                }
            }
            Some(_) => {
                self.map.remove(d);
                true
            }
            None => true,
        }
    }

    pub fn timed_out(&mut self, d: &str, now: f64) {
        if self.map.len() >= 1 << 16 {
            self.map.retain(|_, e| e.dead_until.is_some_and(|t| t > now) || now - e.since < WINDOW);
        }
        let e = self.map.entry(d.to_string()).or_insert(Dest { timeouts: 0, since: now, dead_until: None, probe_at: None });
        if now - e.since > WINDOW {
            (e.timeouts, e.since) = (0, now);
        }
        e.timeouts += 1;
        if e.timeouts >= DEAD_AFTER {
            e.dead_until = Some(now + DEAD_FOR);
        }
    }

    pub fn opened(&mut self, d: &str) {
        if !self.map.is_empty() {
            self.map.remove(d);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_refuses_past_the_burst_and_refills() {
        let mut k: Keyed<u32> = Keyed::default();
        let r = Rate { per_sec: 1.0, burst: 2.0 };
        assert!(k.try_take(1, &r, 1.0, 0.0) && k.try_take(1, &r, 1.0, 0.0));
        assert!(!k.try_take(1, &r, 1.0, 0.0));
        assert!(k.try_take(1, &r, 1.0, 1000.0));
        assert!(k.try_take(2, &r, 1.0, 0.0));
        assert!(k.debt(3, &r, 4.0, 0.0) > 1500.0);
    }

    #[test]
    fn pacer_waits_off_its_debt() {
        let mut p = Pacer::new(Rate { per_sec: 1000.0, burst: 1000.0 }, 0.0);
        assert_eq!(p.take(1000, 0.0), 0.0);
        assert_eq!(p.take(500, 0.0), 500.0);
    }

    #[test]
    fn table_counts_per_address() {
        let mut t = ConnTable::default();
        assert!(t.admit(Some(1), 0, 1).is_ok());
        assert_eq!(t.admit(Some(1), 0, 1), Err("ip_conns"));
        assert!(t.admit(None, 2, 0).is_ok());
        assert_eq!(t.admit(Some(2), 2, 0), Err("conns"));
        t.release(Some(1));
        assert!(t.admit(Some(1), 0, 1).is_ok());
    }

    #[test]
    fn dead_destination_probes() {
        let mut h = DestHealth::default();
        let d = "203.0.113.1:443";
        for _ in 0..DEAD_AFTER {
            assert!(h.admit(d, 0.0));
            h.timed_out(d, 0.0);
        }
        assert!(h.admit(d, 0.0)); // the probe
        assert!(!h.admit(d, 10.0));
        assert!(h.admit(d, 1100.0)); // next probe
        h.opened(d);
        assert!(h.admit(d, 1101.0));
    }
}
