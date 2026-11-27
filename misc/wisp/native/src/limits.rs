//! Rates and counts: token buckets (per client address, per destination),
//! bandwidth pacers, the connection table and the dead-destination memory of
//! `dest_failfast`.
use std::collections::HashMap;
use std::hash::Hash;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use parking_lot::Mutex;

pub use crate::rates::{ip_key, parse_rate, parse_size, IpKey, Rate};

#[derive(Clone, Copy)]
struct Bucket {
    tokens: f64,
    last: Instant,
}

impl Bucket {
    fn full(r: &Rate, now: Instant) -> Bucket {
        Bucket { tokens: r.burst, last: now }
    }
    fn refill(&mut self, r: &Rate, now: Instant) {
        let dt = now.saturating_duration_since(self.last).as_secs_f64();
        self.tokens = (self.tokens + dt * r.per_sec).min(r.burst);
        self.last = now;
    }
    /// Take `n` whatever the balance; the time until the balance is back at 0.
    fn debt(&mut self, r: &Rate, n: f64, now: Instant) -> Duration {
        self.refill(r, now);
        self.tokens -= n;
        if self.tokens >= 0.0 {
            Duration::ZERO
        } else {
            Duration::from_secs_f64(-self.tokens / r.per_sec)
        }
    }
}

/// One bucket per key, created full on first use.
pub struct Keyed<K> {
    map: Mutex<HashMap<K, Bucket>>,
}

impl<K: Hash + Eq + Copy> Default for Keyed<K> {
    fn default() -> Self {
        Keyed { map: Mutex::new(HashMap::new()) }
    }
}

impl<K: Hash + Eq + Copy> Keyed<K> {
    fn with<T>(&self, k: K, r: &Rate, f: impl FnOnce(&mut Bucket, Instant) -> T) -> T {
        let now = Instant::now();
        let mut m = self.map.lock();
        if m.len() >= 1 << 16 {
            // a full bucket is the same as no bucket: drop those
            m.retain(|_, b| {
                b.refill(r, now);
                b.tokens < r.burst
            });
        }
        let b = m.entry(k).or_insert_with(|| Bucket::full(r, now));
        f(b, now)
    }

    /// Take `n` tokens if they are there.
    pub fn try_take(&self, k: K, r: &Rate, n: f64) -> bool {
        self.with(k, r, |b, now| {
            b.refill(r, now);
            if b.tokens >= n {
                b.tokens -= n;
                true
            } else {
                false
            }
        })
    }

    /// Take `n` tokens on credit; how long the caller should wait.
    pub fn debt(&self, k: K, r: &Rate, n: f64) -> Duration {
        self.with(k, r, |b, now| b.debt(r, n, now))
    }

    pub fn clear(&self) {
        self.map.lock().clear();
    }
}

/// A bandwidth limit for one connection or stream: callers take bytes on
/// credit and sleep off the debt, so the average stays at the rate.
pub struct Pacer {
    rate: Rate,
    b: Mutex<Bucket>,
}

impl Pacer {
    pub fn new(rate: Rate) -> Pacer {
        Pacer { rate, b: Mutex::new(Bucket::full(&rate, Instant::now())) }
    }
    pub async fn take(&self, n: usize) {
        let d = self.b.lock().debt(&self.rate, n as f64, Instant::now());
        if !d.is_zero() {
            tokio::time::sleep(d).await;
        }
    }
}

/// Open client connections, in total and per client address.
#[derive(Default)]
pub struct ConnTable {
    pub total: AtomicU32,
    per_ip: Mutex<HashMap<IpKey, u32>>,
}

/// One admitted connection; dropping it gives the slot back.
pub struct ConnSlot {
    table: &'static ConnTable,
    key: Option<IpKey>,
}

