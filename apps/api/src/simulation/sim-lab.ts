import { z } from "zod";

/**
 * Simulations of the Sim Lab (the Test tab): one period of a day, or the full simulation of every simulation
 * year, day type and the whole service day, with the checks the planner leaves on
 * (worker/src/mobsim_worker/jobs/simulation.py). The rail network, rail settings and calendar plan are those of a
 * calendar run (./calendar.ts); the street lines are a road run's scenario (./road.ts).
 */

const DAY = 48 * 3600;
const second = z.number().finite().min(0).max(DAY);

/** A period of the day or a street peak: its id names the saved replay part (`road-<id>`). */
const window = z
  .strictObject({ id: z.string().regex(/^[a-z0-9_]{1,40}$/), from_s: second, to_s: second })
  .refine((w) => w.to_s > w.from_s, "a period must end after it starts");

export const simulationSettings = z.strictObject({
  /** The full simulation, or one period of a weekday. */
  scope: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("full") }),
    z
      .strictObject({ kind: z.literal("period"), from_s: second, to_s: second })
      .refine((p) => p.to_s > p.from_s, "the period must end after it starts")
      .refine((p) => p.to_s - p.from_s <= 12 * 3600, "a period covers at most 12 hours"),
  ]),
  /** The optional checks, all on by default in the Test tab. */
  checks: z.strictObject({
    max_capacity: z.boolean(),
    ridership: z.boolean(),
    street_peaks: z.boolean(),
    conflicts: z.boolean(),
  }),
  /** The periods of the day, each run for its maximum capacity. */
  periods: z.array(window).max(24),
  /**
   * The street peaks the road simulator runs, each at most 4 hours: the scenario's street lines have their
   * departures in the first, and in its `second` those of the second, as a road run of both peaks has them.
   */
  street_peaks: z
    .array(window.refine((w) => w.to_s - w.from_s <= 4 * 3600, "a street peak covers at most 4 hours"))
    .max(2),
  /** Seconds between two frames of the rail movement. */
  frame_s: z.number().finite().min(1).max(60).optional(),
  /** The road simulator's settings; each street peak sets its own period. */
  road: z
    .strictObject({
      warmup_s: z.number().finite().min(0).max(7200).optional(),
      seed: z.number().int().min(0).max(2_147_483_647).optional(),
      step_s: z.number().finite().min(0.1).max(1).optional(),
    })
    .optional(),
});
export type SimulationSettings = z.infer<typeof simulationSettings>;

/** Name of a saved part of a simulation: the movement of a day type, a street peak's replay, or its riders. */
export const replayPart = z.string().regex(/^(movement|road|ridership)-[a-z0-9_]{1,40}$/);
