import { runtimeScripts } from "$config/shared/runtimeScripts";
import { HydrationScript, type JSX } from "@solidjs/web";
import { For } from "solid-js";

/**
 * Proxy runtime scripts, loaded only on the browser route, which hosts every
 * proxied frame. /newTab runs in a tab's same-origin frame on the browser's
 * main thread, so a copy there would cost each tab a WASM transport it never
 * uses.
 */
// The transports load as ES modules from scramjet_init. bare-mux's UMD build
// once sat here too and published an unused BareMux global that installed
// extension probes identify; bare-mux is gone now.
const proxyScripts = [
    runtimeScripts.engine,
    runtimeScripts.controller,
    runtimeScripts.start,
];

/**
 * The whole document is what gets hydrated, so both entries render this same
 * tree - the server through `renderToStream`, the client through `hydrate`.
 * Anything that exists on only one side goes through `props.scripts`, a
 * trailing slot in `<head>`: the client passes nothing, and because the slot
 * is last it shifts no positional hydration claim ahead of it.
 *
 * `<!DOCTYPE html>` is prepended by the plugin's handler, not rendered here.
 */
export default function Document(props: {
    /** The page being rendered: the request's on the server, the browser's on the client. */
    pathname: string;
    children?: JSX.Element;
    scripts?: JSX.Element;
}) {
    const isProxy = props.pathname === "/";

    return (
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta
                    name="viewport"
                    content="width=device-width, initial-scale=1"
                />
                <link rel="icon" href="/favicon.ico" />
                {isProxy && (
                    <For each={proxyScripts} keyed={false}>
                        {path => <script defer src={path()} />}
                    </For>
                )}
                <HydrationScript />
                {props.scripts}
            </head>
            <body>
                <div id="app">{props.children}</div>
            </body>
        </html>
    );
}
