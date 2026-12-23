import type { LayerStack } from "../map/layerStack";
import type { WebLogLevel } from "../logging/logger";
import type { MessageKind } from "../shell/messageConsole";
import { withApiMsg } from "../i18n/engine";
/** What `GET /api/auth/me` returns. */
export interface Me {
  instance: {
    mode: "setup" | "open";
    name: string;
    /** Desktop app on this computer: one local Owner, signed in by the app, no administration of other people. */
    local?: boolean;
    /** AI agents (MCP) switched on; the desktop app's local mode starts with them off. */
    agents?: boolean;
  };
  signInAvailable: boolean;
  user?: {
    id: string;
    role: string;
    email: string | null;
    displayName: string | null;
    /** The profile picture's version from the sign-in provider (`/api/auth/picture?v=...`), or null. */
    picture?: string | null;
    preferences?: Preferences;
  };
  csrfToken?: string;
}

/** Per-user settings stored on the account (`PUT /api/auth/preferences`). */
export interface Preferences {
  /** "system" follows the device or browser; otherwise a language tag. */
  language?: string;
  units?: "auto" | "metric" | "imperial";
  /** "auto" follows the device or browser; otherwise always light or dark. */
  theme?: "auto" | "light" | "dark";
  largerTargets?: boolean;
  reduceMotion?: boolean;
  /** Load and draw existing railways from OpenStreetMap in the railway tool (off when absent). */
  existingRailways?: boolean;
  /** Show the message console, where the app says everything it has to say (on when absent). */
  messageConsole?: boolean;
  /** The kinds of message the console shows; all when absent. */
  consoleKinds?: MessageKind[];
  /** Show the log lines of the server and of the web app in the console (off when absent). */
  consoleLogs?: boolean;
  /** The lowest level the web app logs at (INFO when absent). */
  webLogLevel?: WebLogLevel;
  /**
   * Per project (by id), the map's layer list (map/layerStack.ts). Projects last opened before the layer list may
   * hold the project layers then kept shown (a list of names), which is read as no changes.
   */
  mapLayers?: Record<string, LayerStack | string[]>;
}

/** Purpose: change some preferences; the others stay. Output: the stored set. */
export async function savePreferences(csrfToken: string, patch: Preferences): Promise<Preferences> {
  return (await send<{ preferences: Preferences }>("PUT", "/api/auth/preferences", csrfToken, patch))
    .preferences;
}

/**
 * Purpose: load the current session and instance state. In the desktop app's local mode a missing or expired
 * session is renewed at once: the app adds its launch key to this request, so nobody has to sign in.
 */
export async function fetchMe(): Promise<Me> {
  const get = async () => {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!res.ok) throw new Error(`GET /api/auth/me failed: ${res.status}`);
    return (await res.json()) as Me;
  };
  const me = await get();
  if (!me.instance.local || me.user) return me;
  const res = await fetch("/api/auth/local", { method: "POST", credentials: "same-origin" });
  return res.ok ? get() : me;
}

/**
 * Purpose: send a state-changing request with the session's CSRF token.
 * Inputs: method, path, CSRF token, optional JSON body, and a signal that cancels the request. Output: parsed JSON
 * response.
 */
export async function send<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  csrfToken: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await apiError(res, `${method} ${path}`);
  return (await res.json()) as T;
}

/**
 * How long after the person last used the page (a key, click, touch or scroll) the page's own reads count as
 * background: they no longer push the session's 12-hour idle timeout forward, so a tab left open does not stay
 * signed in for good (the server reads the BACKGROUND_HEADER).
 */
export const IDLE_AFTER_MS = 5 * 60_000;
const BACKGROUND_HEADER = "X-MSL-Background";
let lastInput = Date.now();
if (typeof window !== "undefined")
  for (const e of ["pointerdown", "keydown", "wheel", "touchstart"])
    window.addEventListener(e, () => (lastInput = Date.now()), { capture: true, passive: true });

/** Purpose: whether the person has used the page in the last IDLE_AFTER_MS (`now` for tests). */
export function personActive(now = Date.now()): boolean {
  return now - lastInput < IDLE_AFTER_MS;
}

/**
 * Purpose: the `headers` a read the page makes on its own (a poll) spreads into its fetch options: the background
 * header while the person is away from the page, else nothing.
 */
export function backgroundHeaders(): { headers?: Record<string, string> } {
  return personActive() ? {} : { headers: { [BACKGROUND_HEADER]: "1" } };
}

/**
 * Purpose: GET a JSON resource with the session cookie. While the person is away from the page (`personActive`),
 * the request is marked as the page's own, so polls do not keep the session alive.
 */
export async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", ...backgroundHeaders() });
  if (!res.ok) throw await apiError(res, `GET ${path}`);
  return (await res.json()) as T;
}

/**
 * Purpose: an error with a readable message from an API error response (NestJS puts it in `message`), and the
 * message key when the API sends one.
 */
async function apiError(res: Response, what: string): Promise<Error> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return new Error(body.message.join("; "));
    if (body.message) return withApiMsg(new Error(body.message), body);
  } catch {
    // not JSON
  }
  // No JSON answer: most often a reverse proxy's 502/503/504 page. The status tells callers that the server may still be
  // working on the request.
  return Object.assign(new Error(`${what} failed: ${res.status}`), { status: res.status });
}

/**
 * Purpose: whether an error is a reverse proxy giving up on a slow request (504 without the API's JSON), after which
 * the server may still finish the request. A 502 or 503 means the API was not reached (down or restarting), so the
 * request never started.
 */
export function proxyGaveUp(err: unknown): boolean {
  return (err as { status?: unknown } | null)?.status === 504;
}
