import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

/**
 * Presence and live changes in a shared project (10 §1.2, ADR-0027): one WebSocket per window
 * (apps/api/src/collab/live.gateway.ts). The window joins the project it shows, tells the others where the person
 * is (tab, view, selected object and its outline on the map), and hears who else is there and which drawings they
 * saved.
 */

/** Where the browser connects (the API's LIVE_PATH). */
const LIVE_PATH = "/api/live";
/** Where the person is sent at most this often, ms; the last place always goes. */
const SEND_EVERY_MS = 250;
/**
 * How the open project's live connection stands: still opening (or the server would not let it join), up, just
 * dropped and coming back by itself, or not back within `LINK_GRACE_MS`.
 */
export type LiveLink = "connecting" | "up" | "reconnecting" | "down";
/** A connection that is not up within this long, after opening or after a drop, counts as lost, ms. */
export const LINK_GRACE_MS = 10_000;
/** The page's checks and messages are sent at most this often, ms; the last report always goes. */
const REPORT_EVERY_MS = 2000;
/** The server takes reports up to 32 kB; the page keeps below that. */
export const MAX_REPORT_BYTES = 30_000;

/** A map outline: plain GeoJSON features in longitude and latitude. */
export interface Shape {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown };
  }[];
}

/** An object of the project, by the type and id comments use. */
export interface LiveObject {
  type: string;
  id: string;
}

/** Where a person is in the project. */
export interface Where {
  tab: string;
  view: string | null;
  object: LiveObject | null;
  shape: Shape | null;
}

/** Someone else with the project open (one per window). */
export interface Peer {
  id: string;
  userId: string;
  name: string | null;
  /** The profile picture's version, or null when there is none. */
  picture: string | null;
  where: Where | null;
  /** An AI agent working for the person, shown as itself (its client's name and the tool it called last). */
  agent?: AgentLabel;
}

/** An agent connection as the others see it. */
export interface AgentLabel {
  client: string;
  tool: string;
}

/** A drawing someone saved. */
export interface Saved {
  kind: string;
  version: number;
  by: { id: string; displayName: string | null } | null;
  at: string;
  /** The agent that saved it for `by`, when one did. */
  agent?: AgentLabel;
}

/** One check as the page shows it, for the agents in the project. */
export interface ReportCheck {
  severity: "error" | "warning" | "info" | "ok";
  text: string;
  detail?: string;
  rule?: string;
}

/**
 * What the page shows of the project's checks and its console's lines, so the agents working in the
 * project read what the person sees (ADR-0035).
 */
export interface Report {
  checks: { source: string; label: string; live: boolean; items: ReportCheck[] }[];
  messages: { at: number; kind: string; source: string; text: string; times: number }[];
}

/** What `join` answers. */
type Joined =
  { ok: true; me: string; peers: Peer[]; versions?: Record<string, number> } | { ok: false; error: string };

/** Purpose: open a connection (a test passes its own). */
export type Connect = () => Socket;
// WebSocket only: a browser always sends Origin on a WebSocket handshake, which the server checks, but not on the
// same-origin GET that HTTP long-polling would start with, so polling would be refused.
const connectDefault: Connect = () =>
  io({ path: LIVE_PATH, withCredentials: true, transports: ["websocket"] });

/**
 * Purpose: keep the projects home up to date: `onChange` runs when the server says the person's projects list
 * changed (someone created, renamed, shared, archived or deleted a project they see, or saved in one), and after
 * the connection comes back from a drop, which may have missed such a message.
 * Side effects: one WebSocket while `enabled`; it reconnects by itself after a drop.
 */
export function useProjectsFeed(enabled: boolean, onChange: () => void, connect: Connect = connectDefault) {
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (!enabled) return;
    const s = connect();
    let first = true;
    s.on("connect", () => {
      if (!first) change.current();
      first = false;
    });
    s.on("projects", () => change.current());
    return () => {
      s.removeAllListeners();
      s.disconnect();
    };
  }, [enabled, connect]);
}

