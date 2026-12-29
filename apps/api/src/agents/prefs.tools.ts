import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for Project preferences (batch 11): the assumption library's parameters with the project's own
 * values (All parameters), and the other sections (currency, vehicles and switches used, calendar, simulation
 * years, Visuals, saved project files), read and changed through the bundle's `projectPreferences`
 * (`apps/web/src/server/preferencesEdit.ts`) with the page's own functions.
 */

/** A preferences step refused for the agent. */
export class PrefsToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const day = z.number().int().min(0).max(6);

/** What the preferences tools need. */
export interface PrefsToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the preferences tools. */
export function registerPrefsTools(h: RunToolHost, d: PrefsToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "read_project_values",
    {
      title: "Read project values",
      description:
        "Project preferences as the page shows them: the assumption library's parameters (key, label, group, " +
        "unit, the library's low, central and high value by mode, enum options) with the project's own values, " +
        "their reasons and those outside the library's range; and the other sections (currency, the price " +
        "conversion (prices: the project's own PPP, exchange rate, price rise and rate of another currency; null " +
        "is the World Bank's), vehicles and " +
        "switches not used, calendar, simulation years, Visuals, saved project files). Filter by group, search " +
        "words or keys, or changed_only. The answer gives the preferences' version for changes.",
      inputSchema: {
        project_id: projectId,
        group: z.string().max(80).optional(),
        search: z.string().max(80).optional(),
        keys: z.array(z.string().max(120)).max(200).optional(),
        changed_only: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(
      "project:read",
      async (a: {
        project_id: string;
        group?: string;
        search?: string;
        keys?: string[];
        changed_only?: boolean;
      }) => {
        const { project_id, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        return d.projectRuns.projectPreferences(actor, project_id, { action: "read", ...ask }, null);
      },
    ),
  );

  server.registerTool(
    "set_project_values",
    {
      title: "Set project values",
      description:
        "Change Project preferences as the page does: parameter values (a number, or an enum or text value; null " +
        "goes back to the library's) for every mode or one mode or traction, each with an optional reason the " +
        "value history keeps; the currency (ISO 4217); the price conversion of Country and prices (prices: " +
        "ppp in local currency per international $, exchange_rate in local currency per US$, price_rise since the " +
        "library's price base year, currency_rate per US$ of a project currency other than the country's own; " +
        "null goes back to the World Bank's value; one reason for all); catalogue vehicles and switches the project does not use " +
        "and the default turnout per rail mode; the calendar (country and region of the public holidays, days " +
        "off added or not counted, the weekend); the simulation years; Visuals (on-time and late minutes, " +
        "colours); which data a saved .mslab file holds; and how the Checks panel shows each design rule (checks: off, " +
        "or always an error, a warning or a recommendation). Values outside the library's range are kept and " +
        "flagged, as on the page. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe("the version of preferences read_project_values gave; null when none were saved"),
        values: z
          .array(
            z.strictObject({
              key: z.string().max(120).describe("a parameter key from read_project_values"),
              mode: z.string().max(40).optional().describe("a mode the parameter lists; default every mode"),
              traction: z.string().max(40).optional(),
              value: z.union([z.number(), z.string().max(200)]).nullable(),
              reason: z.string().max(500).optional(),
            }),
          )
          .max(200)
          .optional(),
        currency: z.string().max(3).nullable().optional(),
        prices: z
          .strictObject({
            ppp: z.number().positive().nullable().optional(),
            exchange_rate: z.number().positive().nullable().optional(),
            price_rise: z.number().positive().nullable().optional(),
            currency_rate: z.number().positive().nullable().optional(),
            reason: z.string().max(500).optional(),
          })
          .optional(),
        vehicles_off: z.array(z.string().max(120)).max(500).optional(),
        vehicles_on: z.array(z.string().max(120)).max(500).optional(),
        switches_off: z.array(z.string().max(120)).max(500).optional(),
        switches_on: z.array(z.string().max(120)).max(500).optional(),
        default_turnout: z.record(z.string().max(40), z.string().max(120).nullable()).optional(),
        calendar: z
          .strictObject({
            country: z.string().max(2).nullable().optional(),
            region: z.string().max(6).nullable().optional(),
            add_holidays: z
              .array(z.strictObject({ date, name: z.string().min(1).max(120) }))
              .max(100)
              .optional(),
            remove_dates: z.array(date).max(100).optional().describe("days off the project does not count"),
            restore_dates: z.array(date).max(100).optional(),
            weekend: z.strictObject({ rest: day, second: day.nullable().optional() }).nullable().optional(),
          })
          .optional(),
        simulation_years: z
          .strictObject({ first: z.number().int(), last: z.number().int() })
          .nullable()
          .optional(),
        visuals: z
          .strictObject({
            on_time_min: z.number().nullable().optional(),
            late_min: z.number().nullable().optional(),
            colors: z.record(z.string().max(20), z.string().max(7).nullable()).optional(),
          })
          .optional(),
        saved_files: z.record(z.string().max(40), z.boolean().nullable()).optional(),
        checks: z
          .record(z.string().max(60), z.enum(["off", "error", "warning", "info"]).nullable())
          .optional()
          .describe(
            "design rules by id (check_design_rules lists them): off, error, warning, info, or null for as found",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      async (a: Record<string, unknown> & { project_id: string; base_version: number | null }) => {
        const { project_id, base_version, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        try {
          const r = await d.projectRuns.projectPreferences(
            {
              ...actor,
              agent: { connectionId: h.connectionId, client: h.clientName, tool: "set_project_values" },
            },
            project_id,
            { action: "set", ...ask },
            base_version,
          );
          return {
            saved: true,
            kind: "preferences",
            previous_version: base_version,
            ...r,
            note: "Saved. Every tool reads the new values; the value history keeps each change with its reason.",
          };
        } catch (e) {
          if (e instanceof ConflictException)
            throw new PrefsToolError(
              "someone saved the preferences since base_version, so nothing was saved; read_project_values again and redo the change",
            );
          throw e;
        }
      },
    ),
  );

  // ---- The fleet ----------------------------------------------------------------------------------------------
  const fleetBase = z
    .number()
    .int()
    .min(1)
    .nullable()
    .describe("the version of fleet read_fleet gave; null when none was saved");
  const status = z.enum(["active", "reserve", "maintenance", "retired"]);
  server.registerTool(
    "read_fleet",
    {
      title: "Read fleet",
      description:
        "The project's fleet as Project preferences → Vehicles shows it: each fleet vehicle (id, vehicle type, " +
        "fleet number, home depot, year, status), counts per type, fleet numbers used twice, and the project's " +
        "own vehicle types; with catalogue, every vehicle type the project can use (catalogue and own). The " +
        "answer gives the fleet's version for changes.",
      inputSchema: { project_id: projectId, catalogue: z.boolean().optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", (a: { project_id: string; catalogue?: boolean }) =>
      d.projectRuns.fleetEdit(
        actor,
        a.project_id,
        { action: "read", ...(a.catalogue ? { catalogue: true } : {}) },
        null,
      ),
    ),
  );

  const fleetStep = async (
    tool: string,
    project: string,
    ask: Record<string, unknown> & { action: string },
    base: number | null,
  ) => {
    try {
      const r = await d.projectRuns.fleetEdit(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool } },
        project,
        ask,
        base,
      );
      return { saved: true, kind: "fleet", previous_version: base, ...r };
    } catch (e) {
      if (e instanceof ConflictException)
        throw new PrefsToolError(
          "someone saved the fleet since base_version, so nothing was saved; read_fleet again and redo the change",
        );
      throw e;
    }
  };
  const clean = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

  server.registerTool(
    "change_fleet",
    {
      title: "Change fleet",
      description:
        "Change the project's fleet as Project preferences → Vehicles does: add count vehicles of a type " +
        "numbered on from first_number (101, 102…), with a home depot, year and status; change fleet vehicles " +
        "(by id or fleet number: depot, year, status, or one vehicle's number); remove fleet vehicles; or remove " +
        "an own vehicle type with its fleet vehicles. Own vehicle types come in with import_vehicles. Owners " +
        "and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: fleetBase,
        action: z.enum(["add_units", "change_units", "remove_units", "remove_own_vehicle"]),
        vehicle: z
          .string()
          .max(120)
          .optional()
          .describe("add_units, remove_own_vehicle: the vehicle type id"),
        count: z.number().int().min(1).max(5000).optional(),
        first_number: z.string().max(40).optional(),
        units: z.array(z.string().max(60)).min(1).max(5000).optional().describe("ids or fleet numbers"),
        number: z.string().max(40).optional(),
        depot: z.string().max(120).nullable().optional(),
        year: z.number().int().nullable().optional(),
        status: status.optional(),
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
      (a: Record<string, unknown> & { project_id: string; base_version: number | null; action: string }) => {
        const { project_id, base_version, action, ...rest } = a;
        const need: Record<string, string[]> = {
          add_units: ["vehicle", "count", "first_number"],
          change_units: ["units"],
          remove_units: ["units"],
          remove_own_vehicle: ["vehicle"],
        };
        const missing = (need[action] ?? []).filter((k) => rest[k] === undefined);
        if (missing.length) throw new PrefsToolError(`${action} needs ${missing.join(", ")}`);
        return fleetStep("change_fleet", project_id, { action, ...clean(rest) }, base_version);
      },
    ),
  );
}
