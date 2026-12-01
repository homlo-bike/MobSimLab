import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";

/** A public map service of the catalogue (tools/map-services/import_catalogue.py). */
export interface CatalogueService {
  id: string;
  kind: "wms" | "xyz";
  name: string;
  /** ISO 3166 country code, or GLOBAL, EU or AFRICA. */
  country: string;
  /** The country or region in English. */
  region: string;
  /** The place the service covers, in English. */
  coverage: string;
  theme: string;
  url: string;
  /** WMS: the layer to add. */
  layer: string;
  showAs: "basemap" | "overlay";
  provider: string;
  attribution: string;
  licence: string;
  /** Address of the terms of use, or empty. */
  terms: string;
  /** The day the service was last checked (ISO date). */
  checked: string;
}

/** The catalogue file: the services and where the list comes from. */
export interface Catalogue {
  source: string;
  commit: string;
  licence: string;
  services: CatalogueService[];
}

/** The themes of the catalogue, in the order of the menu. */
export const THEMES = [
  "aerial",
  "basemap",
  "cadastre",
  "buildings",
  "zoning",
  "landcover",
  "elevation",
  "roads",
  "rail",
  "water",
  "environment",
  "protected",
  "subsurface",
  "admin",
  "utilities",
  "structures",
] as const;

const REGIONS: Record<string, MessageKey> = {
  GLOBAL: "maplayers.cat.world",
  EU: "maplayers.cat.europe",
  AFRICA: "maplayers.cat.africa",
};

/** How many matches are listed at once. */
const SHOWN = 25;

/** Lower case without accents, so "zurich" finds "Zürich". */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Purpose: the catalogue's services that match a country or region, a theme and every word of a search text
 * (in the name, the place, the provider or the country's name in English or the user's language).
 */
export function searchCatalogue(
  services: readonly CatalogueService[],
  q: { country: string; theme: string; text: string },
  countryName: (code: string) => string = (c) => c,
): CatalogueService[] {
  const words = plain(q.text).split(/\s+/).filter(Boolean);
  return services.filter((s) => {
    if (q.country && s.country !== q.country) return false;
    if (q.theme && s.theme !== q.theme) return false;
    if (words.length === 0) return true;
    const hay = plain(`${s.name} ${s.coverage} ${s.region} ${s.provider} ${countryName(s.country)}`);
    return words.every((w) => hay.includes(w));
  });
}

/**
 * Purpose: search the catalogue of public map services (no key, Web Mercator) by country, theme and place, and
 * add one to the map layers in one click. Each row names the licence and links the terms of use.
 * Inputs: `added` tells whether a service is already among the map layers; `onAdd` adds one.
 */
