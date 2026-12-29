/**
 * The file imports of the page, for an agent (batch 6): each reads a file the way its panel does, with the panel's
 * own reader, and gives the project document to save with what was read. The API saves the document as the page
 * would (`ProjectRunsService.fileImport`).
 *
 * - GTFS feeds (Journey planner → GTFS): the GTFS plugin's importer, the busiest Wednesday unless a date is given.
 * - Railway tracks (Project preferences → Import): the lines of a GeoJSON, KML or KMZ file, or LandXML alignments.
 * - Demand zones and destinations (GIS → Demand zones, Accessibility): GeoJSON.
 * - Observed counts for calibration (agents only; Tables → Demand → Model fit compares with them): CSV.
 * - Traffic counts and a car matrix (GIS → Traffic counts): CSV.
 * - Own vehicles (Project preferences → Vehicles): JSON files.
 */
import { destinationsFromGeoJson } from "../features/accessibility/model";
import {
  parseCountsCsv as parseObservedCsv,
  MAX_COUNTS as MAX_OBSERVED,
} from "../features/demand/Calibration";
import { type DemandDoc, type ObservedDoc, zonesFromGeoJson } from "../features/demand/zones";
import { fleetFrom, readVehicleFile, withOwnVehicles, type UploadResult } from "../features/fleet/model";
import { loadWasmGtfs } from "../features/gtfs/engine";
import { gtfsAvailable, MAX_DOC_BYTES, MAX_FEEDS } from "../features/gtfs/GtfsSection";
import type { GtfsFeed, GtfsNetworkDoc } from "../features/gtfs/types";
import { readZip, ZipTooLargeError } from "../features/gtfs/zip";
import { emptyNetwork, isEmptyDrawing } from "../features/railways/doc";
import {
  addImportedLines,
  centreOf,
  ImportError,
  MAX_IMPORT_BYTES,
  readGeometryFile,
} from "../features/railways/importGeometry";
import { addLandXmlTracks } from "../features/railways/landXmlImport";
import type { NewTrackOpts } from "../features/railways/railPanelTypes";
import type { Network, RailEngine, RailMode } from "../features/railways/types";
import { MAX_COUNTS, parseCountsCsv, parseMatrixCsv } from "../features/traffic-counts/csv";
import { newCountId } from "../features/traffic-counts/CountPanel";
import type { TrafficCountsDoc } from "../features/traffic-counts/types";
import { engineTextNow } from "../i18n/engine";
import { tNow } from "../i18n/i18n";

/** A file an agent imports, as bytes with its name. */
export interface ImportedFile {
  name: string;
  bytes: Uint8Array;
}

/** What an agent imports. */
export type FileImportAsk =
  | { kind: "gtfs"; file: ImportedFile; date?: string; bbox?: [number, number, number, number] }
  | ({ kind: "rail_tracks"; file: ImportedFile; mode?: RailMode } & Partial<NewTrackOpts>)
  | { kind: "demand_zones"; file: ImportedFile }
  | { kind: "destinations"; file: ImportedFile }
  | { kind: "observed_counts"; file: ImportedFile }
  | { kind: "traffic_counts"; file: ImportedFile }
  | { kind: "car_matrix"; file: ImportedFile }
  | { kind: "vehicles"; files: ImportedFile[] };

/** What an import gives: the project document to save, and what was read. */
export interface FileImportDone {
  /** The project document it changes (`gtfs-network`, `railway`, `demand`, `traffic-counts` or `fleet`). */
  target: "gtfs-network" | "railway" | "demand" | "traffic-counts" | "fleet";
  /** The whole new document; null when nothing was read and nothing is to be saved. */
  doc: unknown;
  /** What was read, in the page's words. */
  notes: string[];
  /** Counts of what was read (feeds, tracks, zones, counts, vehicles…). */
  read: Record<string, number>;
}

/** The project documents an import reads. */
export interface ImportDocs {
  "gtfs-network"?: unknown;
  railway?: unknown;
  demand?: unknown;
  "traffic-counts"?: unknown;
  fleet?: unknown;
}

const text = (f: ImportedFile) => new TextDecoder().decode(f.bytes).replace(/^\uFEFF/, "");
/**
 * Most bytes a GTFS feed an agent imports may unpack to (its .txt files together): well below the longest string
 * the engine holds (about 512 million characters) and the memory of the thread that reads it.
 */
export const MAX_GTFS_UNPACKED_BYTES = 256 * 1024 * 1024;

const mb = (n: number) => Math.round(n / 1e5) / 10;

/**
 * Purpose: read an agent's file the way the page's panel does. Inputs: the project's documents, the ask, and the
 * rail engine for railway tracks (the drawing's coordinates, LandXML). Output: the document to save and what was
 * read. Throws with a message for the agent when the file cannot be read or nothing in it can be used.
 * Call with the project's plugins active (the GTFS importer is a plugin) and, for railway tracks, its rail rules.
 */
