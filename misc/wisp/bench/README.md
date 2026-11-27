# Wisp benchmarks

`serve.ts` runs the engine on its own. finalwisp's own suite drives it, so both
servers face the same load generator (`wbench`) on the same machine, over
loopback without TLS. `matrix.json` holds the cases of finalwisp's published
comparison (`bench/matrix.main.json`) and three servers: finalwisp, the engine's
front door answering Wisp itself (`civil`), and run.ts's arrangement, where the
front door relays to node:http and takes the upgrade over (`civil-front`).

## Set up once (Linux, or WSL on Windows)

```sh
git clone https://github.com/theogbob/finalwisp ~/wispbench/fw
(cd ~/wispbench/fw/bench && cargo build --release)
(cd ~/wispbench/fw/server && cargo build --release)
```

A checkout made on Windows has CRLF line ends, which breaks `bench/wst`:
`find ~/wispbench/fw/bench -name '*.py' -o -name wst | xargs sed -i 's/\r$//'`.

## Run

On Windows, from the repository root, the `wisp-bench` block copies
`misc/wisp` to `~/wispbench/civil` in WSL, builds the engine there and runs the
matrix:

```sh
caveman-blocks run wisp-bench --reps 3
```

On Linux by hand: copy `misc/wisp` to `~/wispbench/civil`, build
`native/` with `cargo build --release`, copy
`target/release/libwisp_server_fast.so` to
`native/wisp-server-fast.linux-x64-gnu.node`, then

```sh
cd ~/wispbench/fw && bench/wst matrix ~/wispbench/civil/bench/matrix.json --reps 3
```

Read finalwisp's `docs/benchmarking.md` before you quote a number: compare
servers only within one run on one machine, use medians of several runs, and
check `nstat -az TcpExtTCPMemoryPressures` before and after bulk cases.

## Results, 2026-11-25

finalwisp 1.6.0 (1463393e) and the engine, both built with Rust 1.96 stable;
WSL2 (kernel 6.18) on a Ryzen 7 4800HS, 16 threads shared by the load
generator, the targets and the server; Node 22. Medians of 3 runs. One
binary moves about ±20% between runs here, and the churn case far more
(finalwisp alone gave 22k to 38k), so read anything within that as a tie.

| case | finalwisp | civil | civil-front |
|---|---|---|---|
| upload, 1 stream (MiB/s) | 1,110 | 1,105 | 1,176 |
| upload, 10 x 10 (MiB/s) | 1,200 | 1,024 | 1,151 |
| download, 10 x 10 (MiB/s) | 3,017 | 2,969 | 3,072 |
| echo, 1 stream (MiB/s each way) | 821 | 873 | 948 |
| echo, 10 x 10 (MiB/s each way) | 841 | 903 | 946 |
| request/response, 1 stream (req/s) | 4,521 | 4,444 | 4,186 |
| request/response, 10 x 10 (req/s) | 116,140 | 103,274 | 101,681 |
| new stream per request, 10 x 10 (streams/s) | 23,986 | 36,805 | 36,308 |

Bun 1.4.5 on Linux (the production image, `civil-app`), same arrangement as
`civil-front`, 3 s each: 103,768 req/s request/response 10 x 10, 797 MiB/s
echo 1 stream, 3,038 MiB/s download 10 x 10. Before the front door, Bun
piped every Wisp byte through JavaScript (about 300 MiB/s download).

Where the time went, for the next round: the engine's CPU is nearly all
kernel time, and its syscalls are at the floor (one target write and one
target read per request, client reads and writes batched). Request/response
still costs about a quarter more CPU than finalwisp's epoll loop: tokio's
per-wake work, with every thread-local access going through
`__tls_get_addr` because the engine is a library loaded at run time.
