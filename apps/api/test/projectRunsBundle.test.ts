import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { buildInThread, projectRunsBuilt, projectRunsDir } from "../src/simulation/project-runs";
import { asJson } from "./projectRunsPins";

/**
 * The project runs bundle pinned before it is split into parts (refactor lane A): the names it exports, and the
 * two functions no other test reaches. Its outputs are pinned where projectRuns.test.ts builds them.
 */

const offline = async () => [];

describe.skipIf(!projectRunsBuilt())("the project runs bundle, pinned before it is split", () => {
  it("exports the same names", async () => {
    const m = (await import(
      /* @vite-ignore */ pathToFileURL(join(projectRunsDir(), "project-runs.mjs")).href
    )) as Record<string, unknown>;
    const names = Object.fromEntries(
      Object.keys(m)
        .sort()
        .map((k) => [k, typeof m[k]]),
    );
    await expect(await asJson(names)).toMatchFileSnapshot("./__snapshots__/project-runs-bundle-exports.json");
  });

  it("makes a page's SVG a stand-alone file, and sets up its engines once however often it is asked", async () => {
    const svg = await buildInThread<string>(
      "standaloneSvg",
      [
        '<div class="panel"><svg class="map" viewBox="0 0 10 10" style="cursor:pointer">' +
          '<path class="line" stroke="var(--ink, #1f2937)" d="M0 0L10 10"/>' +
          '<g data-ui="ring"><circle r="2"/><g><circle r="3"/></g></g><circle data-ui="hit" r="4"/>' +
          "<text>Marjeh</text></svg></div>",
      ],
      offline,
    );
    expect(svg).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
        '<path stroke="#1f2937" d="M0 0L10 10"/><text>Marjeh</text></svg>',
    );
    const dir = projectRunsDir();
    const read = (f: string) => new Uint8Array(readFileSync(join(dir, f)));
    expect(
      await buildInThread(
        "initEngines",
        [read("depot_layout_wasm_bg.wasm"), read("rail_design_wasm_bg.wasm")],
        offline,
      ),
    ).toBeUndefined();
  });
});
