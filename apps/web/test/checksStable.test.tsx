/**
 * The railway checks give the same findings for the same drawing, and their counter says what their list shows.
 *
 * - The warning count changed with what the map had loaded: 136, 164, 39, 66 and 70 warnings for one drawing, as
 *   the existing railways under the parts seen so far were checked (Syria B082).
 * - The counter showed "2 errors" while the list had no red item (B098).
 * - A street line was marked broken until the map was panned over it (Damascus bug 7).
 *
 * With OpenStreetMap tiles of existing railways and streets under a drawn line, the check requires that the findings
 * do not depend on the order the tiles load in, on a tile loaded twice (the map coming back to a place), or on
 * tiles loaded far away. And for the sample railway of every mode and the Damascus example, as drawn, with a track
 * half drawn and with a finding accepted, the Checks heading counts the errors and warnings its list shows.
 */
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { acceptFinding, emptyNetwork, newTrack } from "../src/features/railways/doc";
import { drawingTiles } from "../src/features/railways/drawingTiles";
import { loadRailEngine } from "../src/features/railways/engine";
import { RAIL_MODES } from "../src/features/railways/modes";
import { ChecksSection } from "../src/features/railways/RailNetworkSections";
import type { RailPanelActions } from "../src/features/railways/railPanelTypes";
import type { IssueView, Network, RailView } from "../src/features/railways/types";
import { tilesFor, TILE_ZOOM } from "../src/features/street-lines/tiles";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const ORIGIN: [number, number] = [36.28, 33.51];

beforeAll(async () => {
  await wasm.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
});

afterEach(cleanup);

/** Purpose: degrees of a tile's west and north edges at the editor's tile zoom. */
function tileEdge(x: number, y: number): [number, number] {
  const n = 2 ** TILE_ZOOM;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lon, lat];
}

const M_PER_DEG_LAT = 111_195;
const mPerDegLon = M_PER_DEG_LAT * Math.cos((ORIGIN[1] * Math.PI) / 180);

/** A track drawn along the x axis from -`half` to +`half` metres round the origin. */
function lineAcross(half: number): Network {
  const net = emptyNetwork("tram", ORIGIN);
  const t = newTrack(
    net,
    { type: "free", x: -half, y: 0 },
    { tracks: 1, level: "street", power: "auto", use: "running" },
  );
  return { ...net, tracks: [{ ...t, end: { type: "free", x: half, y: 0 } }] };
}

/**
 * Purpose: the OpenStreetMap tiles under a stretch of the drawn line, as the API gives them: an existing tram line
 * along it from the tile's west edge to its east edge (or the stretch's end), and a street across it in the middle.
 * Output: per tile key "x/y", the rail tile and the street tile.
 */
function osmTiles(
  west: number,
  east: number,
  ids: { n: number },
): Map<string, { rail: string; street: string }> {
  const out = new Map<string, { rail: string; street: string }>();
  for (const [x, y] of tilesFor([west, ORIGIN[1] - 0.0001, east, ORIGIN[1] + 0.0001])) {
    const [w] = tileEdge(x, y);
    const [e] = tileEdge(x + 1, y);
    const [a, b] = [Math.max(w, west), Math.min(e, east)];
    const mid = (a + b) / 2;
    const [n1, n2, n3, n4, way1, way2] = [1, 2, 3, 4, 5, 6].map(() => ++ids.n);
    out.set(`${x}/${y}`, {
      rail: `<osm version="0.6">
  <node id="${n1}" lon="${a}" lat="${ORIGIN[1]}"/>
  <node id="${n2}" lon="${b}" lat="${ORIGIN[1]}"/>
  <way id="${way1}"><nd ref="${n1}"/><nd ref="${n2}"/><tag k="railway" v="tram"/><tag k="name" v="Old Tram"/><tag k="gauge" v="1435"/></way>
</osm>`,
      street: `<osm version="0.6">
  <node id="${n3}" lon="${mid}" lat="${ORIGIN[1] - 0.002}"/>
  <node id="${n4}" lon="${mid}" lat="${ORIGIN[1] + 0.002}"/>
  <way id="${way2}"><nd ref="${n3}"/><nd ref="${n4}"/><tag k="highway" v="secondary"/><tag k="name" v="Cross Street"/></way>
</osm>`,
    });
  }
  return out;
}

/** Purpose: the findings of the drawing once the tiles are loaded in this order, as sorted texts. */
async function findingsWith(doc: Network, tiles: { rail: string; street: string }[]): Promise<string[]> {
  const e = await loadRailEngine();
  try {
    for (const t of tiles) {
      e.addRailTile(t.rail);
      e.addStreetTile(t.street);
    }
    return e
      .build(doc, null)
      .issues.map((i) => `${i.severity}: ${i.text}`)
      .sort();
  } finally {
    e.dispose();
  }
}

