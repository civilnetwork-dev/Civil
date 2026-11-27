//! The bridge: for a runtime that cannot hand over a socket (Bun, and Windows),
//! the host process opens a connection to this private listener, writes a
//! one-time ticket, then copies bytes both ways while the engine does all the
//! WebSocket and Wisp work. A ticket is 16 random bytes, good once, for 30
//! seconds, and carries the connection's details from `ticket()`.
use std::collections::HashMap;
use std::time::{Duration, Instant};

use bytes::Bytes;
use parking_lot::Mutex;
use ring::rand::SecureRandom;
use tokio::io::{AsyncRead, AsyncReadExt};

use crate::conn::{self, Meta};
use crate::log::warning;

pub type Ticket = [u8; 16];

const TICKET_LIFE: Duration = Duration::from_secs(30);
const TICKET_WAIT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct Tickets {
    map: Mutex<HashMap<Ticket, (Meta, Instant)>>,
}

impl Tickets {
    pub fn issue(&self, meta: Meta) -> Option<Ticket> {
        let mut t = [0u8; 16];
        ring::rand::SystemRandom::new().fill(&mut t).ok()?;
        let now = Instant::now();
        let mut m = self.map.lock();
        if m.len() >= 256 {
            m.retain(|_, (_, at)| now.saturating_duration_since(*at) < TICKET_LIFE);
        }
        m.insert(t, (meta, now));
        Some(t)
    }

    fn take(&self, t: &Ticket) -> Option<Meta> {
        let (meta, at) = self.map.lock().remove(t)?;
        (at.elapsed() < TICKET_LIFE).then_some(meta)
    }
}

/// Where the host process connects: a Unix socket path, or a loopback port.
#[derive(Clone, Debug)]
pub enum Addr {
    #[cfg_attr(not(unix), allow(dead_code))]
    Path(String),
    #[cfg_attr(unix, allow(dead_code))]
    Port(u16),
}

/// Read and check the connection's ticket; its details.
async fn admit<S: AsyncRead + Unpin>(s: &mut S) -> Option<Meta> {
    let mut t = [0u8; 16];
    match tokio::time::timeout(TICKET_WAIT, s.read_exact(&mut t)).await {
        Ok(Ok(_)) => {}
        _ => return None,
    }
    let meta = crate::engine().tickets.take(&t);
    if meta.is_none() {
        warning!("bridge connection with an unknown or expired ticket");
    }
    meta
}

/// Start the listener (in the runtime's context).
pub fn start() -> std::io::Result<Addr> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let mut seed = [0u8; 8];
        let _ = ring::rand::SystemRandom::new().fill(&mut seed);
        let dir = std::env::temp_dir().join(format!("wisp-{}-{:016x}", std::process::id(), u64::from_ne_bytes(seed)));
        std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
        let path = dir.join("s");
        let l = tokio::net::UnixListener::bind(&path)?;
        tokio::spawn(async move {
            loop {
                match l.accept().await {
                    Ok((mut s, _)) => {
                        tokio::spawn(async move {
                            let Some(meta) = admit(&mut s).await else { return };
                            let Ok(s) = s.into_std() else { return };
                            crate::rt::spawn(move || async move {
                                if let Ok(s) = tokio::net::UnixStream::from_std(s) {
                                    conn::serve(s, Bytes::new(), meta).await;
                                }
                            });
                        });
                    }
                    Err(e) => {
                        warning!("bridge accept: {e}");
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        });
        Ok(Addr::Path(path.to_string_lossy().into_owned()))
    }
    #[cfg(not(unix))]
    {
        let std = std::net::TcpListener::bind(("127.0.0.1", 0))?;
        std.set_nonblocking(true)?;
        let port = std.local_addr()?.port();
        let l = tokio::net::TcpListener::from_std(std)?;
        tokio::spawn(async move {
            loop {
                match l.accept().await {
                    Ok((mut s, _)) => {
                        let _ = s.set_nodelay(true);
                        tokio::spawn(async move {
                            let Some(meta) = admit(&mut s).await else { return };
                            let Ok(s) = s.into_std() else { return };
                            crate::rt::spawn(move || async move {
                                if let Ok(s) = tokio::net::TcpStream::from_std(s) {
                                    conn::serve(s, Bytes::new(), meta).await;
                                }
                            });
                        });
                    }
                    Err(e) => {
                        warning!("bridge accept: {e}");
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        });
        Ok(Addr::Port(port))
    }
}