impl ConnTable {
    /// Reserve a slot, or the refusal: `conns` over `max_conns`, `ip_conns`
    /// over `max_conns_per_ip` (0 = no limit).
    pub fn admit(&'static self, ip: Option<IpAddr>, max_conns: u32, max_per_ip: u32) -> Result<ConnSlot, &'static str> {
        let total = self.total.fetch_add(1, Ordering::AcqRel) + 1;
        if max_conns > 0 && total > max_conns {
            self.total.fetch_sub(1, Ordering::AcqRel);
            return Err("conns");
        }
        let key = ip.map(ip_key);
        if let Some(k) = key {
            let mut m = self.per_ip.lock();
            let n = m.entry(k).or_insert(0);
            if max_per_ip > 0 && *n >= max_per_ip {
                drop(m);
                self.total.fetch_sub(1, Ordering::AcqRel);
                return Err("ip_conns");
            }
            *n += 1;
        }
        Ok(ConnSlot { table: self, key })
    }

    fn release(&self, key: Option<IpKey>) {
        self.total.fetch_sub(1, Ordering::AcqRel);
        if let Some(k) = key {
            let mut m = self.per_ip.lock();
            if let Some(n) = m.get_mut(&k) {
                *n -= 1;
                if *n == 0 {
                    m.remove(&k);
                }
            }
        }
    }
}

impl Drop for ConnSlot {
    fn drop(&mut self) {
        self.table.release(self.key);
    }
}

/// `dest_failfast`: destinations (address and port) whose connects time out.
/// Eight timeouts within 10 seconds, with no connect opening since, mark one
/// dead for 30 seconds: new streams to it fail at once (CLOSE 0x43), except
/// one probe per second. The first connect that opens clears it.
#[derive(Default)]
pub struct DestHealth {
    map: Mutex<HashMap<SocketAddr, Dest>>,
}

struct Dest {
    timeouts: u32,
    since: Instant,
    dead_until: Option<Instant>,
    probe_at: Option<Instant>,
}

const DEAD_AFTER: u32 = 8;
const WINDOW: Duration = Duration::from_secs(10);
const DEAD_FOR: Duration = Duration::from_secs(30);
const PROBE_EVERY: Duration = Duration::from_secs(1);

impl DestHealth {
    /// false = refuse at once: the destination is dead and this is not the probe.
    pub fn admit(&self, d: SocketAddr) -> bool {
        let now = Instant::now();
        let mut m = self.map.lock();
        let Some(e) = m.get_mut(&d) else { return true };
        match e.dead_until {
            Some(t) if t > now => {
                if e.probe_at.is_none_or(|p| now.saturating_duration_since(p) >= PROBE_EVERY) {
                    e.probe_at = Some(now);
                    true
                } else {
                    false
                }
            }
            Some(_) => {
                m.remove(&d);
                true
            }
            None => true,
        }
    }

    pub fn timed_out(&self, d: SocketAddr) {
        let now = Instant::now();
        let mut m = self.map.lock();
        if m.len() >= 1 << 16 {
            m.retain(|_, e| e.dead_until.is_some_and(|t| t > now) || now.saturating_duration_since(e.since) < WINDOW);
        }
        let e = m.entry(d).or_insert(Dest { timeouts: 0, since: now, dead_until: None, probe_at: None });
        if now.saturating_duration_since(e.since) > WINDOW {
            (e.timeouts, e.since) = (0, now);
        }
        e.timeouts += 1;
        if e.timeouts >= DEAD_AFTER {
            e.dead_until = Some(now + DEAD_FOR);
        }
    }

    pub fn opened(&self, d: SocketAddr) {
        let mut m = self.map.lock();
        if !m.is_empty() {
            m.remove(&d);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_refuses_past_the_burst() {
        let k: Keyed<u32> = Keyed::default();
        let r = Rate { per_sec: 1.0, burst: 2.0 };
        assert!(k.try_take(1, &r, 1.0) && k.try_take(1, &r, 1.0));
        assert!(!k.try_take(1, &r, 1.0));
        assert!(k.try_take(2, &r, 1.0));
        assert!(k.debt(3, &r, 4.0) > Duration::from_millis(1500));
    }

    #[test]
    fn dead_destination_probes() {
        let h = DestHealth::default();
        let d: SocketAddr = "203.0.113.1:443".parse().unwrap();
        for _ in 0..DEAD_AFTER {
            assert!(h.admit(d));
            h.timed_out(d);
        }
        assert!(h.admit(d)); // the probe
        assert!(!h.admit(d));
        h.opened(d);
        assert!(h.admit(d));
    }
}
