// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import type { DepotsDoc } from "../depots/types";
import { loadRailEngine } from "../railways/engine";
import type { LinePaths } from "../railways/linePaths";
import type { Network, RailEngineLoader, RailView } from "../railways/types";
import { download, fileName } from "../schematic/export";
import type { StreetLinesDoc } from "../street-lines/saved";
import { geoJson, kml, shapefile, zipFiles } from "./formats";
import { geoPackage } from "./geopackage";
import { projectLayers, type Layer } from "./layers";
import { ConsoleLine } from "../../shell/messageConsole";

export type GisFormat = "gpkg" | "shp" | "geojson" | "kml";

/** The formats in the order of their buttons, with the names they are known by (not translated). */
const FORMATS: [GisFormat, string][] = [
  ["gpkg", "GeoPackage"],
  ["shp", "Shapefile (zip)"],
  ["geojson", "GeoJSON (zip)"],
  ["kml", "KML"],
];

/**
 * Purpose: the layers as one file of the format: a GeoPackage, a KML document, or a zip with the files of
 * every layer (Shapefile, GeoJSON).
 * Output: the file's content, its extension and its media type.
 */
export function exportFile(
  layers: Layer[],
  format: GisFormat,
  title: string,
): { data: Uint8Array | string; ext: string; type: string } {
  if (format === "gpkg")
    return { data: geoPackage(layers), ext: "gpkg", type: "application/geopackage+sqlite3" };
  if (format === "kml")
    return { data: kml(layers, title), ext: "kml", type: "application/vnd.google-earth.kml+xml" };
  const files: Record<string, Uint8Array | string> = {};
  for (const l of layers) {
    if (format === "geojson") files[`${l.name}.geojson`] = geoJson(l);
    else for (const [ext, data] of Object.entries(shapefile(l))) files[`${l.name}.${ext}`] = data;
  }
  return { data: zipFiles(files), ext: "zip", type: "application/zip" };
}

interface Props {
  projectName: string;
  streetLines: StreetLinesDoc | null;
  railway: Network | null;
  /** Where the railway's lines run as last published; absent = the shortest way along the tracks. */
  railPaths?: LinePaths | null;
  depots: DepotsDoc | null;
  /** Rail engine loader (where the tracks and stations are); tests inject one. */
  loadRail?: RailEngineLoader;
  /** Hands the file to the browser; tests inject one. */
  save?: (blob: Blob, name: string) => void;
}

/**
 * Purpose: download the project's network (street lines and stops, railway lines, stations and tracks,
 * road depots) with its attributes as GeoPackage, Shapefile, GeoJSON or KML, for QGIS, ArcGIS and CAD.
 * Side effects: a download starts.
 */
export function GisExport({
  projectName,
  streetLines,
  railway,
  railPaths = null,
  depots,
  loadRail = loadRailEngine,
  save = download,
}: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<GisFormat | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const run = async (format: GisFormat) => {
    setBusy(format);
    setNote(null);
    try {
      let railView: RailView | null = null;
      if (railway?.tracks?.length) {
        const e = await loadRail();
        try {
          railView = e.build(railway, null);
        } finally {
          e.dispose();
        }
      }
      const layers = projectLayers({ streetLines, railway, railView, railPaths, depots });
      if (!layers.length) {
        setNote(t("gisx.empty"));
        return;
      }
      const file = exportFile(layers, format, projectName);
      const suffix = format === "shp" ? "-shapefile" : format === "geojson" ? "-geojson" : "";
      save(
        new Blob([file.data as BlobPart], { type: file.type }),
        fileName(`${projectName}-network${suffix}`, file.ext),
      );
    } catch (err) {
      setNote(t("gisx.failed", { error: engineErrorText(err) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="gisx-title">
      <h3 id="gisx-title" className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
        {t("gisx.title")}
      </h3>
      <p className="mt-2 text-sm text-slate-600">{t("gisx.intro")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {FORMATS.map(([format, label]) => (
          <button
            key={format}
            type="button"
            disabled={busy !== null}
            aria-busy={busy === format}
            onClick={() => void run(format)}
            className="min-h-11 rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {label}
          </button>
        ))}
      </div>
      <ConsoleLine kind="warning" source={t("tab.gis")} text={note} />
    </section>
  );
}
