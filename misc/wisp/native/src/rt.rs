//! Thread per core. Each worker thread runs a single-threaded tokio runtime of
//! its own (with its own poller: epoll, kqueue or IOCP, whatever the OS has),
//! and a client connection lives on one worker together with all of its
//! streams, so none of its tasks ever wakes another thread and their state
//! needs no locks. The engine's other runtime (lib.rs) only accepts and
//! hands connections to the least busy worker.
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::OnceLock;

use tokio::sync::mpsc;

type Job = Box<dyn FnOnce() -> Pin<Box<dyn Future<Output = ()>>> + Send>;

struct Worker {
    tx: mpsc::UnboundedSender<Job>,
    /// connections (and other jobs) running on it
    load: AtomicUsize,
}

static WORKERS: OnceLock<Vec<Worker>> = OnceLock::new();
static NEXT: AtomicUsize = AtomicUsize::new(0);

fn worker(i: usize) -> Worker {
    let (tx, mut rx) = mpsc::unbounded_channel::<Job>();
    std::thread::Builder::new()
        .name(format!("wisp-{i}"))
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("failed to build a worker runtime");
            let local = tokio::task::LocalSet::new();
            local.block_on(&rt, async move {
                while let Some(job) = rx.recv().await {
                    tokio::task::spawn_local(job());
                }
            });
        })
        .expect("failed to start a worker thread");
    Worker { tx, load: AtomicUsize::new(0) }
}

/// Start `n` workers, once; later calls keep the first number.
pub fn start(n: usize) -> usize {
    WORKERS.get_or_init(|| (0..n.max(1)).map(worker).collect()).len()
}

struct Load(usize);

impl Drop for Load {
    fn drop(&mut self) {
        WORKERS.get().expect("workers")[self.0].load.fetch_sub(1, Relaxed);
    }
}

/// Run `f()` on the least busy worker (ties go round). `f` builds its future
/// there, so the future need not be `Send`.
pub fn spawn<F, Fut>(f: F)
where
    F: FnOnce() -> Fut + Send + 'static,
    Fut: Future<Output = ()> + 'static,
{
    let ws = WORKERS.get_or_init(|| {
        let n = std::thread::available_parallelism().map_or(2, |n| n.get());
        (0..n).map(worker).collect()
    });
    let first = NEXT.fetch_add(1, Relaxed);
    let i = (0..ws.len()).map(|k| (first + k) % ws.len()).min_by_key(|&i| ws[i].load.load(Relaxed)).unwrap_or(0);
    ws[i].load.fetch_add(1, Relaxed);
    let job: Job = Box::new(move || {
        Box::pin(async move {
            let _load = Load(i);
            f().await;
        })
    });
    if ws[i].tx.send(job).is_err() {
        ws[i].load.fetch_sub(1, Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;
    use std::time::Duration;

    #[test]
    fn jobs_run_on_workers_with_non_send_state() {
        start(2);
        let (tx, rx) = std::sync::mpsc::channel();
        for k in 0..8 {
            let tx = tx.clone();
            spawn(move || async move {
                let local = Rc::new(k); // not Send: fine on a worker
                tokio::task::yield_now().await;
                let name = std::thread::current().name().unwrap_or("").to_string();
                tx.send((*local, name)).unwrap();
            });
        }
        let mut got: Vec<(i32, String)> = (0..8).map(|_| rx.recv_timeout(Duration::from_secs(5)).unwrap()).collect();
        got.sort();
        assert_eq!(got.iter().map(|g| g.0).collect::<Vec<_>>(), (0..8).collect::<Vec<_>>());
        assert!(got.iter().all(|g| g.1.starts_with("wisp-")));
    }
}
