/**
 * The PNG rendering of the project runs bundle's drawings (apps/api/src/simulation/project-runs.ts is the service):
 * an SVG drawn to PNG in a child process, without images from outside the drawing.
 */
import { spawn } from "node:child_process";

/** Font the PNG's text is drawn with where the map's own (the system's sans-serif) is not installed. */
export const PNG_FONT = "DejaVu Sans";

/** How long one PNG may take to draw before it is stopped. */
export const PNG_TIMEOUT_MS = 60_000;

/** The largest PNG a drawing may give back (a 1600 px map at 4x is about 40 MB raw; PNGs are far smaller). */
export const PNG_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The drawing process: reads the SVG from stdin and writes the PNG to stdout. resvg is native code, and a panic in it
 * aborts the whole process (it cannot be caught in JavaScript), so it never runs in the API's own process.
 */
export const PNG_PROCESS = `
const { Resvg } = require(process.env.MOBSIMLAB_RESVG);
const parts = [];
process.stdin.on("data", (c) => parts.push(c));
process.stdin.on("end", () => {
  const r = new Resvg(Buffer.concat(parts).toString("utf8"), {
    background: "#ffffff",
    fitTo: { mode: "zoom", value: Number(process.env.MOBSIMLAB_PNG_SCALE) },
    font: { loadSystemFonts: true, defaultFontFamily: process.env.MOBSIMLAB_PNG_FONT, sansSerifFamily: process.env.MOBSIMLAB_PNG_FONT },
  });
  process.stdout.write(r.render().asPng());
});
`;

/** Purpose: the first line of what resvg said when it failed, without Rust's backtrace hint. */
export function pngFailure(stderr: string, code: number | null, signal: NodeJS.Signals | null): string {
  const said = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("note:") && !/^at |^\^|^Node\.js v/.test(l));
  const panic = said.find((l) => /panicked at|Error:/.test(l));
  const i = panic ? said.indexOf(panic) : -1;
  // A Rust panic says where on one line and what on the next.
  const what = i >= 0 ? [said[i], said[i + 1]].filter(Boolean).join(" ") : said[0];
  return what ?? (signal ? `the drawing stopped (${signal})` : `the drawing stopped (exit code ${code})`);
}

/** An `href` resvg may follow: a part of the drawing itself (`#id`) or a raster picture carried in the drawing. */
export const INSIDE_HREF = /^(?:#|data:image\/(?:png|jpeg|gif|webp);)/i;

/**
 * Purpose: the SVG with every link to a picture outside it emptied. resvg reads an `<image href="/a/path">` from the
 * server's own disk, so a path saved in a project (a logo, say) would put a server file into the PNG. Only links to
 * the drawing's own parts and raster data URLs are kept; an SVG data URL is dropped too, as it could link further.
 * Inputs: the SVG text. Output: the same text with those `href` values (under any prefix) made empty.
 * Throws: when the SVG declares a document type.
 */
export function withoutOutsideImages(svg: string): string {
  // A document type could declare entities that spell a path only once resvg parses them; no drawing has one.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(svg))
    throw new Error("the drawing holds a document type, which is not drawn");
  return svg.replace(
    // `href` under any namespace prefix (xlink:, or another bound to the xlink namespace).
    /(\s(?:[^\s=:"'<>]+:)?href\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
    (all: string, attr: string, dq: string | undefined, sq: string | undefined) =>
      INSIDE_HREF.test((dq ?? sq ?? "").trim()) ? all : `${attr}""`,
  );
}

/**
 * Purpose: an SVG drawn as a PNG on white, at `scale` times its size, as the page draws it on a canvas.
 * The drawing runs in a process of its own, so an SVG resvg cannot draw fails this one call and never the API.
 * Inputs: the SVG text and the scale. Output: the PNG's bytes.
 * Throws: when the drawing failed, crashed or took too long, with what resvg said.
 */
export function svgToPng(svg: string, scale: number): Promise<Uint8Array> {
  if (!Number.isFinite(scale) || scale <= 0)
    return Promise.reject(new Error(`the PNG's scale must be a positive number, not ${scale}`));
  try {
    svg = withoutOutsideImages(svg);
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", PNG_PROCESS], {
      env: {
        ...process.env,
        MOBSIMLAB_RESVG: require.resolve("@resvg/resvg-js"),
        MOBSIMLAB_PNG_SCALE: String(scale),
        MOBSIMLAB_PNG_FONT: PNG_FONT,
        RUST_BACKTRACE: "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error(`drawing the PNG took longer than ${PNG_TIMEOUT_MS / 1000} s`))),
      PNG_TIMEOUT_MS,
    );
    child.stdout.on("data", (c: Buffer) => {
      size += c.length;
      if (size > PNG_MAX_BYTES)
        finish(() => reject(new Error("the PNG is too large; ask for a smaller image")));
      else out.push(c);
    });
    child.stderr.on("data", (c: Buffer) => {
      if (stderr.length < 8192) stderr += c.toString("utf8");
    });
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code, signal) => {
      const png = Buffer.concat(out);
      if (code === 0 && png.length > 8 && png.subarray(1, 4).toString() === "PNG")
        finish(() => resolve(new Uint8Array(png)));
      else finish(() => reject(new Error(`resvg could not draw it: ${pngFailure(stderr, code, signal)}`)));
    });
    // The process may already have failed and closed its stdin; its exit says why.
    child.stdin.on("error", () => undefined);
    child.stdin.end(svg, "utf8");
  });
}
