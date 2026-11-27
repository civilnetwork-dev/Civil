/**
 * The bench app's page (run.ts): the engine serving Wisp on a loopback TCP
 * port, as the native engine's listen() does. The OS picks the port: Chrome
 * refuses some fixed ones ("Access to the requested host or port is
 * blocked"). The title says which, or why it does not listen.
 */
import { hostEngine } from "../host";

const host = hostEngine({
    worker: "/_wisp/worker.js",
    wasm: "/_wisp/wisp.wasm",
    // a benchmark's targets are local, as ../../bench/serve.ts allows them
    options: { allow_loopback: true, log_level: "error" },
});
host.listen({ host: "127.0.0.1" }).then(
    l => (document.title = `listening ${l.port}`),
    (e: unknown) => (document.title = `failed ${String(e)}`),
);
