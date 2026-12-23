/**
 * The catalogue's ferries (vehicles/ferry/, copied into vessels.ts by tools/vehicles/ferry_vessels.py) as the
 * ferry tool and the tables look them up.
 */
import type { CatalogueVessel } from "./types";
import { VESSELS } from "./vessels";

/** Purpose: the catalogue vessel with this id, if it is of the vessel type; else undefined. */
export function catalogueVessel(id: string | null | undefined, type?: string): CatalogueVessel | undefined {
  const v = id ? VESSELS.find((x) => x.id === id) : undefined;
  return v && (type === undefined || v.vessel_type === type) ? v : undefined;
}

/** Purpose: the catalogue vessels of a vessel type, for the ferry tool's picker. */
export function catalogueVessels(type: string): CatalogueVessel[] {
  return VESSELS.filter((v) => v.vessel_type === type);
}
