import { createSignal, For, onSettled, Show } from "solid-js";

import { bookmarks } from "~/api/bookmarks";
import AppShell from "~/components/AppShell";
import { IconArrowUpRight, IconBookmark } from "~/components/icons";
import { TRANSPORT_OPTIONS } from "~/components/settingOptions";
import { useSetting } from "~/lib/settings";

import SearchBarContainer from "./SearchBarContainer";

import * as s from "~/styles/NewTabPage.css";

const HOME_URL = "/";
const SHOWN_BOOKMARKS = 6;

const inFrame = () =>
    typeof window !== "undefined" && window.self !== window.top;

/** Internal navigation belongs to the parent, which owns the active tab. */
function openPage(event: MouseEvent, url: string) {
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
    window.parent.postMessage(
        { type: "civil:navigate", url },
        window.location.origin,
    );
}

const hostOf = (url: string) => {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
};

type Mark = ReturnType<typeof bookmarks>[number];

function BookmarkRow(props: { mark: Mark }) {
    return (
        <li>
            <a
                class={s.item}
                href={props.mark.url}
                onClick={event => openPage(event, props.mark.url)}
            >
                <Show
                    when={props.mark.favicon}
                    fallback={<IconBookmark size={16} class={s.itemIcon} />}
                >
                    <img
                        class={s.itemIcon}
                        src={props.mark.favicon}
                        alt=""
                        width={16}
                        height={16}
                    />
                </Show>
                <span class={s.itemTitle}>{props.mark.title}</span>
                <span class={s.itemHost}>{hostOf(props.mark.url)}</span>
            </a>
        </li>
    );
}

function Bookmarks() {
    const shown = () => bookmarks().slice(0, SHOWN_BOOKMARKS);
    return (
        <section class={s.panel} aria-labelledby="bookmarks-heading">
            <header class={s.panelHead}>
                <h2 id="bookmarks-heading" class={s.panelTitle}>
                    Bookmarks
                </h2>
                <a
                    class={s.panelLink}
                    href="/bookmarks"
                    onClick={event => openPage(event, "browser:bookmarks")}
                >
                    All bookmarks
                </a>
            </header>
            <Show
                when={shown().length > 0}
                fallback={
                    <p class={s.empty}>
                        Nothing saved yet. Pages you bookmark show up here.
                    </p>
                }
            >
                <ul class={s.list}>
                    <For each={shown()}>
                        {mark => <BookmarkRow mark={mark} />}
                    </For>
                </ul>
            </Show>
        </section>
    );
}

function readFilters(): string[] | null {
    try {
        const raw = localStorage.getItem("detectedFilters");
        return raw === null ? null : (JSON.parse(raw) as string[]);
    } catch {
        return null;
    }
}

/** What the connection is doing right now: method, Wisp, and the filters. */
function Connection() {
    const transport = useSetting("transport");
    const wisp = useSetting("wispVersion");
    const [filters, setFilters] = createSignal<string[] | null>(null);
    onSettled(() => {
        setFilters(readFilters());
        const update = (event: Event) =>
            setFilters((event as CustomEvent<string[]>).detail);
        window.addEventListener("detectedFiltersUpdated", update);
        return () =>
            window.removeEventListener("detectedFiltersUpdated", update);
    });
    const method = () =>
        TRANSPORT_OPTIONS.find(o => o.value === transport())?.label ??
        transport();
    const found = () => {
        const list = filters();
        if (list === null) return "Not checked";
        return list.length === 0 ? "None found" : list.join(", ");
    };

    return (
        <aside class={s.status} aria-labelledby="connection-heading">
            <h2 id="connection-heading" class={s.panelTitle}>
                Connection
            </h2>
            <dl class={s.facts}>
                <div class={s.fact}>
                    <dt>Method</dt>
                    <dd>{method()}</dd>
                </div>
                <Show when={transport() !== "bare"}>
                    <div class={s.fact}>
                        <dt>Wisp</dt>
                        <dd>Version {wisp()}</dd>
                    </div>
                </Show>
                <div class={s.fact}>
                    <dt>Filters</dt>
                    <dd data-found={filters()?.length ? "" : undefined}>
                        {found()}
                    </dd>
                </div>
            </dl>
            <a
                class={s.statusLink}
                href="/checkFilters"
                onClick={event => openPage(event, "browser:checkFilters")}
            >
                Check filters
            </a>
        </aside>
    );
}

/**
 * The Kluane ridge, drawn once as one line: the Icefield scenery reduced to
 * the skyline and a small moon. It draws itself in on load.
 */
function Ridge() {
    return (
        <svg
            class={s.ridge}
            viewBox="0 0 1200 120"
            preserveAspectRatio="xMidYMax slice"
            aria-hidden="true"
        >
            <circle class={s.moon} cx="934" cy="30" r="7" />
            <path
                class={s.ridgeLine}
                pathLength="1"
                d="M0 104 L64 96 L118 99 L170 82 L214 88 L262 64 L296 74 L338 46 L372 60 L404 52 L446 78 L492 70 L540 90 L588 76 L626 84 L668 58 L702 66 L742 38 L776 50 L806 44 L846 72 L890 64 L934 86 L980 74 L1024 88 L1068 80 L1112 94 L1160 90 L1200 98"
            />
        </svg>
    );
}

export default function NewTabPage() {
    const ads = useSetting("ads");

    return (
        <AppShell>
            <main class={s.page}>
                <section class={s.content} aria-labelledby="welcome-heading">
                    <h1 id="welcome-heading" class={s.heading}>
                        A little space to explore.
                    </h1>
                    <Show when={!inFrame()}>
                        <a class={s.openBrowser} href={HOME_URL}>
                            Open Civil browser <IconArrowUpRight size={16} />
                        </a>
                    </Show>
                    <Show when={inFrame()}>
                        <div class={s.searchSeat}>
                            <SearchBarContainer />
                        </div>
                    </Show>
                    <Bookmarks />
                </section>
                <Connection />
                <Ridge />
                <footer class={s.footer}>
                    {ads()
                        ? "Ads keep Civil free and open source."
                        : "Civil is free and open source."}
                </footer>
            </main>
        </AppShell>
    );
}
