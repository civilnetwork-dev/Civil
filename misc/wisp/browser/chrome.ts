/**
 * Chrome with an Isolated Web App installed, driven over DevTools, for the
 * end-to-end check (e2e.ts) and the benchmark (bench/run.ts). Developer
 * mode installs the bundle at start; the profile is a fresh one each time.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface DevToolsEvent {
    method: string;
    params: Record<string, any>;
}

export interface Chrome {
    /** a DevTools command; the answer, `{ result }` or `{ error }` */
    call(method: string, params?: object, sessionId?: string): Promise<any>;
    /** every event so far */
    events: DevToolsEvent[];
    stop(): Promise<void>;
}

const CHROME =
    process.env.CHROME ??
    "C:/Program Files/Google/Chrome/Application/chrome.exe";

async function devtoolsUrl(port: number): Promise<string> {
    for (let i = 0; i < 150; i++) {
        const url = await fetch(`http://127.0.0.1:${port}/json/version`)
            .then(r => r.json() as Promise<{ webSocketDebuggerUrl: string }>)
            .then(v => v.webSocketDebuggerUrl)
            .catch(() => "");
        if (url) return url;
        await Bun.sleep(200);
    }
    throw new Error("Chrome opened no DevTools port");
}

/** Chrome 158 or later (CHROME=path), headless, with `bundle` installed. */
export async function launch(bundle: string, port = 9339): Promise<Chrome> {
    const profile = mkdtempSync(join(tmpdir(), "wisp-iwa-"));
    const proc = Bun.spawn(
        [
            CHROME,
            `--user-data-dir=${profile}`,
            `--remote-debugging-port=${port}`,
            "--no-first-run",
            "--no-default-browser-check",
            "--headless=new",
            "--enable-features=IsolatedWebApps,IsolatedWebAppDevMode",
            `--install-isolated-web-app-from-file=${bundle}`,
            "about:blank",
        ],
        { stdout: "ignore", stderr: "ignore" },
    );
    const ws = new WebSocket(await devtoolsUrl(port));
    await new Promise(r => ws.addEventListener("open", r, { once: true }));
    const waiting = new Map<number, (m: unknown) => void>();
    const events: DevToolsEvent[] = [];
    ws.onmessage = e => {
        const m = JSON.parse(String(e.data)) as { id?: number } & DevToolsEvent;
        if (m.id) waiting.get(m.id)?.(m);
        else events.push(m);
    };
    let next = 0;
    return {
        call: (method, params = {}, sessionId) =>
            new Promise(r => {
                waiting.set(++next, r);
                ws.send(
                    JSON.stringify({ id: next, method, params, sessionId }),
                );
            }),
        events,
        async stop() {
            ws.close();
            proc.kill();
            // Chrome holds its profile until it has exited
            await proc.exited;
            rmSync(profile, { recursive: true, force: true });
        },
    };
}

/**
 * The app's page at `path`, once the bundle is installed: its DevTools
 * session, or null. `grants`: permissions the page gets without asking
 * (headless Chrome cannot ask), such as "loopback-network".
 */
export async function openApp(
    chrome: Chrome,
    id: string,
    { path = "/", grants = [] as string[] } = {},
): Promise<string | null> {
    for (const name of grants) {
        const r = await chrome.call("Browser.setPermission", {
            permission: { name },
            setting: "granted",
            origin: `isolated-app://${id}`,
        });
        if (r.error) console.warn(`[chrome] ${name}: ${r.error.message}`);
    }
    for (let i = 0; i < 120; i++) {
        const r = await chrome.call("Target.createTarget", {
            url: `isolated-app://${id}${path}`,
        });
        const targetId = r.result?.targetId as string | undefined;
        if (targetId)
            return (
                await chrome.call("Target.attachToTarget", {
                    targetId,
                    flatten: true,
                })
            ).result.sessionId;
        await Bun.sleep(500);
    }
    return null;
}

/** An expression's value in the page; promises are awaited. */
export async function evaluate(
    chrome: Chrome,
    sessionId: string,
    expression: string,
): Promise<unknown> {
    const r = await chrome.call(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
    );
    const thrown = r.result?.exceptionDetails;
    if (thrown) throw new Error(thrown.exception?.description ?? thrown.text);
    return r.result?.result?.value;
}
