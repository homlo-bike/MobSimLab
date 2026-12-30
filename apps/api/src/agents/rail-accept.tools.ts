import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { RailToolError } from "./rail.tools";
import type { RunToolHost } from "./run.tools";
import { staleBaseText } from "./stale-base";

/**
 * Agent tool that accepts every finding of some rules at once (Syria plan B2): the railway's checks as
 * check_railway gives them (one build, kept), the findings of the rules asked for that can be accepted, within a
 * box or across the whole railway, accepted with one reason in one save (the bundle's `accept_findings`), instead
 * of an agent copying each finding's accept field into accept_rail_findings.
 */

/** Most findings one call accepts (accept_rail_findings' MAX_ACCEPT: one save of the Syria railway's curves). */
export const MAX_ACCEPT_BY_RULE = 5000;

/** What the tool reads of a finding of check_railway. */
export interface RuleFinding {
  severity: string;
  at: [number, number] | null;
  accept?: { kind: string; track: number; x: number; y: number };
  /** Its design rule (check_design_rules' rule id, such as curve_radius). */
  rule?: string;
  /** Its engine message key, such as rail.alignment.radius_below_recommended. */
  key?: string;
  /** A tight curve counted in its track's grouped error (TIGHT_CURVES_KEY): listed as information. */
  grouped?: true;
}

/** The key of the error that stands for many tight curves of one track (crates/rail-design findings.rs). */
const TIGHT_CURVES_KEY = "rail.alignment.radius_below_minimum_many";

/** A finding the tool accepts: its accept field, and the rule it was picked by. */
export type AcceptPick = NonNullable<RuleFinding["accept"]> & { by: string };

/**
 * Purpose: the findings to accept: those that can be accepted, of one of the rules (an engine message key, or a
 * design rule id, which takes all its keys), within the box when one is given ([west, south, east, north]), of the
 * severities when given. Output: their accept fields with the rule each was picked by, in the findings' order.
 */
export function findingsByRule(
  findings: readonly RuleFinding[],
  rules: readonly string[],
  within?: readonly [number, number, number, number],
  severity?: readonly string[],
): AcceptPick[] {
  const wanted = new Set(rules);
  const severities = severity?.length ? new Set(severity) : null;
  const out: AcceptPick[] = [];
  for (const f of findings) {
    if (!f.accept) continue;
    // A track's grouped error of tight curves names them all: its curves are picked by its key too.
    const by =
      f.key && wanted.has(f.key)
        ? f.key
        : f.rule && wanted.has(f.rule)
          ? f.rule
          : f.grouped && wanted.has(TIGHT_CURVES_KEY)
            ? TIGHT_CURVES_KEY
            : null;
    if (!by) continue;
    // A grouped curve is listed as information, but it is an error counted in its track's grouped error.
    if (severities && !severities.has(f.grouped ? "error" : f.severity)) continue;
    if (within) {
      if (!f.at) continue;
      const [lon, lat] = f.at;
      if (lon < within[0] || lat < within[1] || lon > within[2] || lat > within[3]) continue;
    }
    out.push({ ...f.accept, by });
  }
  return out;
}

