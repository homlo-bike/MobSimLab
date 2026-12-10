import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";
import type { BuildInfo } from "../config/build-info";
import type { AppLogger } from "./logger";
import { requestsInFlight } from "./request-log";

/** Heap use, as a share of the heap limit, at which a WARN line is written. */
export const HEAP_WARN_SHARE = 0.8;
/** Heap use at which an ERROR line is written: the API is close to stopping with "heap out of memory". */
export const HEAP_ERROR_SHARE = 0.95;
/** Heap use the warnings are armed again below, so a heap that stays high writes one line, not one a minute. */
export const HEAP_REARM_SHARE = 0.7;
/** How often the heap is looked at, ms. */
const HEAP_EVERY_MS = 15_000;
/** Crash reports kept in the reports folder; older ones are deleted. */
const KEEP_REPORTS = 10;
/** How long a crash waits for the log lines to reach the file and the database before the process exits, ms. */
const CRASH_FLUSH_MS = 500;

const MB = 1024 * 1024;
const mb = (bytes: number) => Math.round(bytes / MB);

/** A memory reading: what the heap holds and may hold, and the process's memory as the system sees it. */
export interface MemoryReading {
  heapUsed: number;
  heapLimit: number;
  rss: number;
  external: number;
  arrayBuffers: number;
}

/** Purpose: the API's memory now. */
export function readMemory(): MemoryReading {
  const m = process.memoryUsage();
  return {
    heapUsed: m.heapUsed,
    heapLimit: getHeapStatistics().heap_size_limit,
    rss: m.rss,
    external: m.external,
    arrayBuffers: m.arrayBuffers,
  };
}

/**
 * Watches the heap and writes a line when it gets full: WARN at {@link HEAP_WARN_SHARE} of the limit, ERROR at
 * {@link HEAP_ERROR_SHARE}, each once until the heap is back under {@link HEAP_REARM_SHARE}. The line lists the
 * requests the API was working on, longest first, so a crash with "heap out of memory" that follows shows what
 * filled it.
 */
export class HeapWatch {
  private level: "ok" | "warn" | "error" = "ok";

  constructor(
    private readonly logger: AppLogger,
    private readonly read: () => MemoryReading = readMemory,
  ) {}

  /** Purpose: look at the heap once; writes a line when it crossed a threshold since the last look. */
  check(): void {
    const m = this.read();
    const share = m.heapLimit > 0 ? m.heapUsed / m.heapLimit : 0;
    const next = share >= HEAP_ERROR_SHARE ? "error" : share >= HEAP_WARN_SHARE ? "warn" : null;
    if (!next) {
      if (share < HEAP_REARM_SHARE) this.level = "ok";
      return;
    }
    if (this.level === "error" || this.level === next) return;
    this.level = next;
    const percent = Math.round(share * 100);
    this.logger.log(
      next,
      `the API's heap is ${percent}% full (${mb(m.heapUsed)} of ${mb(m.heapLimit)} MB)` +
        (next === "error" ? ': it stops with "heap out of memory" when it is full' : ""),
      {
        module: "process",
        heapUsedMb: mb(m.heapUsed),
        heapLimitMb: mb(m.heapLimit),
        rssMb: mb(m.rss),
        externalMb: mb(m.external),
        arrayBuffersMb: mb(m.arrayBuffers),
        requests: requestsInFlight(),
      },
    );
  }
}

/**
 * Purpose: tell Node to write a diagnostic report (JSON: the JavaScript and native stacks, heap spaces, open
 * handles) when the API stops on a fatal error, such as running out of heap, which no handler in JavaScript sees.
 * The report leaves out the environment, which holds the database password and the other secrets, and the
 * network interfaces.
 * Inputs: the log folder; the reports go in its `reports` folder. Side effects: creates that folder.
 * Output: the reports folder, or null when it could not be made.
 */
export function enableCrashReports(logDir: string): string | null {
  const dir = join(logDir, "reports");
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return null;
  }
  const report = process.report as NodeJS.ProcessReport & { excludeEnv?: boolean; excludeNetwork?: boolean };
  report.excludeEnv = true;
  report.excludeNetwork = true;
  report.directory = dir;
  report.reportOnFatalError = true;
  return dir;
}

/** What a crash report says about why the API stopped. */
export interface CrashReport {
  file: string;
  time: string;
  event: string;
  trigger: string;
  version?: string;
  stack?: string[];
}

/**
 * Purpose: the crash reports written since the given time, oldest first, so a restart can log the crash that
 * caused it. Deletes all but the latest {@link KEEP_REPORTS} reports.
 * Inputs: the reports folder and the time the last start was logged (ms; 0 for all).
 */
