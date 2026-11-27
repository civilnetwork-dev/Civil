/**
 * The Wisp engine on its own, for benchmarks (README.md beside this file):
 * `node misc/wisp/bench/serve.ts <port> [mode]`, Node 22.18 or later, or Bun.
 * Loopback and private targets are allowed: a benchmark's targets are local.
 *
 * - `direct` (default): the engine's front door answers Wisp itself.
 * - `front`: run.ts's arrangement. node:http listens on a private port, the
 *   front door relays to it, and Wisp upgrades are taken over.
 * - `handoff`: node:http on `<port>` hands upgrades over without the front
 *   door (adopt on Node.js on Unix, the bridge elsewhere).
 */
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";

import { frontClient, handOff, wispMeta } from "../handoff.ts";
import { configure, listen } from "../native/index.js";

const port = Number(process.argv[2]);
const mode = process.argv[3] ?? "direct";

configure(
    JSON.stringify({
        allow_loopback: true,
        allow_private: true,
        log_level: "error",
    }),
);

if (mode === "direct") {
    listen(JSON.stringify({ port, host: "127.0.0.1" }));
    // The engine's threads do not keep the process alive on their own.
    setInterval(() => {}, 2 ** 30);
} else {
    const server = createServer((_, res) => res.writeHead(404).end());
    server.on("upgrade", (req, socket: Socket, head: Buffer) =>
        handOff(
            socket,
            head,
            wispMeta(req, frontClient(socket) ?? socket.remoteAddress),
        ),
    );
    if (mode === "front") {
        server.listen(0, "127.0.0.1", () => {
            const forward = (server.address() as AddressInfo).port;
            listen(JSON.stringify({ port, host: "127.0.0.1", forward }));
        });
    } else {
        server.listen(port, "127.0.0.1");
    }
}
