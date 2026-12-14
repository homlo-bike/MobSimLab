import type { MessageKey } from "../../i18n/messages";
import type { DayServices } from "../timetables/dayTypes";
import type { NightBand, ShortTurn } from "./serviceBands";
import { paramNumber } from "../../workspace/preferences";
import type { Mode } from "./types";

/** Display settings per street mode (colours as in the line and track drawing mockup). */
export const MODES: Record<Mode, { label: MessageKey; color: string; profile: MessageKey }> = {
  bus: { label: "mode.bus", color: "#d2392c", profile: "street.profile.bus" },
  brt: { label: "mode.brt", color: "#a3358c", profile: "street.profile.brt" },
  trolleybus: { label: "mode.trolleybus", color: "#1e8a4f", profile: "street.profile.trolleybus" },
  intercity_bus: { label: "mode.intercity_bus", color: "#cf7f00", profile: "street.profile.intercity_bus" },
};

export const MODE_ORDER: Mode[] = ["bus", "brt", "trolleybus", "intercity_bus"];

/** The line's service: headways, stop and terminal times, and the hours it runs. Sample defaults, editable. */
export interface Timing {
  /** Minutes between departures in the peaks (07:00–09:00 and 16:00–19:00); sizes the fleet. */
  headwayMin: number;
  /** Minutes between departures outside the peaks. */
  offPeakHeadwayMin: number;
  dwellS: number;
  layoverMin: number;
  /** First and last departure, minutes after midnight; the last may pass midnight (24:30 is 1470). */
  firstMin: number;
  lastMin: number;
  /** Its own first and last departure and headways on Saturdays, Sundays and holidays; absent: as on a weekday. */
  days?: DayServices;
  /** Service bands (evening, night, ...): each its own headway between its hours, instead of the day service. */
  bands?: NightBand[];
  /** The one night band saved before a line could have several; read when `bands` is absent. */
  night?: NightBand;
  /** Trips that turn back before the end of the route. Absent: every trip runs the whole route. */
  shortTurns?: ShortTurn[];
  /**
   * Door channels of the vehicle for the road run's dwell (doors on one side, a door two people wide counting
   * twice); absent: from the vehicle's length (`dwell.door_channels_per_100m`).
   */
  doorChannels?: number;
  /** How fares are paid, for the road run's dwell; absent: the mode's usual way (`defaultFareCollection`). */
  fareCollection?: FareCollection;
  /**
   * Signal priority at the traffic lights on the route in the road run: for every vehicle or only late ones,
   * and the actions the lights may take. Absent: no priority.
   */
  signalPriority?: SignalPriority;
}

/** What a traffic light may do for a street line vehicle: stretch its green, bring it early, insert a phase. */
export type PriorityAction = "extend" | "early" | "insert";
export const PRIORITY_ACTIONS: readonly PriorityAction[] = ["extend", "early", "insert"];

/** A street line's signal priority: which vehicles call, and what the lights may do for them. */
export interface SignalPriority {
  when: "always" | "late";
  actions: PriorityAction[];
}

/**
 * How a street line collects fares: on board (everyone boards through the front door and pays or shows a
 * ticket there) or off board (tickets bought and checked before boarding, so people board at every door).
 */
export type FareCollection = "on_board" | "off_board";

/**
 * Purpose: the door channels a vehicle of a street mode has by default: the project's (else the library's)
 * `dwell.door_channels_per_100m` of the mode over the vehicle's length, at least one.
 */
export function defaultDoorChannels(mode: Mode, lengthM: number, prefs: Record<string, number> | undefined) {
  return Math.max(1, Math.round((paramNumber("dwell.door_channels_per_100m", prefs, mode) * lengthM) / 100));
}

/** Purpose: the usual way a mode collects fares: off board for BRT, on board for the other street modes. */
export function defaultFareCollection(mode: Mode): FareCollection {
  return mode === "brt" ? "off_board" : "on_board";
}

export const DEFAULT_TIMING: Timing = {
  headwayMin: 10,
  offPeakHeadwayMin: 20,
  dwellS: 20,
  layoverMin: 5,
  firstMin: 5 * 60,
  lastMin: 24 * 60 + 30,
};

/**
 * Purpose: a line's timing with every field, for lines saved before the off-peak headway and the service
 * hours existed. Such lines ran every headway off peak and every half headway in the peaks in the journey
 * planner; their headway now counts as the peak headway, off peak twice that.
 */
export function fullTiming(t: Partial<Timing> | undefined): Timing {
  const headwayMin = t?.headwayMin ?? DEFAULT_TIMING.headwayMin;
  return {
    ...DEFAULT_TIMING,
    ...t,
    headwayMin,
    offPeakHeadwayMin: t?.offPeakHeadwayMin ?? headwayMin * 2,
  };
}
