use super::*;

type Op = (u8, u32, u32, Vec<u8>);

/// The outbox as (op, conn, id, payload), and emptied.
fn take(s: &mut Shared) -> Vec<Op> {
    let b = std::mem::take(&mut s.out.0);
    let (mut v, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let n = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        let len = n(i + 9) as usize;
        v.push((b[i], n(i + 1), n(i + 5), b[i + 13..i + 13 + len].to_vec()));
        i += 13 + len;
    }
    v
}

fn shared(json: &str) -> Shared {
    Shared::new(Rc::new(crate::config::build(json).unwrap()))
}

fn port(s: &mut Shared, path: &str, protocol: Option<&str>) -> Conn {
    let mut c = Conn::new(1, Kind::Port, s, None);
    c.serve(s, Meta { ip: None, protocol: protocol.map(str::to_string), path: path.into(), key: None });
    c
}

fn pkt(ty: u8, sid: u32, payload: &[u8]) -> Vec<u8> {
    let mut v = vec![ty];
    v.extend_from_slice(&sid.to_le_bytes());
    v.extend_from_slice(payload);
    v
}

fn connect(host: &str, port: u16) -> Vec<u8> {
    let mut b = vec![STREAM_TCP];
    b.extend_from_slice(&port.to_le_bytes());
    b.extend_from_slice(host.as_bytes());
    b
}

/// A client frame, masked.
fn masked(op: u8, payload: &[u8]) -> Vec<u8> {
    let m = [1u8, 2, 3, 4];
    let mut f = vec![0x80 | op];
    if payload.len() < 126 {
        f.push(0x80 | payload.len() as u8);
    } else {
        f.push(0x80 | 126);
        f.extend_from_slice(&(payload.len() as u16).to_be_bytes());
    }
    f.extend_from_slice(&m);
    f.extend(payload.iter().enumerate().map(|(i, b)| b ^ m[i & 3]));
    f
}

fn open_handle(ops: &[Op]) -> u32 {
    ops.iter().find(|o| o.0 == out::OPEN).map(|o| o.2).expect("an OPEN")
}

#[test]
fn port_v1_connect_credit_download_close() {
    let mut s = shared("");
    let mut c = port(&mut s, "/", None);
    assert_eq!(take(&mut s), vec![(out::MODE, 1, 0, vec![0]), (out::SEND, 1, 0, pkt(packet::CONTINUE, 0, &128u32.to_le_bytes()))]);
    c.input(&mut s, &pkt(CONNECT, 1, &connect("example.com", 443)));
    let ops = take(&mut s);
    let h = open_handle(&ops);
    assert_eq!(ops[0].3, [&[1u8, 0xbb, 0x01, out::OPEN_NAME][..], b"example.com"].concat());
    assert_eq!(c.target_opened(&mut s, 1, "93.184.216.34"), 0);
    for _ in 0..65 {
        assert_eq!(c.data(&mut s, 1, 100), h);
    }
    c.target_written(&mut s, 1, 65, 6500);
    assert_eq!(take(&mut s), vec![(out::SEND, 1, 0, pkt(packet::CONTINUE, 1, &128u32.to_le_bytes()))]);
    assert_eq!(c.target_down(&mut s, 1, 10), 5);
    assert_eq!(&s.head[..5], &[DATA, 1, 0, 0, 0]);
    c.target_closed(&mut s, 1, packet::CLOSE_VOLUNTARY);
    assert_eq!(take(&mut s), vec![(out::SEND, 1, 0, pkt(packet::CLOSE, 1, &[2]))]);
    assert_eq!((s.m.streams, s.m.opened, s.m.bytes_up), (0, 1, 6500));
}

