import { useEffect, useRef, useState } from "react";
import { peerColor, type Saved, useDeviceOnline, useLive } from "../collab/live";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import type { ProjectsApi } from "../projects/api";
import { DRAWING_KINDS, type DrawingKind } from "../projects/drawings";
import { STATIC_VIEWER } from "../static/mode";
import type { Drawings } from "./useDrawings";

/**
 * Purpose: the open project's live connection and what follows from it for the drawings. Who else has the project
 * open and where, and the drawings they save, over one WebSocket (10 §1.2); the device's network; saves waiting
 * to try again going at once when both are back; the save check mark's pulse when someone else's drawing loaded
 * here; the saves missed while the connection was down; and a refused save sent once more on a new session. Inputs: the API client (a new one is a new session),
 * the project, whether it has loaded, the drawings as the scenario shown has them and the whole drawings.
 * Output: the live connection, whether the device is online and the pulse's note. Side effects: tells the drawings
 * of saves made elsewhere, resumes and retries saves.
 */
export function useLiveProject({
  api,
  projectId,
  open,
  drawings,
  allDrawings,
}: {
  api: ProjectsApi;
  projectId: string;
  /** The project has loaded. */
  open: boolean;
  drawings: Drawings;
  allDrawings: Drawings;
}) {
  const { t } = useI18n();
  // Who saved each kind last, for the colour of the check mark's pulse.
  const savedBy = useRef(new Map<string, string | null>());
  const onSaved = (x: Saved) => {
    if (!DRAWING_KINDS.has(x.kind as DrawingKind)) return;
    savedBy.current.set(x.kind, x.by?.id ?? null);
    // A save an agent made names the agent and the person it works for.
    const who = x.agent
      ? t("live.agentFor", { client: x.agent.client, name: x.by?.displayName || t("save.someone") })
      : (x.by?.displayName ?? null);
    drawings.remoteSaved(x.kind as DrawingKind, x.version, who);
  };
  // Saves made while the connection was down were never told: what the server has now says which to load.
  const onVersions = (versions: Record<string, number>) => {
    for (const [kind, v] of Object.entries(versions))
      if (v > (allDrawings.versionOf(kind as DrawingKind) ?? 0)) savedBy.current.set(kind, null);
    allDrawings.serverVersions(versions);
  };
  const live = useLive(projectId, !STATIC_VIEWER && open, onSaved, undefined, onVersions);
  // The device's network, which the save symbol shows at once; once it and the server are back, saves waiting to
  // try again go at once.
  const online = useDeviceOnline();
  const resume = useRef(allDrawings.resume);
  resume.current = allDrawings.resume;
  useEffect(() => {
    if (online && live.link === "up") resume.current();
  }, [online, live.link]);
  // Someone else's drawing loaded here: the save check mark pulses for a few seconds in that person's colour, so a
  // tool opening again is no surprise. Its tooltip and the screen reader say who saved what.
  const [changedNote, setChangedNote] = useState<{ text: string; colour: string } | null>(null);
  useEffect(() => {
    const c = drawings.changed;
    if (!c) return;
    const by = savedBy.current.get(c.kind);
    setChangedNote({
      colour: by ? peerColor(by) : "#0284c7",
      text: t("live.changed", {
        who: c.by ?? t("save.someone"),
        // Not every kind has a name of its own.
        drawing:
          t(`drawing.${c.kind}` as MessageKey) === `drawing.${c.kind}`
            ? t("live.otherData")
            : t(`drawing.${c.kind}` as MessageKey),
      }),
    });
    const timer = window.setTimeout(() => setChangedNote(null), 5000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change loaded
  }, [drawings.changed]);
  // A new session (Try again after a refused save loads it) sends what was refused once more.
  const firstApi = useRef(api);
  useEffect(() => {
    if (api !== firstApi.current && drawings.status === "failed") drawings.retry();
    firstApi.current = api;
    // Only a new API client (a new CSRF token) is a reason to try again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new API client (a new CSRF token) is a reason to try again
  }, [api]);
  return { live, online, changedNote };
}