export function MapServiceCatalogue({
  added,
  busy,
  onAdd,
  load = async () => (await import("./map-services.generated.json")).default as Catalogue,
}: {
  added: (s: CatalogueService) => boolean;
  busy: boolean;
  onAdd: (s: CatalogueService) => void;
  /** The catalogue file; tests pass their own. */
  load?: () => Promise<Catalogue>;
}) {
  const { t, language: lang } = useI18n();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [country, setCountry] = useState("");
  const [theme, setTheme] = useState("");
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);

  useEffect(() => {
    let on = true;
    void load().then((c) => on && setCatalogue(c));
    return () => {
      on = false;
    };
  }, [load]);

  const countryName = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([lang], { type: "region" });
    } catch {
      // No country names in this language: the code is shown.
    }
    return (code: string) => {
      const region = REGIONS[code];
      if (region) return t(region);
      try {
        return names?.of(code) ?? code;
      } catch {
        return code;
      }
    };
  }, [lang, t]);

  const countries = useMemo(() => {
    const codes = [...new Set((catalogue?.services ?? []).map((s) => s.country))];
    const special = codes.filter((c) => REGIONS[c]);
    const rest = codes
      .filter((c) => !REGIONS[c])
      .sort((a, b) => countryName(a).localeCompare(countryName(b), lang));
    return [...special, ...rest];
  }, [catalogue, countryName, lang]);

  if (!catalogue) return null;
  const themes = THEMES.filter((th) => catalogue.services.some((s) => s.theme === th));
  const found = searchCatalogue(catalogue.services, { country, theme, text }, countryName);
  const shown = all ? found : found.slice(0, SHOWN);
  const filter =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setAll(false);
    };
  const input = "input";

  return (
    <section className="flex flex-col gap-2" aria-label={t("maplayers.cat.title")}>
      <h3 className="m-0 mt-2 font-semibold">{t("maplayers.cat.title")}</h3>
      <p className="m-0 text-xs text-slate-500">{t("maplayers.cat.intro")}</p>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1">
          {t("maplayers.cat.country")}
          <select className={input} value={country} onChange={(e) => filter(setCountry)(e.target.value)}>
            <option value="">{t("maplayers.cat.all")}</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {countryName(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("maplayers.cat.theme")}
          <select className={input} value={theme} onChange={(e) => filter(setTheme)(e.target.value)}>
            <option value="">{t("maplayers.cat.all")}</option>
            {themes.map((th) => (
              <option key={th} value={th}>
                {t(`maplayers.cat.theme.${th}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-1">
          {t("maplayers.cat.search")}
          <input
            type="search"
            maxLength={100}
            className={input}
            value={text}
            onChange={(e) => filter(setText)(e.target.value)}
          />
        </label>
      </div>
      <p className="m-0 text-xs text-slate-500" role="status">
        {found.length === 0
          ? t("maplayers.cat.none")
          : t("maplayers.cat.found", { n: found.length, shown: shown.length })}
      </p>
      <ul className="m-0 flex max-h-96 list-none flex-col gap-2 overflow-y-auto p-0">
        {shown.map((s) => {
          const has = added(s);
          return (
            <li
              key={s.id}
              className="flex flex-wrap items-start gap-2 rounded-lg border border-slate-200 p-2"
            >
              <div className="min-w-0 flex-1">
                <p className="m-0 font-medium">
                  <bdi lang="en">{s.name}</bdi>{" "}
                  <span className="tag bg-sky-100 text-sky-900">{s.kind.toUpperCase()}</span>{" "}
                  <span className="tag bg-slate-100 text-slate-700">
                    {t(`maplayers.cat.theme.${s.theme as (typeof THEMES)[number]}`)}
                  </span>
                </p>
                <p className="m-0 text-xs text-slate-500">
                  {countryName(s.country)}
                  {s.coverage && s.coverage !== s.region ? (
                    <>
                      {" · "}
                      <bdi lang="en">{s.coverage}</bdi>
                    </>
                  ) : null}
                  {" · "}
                  <bdi lang="en">{s.provider}</bdi>
                </p>
                <p className="m-0 text-xs text-slate-500">
                  {t("maplayers.cat.meta", { licence: s.licence, date: s.checked })}
                  {s.terms && (
                    <>
                      {" · "}
                      <a href={s.terms} target="_blank" rel="noreferrer noopener" className="underline">
                        {t("maplayers.cat.terms")}
                      </a>
                    </>
                  )}
                </p>
              </div>
              {has ? (
                <span className="tag bg-emerald-100 text-emerald-900">{t("maplayers.cat.added")}</span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className="btn min-h-9 shrink-0 px-3"
                  aria-label={t("maplayers.cat.addName", { name: s.name })}
                  onClick={() => onAdd(s)}
                >
                  {t("maplayers.cat.add")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {found.length > shown.length && (
        <button type="button" className="btn self-start" onClick={() => setAll(true)}>
          {t("maplayers.cat.showAll")}
        </button>
      )}
      <p className="m-0 text-xs text-slate-500">
        {t("maplayers.cat.source")}{" "}
        <a href={catalogue.source} target="_blank" rel="noreferrer noopener" className="underline">
          Open Infra Studio
        </a>
      </p>
    </section>
  );
}