#[test]
fn v2_handshake_and_auth() {
    let mut s = shared("");
    let mut c = port(&mut s, "/", Some("wisp-v2"));
    assert_eq!(take(&mut s)[1].3, pkt(INFO_PACKET, 0, &[2, 0, 1, 0, 0, 0, 0]));
    c.input(&mut s, &pkt(INFO_PACKET, 0, &[2, 0]));
    assert_eq!(take(&mut s), vec![(out::SEND, 1, 0, pkt(packet::CONTINUE, 0, &128u32.to_le_bytes()))]);

    let mut s = shared(r#"{"auth":"alice:pw"}"#);
    let mut c = port(&mut s, "/", None);
    take(&mut s);
    c.input(&mut s, &pkt(CONNECT, 1, &connect("example.com", 443)));
    assert_eq!(take(&mut s), vec![(out::SEND, 1, 0, pkt(packet::CLOSE, 0, &[ext::CLOSE_AUTH_REQUIRED])), (out::CLOSE_CONN, 1, 0, 1000u16.to_le_bytes().to_vec())]);
}

#[test]
fn address_rules_before_and_after_the_connect() {
    let mut s = shared("");
    let mut c = port(&mut s, "/", None);
    take(&mut s);
    c.input(&mut s, &pkt(CONNECT, 1, &connect("127.0.0.1", 80)));
    let ops = take(&mut s);
    assert!(ops.iter().all(|o| o.0 != out::OPEN), "a refused literal opens nothing");
    assert!(ops.contains(&(out::SEND, 1, 0, pkt(packet::CLOSE, 1, &[CLOSE_BLOCKED]))));
    c.input(&mut s, &pkt(CONNECT, 2, &connect("rebind.example", 80)));
    let h = open_handle(&take(&mut s));
    assert_eq!(c.target_opened(&mut s, 2, "10.0.0.5"), 1);
    let ops = take(&mut s);
    assert!(ops.contains(&(out::CLOSE_TARGET, 1, h, vec![1])));
    assert!(ops.contains(&(out::SEND, 1, 0, pkt(packet::CLOSE, 2, &[CLOSE_BLOCKED]))));
    assert_eq!(s.m.refuse_policy, 2);
}

#[test]
fn credit_hard_cap_closes_the_stream() {
    let mut s = shared("");
    let mut c = port(&mut s, "/", None);
    c.input(&mut s, &pkt(CONNECT, 1, &connect("example.com", 443)));
    let h = open_handle(&take(&mut s));
    for _ in 0..4 * 128 + 16 {
        assert_eq!(c.data(&mut s, 1, 1), h);
    }
    assert_eq!(c.data(&mut s, 1, 1), 0);
    let ops = take(&mut s);
    assert!(ops.contains(&(out::SEND, 1, 0, pkt(packet::CLOSE, 1, &[CLOSE_THROTTLED]))));
    assert_eq!(s.m.buffered, 0);
}

#[test]
fn wsproxy_port() {
    let mut s = shared("");
    let mut c = port(&mut s, "/wisp/example.com:443", None);
    let ops = take(&mut s);
    assert_eq!(ops[0], (out::MODE, 1, 0, vec![1]));
    let h = open_handle(&ops);
    assert_eq!(c.target_opened(&mut s, 0, "93.184.216.34"), 0);
    assert_eq!(c.data(&mut s, 0, 5), h);
    assert_eq!(c.target_down(&mut s, 0, 7), 0);
    c.target_closed(&mut s, 0, packet::CLOSE_VOLUNTARY);
    assert_eq!(take(&mut s), vec![(out::CLOSE_CONN, 1, 0, 1000u16.to_le_bytes().to_vec())]);
}

const UPGRADE: &str = "GET /wisp/ HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: wisp-v2\r\n\r\n";

#[test]
fn socket_upgrade_frames_and_close() {
    let mut s = shared("");
    let mut c = Conn::new(4, Kind::Socket, &s, Some("203.0.113.9"));
    // the request may come in pieces, the client's first frame with its end
    c.input(&mut s, &UPGRADE.as_bytes()[..20]);
    assert!(take(&mut s).is_empty());
    let rest = [&UPGRADE.as_bytes()[20..], &masked(ws::OP_BIN, &pkt(INFO_PACKET, 0, &[2, 0]))].concat();
    c.input(&mut s, &rest);
    let ops = take(&mut s);
    let hs = String::from_utf8(ops[0].3.clone()).unwrap();
    assert!(hs.starts_with("HTTP/1.1 101 ") && hs.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=") && hs.contains("Protocol: wisp-v2"), "{hs}");
    assert_eq!(ops[1].3, packet::frame(INFO_PACKET, 0, &[2, 0, 1, 0, 0, 0, 0]).to_vec());
    assert_eq!(ops[2].3, packet::continue_frame(0, 128).to_vec());
    c.input(&mut s, &masked(ws::OP_PING, b"hi"));
    assert_eq!(take(&mut s), vec![(out::SEND, 4, 0, packet::ws_frame(ws::OP_PONG, b"hi").to_vec())]);
    c.input(&mut s, &masked(ws::OP_BIN, &pkt(CONNECT, 3, &connect("example.com", 80))));
    let h = open_handle(&take(&mut s));
    assert_eq!(c.target_opened(&mut s, 3, "93.184.216.34"), 0);
    c.input(&mut s, &masked(ws::OP_BIN, &pkt(DATA, 3, b"GET /")));
    assert_eq!(take(&mut s), vec![(out::WRITE, 4, h, b"GET /".to_vec())]);
    let hl = c.target_down(&mut s, 3, 300) as usize;
    assert_eq!(&s.head[..hl], &packet::headers(3, 300, false).0[..hl]);
    c.input(&mut s, &masked(ws::OP_CLOSE, &1000u16.to_be_bytes()));
    let ops = take(&mut s);
    assert_eq!(ops[0].3, packet::ws_close(1000).to_vec());
    assert_eq!(ops[1].0, out::CLOSE_CONN);
    c.closed(&mut s);
    assert_eq!((s.m.connections, s.m.streams, s.table.total), (0, 0, 0));
}

#[test]
fn socket_answers_plain_requests_and_metrics() {
    let mut s = shared("");
    let mut c = Conn::new(5, Kind::Socket, &s, None);
    c.input(&mut s, b"GET / HTTP/1.1\r\n\r\n");
    assert!(take(&mut s)[0].3.ends_with(b"Wisp server\n"));
    let mut m = Conn::new(6, Kind::Metrics, &s, None);
    m.input(&mut s, b"GET /metrics HTTP/1.1\r\nHost: x\r\n\r\n");
    let text = String::from_utf8(take(&mut s)[0].3.clone()).unwrap();
    assert!(text.starts_with("HTTP/1.1 200 OK") && text.contains("wisp_accepted_total 0"), "{text}");
}

#[test]
fn socks5_upstream_for_a_literal() {
    let mut s = shared(r#"{"upstream":"socks5://127.0.0.1:1080","dns_server":["192.0.2.53"]}"#);
    let mut c = port(&mut s, "/", None);
    take(&mut s);
    c.input(&mut s, &pkt(CONNECT, 1, &connect("93.184.216.34", 443)));
    let ops = take(&mut s);
    let h = open_handle(&ops);
    assert_eq!(ops[0].3, [&[1u8, 0x38, 0x04, out::OPEN_UPSTREAM | out::OPEN_ADDRS][..], b"127.0.0.1"].concat());
    assert_eq!(c.target_opened(&mut s, 1, "127.0.0.1"), 2);
    assert_eq!(take(&mut s), vec![(out::HANDSHAKE, 1, h, vec![5, 1, 0])]);
    assert_eq!(c.target_input(&mut s, 1, &[5, 0]), 0);
    assert_eq!(take(&mut s), vec![(out::HANDSHAKE, 1, h, vec![5, 1, 0, 1, 93, 184, 216, 34, 1, 187])]);
    assert_eq!(c.target_input(&mut s, 1, &[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]), 1);
    assert_eq!(s.m.opened, 1);
}

#[test]
fn drain_closes_idle_connections() {
    let mut s = shared("");
    let mut idle = port(&mut s, "/", None);
    let mut busy = Conn::new(2, Kind::Port, &s, None);
    busy.serve(&mut s, Meta { path: "/".into(), ..Meta::default() });
    busy.input(&mut s, &pkt(CONNECT, 1, &connect("example.com", 443)));
    take(&mut s);
    s.stop = 1;
    idle.tick(&mut s);
    busy.tick(&mut s);
    assert_eq!(take(&mut s), vec![(out::CLOSE_CONN, 1, 0, 1001u16.to_le_bytes().to_vec())]);
    busy.target_closed(&mut s, 1, packet::CLOSE_VOLUNTARY);
    assert_eq!(take(&mut s).last().unwrap().0, out::CLOSE_CONN);
}

#[test]
fn wsproxy_paths_and_close_codes() {
    assert_eq!(wsproxy_target("/wisp/example.com:443"), Some(("example.com".into(), 443)));
    assert_eq!(wsproxy_target("/p/[::1]:22?x"), Some(("::1".into(), 22)));
    assert_eq!(wsproxy_target("/wisp/example.com"), None);
    assert_eq!(wsproxy_target("/wisp/x:0"), None);
    assert_eq!(echo_code(1005), 1000);
    assert_eq!(echo_code(4001), 4001);
}