/** What the server pings a change of, so pages read it at once (db/migrations/0049_live_changes.sql). */
export type LiveChangeKind = "runs" | "imports" | "population" | "results" | "area";
const LIVE_CHANGE_KINDS: readonly LiveChangeKind[] = ["runs", "imports", "population", "results", "area"];
const changeListeners = new Set<(kind: LiveChangeKind | null) => void>();
const changeCounts: Record<LiveChangeKind, number> = {
  runs: 0,
  imports: 0,
  population: 0,
  results: 0,
  area: 0,
};
let changesUp = false;

/** Purpose: pass a ping (or, with null, the connection coming up or going down) to the pages listening. */
function announce(kind: LiveChangeKind | null) {
  if (kind) changeCounts[kind]++;
  for (const l of changeListeners) l(kind);
}

/** Purpose: say whether the open project's live connection is up, for the pages that may then ask less often. */
function setChangesUp(up: boolean) {
  if (changesUp === up) return;
  changesUp = up;
  announce(null);
}

/**
 * Purpose: call `fn` on each ping of `kind` for the open project, outside React (a loop that waits, say).
 * Inputs: with `whenUp`, `fn` is also called each time the live connection comes (back) up, as pings sent while it
 * was down are lost. Output: a function that stops listening.
 */
export function onLiveChange(kind: LiveChangeKind, fn: () => void, { whenUp = false } = {}): () => void {
  const l = (k: LiveChangeKind | null) => {
    if (k === kind || (whenUp && k === null && changesUp)) fn();
  };
  changeListeners.add(l);
  return () => {
    changeListeners.delete(l);
  };
}

/**
 * Purpose: follow the server's pings that the open project's runs, imports or population layers changed.
 * Output: a count that grows with each ping of `kind` (an effect that depends on it reads again at once), and
 * whether the live connection is up: while it is, the page may ask on its own much less often, as the pings say
 * when something changed. Side effects: none beyond listening.
 */
export function useLiveChange(kind: LiveChangeKind): { pings: number; up: boolean } {
  const [state, setState] = useState(() => ({ pings: changeCounts[kind], up: changesUp }));
  useEffect(() => {
    const l = (k: LiveChangeKind | null) => {
      if (k === null || k === kind) setState({ pings: changeCounts[kind], up: changesUp });
    };
    changeListeners.add(l);
    l(null);
    return () => {
      changeListeners.delete(l);
    };
  }, [kind]);
  return state;
}

/**
 * Purpose: the live connection of one open project.
 * Inputs: the project id, whether to connect at all (not in the static viewer), and what to do when someone saves
 * a drawing; `onVersions` gets the version the server has of each drawing on every (re)connection, since saves made
 * while the connection was down are never told. Output: the others in the project, whether the connection is up, how it stands (`link`) and since
 * when it is not up (`downSince`), and `send` for where this person is.
 * Side effects: one WebSocket while the project is open; it reconnects by itself after a drop.
 */
