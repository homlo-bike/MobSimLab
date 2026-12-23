/**
 * The catalogue's cable car cabins (vehicles/cable-car/, copied into cabins.ts by tools/vehicles/cable_cabins.py)
 * as the cable car tool and the tables look them up.
 */
import { CABINS } from "./cabins";
import type { CatalogueCabin } from "./types";

/** Purpose: the catalogue cabin with this id, if it is of the ropeway system; else undefined. */
export function catalogueCabin(id: string | null | undefined, system?: string): CatalogueCabin | undefined {
  const c = id ? CABINS.find((x) => x.id === id) : undefined;
  return c && (system === undefined || c.ropeway_system === system) ? c : undefined;
}

/** Purpose: the catalogue cabins of a ropeway system, for the cable car tool's picker. */
export function catalogueCabins(system: string): CatalogueCabin[] {
  return CABINS.filter((c) => c.ropeway_system === system);
}
