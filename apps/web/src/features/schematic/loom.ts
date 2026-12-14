/**
 * The network map laid out by LOOM on the server (ADR-0041, amendment 2026-12-13): `loom` orders the lines on
 * shared sections and `octi` puts the stations on an octilinear grid, the clean layout of the Berlin network
 * maps. A large network takes the server up to a minute, so the map is drawn at once with the quick layout in
 * the browser (`layout.ts`) and LOOM's places replace it when they come. They are saved with the project
 * (`SchematicDoc.loom`) for the input they were made for, so the static viewer and the next visit draw them at
 * once.
 */
import { useEffect, useMemo, useState } from "react";
import type { LonLat } from "../street-lines/types";
import type { SchematicNetwork } from "./lines";
import type { SchematicDoc } from "./common";
import { callsAt, routeOf } from "./corridors";
import { edgesOf, project, shortenLongRuns } from "./layout";
import { hashText } from "../../projects/inputKey";
import { STATIC_VIEWER } from "../../static/mode";
import { csrfHeader } from "../../session/csrf";

/** What the server's layout route takes (apps/api/src/schematic-layout). */
export interface LoomInput {
  stations: { id: string; lonLat: LonLat; notServing?: string[] }[];
  edges: { from: string; to: string; lines: { id: string; color: string }[] }[];
}

/** A LOOM layout saved with the project: the fingerprint of its input and each station's place, `[lon, lat]`. */
export interface SavedLoom {
  input: string;
  pos: Record<string, LonLat>;
}

/** Purpose: a colour as `#rrggbb` for LOOM (it only orders lines by it; grey when the colour is another form). */
function hex6(c: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#888888";
}

/**
 * Purpose: the network as LOOM reads it, and its fingerprint. Stations start where the quick layout starts:
 * on the ground with long runs without stops shortened (`longRun` typical sections; 0 keeps ground lengths).
 * Lines are numbered in the network's order; a line that passes a station without stopping is listed as not
 * serving it, so LOOM keeps the stopping lines together there.
 */
export function loomInput(
  net: SchematicNetwork,
  origin: LonLat,
  longRun: number,
): { body: LoomInput; input: string } {
  const edges = edgesOf(net);
  const used = new Set(edges.flat());
  const ground = net.stations.map((s) => project(origin, s.lonlat));
  const unit = median(
    edges.map(([a, b]) => Math.hypot(ground[b]![0] - ground[a]![0], ground[b]![1] - ground[a]![1])),
  );
  const geo =
    longRun > 0 && unit > 0
      ? shortenLongRuns(
          ground,
          edges,
          Math.max(50, unit) * longRun,
          ground.map(() => false),
        )
      : ground;
  const k = 111_320;
  const cos = Math.cos((origin[1] * Math.PI) / 180);
  const notServing = new Map<number, string[]>();
  const onEdge = new Map<string, { id: string; color: string }[]>();
  net.lines.forEach((l, n) => {
    const id = String(n);
    const r = routeOf(l);
    r.forEach((st, i) => {
      if (!callsAt(l, i)) notServing.set(st, [...(notServing.get(st) ?? []), id]);
      if (i === 0 || r[i - 1] === st) return;
      const a = Math.min(r[i - 1]!, st);
      const b = Math.max(r[i - 1]!, st);
      const list = onEdge.get(`${a}-${b}`) ?? [];
      if (!list.some((x) => x.id === id)) list.push({ id, color: hex6(l.color) });
      onEdge.set(`${a}-${b}`, list);
    });
  });
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  const body: LoomInput = {
    stations: net.stations.flatMap((s, i) => {
      if (!used.has(i)) return [];
      const lonLat: LonLat = [round(origin[0] + geo[i]![0] / (k * cos)), round(origin[1] + geo[i]![1] / k)];
      const ns = notServing.get(i);
      return [{ id: s.key, lonLat, ...(ns ? { notServing: [...new Set(ns)] } : {}) }];
    }),
    edges: edges.map(([a, b]) => ({
      from: net.stations[a]!.key,
      to: net.stations[b]!.key,
      lines: onEdge.get(`${a}-${b}`) ?? [],
    })),
  };
  return { body, input: hashText(JSON.stringify(body)) };
}

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/**
 * Purpose: LOOM's places for the network when the saved layout was made for it as it is now; else null (the
 * quick layout is drawn). Off when sections are not straightened: then the map keeps the ground.
 */
export function loomPlaces(
  net: SchematicNetwork,
  doc: Pick<SchematicDoc, "loom" | "straighten">,
  origin: LonLat,
  longRun: number,
): Record<string, LonLat> | null {
  if (!doc.loom || doc.straighten === false) return null;
  return doc.loom.input === loomInput(net, origin, longRun).input ? doc.loom.pos : null;
}

/** The layout route's answer. */
interface LayoutView {
  key: string;
  status: "queued" | "running" | "done" | "failed";
  positions?: Record<string, LonLat>;
  error?: string;
}

/** How often a layout in progress is asked for, ms. */
const POLL_MS = 2_000;

async function ask(url: string, init: RequestInit): Promise<LayoutView> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message || `the server answered ${res.status}`);
  }
  return (await res.json()) as LayoutView;
}

/**
 * Purpose: LOOM's layout for the network map, asked of the server when the saved one does not fit the network
 * as it is now. Inputs: the network, the Schematic's settings, and `onSaved` to save a new layout with the
 * project (omitted when read-only: the layout is then kept for the page only). Output: the layout to draw (the
 * saved one, a new one, or null while there is none), whether one is being made, and why it failed.
 */
export function useLoomLayout(
  net: SchematicNetwork,
  doc: SchematicDoc,
  origin: LonLat,
  longRun: number,
  onSaved?: (loom: SavedLoom) => void,
): { loom: SavedLoom | null; busy: boolean; error: string | null } {
  const off = doc.straighten === false || net.lines.length === 0;
  const { body, input } = useMemo(() => loomInput(net, origin, longRun), [net, origin, longRun]);
  const saved = doc.loom?.input === input ? doc.loom : null;
  const [made, setMade] = useState<SavedLoom | null>(null);
  const [state, setState] = useState<{ input: string; error: string | null } | null>(null);
  const wanted = !off && !saved && made?.input !== input && !STATIC_VIEWER && body.edges.length > 0;
  useEffect(() => {
    if (!wanted) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    setState({ input, error: null });
    const done = (v: LayoutView) => {
      if (stop) return;
      if (v.status === "done") {
        const loom = { input, pos: v.positions ?? {} };
        setMade(loom);
        setState(null);
        onSaved?.(loom);
      } else if (v.status === "failed") setState({ input, error: v.error ?? "" });
      else timer = setTimeout(() => void poll(v.key), POLL_MS);
    };
    const fail = (e: unknown) => {
      if (!stop) setState({ input, error: e instanceof Error ? e.message : String(e) });
    };
    const poll = (key: string) =>
      ask(`/api/schematic/layout/${key}`, { signal: ctl.signal }).then(done, fail);
    ask("/api/schematic/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeader() },
      body: JSON.stringify(body),
      signal: ctl.signal,
    }).then(done, fail);
    return () => {
      stop = true;
      ctl.abort();
      clearTimeout(timer);
    };
    // The request is for the input (its fingerprint); onSaved changes on every render of the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, input]);
  const loom = off ? null : (saved ?? (made?.input === input ? made : null));
  const mine = state?.input === input ? state : null;
  return {
    loom,
    busy: wanted && !!mine && mine.error === null,
    error: wanted ? (mine?.error ?? null) : null,
  };
}
