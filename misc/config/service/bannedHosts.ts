/**
 * One verdict per host for the worker's life. Every proxied request waits on
 * it, so a page's requests to one host share the first one's question instead
 * of each asking the server. Once the worker restarts, the browser's HTTP
 * cache answers: the server marks each verdict cacheable.
 */
const verdicts = new Map<string, Promise<boolean>>();

/** Whether the server restricts a host, given lowercase without `www.`. */
export function hostBanned(hostname: string): Promise<boolean> {
    let verdict = verdicts.get(hostname);
    if (!verdict) {
        verdict = askServer(hostname);
        verdicts.set(hostname, verdict);
    }
    return verdict;
}

/** False without a verdict, and the next request asks again. */
async function askServer(hostname: string): Promise<boolean> {
    try {
        // only the host: one cached answer covers every page on it
        const res = await fetch(
            `/api/checkBanned?host=${encodeURIComponent(hostname)}`,
        );
        const data = res.ok ? await res.json() : null;
        // Only a verdict from the expected response may affect later requests.
        if (typeof data?.banned === "boolean") return data.banned;
    } catch {}
    verdicts.delete(hostname);
    return false;
}
