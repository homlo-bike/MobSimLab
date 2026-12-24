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
 * admin level 2 has it), or null where the file has none.
 */
export async function borderCountryAt(lon: number, lat: number): Promise<BorderCountry | null> {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  const cc = await load();
  const at: [number, number] = [lon, lat];
  const iso3 = cc.iso1A3Code(at);
  const iso2 = cc.iso1A2Code(at);
  if (!iso3 || !iso2) return null;
  return { iso3, iso2, name: cc.feature(at)?.properties.nameEn ?? null };
}

/**
 * Purpose: the ISO 3166-1 alpha-3 codes at points `[lon, lat]`, the country and the territory of each (Puerto
 * Rico gives USA and PRI, as OpenStreetMap tags both), once each, sorted. Points in no country add none.
 */
export async function borderCodesAt(points: [number, number][]): Promise<string[]> {
  const cc = await load();
  const out = new Set<string>();
  for (const p of points) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    for (const level of ["country", "territory"] as const) {
      const c = cc.iso1A3Code(p, { level });
      if (c) out.add(c);
    }
  }
  return [...out].sort();
}