export function newCrashReports(dir: string, sinceMs: number): CrashReport[] {
  let files: { name: string; mtime: number }[];
  try {
    files = readdirSync(dir)
      .filter((n) => n.startsWith("report.") && n.endsWith(".json"))
      .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime);
  } catch {
    return [];
  }
  for (const old of files.slice(0, Math.max(0, files.length - KEEP_REPORTS))) {
    try {
      unlinkSync(join(dir, old.name));
    } catch {
      // A report that cannot be deleted stays; it is only space.
    }
  }
  const out: CrashReport[] = [];
  for (const f of files.slice(-KEEP_REPORTS)) {
    if (f.mtime <= sinceMs) continue;
    try {
      const r = JSON.parse(readFileSync(join(dir, f.name), "utf8")) as {
        header?: { event?: string; trigger?: string; dumpEventTime?: string; nodejsVersion?: string };
        javascriptStack?: { message?: string; stack?: string[] };
      };
      out.push({
        file: join(dir, f.name),
        time: r.header?.dumpEventTime ?? new Date(f.mtime).toISOString(),
        event: r.header?.event ?? r.javascriptStack?.message ?? "unknown",
        trigger: r.header?.trigger ?? "unknown",
        ...(r.header?.nodejsVersion ? { version: r.header.nodejsVersion } : {}),
        ...(r.javascriptStack?.stack ? { stack: r.javascriptStack.stack.slice(0, 20) } : {}),
      });
    } catch {
      out.push({
        file: join(dir, f.name),
        time: new Date(f.mtime).toISOString(),
        event: "unreadable",
        trigger: "",
      });
    }
  }
  return out;
}

/** Settings of {@link watchProcess}. */
export interface WatchOptions {
  build: BuildInfo;
  /** The log folder (MOBSIMLAB_LOG_DIR): crash reports go in its `reports` folder. Absent: no reports. */
  logDir?: string;
  /** Ends the process after a crash (tests pass their own). */
  exit?: (code: number) => void;
}

/**
 * Purpose: make the API's own life visible in its log (ADR-0022):
 * - one INFO line at start with the version, build, Node version, heap limit and process ID, so every later line
 *   and crash can be tied to the code that ran;
 * - the crash reports Node wrote since the last start, as ERROR lines, so a crash on running out of memory, which
 *   leaves no line of its own, reaches the database log and the message console after the restart;
 * - CRITICAL lines for an uncaught exception or unhandled promise rejection, with the stack, the version and the
 *   build, before the process exits as Node would have (exit code 1);
 * - Node's own warnings (a listener leak, a deprecation) as WARN lines;
 * - an INFO line when the API is asked to stop (SIGTERM, SIGINT), so a restart can be told from a crash;
 * - the heap watch ({@link HeapWatch}).
 * Inputs: the logger and the settings. Output: a function that stops the heap watch and removes the handlers.
 */
export function watchProcess(logger: AppLogger, opts: WatchOptions): () => void {
  const exit = opts.exit ?? ((code: number) => process.exit(code));
  const build = { version: opts.build.version, build: opts.build.build };
  const reportsDir = opts.logDir ? enableCrashReports(opts.logDir) : null;

  const m = readMemory();
  logger.info(`API started: version ${build.version}, build ${build.build}`, {
    module: "process",
    ...build,
    node: process.version,
    heapLimitMb: mb(m.heapLimit),
    pid: process.pid,
    ...(reportsDir ? { crashReports: reportsDir } : {}),
  });
  if (reportsDir) {
    const marker = join(reportsDir, ".last-start");
    let since = 0;
    try {
      since = statSync(marker).mtimeMs;
    } catch {
      // First start with reports: every report there is new.
    }
    for (const r of newCrashReports(reportsDir, since))
      logger.error(`the API stopped on a fatal error at ${r.time}: ${r.event}`, {
        module: "process",
        ...build,
        trigger: r.trigger,
        report: r.file,
        ...(r.stack ? { stack: r.stack } : {}),
      });
    try {
      // The time of this start, for the next one.
      writeFileSync(marker, new Date().toISOString());
    } catch {
      // Without the marker the next start lists the same reports again; nothing worse.
    }
  }

  let crashing = false;
  const crash = (what: string) => (e: unknown) => {
    const err = e instanceof Error ? e : new Error(String(e));
    if (!crashing) {
      crashing = true;
      logger.log("critical", `${what}: ${err.message}`, {
        module: "process",
        ...build,
        errorName: err.name,
        stack: err.stack,
      });
    }
    // Give the file and the database a moment to take the line, then stop as Node would have.
    setTimeout(() => exit(1), CRASH_FLUSH_MS);
  };
  const onException = crash("the API stopped on an uncaught exception");
  const onRejection = crash("the API stopped on an unhandled promise rejection");
  const onWarning = (w: Error) =>
    logger.warn(`Node warning: ${w.name}: ${w.message}`, { module: "process", stack: w.stack });
  const onSignal = (signal: NodeJS.Signals) =>
    logger.info(`the API was asked to stop (${signal})`, { module: "process", ...build });

  process.on("uncaughtException", onException);
  process.on("unhandledRejection", onRejection);
  process.on("warning", onWarning);
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);

  const heap = new HeapWatch(logger);
  const timer = setInterval(() => heap.check(), HEAP_EVERY_MS);
  timer.unref();

  return () => {
    clearInterval(timer);
    process.off("uncaughtException", onException);
    process.off("unhandledRejection", onRejection);
    process.off("warning", onWarning);
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  };
}
