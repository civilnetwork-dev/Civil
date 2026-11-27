import { getFilters } from "$config/service/filterDetect";

import { captureChange, isProductionHost } from "~/lib/analytics";
import { getSetting } from "~/lib/settings";

type FilterCheckResult =
    | {
          type: "CHECK_FILTERS_RESULT";
          filters: string[];
      }
    | {
          type: "CHECK_FILTERS_ERROR";
          message: string;
      };

function trackFilterInformation(data: FilterCheckResult): void {
    if (data.type === "CHECK_FILTERS_RESULT") {
        captureChange(
            "filters_detected",
            "civil:filters:reported",
            JSON.stringify(data.filters.toSorted()),
            { filters: data.filters },
        );

        localStorage.setItem("detectedFilters", JSON.stringify(data.filters));
        window.dispatchEvent(
            new CustomEvent("detectedFiltersUpdated", {
                detail: data.filters,
            }),
        );

        return;
    }

    if (isProductionHost()) {
        window.posthog?.captureException(data.message);
    }

    localStorage.setItem("detectedFilters", JSON.stringify([]));
    window.dispatchEvent(
        new CustomEvent("detectedFiltersUpdated", { detail: [] }),
    );
}

function readDetectedFilters(): string[] {
    try {
        const raw = localStorage.getItem("detectedFilters");
        return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
        return [];
    }
}

async function checkFiltersNow(): Promise<string[]> {
    try {
        const filters = await getFilters();
        trackFilterInformation({ type: "CHECK_FILTERS_RESULT", filters });
        return filters;
    } catch (error) {
        trackFilterInformation({
            type: "CHECK_FILTERS_ERROR",
            message: error instanceof Error ? error.message : String(error),
        });
        return readDetectedFilters();
    }
}

function hasServiceWorker(): boolean {
    return "serviceWorker" in navigator;
}

async function registerSw(): Promise<void> {
    if (!hasServiceWorker()) {
        console.error(
            "Service workers are not supported, so interception proxies will not work. There is no non-service-worker fallback engine.",
        );
        return;
    }

    try {
        const registration = await navigator.serviceWorker.register("/sw.js", {
            scope: "/",
            updateViaCache: "none",
        });

        await registration.update();

        await navigator.serviceWorker.ready;
        // Detect installed filters in the page (see checkFiltersNow): the page's
        // fetch sees extensions the already-running SW would miss. Settings
        // can turn the startup probe off; the Filter check page still runs it
        // on request.
        if (getSetting("filterDetect")) await checkFiltersNow();
    } catch (error) {
        console.error("Service worker registration failed:", error);
    }
}

export { checkFiltersNow, hasServiceWorker, registerSw };
