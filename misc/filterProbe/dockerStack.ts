/**
 * Brings up Civil's own `docker-compose.yml` stack (postgres + redis + app)
 * under Kiri, for the live harness to tunnel instead of a bare `bun
 * run.ts`.
 *
 * Everything goes through `kiri compose`: Kiri's bundled Compose v2 on Kiri's
 * own engine (the `kiri` docker context), whichever engine a plain `docker`
 * happens to point at. Compose already does the ordering (`depends_on` with
 * `condition: service_healthy`), build contexts, `.env` interpolation and
 * inter-service DNS, and `--wait` blocks until the app and what it depends on
 * are running and healthy, so nothing here talks to the engine API itself.
 * Under Podman this polled the app's health through `dockerode` on Podman's
 * socket, whose path was engine- and OS-specific; `--wait` is neither.
 *
 * ## No privilege elevation
 *
 * Kiri's engine runs per user, and every port `docker-compose.yml` maps
 * (5432, 6379, the app's own `${PORT:-9876}`) is unprivileged. Nothing here
 * needs, or attempts, elevated privileges on any OS. If a real permissions
 * error ever surfaces, it is reported as what it is rather than silently
 * retried with `sudo`/`runas`: a script re-invoking itself elevated is a
 * meaningfully different, riskier action than running normally, not
 * something to reach for reflexively just because a platform check fires.
 */

import { spawn } from "node:child_process";
import { join } from "node:path";

const CIVIL_DIR = join(import.meta.dirname, "..", "..");
const COMPOSE_FILE = "docker-compose.yml";
const APP_SERVICE = "app";
const WAIT_SECONDS = 180;

/** Runs `kiri compose <args>`, streaming output live: a build can take
 *  minutes on a cold cache, and inherited stdio is what makes that visible
 *  rather than silent. */
function runCompose(
    args: string[],
    env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn("kiri", ["compose", "-f", COMPOSE_FILE, ...args], {
            cwd: CIVIL_DIR,
            env,
            stdio: "inherit",
        });
        child.on("error", reject);
        child.on("exit", code =>
            code === 0
                ? resolve()
                : reject(
                      new Error(
                          `kiri compose ${args.join(" ")} exited with code ${code}`,
                      ),
                  ),
        );
    });
}

export interface DockerStackHandle {
    /** Host port the app container's 9876 is published on: the same value
     *  this was started with. */
    port: number;
    /** Tears the whole stack down via `kiri compose down`. Safe to call
     *  more than once. */
    stop(): Promise<void>;
}

/**
 * Brings up postgres + redis + app via `kiri compose up --wait app` (the
 * harness has no use for drizzle-studio), and returns a handle whose `stop()`
 * tears the whole stack down. `port` becomes the host side of the app's port
 * mapping (`${PORT:-9876}` in docker-compose.yml), so the caller picks it
 * exactly like it would for a bare `run.ts` child process.
 */
export async function startDockerStack(
    port: number,
): Promise<DockerStackHandle> {
    const env = { ...process.env, PORT: String(port) };

    try {
        await runCompose(
            [
                "up",
                "-d",
                "--build",
                "--wait",
                "--wait-timeout",
                String(WAIT_SECONDS),
                APP_SERVICE,
            ],
            env,
        );
    } catch (error) {
        // --wait names the service that failed its healthcheck, not why: the
        // app's own last lines say that.
        await runCompose(["logs", "--tail", "50", APP_SERVICE], env).catch(
            () => {},
        );
        throw error;
    }

    let stopped = false;
    return {
        port,
        async stop() {
            if (stopped) return;
            stopped = true;
            await runCompose(["down"]);
        },
    };
}
