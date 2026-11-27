//! Zero-copy downloads on Linux, as finalwisp does them: a stream moves what
//! its target sent into its connection's pipe (`splice`, no copy into this
//! process), the writer sends the frame headers and then moves the payload
//! on to the client. Server frames are not masked, so the payload leaves as
//! it came. Every other OS, and every frame when no pipe is to be had, takes
//! the copy path in stream.rs.
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};

/// Pipe size asked for, and the least that is worth splicing through. Over
/// the per-user pipe quota (fs.pipe-user-pages-soft) the kernel hands out
/// one-page pipes: those connections copy.
const SIZE: usize = 256 << 10;
const MIN: usize = 64 << 10;

pub struct Pipe {
    pub r: OwnedFd,
    pub w: OwnedFd,
    pub cap: usize,
}

impl Pipe {
    pub fn new() -> Option<Pipe> {
        let mut fds = [0 as RawFd; 2];
        // SAFETY: pipe2 fills both descriptors or fails.
        if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_NONBLOCK | libc::O_CLOEXEC) } != 0 {
            return None;
        }
        // SAFETY: fresh descriptors this function now owns.
        let (r, w) = unsafe { (OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])) };
        // SAFETY: fcntl on a live pipe descriptor.
        let set = unsafe { libc::fcntl(w.as_raw_fd(), libc::F_SETPIPE_SZ, SIZE as libc::c_int) };
        let cap = if set > 0 { set } else { unsafe { libc::fcntl(w.as_raw_fd(), libc::F_GETPIPE_SZ) } };
        (cap as usize >= MIN).then_some(Pipe { r, w, cap: cap as usize })
    }
}

/// Bytes waiting in a socket's receive queue.
pub fn queued(fd: RawFd) -> usize {
    let mut n: libc::c_int = 0;
    // SAFETY: FIONREAD writes one int.
    if unsafe { libc::ioctl(fd, libc::FIONREAD, &mut n) } == 0 {
        n.max(0) as usize
    } else {
        0
    }
}

/// Move up to `len` bytes from `from` to `to` without waiting. `more`: more
/// is about to follow (MSG_MORE), so a small tail need not leave alone.
pub fn splice(from: RawFd, to: RawFd, len: usize, more: bool) -> io::Result<usize> {
    let flags = libc::SPLICE_F_MOVE | libc::SPLICE_F_NONBLOCK | if more { libc::SPLICE_F_MORE } else { 0 };
    // SAFETY: plain descriptors and null offsets (both ends are streams).
    let n = unsafe { libc::splice(from, std::ptr::null_mut(), to, std::ptr::null_mut(), len, flags) };
    if n < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(n as usize)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn bytes_go_socket_to_pipe_to_socket() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut a = std::net::TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let (b, _) = l.accept().unwrap();
        let (c_listen, mut d) = {
            let l2 = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let c = std::net::TcpStream::connect(l2.local_addr().unwrap()).unwrap();
            let (d, _) = l2.accept().unwrap();
            (c, d)
        };
        let p = Pipe::new().expect("a pipe");
        a.write_all(b"spliced bytes").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        let n = splice(b.as_raw_fd(), p.w.as_raw_fd(), 64, false).unwrap();
        assert_eq!(n, 13);
        assert_eq!(splice(p.r.as_raw_fd(), c_listen.as_raw_fd(), n, false).unwrap(), 13);
        let mut got = [0u8; 13];
        d.read_exact(&mut got).unwrap();
        assert_eq!(&got, b"spliced bytes");
    }
}
