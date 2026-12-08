import { useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { ConsoleLine } from "../../shell/messageConsole";
import { download, fileName } from "../schematic/export";
import { loadRailEngine } from "./engine";
import { fetchTerrainHeights, type HeightsFetcher, loadAllTerrain } from "./terrainTiles";
import type { AlignmentFormat, Network, RailEngineLoader } from "./types";

/** Purpose: a local date and time as `YYYY-MM-DDTHH:MM:SS`, for the files' time stamps. */
export function localStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * Purpose: the railway's alignments for civil and BIM tools (#291), in the Export section of Project preferences:
 * every track and station track as LandXML 1.2 or IFC 4.3, with its vertical profile from the ground heights.
 * Side effects: on a click, loads the rail engine, builds the railway with every ground height it needs and
 * downloads the file.
 */
export function AlignmentExports({
  railway,
  projectName,
  loadRail = loadRailEngine,
  fetchHeights = fetchTerrainHeights,
  save = download,
}: {
  railway: Network | null | undefined;
  projectName: string;
  /** Tests inject the rail engine, the terrain heights and the download. */
  loadRail?: RailEngineLoader;
  fetchHeights?: HeightsFetcher;
  save?: (blob: Blob, name: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<AlignmentFormat | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!railway || railway.tracks.length + railway.stations.length === 0) return null;

  const run = async (format: AlignmentFormat) => {
    setBusy(format);
    setNote(null);
    setError(null);
    try {
      const e = await loadRail();
      try {
        if (!e.exportAlignments) throw new Error("the rail engine cannot export alignments");
        // The drawing with every ground height it needs for the profiles; without them, the profiles are left out.
        e.build(railway, null);
        const { failed } = await loadAllTerrain(e, () => e.build(railway, null), fetchHeights);
        const name = fileName(`${projectName || "railway"}-alignments`, format === "ifc" ? "ifc" : "xml");
        const text = await e.exportAlignments(
          format,
          projectName || "MobSimLab",
          name,
          localStamp(new Date()),
        );
        save(new Blob([text], { type: format === "ifc" ? "application/x-step" : "application/xml" }), name);
        if (failed) setNote(t("rail.export.noHeights", { reason: failed }));
      } finally {
        e.dispose();
      }
    } catch (err) {
      setError(t("rail.export.failed", { error: engineErrorText(err) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3">
      <h3 className="m-0 text-sm font-semibold text-slate-800">{t("rail.export.title")}</h3>
      <p className="m-0 text-sm text-slate-600">{t("rail.export.hint")}</p>
      <span role="group" aria-label={t("rail.export.title")} className="flex flex-wrap gap-2">
        {(["landxml", "ifc"] as const).map((f) => (
          <button
            key={f}
            type="button"
            className="btn"
            disabled={busy !== null}
            aria-busy={busy === f}
            onClick={() => void run(f)}
          >
            {t(f === "landxml" ? "rail.export.landxml" : "rail.export.ifc")}
          </button>
        ))}
      </span>
      <ConsoleLine kind="system" source={t("rail.title")} text={busy ? t("schematic.exporting") : null} />
      <ConsoleLine kind="error" source={t("rail.title")} text={error} />
      <ConsoleLine kind="system" source={t("rail.title")} text={note && !busy ? note : null} />
    </div>
  );
}