describe("the checks do not depend on how the map loaded the tiles", () => {
  // 3 km of line across several zoom-14 tiles (about 2.4 km wide here).
  const HALF = 1_500;
  const doc = lineAcross(HALF);
  const [west, east] = [ORIGIN[0] - HALF / mPerDegLon, ORIGIN[0] + HALF / mPerDegLon];
  const ids = { n: 1000 };
  const under = [...osmTiles(west, east, ids).values()];
  // A place 20 km east, where the planner looked at something else.
  const far = [...osmTiles(ORIGIN[0] + 0.2, ORIGIN[0] + 0.21, ids).values()];

  it("the tiles reach the checks", async () => {
    expect(under.length).toBeGreaterThan(1);
    const all = await findingsWith(doc, under);
    expect(all.length).toBeGreaterThan((await findingsWith(doc, [])).length);
    expect(all.some((f) => /on top of the existing/.test(f))).toBe(true);
  });

  it("gives the same findings whatever the order, a tile loaded twice or a tile loaded far away", async () => {
    const all = await findingsWith(doc, under);
    expect(await findingsWith(doc, [...under].reverse())).toEqual(all);
    expect(await findingsWith(doc, [...under, under[0]!])).toEqual(all);
    expect(await findingsWith(doc, [...far, ...under])).toEqual(all);
  });

  // Syria B082: the editor loaded only the tiles of the view on screen, so the findings for the same drawing
  // depended on which parts of it the map had shown. It now also loads every tile under the drawing.
  it("gives the same findings whichever part of the drawing the map has shown (B082)", async () => {
    const all = osmTiles(west, east, { n: 1000 });
    // The map shows only the west end of the line: one of its tiles.
    const onScreen = tilesFor([west, ORIGIN[1] - 0.001, west + 0.002, ORIGIN[1] + 0.001]).map(
      ([x, y]) => `${x}/${y}`,
    );
    expect(onScreen.length).toBeLessThan(all.size);
    // The tiles the editor loads: those on screen and those under the drawing.
    const e = await loadRailEngine();
    const view = e.build(doc, null);
    e.dispose();
    const keys = new Set([...onScreen, ...drawingTiles(view)]);
    const loaded = [...all].filter(([k]) => keys.has(k)).map(([, t]) => t);
    expect(await findingsWith(doc, loaded)).toEqual(await findingsWith(doc, [...all.values()]));
  });
});

const NO_ACTIONS = new Proxy({}, { get: () => () => undefined }) as RailPanelActions;

/** Purpose: the counts in the Checks heading and the coloured items of its list. */
function shown(view: RailView, issues: IssueView[]) {
  const { container } = render(
    <ChecksSection view={view} issues={issues} error={null} actions={NO_ACTIONS} />,
  );
  const heading = container.textContent ?? "";
  const count = (word: RegExp) => Number(word.exec(heading)?.[1] ?? NaN);
  const chips = [...container.querySelectorAll("li [aria-label]")].map((c) => c.getAttribute("aria-label"));
  cleanup();
  return {
    errors: count(/(\d+) errors?/),
    warnings: count(/(\d+) warnings?/),
    listedErrors: chips.filter((c) => /error/i.test(c ?? "")).length,
    listedWarnings: chips.filter((c) => /warning/i.test(c ?? "")).length,
  };
}

/** The drawings to count: each mode's sample and the Damascus example. */
async function drawings(): Promise<[string, Network][]> {
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  return [
    ...RAIL_MODES.map(
      ({ id }) =>
        [`sample ${id}`, JSON.parse(wasm.RailDesigner.sample(id, ORIGIN[0], ORIGIN[1]))] as [string, Network],
    ),
    ["Damascus example", (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc],
  ];
}

describe("the Checks heading counts what its list shows", () => {
  it("as drawn, with a track half drawn, and with a finding accepted", async () => {
    const wrong: string[] = [];
    let accepted = 0;
    for (const [name, doc] of await drawings()) {
      const e = await loadRailEngine();
      try {
        const cases: [string, Network, number | null][] = [[name, doc, null]];
        // A track being drawn from a free point, its end not placed yet.
        const draft = newTrack(
          doc,
          { type: "free", x: 50, y: 50 },
          { tracks: 1, level: "street", power: "auto", use: "running" },
        );
        cases.push([`${name}, a track half drawn`, { ...doc, tracks: [...doc.tracks, draft] }, draft.id]);
        const first = e.build(doc, null).issues.find((i) => i.accept);
        if (first?.accept) {
          accepted++;
          cases.push([`${name}, a finding accepted`, acceptFinding(doc, first.accept, "test"), null]);
        }
        for (const [what, d, draftId] of cases) {
          const view = e.build(d, draftId);
          const s = shown(view, view.issues);
          if (s.errors !== s.listedErrors || s.warnings !== s.listedWarnings)
            wrong.push(
              `${what}: heading ${s.errors} errors, ${s.warnings} warnings; list ${s.listedErrors} red, ${s.listedWarnings} amber`,
            );
        }
      } finally {
        e.dispose();
      }
    }
    // The drawings had findings to accept.
    expect(accepted).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  }, 300_000);
});
