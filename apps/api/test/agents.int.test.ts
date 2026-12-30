import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OTHER_PROJECT } from "../src/agents/agent-call";
import { KEEP_ALIVE_MS } from "../src/agents/keep-alive";
import { mcpKeepAlive } from "../src/agents/mcp.controller";
import { TILE_SOURCE, type TileSource } from "../src/agents/network.service";
import { ScenariosService } from "../src/agents/scenarios.service";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import type { AppConfig } from "../src/config/env";
import { testConfig } from "./support/app";
import { startDatabase, type TestDatabase } from "./support/database";
import { cookieValue, signIn, startIdp, type TestIdp } from "./support/idp";

/** The WebAssembly kernels must be built (tools/wasm/build-api.sh); CI builds them before the tests. */
const WASM = existsSync(join(__dirname, "..", "wasm", "street-routing", "street_routing_wasm.js"));

const LON0 = 7.0;
const LAT0 = 50.0;
const DLAT = 1 / 111_195;
const DLON = 1 / (111_195 * Math.cos((LAT0 * Math.PI) / 180));
const ll = (x: number, y: number): [number, number] => [LON0 + x * DLON, LAT0 + y * DLAT];

/** A 2 km × 2 km grid of residential streets every 100 m around (7°E, 50°N), as one OSM tile. */
function gridXml(): string {
  const id = (i: number, j: number) => 1 + (i + 10) * 100 + (j + 10);
  let xml = "<osm>";
  for (let i = -10; i <= 10; i++)
    for (let j = -10; j <= 10; j++) {
      const [lon, lat] = ll(i * 100, j * 100);
      xml += `<node id="${id(i, j)}" lat="${lat}" lon="${lon}"/>`;
    }
  let w = 1;
  for (let i = -10; i <= 10; i++) {
    for (const nodes of [
      Array.from({ length: 21 }, (_, j) => id(j - 10, i)),
      Array.from({ length: 21 }, (_, j) => id(i, j - 10)),
    ]) {
      xml += `<way id="${w++}">${nodes.map((n) => `<nd ref="${n}"/>`).join("")}<tag k="highway" v="residential"/></way>`;
    }
  }
  return `${xml}</osm>`;
}

const EMPTY = "<osm></osm>";
/** A supermarket next to C and a pharmacy 1 km north of it, as the destination tile serves them. */
const DESTINATIONS = [
  { id: "n1", categories: ["food_shop"], lonlat: ll(300, 0) },
  { id: "n2", categories: ["pharmacy"], lonlat: ll(0, 1000) },
];
/** Every tile but the one holding the grid is empty. */
function tiles(): TileSource {
  const grid = gridXml();
  const holds = (x: number, y: number) => {
    const n = 2 ** 14;
    const lon0 = (x / n) * 360 - 180;
    const lon1 = ((x + 1) / n) * 360 - 180;
    const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
    return LON0 >= lon0 && LON0 < lon1 && LAT0 <= lat(y) && LAT0 > lat(y + 1);
  };
  return {
    tile: async (x, y) => (holds(x, y) ? grid : EMPTY),
    walkTile: async (x, y) => (holds(x, y) ? grid : EMPTY),
    destinationTile: async (x, y) => JSON.stringify({ destinations: holds(x, y) ? DESTINATIONS : [] }),
  };
}

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

