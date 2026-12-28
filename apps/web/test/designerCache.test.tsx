import { beforeEach, describe, expect, it } from "vitest";
import {
  type AwayCall,
  CachedDesigner,
  CachedDesignerAway,
  type Designer,
  forgetDesignerAnswers,
  publicationForDay,
  terrainToken,
} from "../src/features/railways/designerCache";

/** An engine that records its calls: a build answers with the tiles and document it was given. */
function engine() {
  const calls: string[] = [];
  const tiles: string[] = [];
  let built = "";
  const d: Designer & { addTile(t: string): void } = {
    addTile: (t) => {
      calls.push(`tile ${t}`);
      tiles.push(t);
    },
    build: (doc, draft) => {
      calls.push(`build ${doc}`);
      built = `${tiles.join("+")}|${doc}|${draft}`;
      return JSON.stringify({ built });
    },
    publish_lines: (lines, id) => {
      calls.push(`publish ${id}`);
      return JSON.stringify({ on: built, lines, id });
    },
    publish_lines_with: (lines, id, o) => {
      calls.push(`publish ${id} ${o}`);
      return JSON.stringify({ on: built, lines, id, o });
    },
    topology: () => {
      calls.push("topology");
      return JSON.stringify({ on: built });
    },
    missing_terrain_tiles: () => {
      calls.push("missing");
      return JSON.stringify(built ? [[1, 2]] : []);
    },
  };
  return { d, calls };
}

describe("rail engine answers kept for the page", () => {
  beforeEach(forgetDesignerAnswers);

  it("answers the same build and publication from memory, on another engine too", () => {
    const one = engine();
    const a = new CachedDesigner(one.d);
    const v1 = a.build("doc", 0);
    const p1 = a.publishLines("[1]", "weekday");
    const m1 = a.missingTerrainTiles();
    expect(one.calls).toEqual(["build doc", "publish weekday", "missing"]);

    const two = engine();
    const b = new CachedDesigner(two.d);
    expect(b.build("doc", 0)).toBe(v1);
    expect(b.publishLines("[1]", "weekday")).toBe(p1);
    expect(b.missingTerrainTiles()).toBe(m1);
    // Nothing ran on the second engine: every answer came from memory.
    expect(two.calls).toEqual([]);
  });

  it("builds again when the document, the tiles or the publish settings differ", () => {
    const a = new CachedDesigner(engine().d);
    a.build("doc", 0);
    a.publishLines("[1]", "weekday");
    const two = engine();
    const b = new CachedDesigner(two.d);
    b.change("tile t1", (d) => d.addTile("t1"));
    const v = JSON.parse(b.build("doc", 0)) as { built: string };
    expect(v.built).toBe("t1|doc|0");
    b.publishLines("[1]", "weekday", '{"max_idle_s":60}');
    expect(two.calls).toEqual(["tile t1", "build doc", 'publish weekday {"max_idle_s":60}']);
  });

  it("plans the same lines once for every day type that has them, each with its own service id", () => {
    const one = engine();
    const a = new CachedDesigner(one.d);
    a.build("doc", 0);
    const trips = JSON.stringify({ timetable: { trips: [{ service_id: "weekday" }] } });
    one.d.publish_lines_with = (lines, id, o) => {
      one.calls.push(`publish ${id} ${o}`);
      return trips;
    };
    a.publishLines("[1]", "weekday", "{}");
    const sat = JSON.parse(a.publishLines("[1]", "saturday", "{}")) as {
      timetable: { trips: { service_id: string }[] };
    };
    expect(sat.timetable.trips[0]!.service_id).toBe("saturday");
    // Other lines or other options are planned for themselves.
    a.publishLines("[2]", "sunday", "{}");
    a.publishLines("[1]", "sunday", '{"max_idle_s":60}');
    expect(one.calls).toEqual([
      "build doc",
      "publish weekday {}",
      "publish sunday {}",
      'publish sunday {"max_idle_s":60}',
    ]);
    // Another build of another document plans again.
    a.build("doc2", 0);
    a.publishLines("[1]", "saturday", "{}");
    expect(one.calls.at(-1)).toBe("publish saturday {}");
  });

  it("catches the engine up, in order, before a call it has no answer for", () => {
    const a = new CachedDesigner(engine().d);
    a.build("doc", 0);
    const two = engine();
    const b = new CachedDesigner(two.d);
    b.build("doc", 0); // from memory
    b.change("tile t1", (d) => d.addTile("t1")); // after a skipped build: waits its turn
    expect(two.calls).toEqual([]);
    const p = JSON.parse(b.publishLines("[2]", "sunday")) as { on: string };
    // The skipped build ran first, then the tile, then the publication on that build.
    expect(two.calls).toEqual(["build doc", "tile t1", "publish sunday"]);
    expect(p.on).toBe("|doc|0");
    expect(b.catchUp()).toBe(two.d);
  });
});

