import { Worker } from "node:worker_threads";
import { CallerTurns } from "../caller-turns";
import type { Bbox } from "../projects/project-area";
import { LOAD_MODULE, threadModule } from "../thread-module";
import {
  type GridCells,
  gridUpload,
  type ParsedUpload,
  UploadError,
  type UploadLimits,
  type UploadMeta,
} from "./uploads";

/**
 * Reads a planner's GeoTIFF population grid in a thread of its own: a file of a few hundred KB can declare a grid
 * of hundreds of millions of cells, and decoding it on the API's thread held up every request (code review,
 * 30 Dec 2026, H4). One grid is read at a time, since decoded tiles take up to about 2 GB outside the thread's heap.
 */

/** Longest a grid may take to read. */
export const GRID_TIMEOUT_MS = 3 * 60_000;
/** Heap of the thread, MB; the file, its decoded tiles and the cells are kept outside it, within uploads.ts's limits. */
const GRID_HEAP_MB = 512;

const turns = new CallerTurns(
  { atOnce: 1, perCaller: 1, waitingPerCaller: 3, waiting: 10 },
  "Too many population files are being read. Try again in a few minutes.",
);

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
${LOAD_MODULE}
(async () => {
  const m = await load(workerData.module);
  try {
    const grid = await m.readGrid(workerData.bytes, workerData.meta, workerData.area, workerData.limits);
    parentPort.postMessage({ grid }, [grid.cells.buffer]);
  } catch (e) {
    if (!(e instanceof m.UploadError)) throw e;
    parentPort.postMessage({ refused: e.message });
  }
})();
`;

/**
 * Purpose: the cells with people of a GeoTIFF population grid (`readGrid`), read in a thread.
 * Inputs: who asks (their files wait for each other), the file, the planner's choices, the project area, the limits
 * and the longest it may take. Output: the parsed upload. Throws UploadError with a message for the planner, also when
 * the file takes too much memory or time, and HttpException 429 when too many files wait.
 */
export function readGridInThread(
  who: string,
  bytes: Uint8Array,
  meta: Extract<UploadMeta, { format: "geotiff" }>,
  area: Bbox | null,
  limits: UploadLimits,
  timeoutMs = GRID_TIMEOUT_MS,
): Promise<ParsedUpload> {
  return turns.run(
    who,
    () =>
      new Promise<ParsedUpload>((resolve, reject) => {
        const t = new Worker(THREAD, {
          eval: true,
          workerData: { module: threadModule(__dirname, "uploads"), bytes, meta, area, limits },
          resourceLimits: { maxOldGenerationSizeMb: GRID_HEAP_MB },
          // An untrusted file's reader has no business with the API's secrets.
          env: {},
        });
        const end = (f: () => void) => {
          clearTimeout(timer);
          f();
          void t.terminate();
        };
        const timer = setTimeout(
          () => end(() => reject(new UploadError("The grid took too long to read; use a smaller file"))),
          timeoutMs,
        );
        t.on("message", (m: { grid: GridCells } | { refused: string }) =>
          end(() => ("grid" in m ? resolve(gridUpload(m.grid)) : reject(new UploadError(m.refused)))),
        );
        t.on("error", (e: NodeJS.ErrnoException) =>
          end(() =>
            reject(
              e.code === "ERR_WORKER_OUT_OF_MEMORY"
                ? new UploadError("The grid needs too much memory to read; use a smaller file")
                : e,
            ),
          ),
        );
        t.on("exit", () => end(() => reject(new Error("reading the population grid stopped"))));
      }),
  );
}
