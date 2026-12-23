/**
 * Side views of vehicles (vehicles/_schematics/README.md): one hand-drawn SVG per catalogue vehicle, named
 * after its catalogue file, which is also its id in the app. A catalogue vehicle without one, and every own
 * vehicle, gets the fallback drawn from its own numbers (sideViewTemplate.ts). Shapes with class
 * `line-colour` (fill) and `line-colour-stroke` (stroke) take the colour of the line the vehicle runs on.
 */
import { isRailMode, isStreetMode, type OwnMode } from "./model";
import { ownVehicleById } from "./registry";
import { fallbackSideView, type SideViewFacts } from "./sideViewTemplate";
import { layoutForVehicle } from "./vehicleLayout";

/** Drawing URLs by vehicle id. */
const URLS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../../../../../vehicles/_schematics/*.svg", {
      query: "?url",
      import: "default",
      eager: true,
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -".svg".length), url]),
);

type Quantity = { value?: unknown } | null | undefined;
interface CatalogueFile {
  mode?: string;
  length?: Quantity;
  height?: Quantity;
  floorHeight?: Quantity;
  doorsPerSide?: Quantity;
  energySource?: Quantity | string;
  consist?: { cars?: Quantity; articulations?: Quantity; axlePositions?: Quantity };
}

/** Catalogue files, each loaded only when a vehicle without a drawing is shown (a few kB each). */
const FILES: Record<string, () => Promise<CatalogueFile>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<CatalogueFile>(
      ["../../../../../vehicles/*/*.json", "!../../../../../vehicles/schema/*.json"],
      { import: "default" },
    ),
  ).map(([path, load]) => [path.slice(path.lastIndexOf("/") + 1, -".json".length), load]),
);

const HEX = /^#[0-9a-f]{6}$/i;

const num = (q: Quantity): number | null => {
  const v = q && typeof q === "object" ? q.value : null;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/**
 * Purpose: what the fallback drawing of a vehicle is built from: an own vehicle's fields, or the catalogue
 * file's; null for an unknown id or a mode without a drawing.
 */
export async function sideViewFacts(vehicleId: string): Promise<SideViewFacts | null> {
  const facts = await fieldsFor(vehicleId);
  // The sections the replay's top view uses (researched ones first), so the drawing and the map agree.
  return (
    facts && {
      ...facts,
      layout: layoutForVehicle(vehicleId, 1, {
        mode: facts.mode,
        length_m: facts.lengthM,
        cars: facts.cars,
        articulations: facts.articulations,
        axles_m: facts.axlesM,
      }),
    }
  );
}

/** Purpose: the drawing facts from an own vehicle's fields or the catalogue file; null when there are none. */
async function fieldsFor(vehicleId: string): Promise<SideViewFacts | null> {
  const own = ownVehicleById(vehicleId);
  if (own)
    return {
      mode: own.mode,
      lengthM: own.length_m,
      heightM: own.height_m,
      floorMm: own.floor_height_mm,
      cars: own.cars,
      articulations: own.articulations,
      doorsPerSide: null,
      axlesM: own.axles_m,
      energy: own.energy,
    };
  const load = FILES[vehicleId];
  if (!load) return null;
  const f = await load();
  const mode = f.mode as OwnMode | undefined;
  const lengthM = num(f.length);
  if (!mode || !(isStreetMode(mode) || isRailMode(mode)) || !lengthM) return null;
  const axles = f.consist?.axlePositions?.value;
  const energy = typeof f.energySource === "string" ? f.energySource : f.energySource?.value;
  return {
    mode,
    lengthM,
    heightM: num(f.height),
    floorMm: num(f.floorHeight),
    cars: num(f.consist?.cars),
    articulations: num(f.consist?.articulations),
    doorsPerSide: num(f.doorsPerSide),
    axlesM: Array.isArray(axles) && axles.every((a) => typeof a === "number") ? (axles as number[]) : null,
    energy: typeof energy === "string" ? energy : null,
  };
}

/** Drawings fetched so far, by URL: each is fetched once however often its line's colour changes. */
const texts = new Map<string, Promise<string>>();

/** Purpose: the URL of a catalogue vehicle's side view, or null when it has none (or is an own vehicle). */
export function sideViewUrl(vehicleId: string | null | undefined): string | null {
  return (vehicleId && URLS[vehicleId]) || null;
}

/**
 * Purpose: a drawing's SVG text with its body in `colour` ("#rrggbb"); the drawing's own colours for any
 * other value. Pure, so it is tested without a browser fetch.
 */
export function recoloured(svg: string, colour: string): string {
  if (!HEX.test(colour)) return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length) return svg;
  doc.querySelectorAll(".line-colour").forEach((el) => el.setAttribute("fill", colour));
  doc.querySelectorAll(".line-colour-stroke").forEach((el) => el.setAttribute("stroke", colour));
  return new XMLSerializer().serializeToString(doc);
}

const dataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/**
 * Purpose: an image URL of a vehicle's side view in a line's colour: its drawing, or the fallback built from
 * its numbers; null when neither is possible. The result is shown with <img>, so nothing in it can run or
 * reach the page.
 */
export async function sideViewImage(vehicleId: string, colour: string): Promise<string | null> {
  const url = sideViewUrl(vehicleId);
  if (!url) {
    const facts = await sideViewFacts(vehicleId);
    return facts ? dataUrl(recoloured(fallbackSideView(facts), colour)) : null;
  }
  if (!HEX.test(colour)) return url;
  let text = texts.get(url);
  if (!text) {
    text = fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))));
    texts.set(url, text);
    text.catch(() => texts.delete(url));
  }
  return dataUrl(recoloured(await text, colour));
}
