// oxlint-disable jsx-a11y/no-static-element-interactions
// oxlint-disable jsx-a11y/no-noninteractive-tabindex -- the pill is the tab's own focusable control

import { onSettled, Show } from "solid-js";

import { IconClose, IconWorld } from "~/components/icons";
import OrbitalLoader from "~/components/OrbitalLoader";
import { tabManager } from "~/lib/TabManager";
import { registerTabDraggable, registerTabDropTarget } from "~/lib/useTabDrag";
import type { Tab } from "~/types";

import * as s from "~/styles/BrowserChrome.css";

interface TabPillProps {
    tab: Tab;
    active: boolean;
    width: number;
    isDragging: boolean;
    onClose: (e: MouseEvent) => void;
    setDraggingId: (id: string | null) => void;
    getTabs: () => readonly Tab[];
    getStrip: () => HTMLDivElement | undefined;
    onReorder: (tabId: string, newIndex: number) => void;
}

/** The favicon, or the loading spinner or world glyph in its place. */
function TabIcon(props: { tab: Tab; active: boolean }) {
    return (
        <>
            <Show when={props.tab.favicon}>
                <img class={s.tabFavicon} src={props.tab.favicon} alt="" />
            </Show>
            <Show when={!props.tab.favicon}>
                <span class={[s.tabIcon, { [s.tabIconActive]: props.active }]}>
                    <Show
                        when={props.tab.isLoading}
                        fallback={<IconWorld size={13} />}
                    >
                        <OrbitalLoader size={14} />
                    </Show>
                </span>
            </Show>
        </>
    );
}

function registerPill(el: HTMLDivElement, props: TabPillProps) {
    const releaseDrag = registerTabDraggable(el, props.tab.id, props.getStrip, {
        setDraggingId: props.setDraggingId,
    });
    const releaseTarget = registerTabDropTarget(el, props.tab.id, {
        getTabs: props.getTabs,
        onReorder: props.onReorder,
    });
    return () => {
        releaseDrag();
        releaseTarget();
    };
}

function activateOnKey(e: KeyboardEvent, tabId: string) {
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        tabManager.activateTab(tabId);
    }
}

export function TabPill(props: TabPillProps) {
    let el!: HTMLDivElement;

    onSettled(() => registerPill(el, props));

    return (
        <div
            ref={el}
            role="tab"
            aria-selected={props.active ? "true" : "false"}
            aria-label={props.tab.title}
            tabindex={0}
            class={[
                s.tab,
                {
                    [s.tabActive]: props.active,
                    [s.tabDragging]: props.isDragging,
                },
            ]}
            style={{ width: `${props.width}px` }}
            onClick={() => tabManager.activateTab(props.tab.id)}
            onKeyDown={e => activateOnKey(e, props.tab.id)}
        >
            <TabIcon tab={props.tab} active={props.active} />
            {/* Below ~110px the title is down to a character or two of noise
                and the close button crowds it. Drop both and let the tab be
                its favicon, the way desktop browsers do at this density; the
                active tab keeps its close button so the current page can
                always be closed without widening the strip first. */}
            <Show when={props.width >= 110}>
                <span
                    class={[s.tabTitle, { [s.tabTitleActive]: props.active }]}
                >
                    {props.tab.title}
                </span>
            </Show>
            <Show when={props.width >= 110 || props.active}>
                <button
                    type="button"
                    class={[s.tabClose, { [s.tabCloseActive]: props.active }]}
                    title="Close tab"
                    onClick={e => {
                        e.stopPropagation();
                        props.onClose(e);
                    }}
                >
                    <IconClose size={12} />
                </button>
            </Show>
        </div>
    );
}
