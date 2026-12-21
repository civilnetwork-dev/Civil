import type { JSX } from "@solidjs/web";
import { createSignal, For, onSettled } from "solid-js";

import {
    IconApps,
    IconBookmark,
    IconClock,
    IconPuzzle,
    IconSearch,
    IconSliders,
    IconWorld,
} from "~/components/icons";
import { Wordmark } from "~/components/Wordmark";

import * as s from "~/styles/AppShell.css";

type Destination = { path: string; label: string; icon: typeof IconWorld };

const PLACES: Destination[] = [
    { path: "/newTab", label: "New Tab", icon: IconWorld },
    { path: "/apps", label: "Apps", icon: IconApps },
    { path: "/bookmarks", label: "Bookmarks", icon: IconBookmark },
    { path: "/history", label: "History", icon: IconClock },
    { path: "/extensions", label: "Extensions", icon: IconPuzzle },
    { path: "/checkFilters", label: "Filter check", icon: IconSearch },
];
const SETTINGS: Destination = {
    path: "/settings",
    label: "Settings",
    icon: IconSliders,
};

/**
 * The one frame every Civil page sits in: a sidebar of destinations beside
 * the page, so New Tab, Apps, History and the rest read as one app rather
 * than separate sheets.
 *
 * The pages are their own documents inside a tab's frame, so moving between
 * them is the chrome's job: a click inside the browser asks the parent to
 * load `browser:<page>` in the same tab (keeping that tab's history and title
 * right), and a page opened on its own keeps plain links.
 *
 * The current row is marked by seam light: one cobalt segment on the seam
 * between rail and page that travels to whichever row is current, rather
 * than a coloured bar on each row. The code still calls it the door.
 */
const inFrame = () =>
    typeof window !== "undefined" && window.self !== window.top;

const ALL = [...PLACES, SETTINGS];
const doorRow = (pathname: string) =>
    ALL.findIndex(d => d.path.toLowerCase() === pathname.toLowerCase());

/**
 * Each page is its own document, so the door would only ever appear at its
 * row. The page being left writes its row here; the next page starts its
 * door there and lets it glide home.
 */
const DOOR_FROM_KEY = "civil:door-from";

function takeDoorFrom(index: number) {
    let from = index;
    try {
        const stored = sessionStorage.getItem(DOOR_FROM_KEY);
        sessionStorage.removeItem(DOOR_FROM_KEY);
        const row = Number(stored);
        if (stored !== null && row >= 0 && row < PLACES.length) from = row;
    } catch {}
    return from;
}

/** The door's row: where the last page left it, then this page's own. */
function useDoor(index: number, visible: boolean) {
    // Taken on every page, so a row left behind never reaches a later one.
    const from = takeDoorFrom(index);
    const [door, setDoor] = createSignal(visible ? from : index);
    // Two frames: the first paints the door at the row it came from, so the
    // move to this row is a transition rather than the starting value.
    onSettled(() => {
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => setDoor(index));
        });
        return () => cancelAnimationFrame(frame);
    });
    return door;
}

function go(event: MouseEvent, path: string) {
    if (
        !inFrame() ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0
    )
        return;
    event.preventDefault();
    try {
        sessionStorage.setItem(
            DOOR_FROM_KEY,
            String(doorRow(window.location.pathname)),
        );
    } catch {}
    window.parent.postMessage(
        { type: "civil:navigate", url: `browser:${path.slice(1)}` },
        window.location.origin,
    );
}

function PagesButton() {
    const [open, setOpen] = createSignal(false);
    return (
        <button
            type="button"
            class={s.pagesButton}
            aria-controls="destinations preferences"
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen(value => !value)}
        >
            {open() ? "Close pages" : "Pages"}
        </button>
    );
}

export default function AppShell(props: { children: JSX.Element }) {
    const here =
        typeof window === "undefined"
            ? ""
            : window.location.pathname.toLowerCase();
    const index = doorRow(here);
    const visible = index >= 0 && index < PLACES.length;
    const door = useDoor(index, visible);

    const row = (d: Destination) => (
        <a
            href={d.path}
            class={s.row}
            aria-current={d.path.toLowerCase() === here ? "page" : undefined}
            onClick={event => go(event, d.path)}
        >
            <d.icon size={18} class={s.rowIcon} />
            <span>{d.label}</span>
        </a>
    );

    return (
        <div class={s.shell}>
            <nav class={s.sidebar} aria-label="Civil">
                <a
                    href="/newTab"
                    class={s.brand}
                    aria-label="Civil Proxy, New Tab"
                    onClick={event => go(event, "/newTab")}
                >
                    <Wordmark width={140} />
                </a>
                <PagesButton />
                <div
                    id="destinations"
                    class={s.places}
                    style={{ "--door": String(Math.max(door(), 0)) }}
                >
                    <span
                        class={s.door}
                        // Solid writes `true` as an empty attribute, so the
                        // style keys on presence: Settings, in the foot, and
                        // pages with no row (Restricted domains) show no door.
                        data-hidden={visible ? undefined : ""}
                        aria-hidden="true"
                    />
                    <For each={PLACES}>{row}</For>
                </div>
                <div id="preferences" class={s.foot}>
                    {row(SETTINGS)}
                </div>
            </nav>
            <div class={s.main}>{props.children}</div>
        </div>
    );
}