export async function importFile(
  docs: ImportDocs,
  ask: FileImportAsk,
  rail: () => Promise<RailEngine>,
): Promise<FileImportDone> {
  switch (ask.kind) {
    case "gtfs": {
      const { importer } = gtfsAvailable();
      if (!importer) throw new Error("the project has no GTFS importer (the GTFS plugin is not active)");
      if (ask.file.bytes.length > importer.maxBytes)
        throw new Error(
          tNow("jp.gtfs.tooLarge", { mb: mb(ask.file.bytes.length), max: mb(importer.maxBytes) }),
        );
      // The unpacked text is capped too: only the packed size was checked, so a small zip bomb could fill the
      // server's memory (code review 2026-12-21, M6).
      let files: Record<string, string>;
      try {
        files = await readZip(ask.file.bytes, undefined, MAX_GTFS_UNPACKED_BYTES);
      } catch (e) {
        if (e instanceof ZipTooLargeError)
          throw new Error(
            `the GTFS feed unpacks to more than ${mb(MAX_GTFS_UNPACKED_BYTES)} MB, more than an agent's import reads; import it on the page instead`,
            { cause: e },
          );
        throw e;
      }
      const engine = await loadWasmGtfs();
      let got;
      try {
        got = await engine.import(files, {
          ...(ask.date ? { date: ask.date.replaceAll("-", "") } : {}),
          ...(ask.bbox ? { bbox: ask.bbox } : {}),
        });
      } catch (e) {
        throw new Error(
          tNow("jp.gtfs.failed", { error: engineTextNow({ text: String((e as Error).message ?? e) }) }),
          { cause: e },
        );
      }
      const feed: GtfsFeed = {
        id: crypto.randomUUID().slice(0, 8),
        name: ask.file.name,
        importedAt: new Date().toISOString(),
        summary: got.summary,
        timetable: got.timetable,
      };
      const feeds = ((docs["gtfs-network"] ?? null) as GtfsNetworkDoc | null)?.feeds ?? [];
      const doc: GtfsNetworkDoc = { feeds: [...feeds, feed].slice(-MAX_FEEDS) };
      const bytes = new TextEncoder().encode(JSON.stringify(doc)).length;
      if (bytes > MAX_DOC_BYTES)
        throw new Error(tNow("jp.gtfs.tooLarge", { mb: mb(bytes), max: mb(MAX_DOC_BYTES) }));
      const dropped = feeds.length + 1 - doc.feeds.length;
      return {
        target: "gtfs-network",
        doc,
        notes:
          dropped > 0 ? [`the oldest feed was left out: a project keeps at most ${MAX_FEEDS} feeds`] : [],
        read: {
          routes: got.timetable.routes?.length ?? 0,
          stops: got.timetable.stops?.length ?? 0,
          trips: got.timetable.trips?.length ?? 0,
        },
      };
    }
    case "rail_tracks": {
      if (ask.file.bytes.length > MAX_IMPORT_BYTES) throw new Error(tNow("rail.import.tooLarge"));
      const railway = (docs.railway ?? null) as Network | null;
      const empty = !railway || isEmptyDrawing(railway);
      const opts: NewTrackOpts = {
        tracks: ask.tracks ?? 2,
        level: ask.level ?? "street",
        power: ask.power ?? "auto",
        use: ask.use ?? "running",
      };
      const mode = ask.mode ?? railway?.mode ?? "metro";
      const e = await rail();
      try {
        if (/\.(xml|landxml)$/i.test(ask.file.name)) {
          if (!e.readLandXml) throw new Error("the rail engine cannot read LandXML");
          const imp = e.readLandXml(text(ask.file), empty ? null : railway.origin);
          const base = empty
            ? { ...(railway ?? emptyNetwork(mode, imp.origin)), origin: imp.origin }
            : railway;
          const r = addLandXmlTracks(base, imp, opts);
          return {
            target: "railway",
            doc: r.doc,
            notes: [tNow("rail.landxml.done", { crs: imp.crs, tracks: r.ids.length, skipped: imp.skipped })],
            read: { tracks: r.ids.length, skipped: imp.skipped },
          };
        }
        const lines = await readGeometryFile(ask.file.name, ask.file.bytes);
        const base = empty
          ? { ...(railway ?? emptyNetwork(mode, centreOf(lines))), origin: centreOf(lines) }
          : railway;
        const r = addImportedLines(base, lines, (ll) => e.toLocal(base.origin, ll), opts);
        return {
          target: "railway",
          doc: r.doc,
          notes: [
            tNow("rail.import.done", { tracks: r.ids.length, points: r.pointsKept, read: r.pointsRead }),
          ],
          read: { tracks: r.ids.length, points_kept: r.pointsKept, points_read: r.pointsRead },
        };
      } catch (err) {
        throw err instanceof ImportError ? new Error(tNow(err.key)) : err;
      } finally {
        e.dispose();
      }
    }
    case "demand_zones": {
      const doc = (docs.demand ?? null) as DemandDoc | null;
      const { zones, notes } = zonesFromGeoJson(text(ask.file));
      if (!zones.length) throw new Error(notes[0] ?? "the file has no zones");
      return {
        target: "demand",
        doc: { ...(doc ?? { source: "auto" }), source: "own", zones },
        notes: [tNow("dem.zonesRead", { count: zones.length, file: ask.file.name }), ...notes],
        read: { zones: zones.length },
      };
    }
    case "destinations": {
      const doc = (docs.demand ?? null) as DemandDoc | null;
      const r = destinationsFromGeoJson(text(ask.file), ask.file.name);
      if ("error" in r) throw new Error(tNow(r.error));
      return {
        target: "demand",
        doc: { ...(doc ?? { source: "auto" }), destinations: r.doc },
        notes: r.skipped ? [tNow("acc.upload.skipped", { count: r.skipped })] : [],
        read: { skipped: r.skipped },
      };
    }
    case "observed_counts": {
      const doc: DemandDoc = { ...((docs.demand as DemandDoc | null | undefined) ?? { source: "auto" }) };
      const o: ObservedDoc = doc.observed ?? {};
      const { counts, errors } = parseObservedCsv(text(ask.file));
      if (!counts.length) throw new Error(errors[0] ?? "the file has no counts");
      // Only the counts the project has room for are kept, and the answer says how many: past the limit it said
      // "500 counts read" and kept none (code review 21 Dec, D7).
      const have = o.counts ?? [];
      const taken = counts.slice(0, Math.max(0, MAX_OBSERVED - have.length));
      if (!taken.length)
        throw new Error(
          `the project already has ${have.length} observed counts, the most it can keep (${MAX_OBSERVED}); remove some first`,
        );
      doc.observed = { ...o, counts: [...have, ...taken] };
      return {
        target: "demand",
        doc,
        notes: [
          ...new Set([
            tNow("dem.countsRead", { count: taken.length, file: ask.file.name }),
            ...(taken.length < counts.length ? [tNow("dem.csv.capped", { max: MAX_OBSERVED })] : []),
            ...errors,
          ]),
        ],
        read: {
          counts: taken.length,
          ...(taken.length < counts.length ? { not_kept: counts.length - taken.length } : {}),
        },
      };
    }
    case "traffic_counts":
    case "car_matrix": {
      const doc = (docs["traffic-counts"] as TrafficCountsDoc | null | undefined) ?? { counts: [] };
      const counts = doc.counts ?? [];
      const bad = (rows: number[]) =>
        rows.length ? [`rows not read: ${rows.slice(0, 10).join(", ")}${rows.length > 10 ? "…" : ""}`] : [];
      if (ask.kind === "traffic_counts") {
        const r = parseCountsCsv(text(ask.file), newCountId);
        const room = Math.max(0, MAX_COUNTS - counts.length);
        const taken = r.items.slice(0, room);
        if (!taken.length)
          throw new Error(bad(r.bad)[0] ?? "the file has no counts the project has room for");
        return {
          target: "traffic-counts",
          doc: { ...doc, counts: [...counts, ...taken] },
          notes: [
            tNow("count.csv.read", { count: taken.length }),
            ...bad(r.bad),
            ...(r.capped || r.items.length > room ? [tNow("count.csv.capped", { max: MAX_COUNTS })] : []),
          ],
          read: { counts: taken.length, bad_rows: r.bad.length },
        };
      }
      const r = parseMatrixCsv(text(ask.file), ask.file.name);
      if (!r.items.length) throw new Error(bad(r.bad)[0] ?? "the file has no matrix rows");
      return {
        target: "traffic-counts",
        doc: { ...doc, matrix: r.matrix },
        notes: [
          tNow("count.matrix.read", { count: r.items.length }),
          ...bad(r.bad),
          ...(r.capped ? [tNow("count.csv.capped", { max: 200_000 })] : []),
        ],
        read: { rows: r.items.length, bad_rows: r.bad.length },
      };
    }
    case "vehicles": {
      const out: UploadResult[] = [];
      for (const f of ask.files) {
        if (f.bytes.length > 2 * 1024 * 1024) out.push({ file: f.name, label: f.name, unreadable: true });
        else out.push(...readVehicleFile(f.name, text(f)));
      }
      const ok = out.flatMap((r) => ("vehicle" in r ? [r.vehicle] : []));
      const notes = out.flatMap((r) =>
        "unreadable" in r
          ? [`${r.file}: not readable as a vehicle file (JSON, at most 2 MB)`]
          : "rejected" in r
            ? [
                `${r.label}: rejected${r.rejected.missing.length ? `; missing ${r.rejected.missing.join(", ")}` : ""}${
                  r.rejected.invalid.length ? `; invalid ${r.rejected.invalid.join(", ")}` : ""
                }`,
              ]
            : [`${r.label}: added`],
      );
      if (!ok.length) throw new Error(notes.join("\n") || "no vehicle was read");
      return {
        target: "fleet",
        doc: withOwnVehicles(fleetFrom(docs.fleet ?? null), ok),
        notes,
        read: { vehicles: ok.length, rejected: out.length - ok.length },
      };
    }
  }
}
