// @vitest-environment happy-dom
import { renderSolid } from "$tests/helpers/renderSolid";
import { expect, it, vi } from "vitest";

import AppShell from "./AppShell";

it("starts the door at the row the last page left, then glides home", async () => {
    window.history.replaceState(null, "", "/history");
    sessionStorage.setItem("civil:door-from", "1");
    const { container, unmount } = renderSolid(() => (
        <AppShell>
            <main />
        </AppShell>
    ));
    try {
        const places = container.querySelector<HTMLElement>("#destinations")!;
        expect(places.style.getPropertyValue("--door")).toBe("1");
        expect(sessionStorage.getItem("civil:door-from")).toBeNull();
        await vi.waitFor(() => {
            expect(places.style.getPropertyValue("--door")).toBe("3");
        });
    } finally {
        unmount();
        window.history.replaceState(null, "", "/");
    }
});

it("discloses both page groups with the Pages button", async () => {
    const { container, unmount } = renderSolid(() => (
        <AppShell>
            <main />
        </AppShell>
    ));
    try {
        const toggle = container.querySelector<HTMLButtonElement>(
            "nav button[aria-controls]",
        )!;
        expect(toggle.getAttribute("aria-expanded")).toBe("false");
        for (const id of toggle.getAttribute("aria-controls")!.split(" ")) {
            expect(container.querySelector(`#${id} a`)).not.toBeNull();
        }
        toggle.click();
        await vi.waitFor(() => {
            expect(toggle.getAttribute("aria-expanded")).toBe("true");
            expect(toggle.textContent).toBe("Close pages");
        });
        toggle.click();
        await vi.waitFor(() => {
            expect(toggle.getAttribute("aria-expanded")).toBe("false");
        });
    } finally {
        unmount();
    }
});
