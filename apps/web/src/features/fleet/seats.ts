/**
 * The seats of a vehicle, which the catalogue lists the app keeps in memory (`street-lines/vehicles.ts`,
 * `railways/trains.ts`) leave out: an own vehicle's from the project, a catalogue vehicle's from its file,
 * loaded only when asked for (a few kB each, as the side views load them).
 */
import { ownVehicleById } from "./registry";

type Quantity = { value?: unknown } | null | undefined;

/** Catalogue files by vehicle id, each loaded only when its seats are asked for. */
const FILES: Record<string, () => Promise<{ seats?: Quantity }>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<{ seats?: Quantity }>(
      ["../../../../../vehicles/*/*.json", "!../../../../../vehicles/schema/*.json"],
      { import: "default" },
    ),
  ).map(([path, load]) => [path.slice(path.lastIndexOf("/") + 1, -".json".length), load]),
);

/** Purpose: the seats of one vehicle (one unit of a train); null for an unknown id or a file without them. */
export async function vehicleSeats(vehicleId: string): Promise<number | null> {
  const own = ownVehicleById(vehicleId);
  if (own) return own.seats > 0 ? own.seats : null;
  const load = FILES[vehicleId];
  if (!load) return null;
  const v = (await load()).seats?.value;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}