describe("rail publications planned elsewhere", () => {
  beforeEach(forgetDesignerAnswers);

  it("plans on the last build's topology and keeps the answer as the engine's would be", async () => {
    const one = engine();
    const a = new CachedDesigner(one.d);
    a.build("doc", 0);
    const seen: string[] = [];
    const away = async (topology: string) => {
      seen.push(topology);
      return JSON.stringify({ planned: topology });
    };
    const p1 = await a.publishLinesAway("[1]", "weekday", undefined, away);
    expect(seen).toEqual([JSON.stringify({ on: "|doc|0" })]);
    expect(one.calls).toEqual(["build doc", "topology"]);
    // The same publication on the same build comes from memory, on the page's engine or planned elsewhere.
    expect(a.publishLines("[1]", "weekday")).toBe(p1);
    expect(await a.publishLinesAway("[1]", "weekday", undefined, away)).toBe(p1);
    expect(seen).toHaveLength(1);
    expect(one.calls).toEqual(["build doc", "topology"]);
    // Other settings are planned again.
    await a.publishLinesAway("[1]", "weekday", '{"max_idle_s":60}', away);
    expect(seen).toHaveLength(2);
  });
});

describe("an engine in a worker", () => {
  beforeEach(forgetDesignerAnswers);

  /** A worker's engine: the recording engine, answering each call after a turn of the event loop. */
  function away() {
    const { d, calls } = engine();
    const run = async (c: AwayCall) => {
      await Promise.resolve();
      if (c.method === "build") return d.build(...c.args);
      if (c.method === "build_pins") return `pins ${d.build(c.args[0], 0)}`;
      if (c.method === "publish_lines") return d.publish_lines(...c.args);
      if (c.method === "publish_lines_with") return d.publish_lines_with(...c.args);
      if (c.method === "missing_terrain_tiles") return d.missing_terrain_tiles();
      if (c.method === "topology") return d.topology();
      d.addTile(`${c.args[0]}/${c.args[1]}`);
      return "";
    };
    return { run, calls };
  }
  /** A railway built with one terrain tile and planned, as the tables do. */
  async function buildAway(c: CachedDesignerAway) {
    const first = await c.build("doc", 0);
    const missing = await c.missingTerrainTiles();
    c.addTerrainTile(1, 2, "[5]");
    const view = await c.build("doc", 0);
    return { first, missing, view, pub: await c.publishLines("[1]", "weekday") };
  }

  it("runs the calls in order and never starts for a railway whose answers are kept", async () => {
    const one = away();
    const a = await buildAway(new CachedDesignerAway(one.run));
    expect(one.calls).toEqual(["build doc", "missing", "tile 1/2", "build doc", "publish weekday"]);
    expect(a.view).toBe(JSON.stringify({ built: "1/2|doc|0" }));

    const two = away();
    expect(await buildAway(new CachedDesignerAway(two.run))).toEqual(a);
    expect(two.calls).toEqual([]);
  });

  it("builds the pinned layers' part of a railway, and keeps it", async () => {
    const one = away();
    const c = new CachedDesignerAway(one.run);
    expect(await c.buildPins("doc")).toBe(`pins ${JSON.stringify({ built: "|doc|0" })}`);
    await c.buildPins("other");
    // The same railway again is answered from memory.
    expect(await c.buildPins("doc")).toBe(`pins ${JSON.stringify({ built: "|doc|0" })}`);
    expect(one.calls).toEqual(["build doc", "build other"]);
    // Nothing is worked out on a pinned build.
    await expect(c.topology()).rejects.toThrow(/light builds only/);
    await expect(c.build("doc", 0)).rejects.toThrow(/light builds only/);
    await expect(c.missingTerrainTiles()).rejects.toThrow(/light builds only/);
    expect(one.calls).toEqual(["build doc", "build other"]);
    // An engine that builds whole views does not build pinned layers.
    const two = new CachedDesignerAway(away().run);
    await two.build("doc", 0);
    await expect(two.buildPins("doc")).rejects.toThrow(/whole views/);
  });

  it("leaves no unhandled rejection when a setting before a light build fails (phone crash, 23 Dec 2026)", async () => {
    const refused = new Error("at most 8 calculations can run at once for one page");
    const c = new CachedDesignerAway(async (call) => {
      if (call.method === "set_values") throw refused;
      return "{}";
    });
    c.change("values\u0000{}", { method: "set_values", args: ["{}"] });
    const unhandled: unknown[] = [];
    const seen = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", seen);
    try {
      await expect(c.buildLayers("doc", "[]")).rejects.toBe(refused);
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", seen);
    }
  });

  it("tells an engine started again the tiles and the build before the next call (B108)", async () => {
    const one = away();
    const two = away();
    let engine = one;
    const c = new CachedDesignerAway((call) => engine.run(call));
    await buildAway(c);
    // The first engine stopped; the next call goes to a new one that knows nothing yet.
    engine = two;
    c.reset();
    const pub = JSON.parse(await c.publishLines("[2]", "saturday"));
    expect(two.calls).toEqual(["tile 1/2", "build doc", "publish saturday"]);
    expect(pub.on).toBe("1/2|doc|0");
  });

  it("shares its answers with the page's own engine, both ways", async () => {
    const worker = away();
    const a = await buildAway(new CachedDesignerAway(worker.run));

    // The page's engine reads what the worker worked out.
    const page = engine();
    const tile = (c: CachedDesigner<ReturnType<typeof engine>["d"]>) =>
      c.change(terrainToken(1, 2, "[5]"), (e) => e.addTile("1/2"));
    const p = new CachedDesigner(page.d);
    expect(p.build("doc", 0)).toBe(a.first);
    expect(p.missingTerrainTiles()).toBe(a.missing);
    tile(p);
    expect(p.build("doc", 0)).toBe(a.view);
    expect(p.publishLines("[1]", "weekday")).toBe(a.pub);
    expect(page.calls).toEqual([]);

    // And the worker reads what the page's engine worked out for another railway.
    const q = new CachedDesigner(engine().d);
    const other = q.build("other", 0);
    const next = away();
    expect(await new CachedDesignerAway(next.run).build("other", 0)).toBe(other);
    expect(next.calls).toEqual([]);
  });

  it("catches up before a call it has no answer for", async () => {
    const one = away();
    await buildAway(new CachedDesignerAway(one.run));
    const two = away();
    const c = new CachedDesignerAway(two.run);
    await buildAway(c);
    // Another day type was never planned: the engine first does what was skipped.
    await c.publishLines("[1]", "saturday");
    expect(two.calls).toEqual(["build doc", "tile 1/2", "build doc", "publish saturday"]);
  });

  it("plans several day types at once on the build's topology, asked for once, after catching up", async () => {
    const kept = away();
    await buildAway(new CachedDesignerAway(kept.run));
    // The build is kept, the two day types are not.
    const two = away();
    const c = new CachedDesignerAway(two.run);
    await buildAway(c);
    const plans: string[] = [];
    const plan = (day: string) => async (topology: string) => {
      plans.push(`${day} on ${topology}`);
      return `planned ${day}`;
    };
    const [sat, sun] = await Promise.all([
      c.publishLines("[1]", "saturday", "{}", plan("saturday")),
      c.publishLines("[2]", "sunday", "{}", plan("sunday")),
    ]);
    expect([sat, sun]).toEqual(["planned saturday", "planned sunday"]);
    expect(two.calls).toEqual(["build doc", "tile 1/2", "build doc", "topology"]);
    const on = JSON.stringify({ on: "1/2|doc|0" });
    expect(plans).toEqual([`saturday on ${on}`, `sunday on ${on}`]);

    // Kept as the page's own engine keeps a publication with these settings.
    const page = engine();
    const p = new CachedDesigner(page.d);
    p.build("doc", 0);
    p.change(terrainToken(1, 2, "[5]"), (e) => e.addTile("1/2"));
    p.build("doc", 0);
    expect(p.publishLines("[1]", "saturday", "{}")).toBe("planned saturday");
    expect(page.calls).toEqual([]);
  });

  it("plans day types with the same lines once, each with its own service id (Syria test, slow publish)", async () => {
    const c = new CachedDesignerAway(away().run);
    await buildAway(c);
    let planned = 0;
    const plan = (day: string) => async () => {
      planned++;
      return JSON.stringify({ timetable: { trips: [{ trip_id: "r1", service_id: day }] }, notes: ["n"] });
    };
    const days = ["weekday", "saturday", "sunday"];
    const pubs = await Promise.all(days.map((d) => c.publishLines("[1]", d, "{}", plan(d))));
    expect(planned).toBe(1);
    expect(
      pubs.map(
        (p) =>
          (JSON.parse(p) as { timetable: { trips: { service_id: string }[] } }).timetable.trips[0]!
            .service_id,
      ),
    ).toEqual(days);
    expect(JSON.parse(pubs[2]!)).toMatchObject({ notes: ["n"] });
    // Other lines or other settings are planned on their own.
    await c.publishLines("[2]", "holiday", "{}", plan("holiday"));
    await c.publishLines("[1]", "holiday", '{"max_idle_s":60}', plan("holiday"));
    expect(planned).toBe(3);
    expect(publicationForDay('{"timetable":{"trips":[{"service_id":"a"}]}}', "a", "a")).toBe(
      '{"timetable":{"trips":[{"service_id":"a"}]}}',
    );
  });

  it("plans with the project's settings on the engine when no planner is given", async () => {
    const one = away();
    const c = new CachedDesignerAway(one.run);
    await c.build("doc", 0);
    expect(JSON.parse(await c.publishLines("[1]", "weekday", "{}"))).toMatchObject({ o: "{}" });
    expect(one.calls).toEqual(["build doc", "publish weekday {}"]);
  });
});
