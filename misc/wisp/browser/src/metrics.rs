//! The counters and gauges of ../../native/src/metrics.rs, by the same names,
//! as Prometheus text (`metrics()`, `metrics_listen`) or one log line
//! (`metrics_interval`). One thread, so plain integers.
use std::fmt::Write as _;

#[derive(Default)]
pub struct Metrics {
    pub accepted: u64,
    pub refuse_conns: u64,
    pub refuse_ip_conns: u64,
    pub refuse_ip_connrate: u64,
    pub connections: i64,
    pub streams: i64,
    pub connects: u64,
    pub opened: u64,
    pub refuse_policy: u64,
    pub refuse_limit: u64,
    pub refuse_admit: u64,
    pub refuse_dest_dead: u64,
    pub upstream_fail: u64,
    pub dns_lookups: u64,
    pub dns_hits: u64,
    pub dns_fail: u64,
    pub bytes_up: u64,
    pub bytes_down: u64,
    /// bytes queued for targets, not yet written
    pub buffered: i64,
    pub close: Vec<u64>,
}

impl Metrics {
    pub fn new() -> Metrics {
        Metrics { close: vec![0; 256], ..Metrics::default() }
    }

    /// Prometheus text exposition format 0.0.4.
    pub fn prometheus(&self) -> String {
        let mut o = String::with_capacity(4096);
        let mut put = |name: &str, kind: &str, help: &str, value: i128| {
            let _ = write!(o, "# HELP wisp_{name} {help}\n# TYPE wisp_{name} {kind}\nwisp_{name} {value}\n");
        };
        let counters: [(&str, &str, u64); 16] = [
            ("accepted_total", "client connections upgraded to Wisp", self.accepted),
            ("refuse_conns_total", "connections refused by max_conns", self.refuse_conns),
            ("refuse_ip_conns_total", "connections refused by max_conns_per_ip", self.refuse_ip_conns),
            ("refuse_ip_connrate_total", "connections refused by conn_rate_per_ip", self.refuse_ip_connrate),
            ("connects_total", "streams admitted to resolve and connect", self.connects),
            ("opened_total", "streams whose target connection opened", self.opened),
            ("refuse_policy_total", "CONNECTs refused by the destination policy", self.refuse_policy),
            ("refuse_limit_total", "CONNECTs refused by a stream count or rate limit", self.refuse_limit),
            ("refuse_admit_total", "CONNECTs refused over the memory budget", self.refuse_admit),
            ("refuse_dest_dead_total", "CONNECTs refused by dest_failfast", self.refuse_dest_dead),
            ("upstream_fail_total", "connects through the upstream proxy that failed", self.upstream_fail),
            ("dns_lookups_total", "names looked up", self.dns_lookups),
            ("dns_cache_hits_total", "names answered from the cache", self.dns_hits),
            ("dns_fail_total", "lookups that failed or timed out", self.dns_fail),
            ("upload_bytes_total", "bytes written to targets", self.bytes_up),
            ("download_bytes_total", "bytes read from targets", self.bytes_down),
        ];
        let gauges: [(&str, &str, i64); 3] = [
            ("connections", "open client connections", self.connections),
            ("streams", "open streams", self.streams),
            ("buffered_bytes", "bytes queued and not yet written", self.buffered),
        ];
        for (name, help, v) in counters {
            put(name, "counter", help, v as i128);
        }
        for (name, help, v) in gauges {
            put(name, "gauge", help, v as i128);
        }
        o.push_str("# HELP wisp_close_total stream CLOSE packets sent to clients, by reason\n# TYPE wisp_close_total counter\n");
        for (reason, n) in self.close.iter().enumerate().filter(|(_, n)| **n > 0) {
            let _ = writeln!(o, "wisp_close_total{{reason=\"0x{reason:02x}\"}} {n}");
        }
        o
    }

    /// The one line `metrics_interval` prints.
    pub fn line(&self) -> String {
        format!(
            "metrics conns={} streams={} accepted={} connects={} opened={} up={} down={} buffered={} refused_policy={} refused_limit={} refused_admit={}",
            self.connections,
            self.streams,
            self.accepted,
            self.connects,
            self.opened,
            self.bytes_up,
            self.bytes_down,
            self.buffered,
            self.refuse_policy,
            self.refuse_limit,
            self.refuse_admit,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_names_match_the_native_engine() {
        let mut m = Metrics::new();
        m.accepted = 3;
        m.close[0x48] = 2;
        let t = m.prometheus();
        assert!(t.contains("# TYPE wisp_accepted_total counter\nwisp_accepted_total 3\n"), "{t}");
        assert!(t.contains("wisp_close_total{reason=\"0x48\"} 2\n"), "{t}");
        assert!(m.line().starts_with("metrics conns=0 streams=0 accepted=3"));
    }
}
