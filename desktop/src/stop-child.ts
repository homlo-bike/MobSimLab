import { type ChildProcess, spawn } from "node:child_process";

/** Milliseconds a child gets to end after it was asked to, before it is killed. */
const KILL_AFTER_MS = 10_000;

/**
 * Purpose: stop a child process and wait for it (killed after 10 s).
 * On Windows `child.kill` ends only that process, at once, so what it started (the worker's SUMO steps) would run
 * on: `taskkill /T /F` ends the whole tree instead.
 */
export function stopChild(
  child: ChildProcess | undefined,
  platform: NodeJS.Platform = process.platform,
  run: typeof spawn = spawn,
): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    if (platform === "win32" && child.pid !== undefined) {
      const killer = run("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      // Without taskkill the child itself is still ended.
      killer.on("error", () => child.kill("SIGKILL"));
      killer.on("exit", (code) => {
        if (code !== 0) child.kill("SIGKILL");
      });
    } else child.kill("SIGTERM");
  });
}
