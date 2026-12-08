import { useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { ConsoleLine } from "../../shell/messageConsole";
import { emptyNetwork, isEmptyDrawing } from "./doc";
import { loadRailEngine } from "./engine";
import { addImportedLines, centreOf, ImportError, readGeometryFile } from "./importGeometry";
import { useKeptOpts } from "./keptOpts";
import { POWER, RAIL_MODES } from "./modes";
import { input, levelOpts, Row, Segmented } from "./panelControls";
import type { NewTrackOpts } from "./railPanelTypes";
import type { Network, Power, RailEngineLoader, RailMode, TrackUse } from "./types";

const NEW_TRACK: NewTrackOpts = { tracks: 2, level: "street", power: "auto", use: "running" };

/**
 * Purpose: the railway's track geometry import (#324) in the Import section of Project preferences: the lines of a
 * GeoJSON, KML or KMZ file become tracks of the railway drawing, with the settings chosen here (the railway tool's
 * settings for new tracks, remembered in this browser for the project).
 * Inputs: the railway drawing (null when nothing is drawn yet), `onRailway` to replace it, and the key the railway
 * tool remembers its settings for new tracks under.
 * Side effects: reads the file; loads the rail engine for the drawing's coordinates; replaces the drawing.
 */
export function TrackImport({
  railway,
  onRailway,
  optsKey,
  loadRail = loadRailEngine,
}: {
  railway: Network | null;
  onRailway: (doc: Network) => void;
  optsKey?: string;
  /** Tests inject the rail engine. */
  loadRail?: RailEngineLoader;
}) {
  const { t } = useI18n();
  const planned = usePlannedModes();
  const plannedRail = offeredModes(RAIL_MODES, (m) => m.id, planned);
  const newMode: RailMode =
    planned.length && plannedRail.length < RAIL_MODES.length ? plannedRail[0]!.id : "metro";
  const [opts, setOpts] = useKeptOpts<NewTrackOpts>(optsKey && `${optsKey}.track`, NEW_TRACK);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (file: File) => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const lines = await readGeometryFile(file.name, new Uint8Array(await file.arrayBuffer()));
      // Nothing drawn yet: the drawing's origin is the file's middle.
      const base =
        !railway || isEmptyDrawing(railway)
          ? { ...(railway ?? emptyNetwork(newMode, centreOf(lines))), origin: centreOf(lines) }
          : railway;
      const e = await loadRail();
      try {
        const r = addImportedLines(base, lines, (ll) => e.toLocal(base.origin, ll), opts);
        onRailway(r.doc);
        setNote(t("rail.import.done", { tracks: r.ids.length, points: r.pointsKept, read: r.pointsRead }));
      } finally {
        e.dispose();
      }
    } catch (err) {
      setError(err instanceof ImportError ? t(err.key) : engineErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold text-slate-800">{t("rail.title")}</h3>
      <p className="m-0 text-sm text-slate-600">{t("rail.import.hint")}</p>
      <div className="flex max-w-md flex-col gap-2 text-sm">
        <Segmented<1 | 2>
          label={t("rail.tracks")}
          value={opts.tracks}
          options={[
            { id: 1, label: t("rail.single") },
            { id: 2, label: t("rail.double") },
          ]}
          onChange={(tracks) => setOpts({ ...opts, tracks })}
        />
        <Segmented
          label={t("rail.level")}
          value={opts.level}
          options={levelOpts(t)}
          onChange={(level) => setOpts({ ...opts, level })}
        />
        <Row label={t("rail.electrification")}>
          <select
            value={opts.power}
            onChange={(e) => setOpts({ ...opts, power: e.target.value as Power })}
            className={input}
          >
            {POWER.map((o) => (
              <option key={o.id} value={o.id}>
                {t(o.label)}
              </option>
            ))}
          </select>
        </Row>
        <Segmented<TrackUse>
          label={t("rail.use")}
          value={opts.use}
          options={[
            { id: "running", label: t("rail.running") },
            { id: "storage", label: t("rail.storage") },
          ]}
          onChange={(use) => setOpts({ ...opts, use })}
        />
      </div>
      <label
        className={`btn w-fit cursor-pointer focus-within:ring-2 focus-within:ring-blue-300 ${busy ? "pointer-events-none opacity-60" : ""}`}
      >
        {t("rail.import.button")}
        <input
          type="file"
          className="sr-only"
          disabled={busy}
          accept=".geojson,.json,.kml,.kmz,application/geo+json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
          onChange={(e) => {
            const f = e.target.files?.[0];
            // The same file can be picked again after a failed try.
            e.target.value = "";
            if (f) void run(f);
          }}
        />
      </label>
      <ConsoleLine kind="error" source={t("rail.title")} text={error} />
      <ConsoleLine kind="system" source={t("rail.title")} text={note} />
    </div>
  );
}
