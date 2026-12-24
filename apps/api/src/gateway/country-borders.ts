/**
 * Countries from the boundary file shipped with the app (the `@rapideditor/country-coder` package, ISC
 * licence), so a point's country is found without the network. Its land borders are generalized and its sea
 * borders more so: a point it places in no country (open sea, or a coast it draws short) is asked of
 * OpenStreetMap through Overpass by the callers.
 */

type CountryCoder = typeof import("@rapideditor/country-coder");

let coder: Promise<CountryCoder> | null = null;

/** Purpose: the package, loaded on first use (its borders are about 0.7 MB of code). */
function load(): Promise<CountryCoder> {
  coder ??= import("@rapideditor/country-coder");
  coder.catch(() => (coder = null));
  return coder;
}

/** The country a point lies in, as the boundary file codes it. */
export interface BorderCountry {
  iso3: string;
  iso2: string;
  name: string | null;
}

export const BORDERS_SOURCE = {
  name: "country-coder country borders",
  licence: "ISC",
  url: "https://github.com/rapideditor/country-coder",
} as const;

/**
 * Purpose: the sovereign country at a point `[lon, lat]` (Puerto Rico is the United States, as OpenStreetMap's
 * admin level 2 has it), or null where the file has none or cannot be read (the caller then asks Overpass).
 */
export async function borderCountryAt(lon: number, lat: number): Promise<BorderCountry | null> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  try {
    const cc = await load();
    const at: [number, number] = [lon, lat];
    const iso3 = cc.iso1A3Code(at);
    const iso2 = cc.iso1A2Code(at);
    if (!iso3 || !iso2) return null;
    return { iso3, iso2, name: cc.feature(at)?.properties.nameEn ?? null };
  } catch {
    return null;
  }
}

/**
 * Areas whose people another country's population grid holds: the borders code the de facto country, while
 * WorldPop's grids follow the UN's borders. A point in one of these boxes `[west, south, east, north]` also takes
 * the code given, so a grid of the area is not read from the wrong country only (the boxes are rough: at worst
 * one more country's grid is read).
 */
export const ALSO_COUNTED: { name: string; box: [number, number, number, number]; code: string }[] = [
  { name: "Golan Heights", box: [35.6, 32.6, 35.95, 33.35], code: "SYR" },
  { name: "Crimea", box: [32.4, 44.3, 36.7, 46.25], code: "UKR" },
  { name: "Northern Cyprus", box: [32.6, 34.95, 34.65, 35.75], code: "CYP" },
];

/** The codes at points, and whether a point had none (open sea, an area without a code, or no file). */
export interface BorderCodes {
  codes: string[];
  missed: boolean;
}

/**
 * Purpose: the ISO 3166-1 alpha-3 codes at points `[lon, lat]`, the country and the territory of each (Puerto
 * Rico gives USA and PRI, as OpenStreetMap tags both) and those of `ALSO_COUNTED`, once each, sorted; `missed`
 * when a point had no country code of its own, so the caller can ask Overpass for it.
 */
export async function borderCodesAt(points: [number, number][]): Promise<BorderCodes> {
  let cc: CountryCoder;
  try {
    cc = await load();
  } catch {
    return { codes: [], missed: true };
  }
  const out = new Set<string>();
  let missed = false;
  for (const p of points) {
    let found = false;
    if (Number.isFinite(p[0]) && Number.isFinite(p[1]))
      try {
        for (const level of ["country", "territory"] as const) {
          const c = cc.iso1A3Code(p, { level });
          if (c) {
            out.add(c);
            found = true;
          }
        }
      } catch {
        // Read as a point without a code.
      }
    if (!found) missed = true;
    for (const a of ALSO_COUNTED)
      if (p[0] >= a.box[0] && p[0] <= a.box[2] && p[1] >= a.box[1] && p[1] <= a.box[3]) out.add(a.code);
  }
  return { codes: [...out].sort(), missed };
}
