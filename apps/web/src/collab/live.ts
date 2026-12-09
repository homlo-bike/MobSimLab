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

/** What `join` answers. */
type Joined = { ok: true; me: string; peers: Peer[] } | { ok: false; error: string };

/** Purpose: open a connection (a test passes its own). */
export type Connect = () => Socket;
// WebSocket only: a browser always sends Origin on a WebSocket handshake, which the server checks, but not on the
// same-origin GET that HTTP long-polling would start with, so polling would be refused.
const connectDefault: Connect = () =>
  io({ path: LIVE_PATH, withCredentials: true, transports: ["websocket"] });

/**
 * Purpose: the live connection of one open project.
 * Inputs: the project id, whether to connect at all (not in the static viewer), and what to do when someone saves
 * a drawing. Output: the others in the project, whether the connection is up, and `send` for where this person is.
 * Side effects: one WebSocket while the project is open; it reconnects by itself after a drop.
 */
export function useLive(
  projectId: string,
  enabled: boolean,
  onSaved: (s: Saved) => void,
  connect: Connect = connectDefault,
) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [connected, setConnected] = useState(false);
  const socket = useRef<Socket | null>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const last = useRef<{ where: Where | null; json: string; sentJson: string; timer?: number; at: number }>({
    where: null,
    json: "null",
    sentJson: "null",
    at: 0,
  });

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
    s.on("connect", () => {
      s.emit("join", projectId, (r: Joined) => {
        if (!r?.ok) return;
        setConnected(true);
        setPeers(r.peers);
        // A new connection knows nothing of where this person is.
        l.sentJson = "null";
        flush();
      });
    });
    s.on("disconnect", () => {
      setConnected(false);
      setPeers([]);
    });
    s.on("peer", (p: Peer) => setPeers((ps) => [...ps.filter((x) => x.id !== p.id), p]));
    s.on("left", ({ id }: { id: string }) => setPeers((ps) => ps.filter((x) => x.id !== id)));
    s.on("saved", (x: Saved) => saved.current(x));
    return () => {
      window.clearTimeout(l.timer);
      s.removeAllListeners();
      s.disconnect();
      socket.current = null;
      setConnected(false);
      setPeers([]);
    };
  }, [projectId, enabled, connect, flush]);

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

  return { peers, connected, send };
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
