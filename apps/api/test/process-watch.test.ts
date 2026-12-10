import { mkdtempSync, utimesSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import Transport from "winston-transport";
import { createLogger, LOG_LINE, type LogLine } from "../src/logging/logger";
import { HeapWatch, newCrashReports, watchProcess, type MemoryReading } from "../src/logging/process-watch";

class Memory extends Transport {
  readonly lines: LogLine[] = [];
  override log(info: Record<symbol, unknown>, next: () => void): void {
    this.lines.push(info[LOG_LINE] as LogLine);
    next();
  }
}

function capture() {
  const memory = new Memory();
  const logger = createLogger({ level: "info", console: false });
  logger.add(memory);
  return { logger, lines: memory.lines };
}

const MB = 1024 * 1024;
const build = { version: "2026.12.2-alpha+3", build: "abc1234" };
const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "msl-watch-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A crash report as Node writes it, with only the fields read here. */
function report(dir: string, name: string, event: string, mtimeS: number) {
  const file = join(dir, name);
  writeFileSync(
    file,
    JSON.stringify({
      header: {
        event,
        trigger: "OOMError",
        dumpEventTime: "2026-12-10T10:00:00Z",
        nodejsVersion: "v22.23.5",
      },
      javascriptStack: { message: "No stack.", stack: ["Unavailable."] },
    }),
  );
  utimesSync(file, mtimeS, mtimeS);
}

describe("heap watch", () => {
  const reading = (usedMb: number): MemoryReading => ({
    heapUsed: usedMb * MB,
    heapLimit: 2048 * MB,
    rss: 2500 * MB,
    external: 10 * MB,
    arrayBuffers: 5 * MB,
  });

  it("warns once at 80%, errs once at 95%, and warns again only after the heap went back under 70%", () => {
    const { logger, lines } = capture();
    let used = 1000;
    const watch = new HeapWatch(logger, () => reading(used));
    watch.check();
    expect(lines).toEqual([]);
    used = 1700;
    watch.check();
    watch.check();
    expect(lines.map((l) => l.level)).toEqual(["WARN"]);
    expect(lines[0]!.message).toBe("the API's heap is 83% full (1700 of 2048 MB)");
    expect(lines[0]!.context).toMatchObject({ heapUsedMb: 1700, heapLimitMb: 2048, rssMb: 2500 });
    expect(Array.isArray(lines[0]!.context?.requests)).toBe(true);
    used = 1990;
    watch.check();
    used = 1700;
    watch.check();
    expect(lines.map((l) => l.level)).toEqual(["WARN", "ERROR"]);
    used = 1500;
    watch.check();
    used = 1700;
    watch.check();
    expect(lines.map((l) => l.level)).toEqual(["WARN", "ERROR"]);
    used = 1000;
    watch.check();
    used = 1700;
    watch.check();
    expect(lines.map((l) => l.level)).toEqual(["WARN", "ERROR", "WARN"]);
  });
});

describe("crash reports", () => {
  it("lists the reports written since the last start and keeps only the latest ten", () => {
    const dir = tempDir();
    for (let i = 0; i < 12; i++) report(dir, `report.2026121${i}.json`, `event ${i}`, 1_000_000 + i);
    writeFileSync(join(dir, "other.txt"), "");
    const found = newCrashReports(dir, (1_000_000 + 10) * 1000);
    expect(found.map((r) => r.event)).toEqual(["event 11"]);
    expect(found[0]).toMatchObject({
      trigger: "OOMError",
      time: "2026-12-10T10:00:00Z",
      version: "v22.23.5",
    });
    expect(readdirSync(dir).filter((n) => n.startsWith("report."))).toHaveLength(10);
  });
});

describe("process watch", () => {
  it("logs the start with the version and build, and a crash report from before as ERROR", () => {
    const logDir = tempDir();
    const { logger, lines } = capture();
    const reports = join(logDir, "reports");
    let stop = watchProcess(logger, { build, logDir, exit: () => undefined });
    stop();
    expect(lines[0]).toMatchObject({ level: "INFO", context: { ...build, node: process.version } });
    expect(lines[0]!.message).toBe("API started: version 2026.12.2-alpha+3, build abc1234");
    expect(process.report.reportOnFatalError).toBe(true);
    expect(process.report.directory).toBe(reports);
    // A crash after that start: the next start logs it.
    report(
      reports,
      "report.1.json",
      "Allocation failed - JavaScript heap out of memory",
      Date.now() / 1000 + 5,
    );
    lines.length = 0;
    stop = watchProcess(logger, { build, logDir, exit: () => undefined });
    stop();
    expect(lines.map((l) => l.level)).toEqual(["INFO", "ERROR"]);
    expect(lines[1]!.message).toBe(
      "the API stopped on a fatal error at 2026-12-10T10:00:00Z: Allocation failed - JavaScript heap out of memory",
    );
    process.report.reportOnFatalError = false;
    process.report.directory = "";
  });

  it("logs an uncaught exception as CRITICAL with the stack and build, then exits with 1", async () => {
    const { logger, lines } = capture();
    const exits: number[] = [];
    const stop = watchProcess(logger, { build, exit: (c) => exits.push(c) });
    try {
      // The handler the watch added, called directly: emitting the event would reach the test runner's own too.
      const onException = process.listeners("uncaughtException").at(-1)!;
      onException(new RangeError("resvg panicked"), "uncaughtException");
      await new Promise((r) => setTimeout(r, 600));
    } finally {
      stop();
    }
    const crash = lines.find((l) => l.level === "CRITICAL")!;
    expect(crash.message).toBe("the API stopped on an uncaught exception: resvg panicked");
    expect(crash.context).toMatchObject({ ...build, errorName: "RangeError" });
    expect(String(crash.context?.stack)).toContain("process-watch.test.ts");
    expect(exits).toEqual([1]);
  });
});