/** What the tool needs. */
export interface RailAcceptToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register accept_rail_findings_by_rule. */
export function registerRailAcceptTools(h: RunToolHost, d: RailAcceptToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const box = z.tuple([
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
  ]);

  server.registerTool(
    "accept_rail_findings_by_rule",
    {
      title: "Accept rail findings by rule",
      description:
        "Accept every finding of some rules that can be accepted (curves below the recommended radius, steep " +
        "stretches, bay or loop station tracks, turnouts on tight curves), within a box or across the whole " +
        "railway, all with one reason, and save the railway once (one new version). The app finds them itself from " +
        "the railway's checks, as check_railway gives them, so there is no need to read and send each finding's " +
        "accept field (accept_rail_findings does that for findings with reasons of their own). Name each rule by " +
        "the key of its findings (such as rail.alignment.radius_below_recommended, a finding's key in " +
        "check_railway) or by its design rule (such as curve_radius, a finding's rule, which takes all its keys). " +
        "A finding already accepted no longer shows, so it is left as it is. With dry_run nothing is saved and the " +
        `answer says how many would be accepted. At most ${MAX_ACCEPT_BY_RULE} in one call: narrow with within. ` +
        "Owners and Editors.",
      inputSchema: {
        project_id: z.uuid().describe("project id from list_projects"),
        base_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe(
            "the railway's version as you read it (get_project, check_railway's railway_version or a railway tool gave it)",
          ),
        scenario: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe(
            "work in this project scenario (stage), from list_project_scenarios: its findings, accepted in it; default every scenario's objects together",
          ),
        rules: z
          .array(z.string().trim().min(1).max(100))
          .min(1)
          .max(20)
          .describe(
            "the rules whose findings to accept: findings' keys (rail.alignment.radius_below_recommended) or design rules (curve_radius)",
          ),
        reason: z.string().trim().min(1).max(500).describe("why they are acceptable, kept with each finding"),
        within: box
          .optional()
          .describe(
            "only the findings within this box: [west, south, east, north] in degrees; default the whole railway",
          ),
        severity: z
          .array(z.enum(["error", "warning", "info"]))
          .min(1)
          .optional()
          .describe("only the findings of these severities; default all"),
        dry_run: z.boolean().optional().describe("count the findings it would accept, and save nothing"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      async (a: {
        project_id: string;
        base_version: number | null;
        scenario?: string;
        rules: string[];
        reason: string;
        within?: [number, number, number, number];
        severity?: string[];
        dry_run?: boolean;
      }) => {
        if (a.within && (a.within[0] > a.within[2] || a.within[1] > a.within[3]))
          throw new RailToolError(
            "within is [west, south, east, north]: west must not be east of east, nor south north of north",
          );
        // Every finding of one build of the railway (check_railway keeps it), filtered here.
        const checked = await d.projectRuns.railwayChecks(actor, a.project_id, a.scenario, {
          from: 0,
          count: Number.MAX_SAFE_INTEGER,
        });
        if (!checked) throw new RailToolError("the project has no railway drawn");
        const version = checked.version ?? null;
        if (version !== a.base_version)
          throw new RailToolError(
            `the railway is at version ${version === null ? "null (never saved)" : version}, not base_version ` +
              `${a.base_version === null ? "null" : a.base_version}: someone saved it since you read it. Nothing was ` +
              "accepted; send the call again with that version",
          );
        const picked = findingsByRule(checked.findings as RuleFinding[], a.rules, a.within, a.severity);
        const byRule: Record<string, number> = Object.fromEntries(a.rules.map((r) => [r, 0]));
        for (const p of picked) byRule[p.by] = (byRule[p.by] ?? 0) + 1;
        const base = {
          found: picked.length,
          by_rule: byRule,
          railway_version: version,
          // Built without ground heights, the gradient findings are not all there, so neither is the count.
          ...(checked.terrain
            ? {
                terrain: `checked without ground heights: ${checked.terrain}; gradient findings may be missing, so call again later for those`,
              }
            : {}),
        };
        if (!picked.length)
          return {
            ...base,
            saved: false,
            note:
              "No finding of these rules that can be accepted is " +
              (a.within ? "within the box" : "on the railway") +
              ". A rule is named by a finding's key or rule in check_railway; only findings with an accept field can be accepted.",
          };
        if (picked.length > MAX_ACCEPT_BY_RULE)
          throw new RailToolError(
            `${picked.length} findings match, more than ${MAX_ACCEPT_BY_RULE} in one call; nothing was accepted. ` +
              "Narrow them with within (a box) and accept them box by box",
          );
        if (a.dry_run)
          return {
            ...base,
            saved: false,
            note: "Dry run: nothing was saved. Send it again without dry_run to accept them.",
          };
        let r;
        try {
          r = await d.projectRuns.railwayEdit(
            {
              ...actor,
              agent: {
                connectionId: h.connectionId,
                client: h.clientName,
                tool: "accept_rail_findings_by_rule",
              },
            },
            a.project_id,
            {
              action: "accept_findings",
              ...(a.scenario ? { scenario: a.scenario } : {}),
              findings: picked.map((f) => ({
                kind: f.kind,
                track: f.track,
                x: f.x,
                y: f.y,
                reason: a.reason,
              })),
            },
            a.base_version,
          );
        } catch (e) {
          const stale = staleBaseText("railway", a.base_version, e);
          if (stale) throw new RailToolError(stale);
          throw e;
        }
        return {
          ...base,
          accepted: picked.length,
          saved: !r.unchanged,
          kind: "railway",
          version: r.version,
          previous_version: a.base_version,
          updated_at: r.updatedAt,
          railway: r.summary,
          ...(r.streets
            ? { streets: `checked without some streets, so level crossings may be missing: ${r.streets}` }
            : {}),
          note:
            "Accepted with your reason and saved as one new version; the accepted findings no longer show in " +
            "check_railway. Withdraw one with withdraw_rail_finding. Everyone with the project open sees the change; " +
            "it is in the project's audit trail.",
        };
      },
    ),
  );
}