export function useLive(
  projectId: string,
  enabled: boolean,
  onSaved: (s: Saved) => void,
  connect: Connect = connectDefault,
  onVersions?: (versions: Record<string, number>) => void,
) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [connected, setConnected] = useState(false);
  const [link, setLink] = useState<LiveLink>("connecting");
  // Since when the connection is not up (opening, or dropped), ms; null while it is up.
  const [downSince, setDownSince] = useState<number | null>(() => Date.now());
  // Grows with each ping that the project's agents chat changed (ADR-0035): the chat then reads it at once.
  const [chatPing, setChatPing] = useState(0);
  // Grows with each ping that the project's comments changed: the comments are then read again at once.
  const [commentsPing, setCommentsPing] = useState(0);
  const socket = useRef<Socket | null>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const versions = useRef(onVersions);
  versions.current = onVersions;
  const last = useRef<{ where: Where | null; json: string; sentJson: string; timer?: number; at: number }>({
    where: null,
    json: "null",
    sentJson: "null",
    at: 0,
  });

  const report = useRef<{ json: string; sentJson: string; timer?: number; at: number }>({
    json: "null",
    sentJson: "null",
    at: 0,
  });

  const flushReport = useCallback(() => {
    const r = report.current;
    window.clearTimeout(r.timer);
    r.timer = undefined;
    const s = socket.current;
    if (!s?.connected || r.json === "null" || r.json === r.sentJson) return;
    s.emit("report", JSON.parse(r.json));
    r.sentJson = r.json;
    r.at = Date.now();
  }, []);

  const flush = useCallback(() => {
    const l = last.current;
    window.clearTimeout(l.timer);
    l.timer = undefined;
    const s = socket.current;
    if (!s?.connected || !l.where || l.json === l.sentJson) return;
    s.emit("where", l.where);
    l.sentJson = l.json;
    l.at = Date.now();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const s = connect();
    socket.current = s;
    const l = last.current;
    // Not up within the grace time, after opening or after a drop: the connection counts as lost.
    let grace: number | undefined;
    const waitForLink = () => {
      window.clearTimeout(grace);
      grace = window.setTimeout(() => setLink((k) => (k === "up" ? k : "down")), LINK_GRACE_MS);
    };
    waitForLink();
    s.on("connect", () => {
      s.emit("join", projectId, (r: Joined) => {
        if (!r?.ok) {
          // Refused (no access, say): not a lost connection, so the save symbol says nothing of it.
          window.clearTimeout(grace);
          setLink("connecting");
          return;
        }
        window.clearTimeout(grace);
        setLink("up");
        setDownSince(null);
        setConnected(true);
        setChangesUp(true);
        setPeers(r.peers);
        // A new connection knows nothing of where this person is.
        l.sentJson = "null";
        report.current.sentJson = "null";
        flush();
        flushReport();
        if (r.versions) versions.current?.(r.versions);
      });
    });
    s.on("disconnect", () => {
      setLink("reconnecting");
      setDownSince(Date.now());
      waitForLink();
      setConnected(false);
      setChangesUp(false);
      setPeers([]);
    });
    s.on("peer", (p: Peer) => setPeers((ps) => [...ps.filter((x) => x.id !== p.id), p]));
    s.on("left", ({ id }: { id: string }) => setPeers((ps) => ps.filter((x) => x.id !== id)));
    s.on("saved", (x: Saved) => saved.current(x));
    s.on("chat", () => setChatPing((n) => n + 1));
    s.on("comments", () => setCommentsPing((n) => n + 1));
    for (const kind of LIVE_CHANGE_KINDS) s.on(kind, () => announce(kind));
    const r = report.current;
    return () => {
      window.clearTimeout(grace);
      window.clearTimeout(l.timer);
      window.clearTimeout(r.timer);
      s.removeAllListeners();
      s.disconnect();
      socket.current = null;
      setConnected(false);
      setLink("connecting");
      setChangesUp(false);
      setPeers([]);
    };
  }, [projectId, enabled, connect, flush, flushReport]);

  /** Purpose: tell the others where this person is now; sent at most every quarter second. */
  const send = useCallback(
    (where: Where) => {
      const l = last.current;
      const json = JSON.stringify(where);
      if (json === l.json) return;
      l.where = where;
      l.json = json;
      if (l.timer !== undefined) return;
      const wait = Math.max(0, l.at + SEND_EVERY_MS - Date.now());
      l.timer = window.setTimeout(flush, wait);
    },
    [flush],
  );

  /** Purpose: tell the agents in the project what the page's checks and console say; sent at most every 2 s. */
  const sendReport = useCallback(
    (next: Report) => {
      const r = report.current;
      const json = JSON.stringify(next);
      if (json === r.json) return;
      r.json = json;
      if (r.timer !== undefined) return;
      r.timer = window.setTimeout(flushReport, Math.max(0, r.at + REPORT_EVERY_MS - Date.now()));
    },
    [flushReport],
  );

  return { peers, connected, link, downSince, send, sendReport, chatPing, commentsPing };
}

/**
 * Purpose: a report small enough to send: the newest messages and each group's first checks are kept, the rest
 * dropped, texts cut to 300 characters.
 */