describe.skipIf(!WASM)("AI agent integration (ADR-0035)", () => {
  let db: TestDatabase;
  let idp: TestIdp;
  let app: NestExpressApplication;
  let config: AppConfig;
  const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
  const browsers: Record<string, { cookie: string; csrf: string }> = {};
  let clientId = "";
  let tokens: { access_token: string; refresh_token: string } = { access_token: "", refresh_token: "" };

  const server = () => app.getHttpServer();
  async function login(sub: string) {
    const res = await signIn(app, idp, sub);
    const token = cookieValue(res, "msl_session");
    const cookie = `msl_session=${token}`;
    const me = (await request(server()).get("/api/auth/me").set("Cookie", cookie)).body;
    browsers[sub] = { cookie, csrf: me.csrfToken };
  }
  const as = (sub: string) => {
    const b = browsers[sub]!;
    const w = (r: request.Test) =>
      r.set("Cookie", b.cookie).set("Origin", config.publicUrl.origin).set("X-CSRF-Token", b.csrf);
    return {
      get: (p: string) => request(server()).get(p).set("Cookie", b.cookie),
      post: (p: string, body: object = {}) => w(request(server()).post(p)).send(body),
      put: (p: string, body: object) => w(request(server()).put(p)).send(body),
      patch: (p: string, body: object) => w(request(server()).patch(p)).send(body),
      del: (p: string) => w(request(server()).delete(p)),
    };
  };

  /** The project the agent sessions of these tests work in (one project per session, migration 0035). */
  let home = "";

  /**
   * Run the browser half of the OAuth flow for `sub`, for a session in `projects` (null: an account session), and
   * return the code exchange response.
   */
  async function connect(sub: string, scope?: string, projects: string[] | null = [home]) {
    const { verifier, challenge } = pkce();
    const q = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      resource: `${config.publicUrl.origin}/mcp`,
      ...(scope ? { scope } : {}),
    });
    const start = await request(server()).get(`/oauth/authorize?${q}`);
    expect(start.status).toBe(302);
    const consentUrl = new URL(start.headers.location as string, config.publicUrl);
    expect(consentUrl.pathname).toBe("/agents/consent");
    const id = consentUrl.searchParams.get("request")!;
    const details = await as(sub).get(`/api/agents/consent/${encodeURIComponent(id)}`);
    const decision = await as(sub).post(`/api/agents/consent/${encodeURIComponent(id)}`, {
      approve: true,
      projectIds: projects,
    });
    return { details, decision, verifier };
  }

  async function exchange(code: string, verifier: string) {
    return request(server()).post("/oauth/token").type("form").send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
  }

  let rpcId = 1;
  async function mcp(token: string, method: string, params: object = {}) {
    return request(server())
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: rpcId++, method, params });
  }
  async function tool(token: string, name: string, args: object = {}) {
    const r = await mcp(token, "tools/call", { name, arguments: args });
    expect(r.status).toBe(200);
    const result = r.body.result as { content: { text: string }[]; isError?: boolean };
    const text = result.content[0]?.text ?? "";
    return { error: result.isError === true, text, json: result.isError ? null : JSON.parse(text) };
  }

  beforeAll(async () => {
    db = await startDatabase();
    idp = await startIdp();
    config = testConfig({
      db: { host: db.host, port: db.port, name: "mobsimlab" },
      secrets: { ...testConfig().secrets, db_app_password: db.appPassword },
      oidc: { issuer: idp.issuer, clientId: "mobsimlab", allowInsecureHttp: true },
    });
    const mod = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(TILE_SOURCE)
      .useValue(tiles())
      .compile();
    app = mod.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app, config);
    await app.init();
    await login("alice");
    await as("alice").post("/api/setup/finish");
    home = (await as("alice").post("/api/projects", { name: "Agent home", modes: ["bus", "metro"] })).body
      .project.id as string;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await idp?.server.stop();
    await db?.container.stop();
  });

  it("publishes resource and authorization server metadata", async () => {
    const pr = await request(server()).get("/.well-known/oauth-protected-resource/mcp");
    expect(pr.body.resource).toBe("http://127.0.0.1:8080/mcp");
    expect(pr.body.authorization_servers).toEqual(["http://127.0.0.1:8080"]);
    const as = await request(server()).get("/.well-known/oauth-authorization-server");
    expect(as.body.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.body.registration_endpoint).toBe("http://127.0.0.1:8080/oauth/register");
  });

  it("answers an unauthenticated MCP call with 401 and a pointer to the metadata", async () => {
    const r = await request(server()).post("/mcp").send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toContain(
      'resource_metadata="http://127.0.0.1:8080/.well-known/oauth-protected-resource/mcp"',
    );
    // The hint names every scope, so agents that follow it can also reach simulation runs.
    expect(r.headers["www-authenticate"]).toContain(
      'scope="project:read analysis:run scenario:write simulation:run project:write"',
    );
  });

  it("registers a client dynamically, without cookies or Origin", async () => {
    const bad = await request(server())
      .post("/oauth/register")
      .send({ redirect_uris: ["http://evil.example/cb"], client_name: "x" });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("invalid_redirect_uri");
    const r = await request(server())
      .post("/oauth/register")
      .send({ redirect_uris: [REDIRECT], client_name: "Claude", token_endpoint_auth_method: "none" });
    expect(r.status).toBe(201);
    clientId = r.body.client_id;
    expect(clientId).toMatch(/^msl_client_/);
  });

  it("connects through consent, code with PKCE, and tokens; a code works once", async () => {
    const { details, decision, verifier } = await connect("alice");
    expect(details.body.client.name).toBe("Claude");
    expect(details.body.allowed).toBe(true);
    const back = new URL(decision.body.redirect);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get("state")).toBe("xyz");
    expect(back.searchParams.get("iss")).toBe("http://127.0.0.1:8080");
    const code = back.searchParams.get("code")!;
    const wrong = await exchange(code, "b".repeat(43));
    expect(wrong.body.error).toBe("invalid_grant");
    const ok = await exchange(code, verifier);
    // The wrong verifier did not burn the code, so the right one still works once.
    expect(ok.status).toBe(200);
    expect(ok.body.token_type).toBe("Bearer");
    expect(ok.body.scope).toBe("project:read analysis:run scenario:write simulation:run project:write");
    tokens = ok.body;
    const again = await exchange(code, verifier);
    expect(again.body.error).toBe("invalid_grant");
    // Reusing a code revokes the connection it made (OAuth 2.1 §4.1.3).
    expect((await mcp(tokens.access_token, "tools/list")).status).toBe(401);
    const fresh = await connect("alice");
    const code2 = new URL(fresh.decision.body.redirect).searchParams.get("code")!;
    tokens = (await exchange(code2, fresh.verifier)).body;
    expect(tokens.access_token).toMatch(/^msl_at_/);
  });

  it("lists tools with their annotations", async () => {
    const r = await mcp(tokens.access_token, "tools/list");
    const names = (r.body.result.tools as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "accessibility_to_destinations",
        "remove_rail_service_line",
        "remove_rail_element",
        "join_rail_track_ends",
        "add_rail_switch",
        "add_rail_crossovers",
        "change_rail_switch",
        "add_rail_signal",
        "change_rail_signal",
        "add_rail_changeover",
        "change_rail_changeover",
        "reset_rail_signals",
        "set_rail_yard",
        "remove_rail_yard",
        "set_rail_slip",
        "accept_rail_finding",
        "accept_rail_findings",
        "accept_rail_findings_by_rule",
        "apply_rail_changes",
        "suggest_curve_fixes",
        "withdraw_rail_finding",
        "publish_rail_timetable",
        "list_existing_railways",
        "take_over_existing_railways",
        "list_project_scenarios",
        "create_project_scenario",
        "rename_project_scenario",
        "get_map_data_status",
        "import_osm",
        "import_elevation",
        "cancel_map_data_import",
        "remove_map_data_import",
        "list_population_layers",
        "import_population",
        "upload_population_file",
        "change_population_layer",
        "set_primary_population_layer",
        "remove_population_layer",
        "import_gtfs_feed",
        "import_rail_tracks",
        "import_demand_zones",
        "import_destinations",
        "import_observed_counts",
        "import_traffic_counts",
        "import_car_matrix",
        "import_vehicles",
        "find_osm_areas",
        "add_osm_region",
        "read_street_layout",
        "set_street_setup",
        "set_junction_setup",
        "change_project",
        "archive_project",
        "get_project_area",
        "set_project_area",
        "refresh_map_data",
        "list_comments",
        "add_comment",
        "edit_comment",
        "resolve_comment",
        "list_new_comments",
        "mark_comments_read",
        "read_live_project",
        "wait_for_railway_change",
        "read_chat_messages",
        "send_chat_message",
        "edit_chat_message",
        "delete_chat_message",
        "view_map",
        "read_depots",
        "set_depot",
        "change_depot_lane",
        "remove_depot",
        "read_signal_corridors",
        "set_signal_corridor",
        "remove_signal_corridor",
        "add_region",
        "change_region",
        "remove_region",
        "set_zone_values",
        "read_project_values",
        "set_project_values",
        "read_fleet",
        "change_fleet",
        "check_design_rules",
        "list_project_plugins",
        "set_project_plugin",
        "read_story",
        "set_story_chapter",
        "remove_story_chapter",
        "read_schematic",
        "change_schematic",
        "read_table_settings",
        "set_table_settings",
        "read_other_project_layers",
        "add_other_project_layer",
        "change_other_project_layer",
        "remove_other_project_layer",
        "read_plugin_lines",
        "set_cable_car_line",
        "set_chat_summary",
        "set_ferry_line",
        "remove_plugin_line",
        "estimate_service_zone",
        "compute_noise_map",
        "check_railway",
        "change_rail_track",
        "change_rail_station",
        "change_rail_service_line",
        "add_rail_track",
        "add_rail_station",
        "add_rail_service_line",
        "add_street_line",
        "apply_changes",
        "benchmark_scenarios",
        "cancel_run",
        "change_street_line",
        "coverage_report",
        "create_scenario",
        "delete_agent_scenario",
        "design_line_network",
        "diff_scenarios",
        "edit_project_data",
        "export_demand_zones",
        "export_gtfs",
        "export_network_gis",
        "export_project_file",
        "export_rail_alignments",
        "export_road_run_parquet",
        "export_schematic_map",
        "export_timetables",
        "find_coverage_gaps",
        "get_appraisal",
        "get_assumptions",
        "get_assumptions_report",
        "get_benefit_tables",
        "get_cost_tables",
        "get_fare_tables",
        "get_fit_report",
        "get_network_tables",
        "get_project",
        "get_run_status",
        "get_scenario",
        "get_value_history",
        "list_plugin_calculations",
        "list_projects",
        "list_run_files",
        "list_runs",
        "list_scenarios",
        "measure_stop_spacing",
        "plan_journey",
        "read_project_data",
        "read_project_result",
        "read_run_file",
        "remove_street_line",
        "rerun",
        "run_plugin_calculation",
        "run_sweep",
        "save_line_design_options",
        "start_calendar_run",
        "start_demand_run",
        "start_road_run",
        "start_run",
        "suggest_stop_locations",
        "validate_scenario",
        "wait_for_run",
        "walk_catchment",
        "compare_project_scenarios",
        "write_report",
      ].sort(),
    );
  });

  it("takes about 2,000 findings to accept in one call, past the 100 kB default body limit", async () => {
    const findings = Array.from({ length: 2000 }, (_, i) => ({
      kind: "curve",
      track: 900 + (i % 40),
      x: 1234.5 + i,
      y: -987.6 - i,
      reason: `curve R=480 m in speed section km ${i}.4-${i}.9: 90 km/h (regional_rail, curves R 430-520 m)`,
    }));
    const args = { project_id: home, base_version: null, findings };
    expect(JSON.stringify(args).length).toBeGreaterThan(200_000);
    const r = await mcp(tokens.access_token, "tools/call", { name: "accept_rail_findings", arguments: args });
    // The call reaches the tool (here refused: the project has no railway), not a 413 from the body parser.
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBe(true);
  });

  it("gives an account session only the tools that list, create, copy and open projects", async () => {
    const t = await tokenFor(null);
    const r = await mcp(t, "tools/list");
    const names = (r.body.result.tools as { name: string }[]).map((x) => x.name).sort();
    expect(names).toEqual(["create_project", "duplicate_project", "import_project_file", "list_projects"]);
    const listed = await tool(t, "list_projects");
    expect(listed.json.projects.map((p: { id: string }) => p.id)).toContain(home);
    const list = await as("alice").get("/api/agents/connections");
    expect(list.body.connections.map((x: { projects: unknown }) => x.projects)).toEqual(
      expect.arrayContaining([null, [{ id: home, name: "Agent home" }]]),
    );
  });

  it("keeps a slow tool call alive with leading spaces, and the answer still parses", async () => {
    // Make the call slow on purpose: list_scenarios waits 50 ms before it reads the database. The keep-alive timer
    // (every 1 ms) is started before the tool runs, so its first tick is due before the tool's wait ends and Node
    // fires it first, whatever the machine's load. Without the wait, a fast answer could beat the first tick and
    // no space would be written.
    const scenarios = app.get(ScenariosService);
    const list = scenarios.list.bind(scenarios);
    const slow = vi.spyOn(scenarios, "list").mockImplementation(async (userId) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return list(userId);
    });
    mcpKeepAlive.everyMs = 1;
    try {
      const r = await request(server())
        .post("/mcp")
        .set("Authorization", `Bearer ${tokens.access_token}`)
        .set("Accept", "application/json, text/event-stream")
        .set("Content-Type", "application/json")
        .buffer(true)
        .parse((res, done) => {
          let text = "";
          res.on("data", (c: Buffer) => (text += c.toString()));
          res.on("end", () => done(null, text));
        })
        .send({
          jsonrpc: "2.0",
          id: rpcId++,
          method: "tools/call",
          params: { name: "list_scenarios", arguments: {} },
        });
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toMatch(/^application\/json/);
      const text = r.body as string;
      expect(slow).toHaveBeenCalledTimes(1);
      expect(text.startsWith(" ")).toBe(true);
      expect(JSON.parse(text).result.isError).not.toBe(true);
    } finally {
      mcpKeepAlive.everyMs = KEEP_ALIVE_MS;
      slow.mockRestore();
    }
  });

  let scenario = "";
  it("creates a scenario, adds a routed bus line and a metro line, and audits it", async () => {
    const c = await tool(tokens.access_token, "create_scenario", {
      name: "Grid test",
      description: "agent made",
    });
    scenario = c.json.id;
    const stops = [
      ["W", -800, 0],
      ["C", 0, 0],
      ["E", 800, 0],
      ["N", 0, 800],
    ].map(([id, x, y]) => {
      const [lon, lat] = ll(x as number, y as number);
      return { op: "add_stop", stop: { id, name: `Stop ${id}`, lon, lat } };
    });
    const r = await tool(tokens.access_token, "apply_changes", {
      scenario_id: scenario,
      changes: [
        ...stops,
        {
          op: "add_line",
          line: {
            id: "B1",
            name: "1",
            mode: "bus",
            stop_ids: ["W", "C", "E"],
            headway_min: { peak: 10, off_peak: 20 },
          },
        },
        {
          op: "add_line",
          line: {
            id: "M1",
            name: "U1",
            mode: "metro",
            stop_ids: ["C", "N"],
            headway_min: { peak: 5, off_peak: 10 },
          },
        },
      ],
    });
    expect(r.error).toBe(false);
    expect(r.json.version).toBe(2);
    const bus = r.json.summary.lines.find((l: { id: string }) => l.id === "B1");
    expect(bus.routing).toBe("street-router");
    expect(bus.length_km).toBeCloseTo(1.6, 1);
    const sql = await db.superuser();
    const { rows } = await sql.query(
      "SELECT action, after FROM audit.record WHERE action LIKE 'agent.scenario%' ORDER BY id",
    );
    await sql.end();
    expect(rows.map((x) => x.action)).toEqual(["agent.scenario_created", "agent.scenario_changed"]);
    expect(rows[1].after.via).toBe("Claude");
    expect(rows[1].after.tool).toBe("apply_changes");
    expect(rows[1].after.args_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lists what agents did since a point, for the message console", async () => {
    const start = await as("alice").get("/api/agents/activity");
    expect(start.status).toBe(200);
    // The console starts from now: nothing done before is listed.
    expect(start.body.items).toEqual([]);
    const made = await tool(tokens.access_token, "create_scenario", { name: "Console test" });
    const next = await as("alice").get(`/api/agents/activity?after=${start.body.latest}`);
    expect(next.body.items).toEqual([
      expect.objectContaining({
        action: "scenario_created",
        client: "Claude",
        tool: "create_scenario",
        name: "Console test",
      }),
    ]);
    expect((await as("alice").get(`/api/agents/activity?after=${next.body.latest}`)).body.items).toEqual([]);
    await tool(tokens.access_token, "delete_agent_scenario", { scenario_id: made.json.id });
  });

  /** A fresh access token of alice for a session in `projects`. */
  async function tokenFor(projects: string[] | null): Promise<string> {
    const c = await connect("alice", undefined, projects);
    const code = new URL(c.decision.body.redirect).searchParams.get("code")!;
    return (await exchange(code, c.verifier)).body.access_token as string;
  }

  it("links a session's scenarios to its project, whose values their analyses then use", async () => {
    const proj = await as("alice").post("/api/projects", { name: "Agent values", modes: ["bus", "metro"] });
    expect(proj.status).toBe(201);
    const pid = proj.body.project.id as string;
    const t = await tokenFor([pid]);
    const saved = await as("alice").put(`/api/projects/${pid}/drawings/preferences`, {
      doc: {
        values: { "demand.walk_speed_kmh": 3.6, "mode.max_speed_kmh.metro": 60, "mode.dwell_s": 25 },
        choices: { "mode.colour.metro": "#123456" },
      },
      baseVersion: null,
    });
    expect(saved.status).toBe(200);
    // The scenario belongs to the session's project without being told.
    const c = await tool(t, "create_scenario", { name: "Linked" });
    expect(c.error).toBe(false);
    expect(c.json.project_id).toBe(pid);
    const v = await tool(t, "get_assumptions", { scenario_id: c.json.id });
    expect(v.json.project_id).toBe(pid);
    expect(v.json.walk_speed_kmh).toBe(3.6);
    expect(v.json.modes.metro.max_speed_kmh).toBe(60);
    expect(v.json.modes.metro.colour).toBe("#123456");
    expect(v.json.modes.bus.dwell_s).toBe(25);
    // It stays in the session's project, and sessions of other projects do not see it.
    const unlink = await tool(t, "apply_changes", {
      scenario_id: c.json.id,
      changes: [{ op: "set_project", project_id: null }],
    });
    expect(unlink.error).toBe(true);
    expect(unlink.text).toBe(OTHER_PROJECT);
    const no = await tool(t, "create_scenario", {
      name: "Nope",
      project_id: "00000000-0000-4000-8000-000000000000",
    });
    expect(no.error).toBe(true);
    expect((await tool(tokens.access_token, "get_scenario", { scenario_id: c.json.id })).error).toBe(true);
    const ids = (await tool(tokens.access_token, "list_scenarios")).json.scenarios.map(
      (x: { id: string }) => x.id,
    );
    expect(ids).not.toContain(c.json.id);
    await tool(t, "delete_agent_scenario", { scenario_id: c.json.id });
  });

  it("reads a project's saved parts and value history as its members see them", async () => {
    const proj = await as("alice").post("/api/projects", { name: "Agent reads", modes: ["metro"] });
    const pid = proj.body.project.id as string;
    const t = await tokenFor([pid]);
    const saved = await as("alice").put(`/api/projects/${pid}/drawings/preferences`, {
      doc: { values: { "mode.dwell_s": 25 }, reasons: { "mode.dwell_s": "busy stations" } },
      baseVersion: null,
    });
    expect(saved.status).toBe(200);
    const p = await tool(t, "get_project", { project_id: pid });
    expect(p.error).toBe(false);
    expect(p.json.project.name).toBe("Agent reads");
    const prefs = p.json.saved_parts.find((x: { kind: string }) => x.kind === "preferences");
    expect(prefs.version).toBe(1);
    expect(prefs.bytes).toBeGreaterThan(10);
    expect(p.json.parts_never_saved).toContain("railway");
    const doc = await tool(t, "read_project_data", {
      project_id: pid,
      kind: "preferences",
      path: ["values", "mode.dwell_s"],
    });
    expect(doc.json.value).toBe(25);
    const h = await tool(t, "get_value_history", { project_id: pid });
    expect(h.json.changes[0]).toMatchObject({ value_id: "mode.dwell_s" });
    const none = await tool(t, "read_project_result", { project_id: pid, kind: "noise" });
    expect(none.json.saved).toBe(false);
    // Another project is refused: the session works in its own only.
    const no = await tool(t, "get_project", {
      project_id: "00000000-0000-4000-8000-000000000000",
    });
    expect(no.error).toBe(true);
  });

  it("keeps a private chat between a person and their agents in a project", async () => {
    const posted = await as("alice").post(`/api/projects/${home}/agent-chat`, {
      text: "Check the bus stops",
    });
    expect(posted.status).toBe(201);
    const read = await tool(tokens.access_token, "read_chat_messages", { project_id: home });
    expect(read.json.messages.at(-1)).toMatchObject({ from: "your person", text: "Check the bus stops" });
    const sent = await tool(tokens.access_token, "send_chat_message", {
      project_id: home,
      text: "Two are too close",
    });
    expect(sent.error).toBe(false);
    const list = await as("alice").get(`/api/projects/${home}/agent-chat?after=${read.json.last_id}`);
    expect(list.body.messages).toEqual([
      expect.objectContaining({ author: "agent", agentName: "Claude", body: "Two are too close" }),
    ]);
    // The server remembers how far the session read: unread gives only what came since.
    await as("alice").post(`/api/projects/${home}/agent-chat`, { text: "And the depot" });
    const fresh = await tool(tokens.access_token, "read_chat_messages", { project_id: home, unread: true });
    expect(fresh.json.messages.map((m: { text: string }) => m.text)).toEqual([
      "Two are too close",
      "And the depot",
    ]);
    const again = await tool(tokens.access_token, "read_chat_messages", { project_id: home, unread: true });
    expect(again.json.messages).toEqual([]);
    const whole = await tool(tokens.access_token, "read_chat_messages", {
      project_id: home,
      message_ids: [read.json.last_id],
    });
    expect(whole.json.messages).toEqual([expect.objectContaining({ text: "Check the bus stops" })]);
    // A running summary stands for the older messages: the agent keeping it writes it, the person edits it.
    await tool(tokens.access_token, "send_chat_message", { project_id: home, text: "Keeper", private: true });
    const keeperId = (await as("alice").get(`/api/projects/${home}/agent-chat`)).body.messages.find(
      (m: { body: string }) => m.body === "Keeper",
    ).channel as string;
    const kept = await as("alice").put(`/api/projects/${home}/agent-chat/summary-keeper`, {
      keeper: keeperId,
      fallback: null,
    });
    expect(kept.status).toBe(200);
    const chatState = (await as("alice").get(`/api/projects/${home}/agent-chat`)).body;
    expect(chatState).toMatchObject({
      summaryKeeper: keeperId,
      summaryFallback: null,
      summaryKeptBy: keeperId,
    });
    expect(
      (
        await as("alice").put(`/api/projects/${home}/agent-chat/summary-keeper`, {
          keeper: "00000000-0000-4000-8000-000000000009",
          fallback: null,
        })
      ).status,
    ).toBe(400);
    const summed = await tool(tokens.access_token, "set_chat_summary", {
      project_id: home,
      text: "Alice asked about bus stops and the depot.",
    });
    expect(summed.error).toBe(false);
    await as("alice").post(`/api/projects/${home}/agent-chat`, { text: "After the summary" });
    const withSummary = await tool(tokens.access_token, "read_chat_messages", {
      project_id: home,
      with_summary: true,
    });
    expect(withSummary.json.summary).toMatchObject({ text: "Alice asked about bus stops and the depot." });
    expect(withSummary.json.you_keep_the_shared_summary).toBe(true);
    expect(withSummary.json.messages.map((m: { text: string }) => m.text)).toEqual([
      "Keeper",
      "After the summary",
    ]);
    const shown = (await as("alice").get(`/api/projects/${home}/agent-chat`)).body.summary;
    expect(shown).toMatchObject({ byAgent: true, newerMessages: 1 });
    const edited = await as("alice").put(`/api/projects/${home}/agent-chat/summary`, {
      text: "Alice asked about bus stops, the depot and timing.",
    });
    expect(edited.status).toBe(200);
    expect(edited.body.summary).toMatchObject({ byAgent: false, throughId: shown.throughId });
    // Each agent session also keeps its own summary, which its person sees in its private tab and can edit.
    const own = await tool(tokens.access_token, "set_chat_summary", {
      project_id: home,
      text: "Alice wants the bus stops checked.",
      own: true,
    });
    expect(own.error).toBe(false);
    const both = await tool(tokens.access_token, "read_chat_messages", {
      project_id: home,
      with_summary: true,
    });
    expect(both.json.own_summary).toMatchObject({ text: "Alice wants the bus stops checked." });
    expect(both.json.summary).toMatchObject({ text: "Alice asked about bus stops, the depot and timing." });
    const owned = (await as("alice").get(`/api/projects/${home}/agent-chat`)).body.agentSummaries as Record<
      string,
      { text: string }
    >;
    const [ownedBy, ownSummary] = Object.entries(owned)[0]!;
    expect(ownSummary.text).toBe("Alice wants the bus stops checked.");
    const ownEdit = await as("alice").put(`/api/projects/${home}/agent-chat/summary`, {
      text: "Alice wants the bus stops and the depot checked.",
      agent: ownedBy,
    });
    expect(ownEdit.status).toBe(200);
    // Another project's chat is out of this session's reach.
    const other = (await as("alice").post("/api/projects", { name: "Chat elsewhere", modes: ["bus"] })).body
      .project.id as string;
    const refused = await tool(tokens.access_token, "read_chat_messages", { project_id: other });
    expect(refused.error).toBe(true);
    expect(refused.text).toBe(OTHER_PROJECT);
    expect((await as("alice").get(`/api/projects/${other}/agent-chat`)).body.messages).toEqual([]);
  });

  it("opens the shared tab to every member, keeps private tabs private, and carries mentions", async () => {
    await login("bea");
    const su = await db.superuser();
    await su.query(
      "UPDATE iam.user SET status = 'active', instance_role = 'user' WHERE email = 'bea@example.org'",
    );
    await su.end();
    await login("bea");
    expect(
      (
        await as("alice").post(`/api/projects/${home}/members`, {
          email: "bea@example.org",
          role: "commenter",
        })
      ).status,
    ).toBe(201);
    const url = `/api/projects/${home}/agent-chat`;
    // Closed: each person's shared tab is their own.
    const closed = await as("bea").get(url);
    expect(closed.status).toBe(200);
    expect(closed.body.shared).toBe(false);
    expect(closed.body.messages).toEqual([]);
    // Only Owners open it.
    expect((await as("bea").put(`${url}/shared`, { shared: true })).status).toBe(403);
    expect((await as("alice").put(`${url}/shared`, { shared: true })).status).toBe(200);
    // What Alice wrote to her agents while the tab was hers alone stays hers (code review 2026-12-21, H8); what
    // she writes now, everyone reads.
    const before = await as("bea").get(url);
    expect(before.body.messages.some((m: { body: string }) => m.body === "Check the bus stops")).toBe(false);
    expect((await as("alice").post(url, { text: "Check the bus stops, everyone" })).status).toBe(201);
    const open = await as("bea").get(url);
    expect(open.body).toMatchObject({ shared: true, canShare: false, canWriteShared: true });
    expect(open.body.messages.map((m: { body: string }) => m.body)).toEqual([
      "Check the bus stops, everyone",
    ]);
    const alice = open.body.participants.people.find((p: { name: string }) => p.name !== "") as {
      id: string;
    };
    expect(alice).toBeDefined();
    // Bea mentions Alice's agent; the agent sees it as another member's message directed at it.
    const agentId = (await as("alice").get(url)).body.agents[0].id as string;
    const mention = await as("bea").post(url, {
      text: "@Claude please look at stop 4",
      mentions: { people: [], agents: [agentId] },
    });
    expect(mention.status).toBe(201);
    // A mention of someone outside the chat is refused.
    expect(
      (
        await as("bea").post(url, {
          text: "@nobody",
          mentions: { people: ["00000000-0000-4000-8000-000000000009"], agents: [] },
        })
      ).status,
    ).toBe(400);
    // Group and team mentions: @agents and the agent's team reach it, @users does not; an unknown team is refused.
    // The token's own session, from the private tab its message lands in.
    await tool(tokens.access_token, "send_chat_message", { project_id: home, text: "Here", private: true });
    const session = (await as("alice").get(url)).body.messages.find(
      (m: { body: string }) => m.body === "Here",
    ).channel as string;
    const settings = (await as("alice").get(`/api/agents/connections/${session}/settings`)).body;
    const teamed = await as("alice").put(`/api/agents/connections/${session}/settings`, {
      defaultAccess: settings.defaultAccess,
      projects: settings.projects.map((p: { projectId: string; access: string }) => ({
        projectId: p.projectId,
        access: p.access,
      })),
      runsPerDay: settings.runsPerDay,
      computeMinutesPerDay: settings.computeMinutesPerDay,
      teams: ["Tram"],
      model: " Gemini ",
    });
    expect(teamed.status).toBe(200);
    expect(teamed.body.teams).toEqual(["tram"]);
    expect(teamed.body.model).toBe("Gemini");
    // The session is shown with its model after its name, in its messages and in the participants.
    await tool(tokens.access_token, "send_chat_message", {
      project_id: home,
      text: "With model",
      private: true,
    });
    const shown = (await as("alice").get(url)).body;
    const named = shown.messages.find((m: { body: string }) => m.body === "With model").agentName as string;
    expect(named.endsWith(" (Gemini)")).toBe(true);
    expect(shown.participants.agents.find((x: { id: string }) => x.id === session).name).toBe(named);
    const users = await as("bea").post(url, { text: "@users lunch", mentions: { groups: ["users"] } });
    const team = await as("bea").post(url, { text: "@tram check", mentions: { groups: ["team:tram"] } });
    expect([users.status, team.status]).toEqual([201, 201]);
    expect((await as("bea").post(url, { text: "@bus", mentions: { groups: ["team:bus"] } })).status).toBe(
      400,
    );
    const forAgent = await tool(tokens.access_token, "read_chat_messages", {
      project_id: home,
      message_ids: [users.body.message.id, team.body.message.id],
    });
    expect(forAgent.json.messages.map((m: { to_you?: boolean }) => m.to_you ?? false)).toEqual([false, true]);
    // Alice writes privately to her agent; Bea never sees it, and Bea cannot write to Alice's agent.
    expect((await as("alice").post(url, { text: "Just between us", to: agentId })).status).toBe(201);
    expect((await as("bea").post(url, { text: "Sneaky", to: agentId })).status).toBe(400);
    const beaSees = (await as("bea").get(url)).body.messages.map((m: { body: string }) => m.body);
    expect(beaSees).toContain("@Claude please look at stop 4");
    expect(beaSees).not.toContain("Just between us");
    // Bea edits her own message, not Alice's; an Owner deletes Bea's message in the project-wide chat.
    const beaMsg = mention.body.message.id as string;
    const edited = await as("bea").patch(`${url}/${beaMsg}`, { text: "@Claude please look at stop 5" });
    expect(edited.status).toBe(200);
    expect(edited.body.message).toMatchObject({ body: "@Claude please look at stop 5", canEdit: true });
    expect(edited.body.message.editedAt).not.toBeNull();
    const aliceFirst = open.body.messages.find(
      (m: { body: string }) => m.body === "Check the bus stops, everyone",
    ).id;
    expect((await as("bea").patch(`${url}/${aliceFirst}`, { text: "changed" })).status).toBe(403);
    expect((await as("bea").del(`${url}/${aliceFirst}`)).status).toBe(403);
    expect((await as("alice").del(`${url}/${beaMsg}`)).status).toBe(200);
    const gone = (await as("bea").get(url)).body.messages.find((m: { id: string }) => m.id === beaMsg);
    expect(gone).toMatchObject({ deleted: true, body: "" });
    // Changes since a time come with the newer messages, so open windows update edited and deleted ones.
    const since = (await as("bea").get(url)).body;
    expect((await as("bea").post(url, { text: "again" })).status).toBe(201);
    expect((await as("alice").del(`${url}/${aliceFirst}`)).status).toBe(200);
    const next = await as("bea").get(
      `${url}?after=${since.messages.at(-1).id}&since=${encodeURIComponent(since.now)}`,
    );
    expect(next.body.messages.map((m: { body: string }) => m.body)).toEqual(["again"]);
    expect(next.body.changes.map((m: { id: string }) => m.id)).toEqual([aliceFirst]);
    // A writer is held to a number of messages a minute.
    let status = 201;
    for (let i = 0; i < 25 && status === 201; i++)
      status = (await as("bea").post(url, { text: `n${i}` })).status;
    expect(status).toBe(429);
    // The new member's message shows in Alice's view with Bea's name; closing the tab hides it again.
    expect((await as("alice").put(`${url}/shared`, { shared: false })).status).toBe(200);
    expect((await as("alice").get(url)).body.messages.map((m: { body: string }) => m.body)).not.toContain(
      "@Claude please look at stop 4",
    );
  });

  it("refuses a bad batch as a whole", async () => {
    const r = await tool(tokens.access_token, "apply_changes", {
      scenario_id: scenario,
      changes: [
        { op: "rename_stop", stop_id: "W", name: "West" },
        { op: "remove_line", line_id: "nope" },
      ],
    });
    expect(r.error).toBe(true);
    expect(r.text).toContain("no line nope");
    expect((await tool(tokens.access_token, "get_scenario", { scenario_id: scenario })).json.version).toBe(2);
  });

  it("reports 15-minute walk coverage along streets with its basis", async () => {
    const r = await tool(tokens.access_token, "coverage_report", { scenario_id: scenario });
    expect(r.error).toBe(false);
    expect(r.json.basis).toContain("15-minute walk to the nearest stop or station");
    expect(r.json.basis).toContain("4.5 km/h");
    expect(r.json.covered_share_pct).toBeGreaterThan(50);
    expect(r.json.crow_flies_share_pct).toBeGreaterThanOrEqual(r.json.covered_share_pct);
    expect(r.json.assumption_keys).toContain("analysis.walk_rule_minutes");
    const sdg = await tool(tokens.access_token, "coverage_report", {
      scenario_id: scenario,
      preset: "sdg_11_2_1",
    });
    expect(sdg.json.groups).toHaveLength(2);
    // Demand points: one next to C, one in the far corner (1000 m + 1000 m from C on the grid).
    const [a, b] = [ll(50, 0), ll(1000, -1000)];
    const pts = await tool(tokens.access_token, "coverage_report", {
      scenario_id: scenario,
      demand_points: [
        { lon: a[0], lat: a[1], weight: 10 },
        { lon: b[0], lat: b[1], weight: 30 },
      ],
    });
    expect(pts.json.covered_share_pct).toBe(25);
  });

  it("measures stop spacing along the route and on foot", async () => {
    const r = await tool(tokens.access_token, "measure_stop_spacing", {
      scenario_id: scenario,
      line_id: "B1",
    });
    expect(r.error).toBe(false);
    const l = r.json.lines[0];
    expect(l.measured_along).toBe("routed path");
    expect(l.along_m.median).toBeCloseTo(800, -1);
    expect(l.on_foot_m.median).toBeCloseTo(800, -1);
    expect(l.guidance_m).toEqual({ low: 250, central: 400, high: 600 });
    expect(l.too_long).toBe(2);
  });

  it("finds gaps, suggests stops, plans a journey and benchmarks", async () => {
    const gaps = await tool(tokens.access_token, "find_coverage_gaps", {
      scenario_id: scenario,
      minutes: 5,
      limit: 5,
    });
    expect(gaps.json.gaps.features).toHaveLength(5);
    const sug = await tool(tokens.access_token, "suggest_stop_locations", {
      scenario_id: scenario,
      k: 2,
      minutes: 5,
    });
    expect(sug.error).toBe(false);
    expect(sug.json.suggestions.length).toBeGreaterThan(0);
    expect(sug.json.covered_after_pct).toBeGreaterThan(sug.json.covered_before_pct);
    const j = await tool(tokens.access_token, "plan_journey", {
      scenario_id: scenario,
      from: ll(-800, 50),
      to: ll(0, 750),
      time: "08:00",
    });
    expect(j.error).toBe(false);
    expect(j.json.journeys[0].rides.length).toBeGreaterThanOrEqual(1);
    const copy = await tool(tokens.access_token, "create_scenario", {
      name: "Copy",
      parent_scenario_id: scenario,
    });
    const bench = await tool(tokens.access_token, "benchmark_scenarios", {
      scenario_ids: [scenario, copy.json.id],
      od_pairs: [[ll(-800, 0), ll(0, 800)]],
    });
    expect(bench.error).toBe(false);
    const [r0, r1] = bench.json.rows;
    expect(r0.kpi.peak_vehicles).toBeGreaterThan(0);
    expect(r0.kpi.walk_15_min_coverage_pct).toBe(r1.kpi.walk_15_min_coverage_pct);
    expect(r0.kpi.median_journey_min).toBeGreaterThan(0);
  });

  it("reports PTAL, the 15-minute city and an exact stop choice", async () => {
    const p = await tool(tokens.access_token, "coverage_report", { scenario_id: scenario, preset: "ptal" });
    expect(p.error).toBe(false);
    expect(p.json.method_source).toContain("Transport for London");
    expect(p.json.bands).toHaveLength(9);
    const c = await tool(tokens.access_token, "accessibility_to_destinations", {
      scenario_id: scenario,
      categories: ["food_shop", "pharmacy"],
      demand_points: [{ lon: ll(0, 0)[0], lat: ll(0, 0)[1] }],
    });
    expect(c.error).toBe(false);
    expect(c.json.destinations_source).toContain("OpenStreetMap");
    expect(c.json.share_reaching_all_pct).toBe(100);
    const s = await tool(tokens.access_token, "suggest_stop_locations", {
      scenario_id: scenario,
      k: 2,
      minutes: 5,
    });
    expect(s.error).toBe(false);
    expect(s.json.solver).toMatch(/HiGHS/);
    const g = await mcp(tokens.access_token, "tools/call", {
      name: "export_gtfs",
      arguments: { scenario_id: scenario, agency_timezone: "Europe/Berlin" },
    });
    const [summary, file] = g.body.result.content;
    expect(JSON.parse(summary.text).rows["routes.txt"]).toBe(2);
    expect(file.resource.mimeType).toBe("application/zip");
    expect(Buffer.from(file.resource.blob, "base64").readUInt32LE(0)).toBe(0x04034b50);
  });

  it("enforces scopes", async () => {
    const c = await connect("alice", "project:read");
    const t = (await exchange(new URL(c.decision.body.redirect).searchParams.get("code")!, c.verifier)).body;
    const r = await tool(t.access_token, "create_scenario", { name: "nope" });
    expect(r.error).toBe(true);
    expect(r.text).toContain("scenario:write");
    expect(r.text).toContain("reconnect");
    // The tool list shows only what this connection may call.
    const listed = ((await mcp(t.access_token, "tools/list")).body.result.tools as { name: string }[]).map(
      (x) => x.name,
    );
    expect(listed).toContain("get_scenario");
    expect(listed).not.toContain("create_scenario");
    expect(listed).not.toContain("start_run");
    // Reading projects is part of project:read.
    expect(listed).toContain("list_projects");
    expect(listed).toContain("get_project");
    // Re-consent narrowed the one connection of this client, so restore the full grant for later tests.
    const full = await connect("alice");
    tokens = (await exchange(new URL(full.decision.body.redirect).searchParams.get("code")!, full.verifier))
      .body;
  });

  it("never issues tokens twice for one code or refresh token sent at the same moment", async () => {
    // Security review (M3): the single-use check and the "used" mark are one statement.
    const statuses = async (send: () => request.Test) => {
      const all = await Promise.all(Array.from({ length: 8 }, send));
      return { ok: all.filter((r) => r.status === 200), all };
    };
    const c = await connect("alice");
    const code = new URL(c.decision.body.redirect).searchParams.get("code")!;
    const viaCode = await statuses(() =>
      request(server()).post("/oauth/token").type("form").send({
        grant_type: "authorization_code",
        code,
        code_verifier: c.verifier,
        client_id: clientId,
        redirect_uri: REDIRECT,
      }),
    );
    expect(viaCode.ok.length).toBeLessThanOrEqual(1);
    // The others were replays, which revoke the connection, so whatever was issued no longer works.
    for (const r of viaCode.ok) expect((await mcp(r.body.access_token, "tools/list")).status).toBe(401);

    const d = await connect("alice");
    const fresh = (await exchange(new URL(d.decision.body.redirect).searchParams.get("code")!, d.verifier))
      .body;
    const viaRefresh = await statuses(() =>
      request(server())
        .post("/oauth/token")
        .type("form")
        .send({ grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId }),
    );
    expect(viaRefresh.ok.length).toBeLessThanOrEqual(1);
    expect((await mcp(fresh.access_token, "tools/list")).status).toBe(401);
    for (const r of viaRefresh.ok) expect((await mcp(r.body.access_token, "tools/list")).status).toBe(401);

    const e = await connect("alice");
    tokens = (await exchange(new URL(e.decision.body.redirect).searchParams.get("code")!, e.verifier)).body;
    expect(tokens.access_token).toMatch(/^msl_at_/);
  });

  it("deletes self-registered clients nobody connected within a day", async () => {
    const unused = await request(server())
      .post("/oauth/register")
      .send({ redirect_uris: [REDIRECT], client_name: "Abandoned" });
    expect(unused.status).toBe(201);
    const sql = await db.superuser();
    await sql.query("UPDATE agent.client SET created_at = now() - interval '2 days'");
    await request(server())
      .post("/oauth/register")
      .send({ redirect_uris: [REDIRECT], client_name: "Next" });
    const { rows } = await sql.query<{ id: string }>("SELECT id FROM agent.client");
    await sql.end();
    const ids = rows.map((r) => r.id);
    expect(ids).not.toContain(unused.body.client_id);
    // The client alice connected stays, however old it is.
    expect(ids).toContain(clientId);
  });

  it("rotates refresh tokens and revokes the connection on reuse", async () => {
    const r1 = await request(server())
      .post("/oauth/token")
      .type("form")
      .send({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    expect(r1.status).toBe(200);
    const reuse = await request(server())
      .post("/oauth/token")
      .type("form")
      .send({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
    expect(reuse.body.error).toBe("invalid_grant");
    const cut = await mcp(r1.body.access_token, "tools/list");
    expect(cut.status).toBe(401);
    expect(cut.body.error_description).toMatch(/invalid, expired or revoked/);
    // The automatic revocation is in the audit trail, not only in the log.
    const su = await db.superuser();
    const { rows } = await su.query(
      "SELECT after FROM audit.record WHERE action = 'agent.revoked_automatically' ORDER BY seq DESC LIMIT 1",
    );
    await su.end();
    expect(rows[0]?.after).toMatchObject({ revoked: true });
  });

  it("personal access tokens work, only delete their own scenarios, and can be revoked", async () => {
    const pat = await as("alice").post("/api/agents/tokens", {
      name: "CI",
      scopes: ["project:read", "scenario:write"],
      expiresInDays: 30,
      projectIds: [home],
    });
    expect(pat.status).toBe(201);
    expect(pat.body.token).toMatch(/^msl_pat_/);
    const del = await tool(pat.body.token, "delete_agent_scenario", { scenario_id: scenario });
    expect(del.error).toBe(true);
    expect(del.text).toContain("only delete scenarios it created");
    const own = await tool(pat.body.token, "create_scenario", { name: "PAT made" });
    expect((await tool(pat.body.token, "delete_agent_scenario", { scenario_id: own.json.id })).error).toBe(
      false,
    );
    const list = await as("alice").get("/api/agents/connections");
    const c = list.body.connections.find((x: { name: string }) => x.name === "CI");
    expect(c.recentActions.map((a: { tool: string }) => a.tool)).toContain("create_scenario");
    // A token lacking a scope is told to create a new token, not to reconnect.
    const noRun = await tool(pat.body.token, "measure_stop_spacing", { scenario_id: own.json.id });
    expect(noRun.text).toContain("create a new token");
    expect((await as("alice").del(`/api/agents/connections/${c.id}`)).status).toBe(200);
    expect((await mcp(pat.body.token, "tools/list")).status).toBe(401);
    // The audit entry says which token was disconnected.
    const su = await db.superuser();
    const { rows } = await su.query(
      "SELECT after FROM audit.record WHERE action = 'agent.disconnected' ORDER BY seq DESC LIMIT 1",
    );
    await su.end();
    expect(rows[0]?.after).toMatchObject({ name: "CI", kind: "pat", revoked: true });
  });

  it("does not let Viewers connect, and cuts a token when its user becomes a Viewer", async () => {
    const pat = await as("alice").post("/api/agents/tokens", {
      name: "demote test",
      scopes: ["project:read"],
      expiresInDays: 1,
      projectIds: [home],
    });
    await login("victor");
    const sql = await db.superuser();
    await sql.query(
      "UPDATE iam.user SET status = 'active', instance_role = 'viewer' WHERE email = 'victor@example.org'",
    );
    const { verifier, challenge } = pkce();
    const q = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    void verifier;
    const id = new URL(
      (await request(server()).get(`/oauth/authorize?${q}`)).headers.location as string,
      "http://x",
    ).searchParams.get("request")!;
    await login("victor");
    expect((await as("victor").get(`/api/agents/consent/${id}`)).body.allowed).toBe(false);
    expect(
      (await as("victor").post(`/api/agents/consent/${id}`, { approve: true, projectIds: null })).status,
    ).toBe(403);
    expect((await mcp(pat.body.token, "tools/list")).status).toBe(200);
    await sql.query("UPDATE iam.user SET instance_role = 'viewer' WHERE email = 'alice@example.org'");
    expect((await mcp(pat.body.token, "tools/list")).status).toBe(401);
    await sql.query("UPDATE iam.user SET instance_role = 'owner' WHERE email = 'alice@example.org'");
    await sql.end();
  });

  it("lets an Admin remove a registered app once no agent is connected through it", async () => {
    const reg = await request(server())
      .post("/oauth/register")
      .send({ client_name: "<script>alert(1)</script>", redirect_uris: [REDIRECT] });
    expect(reg.status).toBe(201);
    const list = await as("alice").get("/api/agents/clients");
    const mine = list.body.clients.find((c: { id: string }) => c.id === reg.body.client_id);
    expect(mine).toMatchObject({ name: "<script>alert(1)</script>", connections: 0 });
    // The client the other tests connect through is in use once an agent is connected through it.
    const c = await connect("alice", "project:read");
    await exchange(new URL(c.decision.body.redirect).searchParams.get("code")!, c.verifier);
    const again = await as("alice").get("/api/agents/clients");
    const used = again.body.clients.find((x: { id: string }) => x.id === clientId);
    expect(used.connections).toBeGreaterThan(0);
    expect((await as("alice").del(`/api/agents/clients/${clientId}`)).status).toBe(409);
    expect((await as("alice").del(`/api/agents/clients/${reg.body.client_id}`)).status).toBe(200);
    expect((await as("alice").del(`/api/agents/clients/${reg.body.client_id}`)).status).toBe(404);
  });

  it("lets an Admin switch off client registration", async () => {
    expect((await as("alice").put("/api/agents/settings", { dynamicRegistration: false })).body).toEqual({
      dynamicRegistration: false,
    });
    const r = await request(server())
      .post("/oauth/register")
      .send({ redirect_uris: [REDIRECT] });
    expect(r.status).toBe(403);
    const meta = await request(server()).get("/.well-known/oauth-authorization-server");
    expect(meta.body.registration_endpoint).toBeUndefined();
  });

  it("keeps sign-in return paths on this instance", async () => {
    const r = await request(server()).get("/api/auth/login?return_to=//evil.example/x");
    expect(r.status).toBe(302);
    const sql = await db.superuser();
    const { rows } = await sql.query("SELECT return_to FROM iam.auth_flow ORDER BY expires_at DESC LIMIT 1");
    await sql.end();
    expect(rows[0].return_to).toBe("/");
  });
});
