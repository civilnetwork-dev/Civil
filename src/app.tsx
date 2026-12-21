import { RouterProvider } from "@tanstack/solid-router";

import type { createRouter } from "./router";

/**
 * Recursive, one variable family for prose and data.
 *
 * Its `MONO` axis turns the sans into a mono on the same skeleton, so
 * hostnames, timestamps and counts sit on the rhythm of the text around them
 * instead of looking like a second product. The `mono` cut carries the weight
 * and `MONO` axes in one file (72 KB for latin), lighter than the two Plex
 * families it replaces, which matters on the school networks this runs
 * behind. It is split by unicode-range, so a latin reader downloads only the
 * latin subset.
 */
import "@fontsource-variable/recursive/mono.css";
import "~/styles/global.css";

export default function App(props: {
    router: ReturnType<typeof createRouter>;
}) {
    return <RouterProvider router={props.router} />;
}