export function fitReport(report: Report, maxBytes = MAX_REPORT_BYTES): Report {
  const cut = (x: string) => (x.length > 300 ? `${x.slice(0, 299)}…` : x);
  let perGroup = 100;
  let messages = 50;
  for (;;) {
    const out: Report = {
      checks: report.checks.slice(0, 40).map((g) => ({
        source: cut(g.source),
        label: cut(g.label),
        live: g.live,
        items: g.items.slice(0, perGroup).map((i) => ({
          severity: i.severity,
          text: cut(i.text),
          ...(i.detail ? { detail: cut(i.detail) } : {}),
          ...(i.rule ? { rule: cut(i.rule) } : {}),
        })),
      })),
      messages: report.messages
        .slice(-messages)
        .map((m) => ({ ...m, source: cut(m.source), text: cut(m.text) })),
    };
    if (
      new TextEncoder().encode(JSON.stringify(out)).length <= maxBytes ||
      (perGroup === 0 && messages === 0)
    )
      return out;
    perGroup = Math.floor(perGroup / 2);
    messages = Math.floor(messages / 2);
  }
}

/** Purpose: the corners of an outline, [west, south, east, north], or null when it has no positions. */
export function shapeBounds(shape: Shape | null | undefined): [number, number, number, number] | null {
  if (!shape) return null;
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity;
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number" && typeof c[1] === "number") {
      w = Math.min(w, c[0]);
      e = Math.max(e, c[0]);
      s = Math.min(s, c[1]);
      n = Math.max(n, c[1]);
      return;
    }
    c.forEach(walk);
  };
  for (const f of shape.features) walk(f.geometry.coordinates);
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

/** What a tool tells the project about the object selected in it. */
export interface Selected {
  object: LiveObject | null;
  shape: Shape | null;
}

/** The project's place to put the selected object, for the others to see. */
export const LiveSelectionContext = createContext<((s: Selected | null) => void) | null>(null);

/**
 * Purpose: share the object selected in a tool with the others in the project, and nothing once the tool closes.
 * Inputs: the object and its outline, or null; `key` changes when either does (outlines are large to compare).
 */
export function useShareSelection(selected: Selected | null, key: string): void {
  const share = useContext(LiveSelectionContext);
  const latest = useRef(selected);
  latest.current = selected;
  useEffect(() => {
    share?.(latest.current);
  }, [share, key]);
  useEffect(() => () => share?.(null), [share]);
}

/** Colours for other people, told apart from each other and from the drawn network. */
const PEER_COLORS = ["#db2777", "#7c3aed", "#ea580c", "#0d9488", "#c026d3", "#65a30d", "#0284c7", "#b45309"];

/** Purpose: a person's colour, the same in every window and on every visit. */
export function peerColor(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length]!;
}

/**
 * Purpose: an outline small enough to send (the server takes 48 kB): positions rounded to about 10 cm, and lines
 * thinned (every other point, keeping the ends) until it fits. Null when even that is too large.
 */
export function fitShape(shape: Shape, maxBytes = 40_000): Shape | null {
  const round = (c: unknown): unknown =>
    Array.isArray(c)
      ? typeof c[0] === "number"
        ? (c as number[]).slice(0, 2).map((x) => Math.round(x * 1e6) / 1e6)
        : c.map(round)
      : c;
  const thin = (c: unknown): unknown => {
    if (!Array.isArray(c)) return c;
    if (typeof c[0] === "number") return c;
    // A list of positions: keep every other one and the last.
    if (Array.isArray(c[0]) && typeof c[0][0] === "number") {
      if (c.length <= 4) return c;
      const kept = c.filter((_, i) => i % 2 === 0);
      if (kept.at(-1) !== c.at(-1)) kept.push(c.at(-1));
      return kept;
    }
    return c.map(thin);
  };
  let out: Shape = {
    type: "FeatureCollection",
    features: shape.features.slice(0, 200).map((f) => ({
      type: "Feature",
      properties: {},
      geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) },
    })),
  };
  for (let i = 0; i < 12; i++) {
    if (new TextEncoder().encode(JSON.stringify(out)).length <= maxBytes) return out;
    out = {
      ...out,
      features: out.features.map((f) => ({
        ...f,
        geometry: { ...f.geometry, coordinates: thin(f.geometry.coordinates) },
      })),
    };
  }
  return null;
}

/**
 * Purpose: whether the device has a network, as the browser says (`navigator.onLine` and its online and offline
 * events), which it knows at once, before a save or the live connection would notice.
 */
export function useDeviceOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}
