import { createSignal, For, onSettled } from "solid-js";

import * as s from "~/styles/LoadingAnimation.css";

/**
 * The Bypass mark on its own 16-unit grid, the cells the favicon draws: the
 * route, a C that bends round the filter's block and runs on, and the block.
 *
 * Literals rather than shared exports: `Wordmark` draws the full lockup on a
 * 1799-unit canvas, and this screen needs the mark alone with traffic animated
 * along it. Two consumers, two shapes: the only thing they share is the
 * geometry, and a constant exported for one caller is not reuse.
 */
const MARK_BLOCK = "M5 5H10V11H5A1 1 0 0 1 4 10V6A1 1 0 0 1 5 5Z";
const MARK_ROUTE =
    "M7 2H5A4 4 0 0 0 1 6V10A4 4 0 0 0 5 14H15V12H5A2 2 0 0 1 3 10V6A2 2 0 0 1 5 4H7Z";

/**
 * Traffic running along the route. Three is enough to read as a stream and
 * few enough that the arm never shows more than two at once.
 *
 * Their stagger is a literal fraction of the cycle rather than a computed
 * offset: this screen server-side renders, and anything derived at render time
 * risks drawing differently on the server pass than the client one.
 */
const NODES = [0, 1, 2];

/** One pass of a node from behind the left pier to behind the right one. */
const CYCLE_MS = 2400;

function formatResource(url: string): string {
    try {
        const u = new URL(url, window.location.href);
        return u.pathname.split("/").pop() || u.hostname;
    } catch {
        return url;
    }
}

function isExternal(url: string): boolean {
    try {
        return new URL(url, window.location.href).host !== window.location.host;
    } catch {
        return false;
    }
}

const TRACKED = new Set([
    "script",
    "fetch",
    "xmlhttprequest",
    "link",
    "css",
    "beacon",
]);

function observeResources(pushLive: (text: string) => void) {
    if (typeof PerformanceObserver === "undefined") return undefined;
    const perfObserver = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
            const res = entry as PerformanceResourceTiming;
            if (res.initiatorType && !TRACKED.has(res.initiatorType)) {
                continue;
            }
            const verb = isExternal(res.name) ? "Fetching" : "Loading";
            pushLive(`${verb} ${formatResource(res.name)}...`);
        }
    });
    try {
        perfObserver.observe({ type: "resource", buffered: true });
    } catch {}
    return perfObserver;
}

function wrapRegister(
    swContainer: ServiceWorkerContainer,
    pushLive: (text: string) => void,
) {
    const originalRegister = swContainer.register.bind(swContainer);
    try {
        swContainer.register = ((
            scriptURL: string | URL,
            options?: RegistrationOptions,
        ) => {
            pushLive(`Registering ${formatResource(String(scriptURL))}...`);
            return originalRegister(scriptURL, options);
        }) as typeof swContainer.register;
        return () => {
            swContainer.register = originalRegister;
        };
    } catch {}
    return undefined;
}

function watchServiceWorker(pushLive: (text: string) => void) {
    const swContainer =
        typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    if (!swContainer) return undefined;
    void swContainer.getRegistrations().then(regs => {
        for (const reg of regs) {
            const active = reg.installing ?? reg.waiting ?? reg.active;
            if (active && active.state !== "activated") {
                pushLive(`Registering ${reg.scope}...`);
            }
        }
    });

    const onControllerChange = () => pushLive("Service worker activated...");
    swContainer.addEventListener("controllerchange", onControllerChange);

    const restoreRegister = wrapRegister(swContainer, pushLive);

    return () => {
        swContainer.removeEventListener("controllerchange", onControllerChange);
        restoreRegister?.();
    };
}

/**
 * Everything torn down when this screen goes away, collected as it is set
 * up and released by the function this returns.
 *
 * `onSettled` must **return** its cleanup; calling `onCleanup` inside it
 * throws `CLEANUP_IN_FORBIDDEN_SCOPE` in Solid 2.0, and because the throw
 * happens during the effect run it halts the reactive system for the whole
 * root: "no further updates will be processed". This screen mounts on
 * every cold load, so that was every cold load. It never surfaced because
 * the halt is reported to the console rather than thrown to the caller, and
 * the loader looks identical either way: the artwork was a canvas driving
 * itself, and the status text stops updating on a screen that is about to
 * be replaced anyway.
 */
function useLiveStatus() {
    const [visible, setVisible] = createSignal(true);
    const [liveStatus, setLiveStatus] = createSignal<string | null>(
        "Loading...",
    );

    onSettled(() => {
        let aborted = false;
        let liveTimer: ReturnType<typeof setTimeout> | undefined;

        const pushLive = (text: string) => {
            // Registration may start during component creation in Solid 2.
            // Report it after that owned scope, without interrupting setup.
            queueMicrotask(() => {
                if (aborted) return;
                setLiveStatus(text);
                setVisible(true);
                clearTimeout(liveTimer);
                liveTimer = setTimeout(() => setLiveStatus(null), 1600);
            });
        };

        const perfObserver = observeResources(pushLive);
        const releaseServiceWorker = watchServiceWorker(pushLive);

        return () => {
            aborted = true;
            clearTimeout(liveTimer);
            perfObserver?.disconnect();
            releaseServiceWorker?.();
        };
    });

    return { visible, liveStatus };
}

function LoadingMark() {
    return (
        <svg class={s.loadingMark} viewBox="0 0 16 16" aria-hidden="true">
            <path class={s.loadingMarkRoute} d={MARK_ROUTE} />
            <For each={NODES}>
                {i => (
                    <rect
                        class={s.loadingMarkNode}
                        x="4"
                        y="12.5"
                        width="1.5"
                        height="1"
                        style={{
                            "animation-delay": `${
                                (i * CYCLE_MS) / NODES.length
                            }ms`,
                        }}
                    />
                )}
            </For>
            <path class={s.loadingMarkDepth} d={MARK_BLOCK} />
            <path class={s.loadingMarkBlock} d={MARK_BLOCK} />
        </svg>
    );
}

export default function LoadingAnimation() {
    const { visible, liveStatus } = useLiveStatus();

    return (
        <div class={s.loadingContainer}>
            {/* The route, then the nodes, then the block: traffic runs along
                the route and past the filter's block. Painting the route over
                the nodes hides them and the whole idea disappears. */}
            <LoadingMark />
            <div class={s.loadingStatusWrapper}>
                <span
                    class={[
                        s.loadingStatus,
                        {
                            [s.loadingStatusShown]: visible(),
                            [s.loadingStatusHidden]: !visible(),
                        },
                    ]}
                >
                    {liveStatus() ?? "Loading..."}
                </span>
            </div>
        </div>
    );
}
