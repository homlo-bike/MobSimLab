import { useEffect, useRef, useState } from "react";
import type { LiveLink } from "../collab/live";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { CheckCircleIcon, ErrorIcon, SyncIcon, WarningIcon } from "../shell/icons";
import { anchorOf, Popover } from "../shell/Popover";
import type { Drawings } from "./useDrawings";

/** What the symbol beside the project name shows, worst first. */
export type SaveShown =
  "conflict" | "failed" | "deviceOffline" | "noServer" | "reconnecting" | "retrying" | "saving" | "saved";

/**
 * Purpose: what the symbol shows, from the drawings' save status, the live connection and the device's network.
 * A clash or a refused save needs the person, so it comes first; then a device without a network, then a lost
 * connection to the server, then one coming back, then saves waiting to try again, then saving and saved.
 */
export function saveShown(status: Drawings["status"], link: LiveLink, online: boolean): SaveShown {
  if (status === "conflict") return "conflict";
  if (status === "failed") return "failed";
  if (!online) return "deviceOffline";
  if (link === "down") return "noServer";
  if (link === "reconnecting") return "reconnecting";
  if (status === "offline") return "retrying";
  return status;
}

/**
 * Purpose: the live connection as the symbol shows it. When the server answered a load or a save after the
 * connection went down, the server is there (a proxy that stops the live connection, say), so it counts as up:
 * the symbol never says "No connection" while saves go through.
 */
export function seenLink(link: LiveLink, downSince: number | null, okAt: number): LiveLink {
  if (link !== "down" && link !== "reconnecting") return link;
  return downSince !== null && okAt > downSince ? "up" : link;
}

/** Purpose: when something was saved, as a time today and as a date and time before. */
export function savedWhen(iso: string, language: string, now = new Date()): string {
  const at = new Date(iso);
  const today = at.toDateString() === now.toDateString();
  return today
    ? at.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit", numberingSystem: "latn" })
    : at.toLocaleString(language, { dateStyle: "short", timeStyle: "short", numberingSystem: "latn" });
}

/**
 * Purpose: how the project's drawings and its connection stand, as one symbol beside the project name (green check,
 * grey arrows, yellow warning, red cross), whose label is its hover label and is read out. Pressing it opens the
 * details: the connection, when the project was last saved, the changes kept on this device, and the actions a
 * clash or a failed save needs.
 * Inputs: the drawings, the live connection and since when it is down, whether the device has a network, `onRetry` to send refused saves
 * again, and `pulse`, someone else's save that just loaded here (the check mark pulses in their colour).
 */
export function SaveStatus({
  drawings,
  link: liveLink,
  downSince,
  online,
  onRetry,
  pulse,
}: {
  drawings: Drawings;
  link: LiveLink;
  /** Since when the live connection is not up, ms; null while it is up. */
  downSince: number | null;
  online: boolean;
  onRetry: () => void;
  pulse: { text: string; colour: string } | null;
}) {
  const { t, tn, language } = useI18n();
  const [at, setAt] = useState<ReturnType<typeof anchorOf> | null>(null);
  // Changes kept on this device came back on opening: say so for a while.
  const [restoredNote, setRestoredNote] = useState(false);
  useEffect(() => {
    if (!drawings.restored) return;
    setRestoredNote(true);
    const timer = setTimeout(() => setRestoredNote(false), 10_000);
    return () => clearTimeout(timer);
  }, [drawings.restored]);

  const link = seenLink(liveLink, downSince, drawings.okAt);
  const shown = saveShown(drawings.status, link, online);
  const savedAt = drawings.savedAt ? savedWhen(drawings.savedAt, language) : null;
  const label =
    restoredNote && (shown === "saved" || shown === "saving")
      ? t("save.restored")
      : {
          conflict: t("save.conflictShort"),
          failed: t("save.notSaved"),
          deviceOffline: t("save.deviceOfflineShort"),
          noServer: t("save.noConnection"),
          reconnecting: t("save.reconnecting"),
          retrying: t("save.notSavedYet"),
          saving: t("save.saving"),
          saved: savedAt ? t("save.savedAt", { time: savedAt }) : t("save.saved"),
        }[shown];

  // The connection, in a sentence for the details and the screen reader.
  const connection = !online
    ? t("save.deviceOffline")
    : link === "down"
      ? t("save.noServer")
      : link === "reconnecting"
        ? t("save.reconnecting")
        : link === "up"
          ? t("save.connected")
          : null;
  // The changes: saved, saving, waiting to try again, or refused.
  const changes =
    drawings.status === "failed"
      ? t("save.failed", { error: drawings.error ?? "" })
      : drawings.status === "conflict"
        ? t("save.conflictShort")
        : drawings.status === "offline"
          ? t("save.offline")
          : drawings.status === "saving"
            ? t("save.saving")
            : savedAt
              ? t("save.savedAt", { time: savedAt })
              : t("save.saved");
  // Changes the server does not have yet are kept on this device while the connection is away.
  const away =
    shown === "deviceOffline" || shown === "noServer" || shown === "reconnecting" || shown === "retrying";
  // …unless the device refused them (a full disk, a private window): then say so, so nobody closes the page.
  const kept =
    drawings.pending > 0 && away
      ? tn(drawings.keptOnDevice ? "save.kept" : "save.notKept", drawings.pending)
      : null;
  const spoken = [label, shown === "failed" ? changes : null, kept].filter(Boolean).join(" · ");

  const icon =
    shown === "failed" || shown === "deviceOffline" || shown === "noServer" ? (
      <ErrorIcon />
    ) : shown === "conflict" || shown === "retrying" ? (
      <WarningIcon />
    ) : shown === "saving" || shown === "reconnecting" ? (
      <span className={shown === "reconnecting" ? "inline-flex motion-safe:animate-spin" : "inline-flex"}>
        <SyncIcon />
      </span>
    ) : (
      <CheckCircleIcon />
    );
  const colour =
    shown === "failed" || shown === "deviceOffline" || shown === "noServer" || shown === "conflict"
      ? "text-red-600"
      : shown === "retrying"
        ? "text-amber-500"
        : shown === "saving" || shown === "reconnecting"
          ? "text-slate-400"
          : "text-green-600";
  const pulsing = pulse && shown === "saved" && !restoredNote;
  // Saves waiting after a failure can go now; others are on their way anyway.
  const canRetry = drawings.status === "failed" || (drawings.status === "offline" && online);

  return (
    <>
      <button
        type="button"
        aria-label={pulsing ? pulse.text : label}
        aria-haspopup="dialog"
        aria-expanded={Boolean(at)}
        data-tour="save"
        data-save-status={shown}
        data-testid={pulsing ? "live-changed" : "save-status"}
        className={`icon-btn relative shrink-0 ${pulsing ? "" : colour}`}
        style={pulsing ? { color: pulse.colour } : undefined}
        onClick={(e) => setAt(at ? null : anchorOf(e.currentTarget))}
      >
        {pulsing && (
          <span
            aria-hidden="true"
            className="absolute inset-2 rounded-full opacity-40 motion-safe:animate-ping"
            style={{ backgroundColor: pulse.colour }}
          />
        )}
        <span className="relative inline-flex">{icon}</span>
      </button>
      <span role="status" className="sr-only">
        {pulsing ? pulse.text : spoken}
      </span>
      {at && (
        <Popover at={at} align="right" label={t("save.details")} onClose={() => setAt(null)}>
          <SaveDetails
            connection={connection}
            changes={changes}
            kept={kept}
            discarded={drawings.discarded.map((d) => ({
              label: t("save.bringBack", {
                drawing: t(`drawing.${d.kind}` as MessageKey),
                time: savedWhen(new Date(d.at).toISOString(), language),
              }),
              disabled: !drawings.canBringBack(d),
              run: () => {
                drawings.bringBack(d);
                setAt(null);
              },
            }))}
            clash={
              drawings.clash
                ? t("save.conflict", {
                    who: drawings.clash.by ?? t("save.someone"),
                    drawing: t(`drawing.${drawings.clash.kind}` as MessageKey),
                  })
                : null
            }
            onKeepMine={() => {
              drawings.keepMine();
              setAt(null);
            }}
            onTakeTheirs={() => {
              drawings.takeTheirs();
              setAt(null);
            }}
            onRetry={
              canRetry
                ? () => {
                    if (drawings.status === "failed") onRetry();
                    else drawings.resume();
                    setAt(null);
                  }
                : null
            }
          />
        </Popover>
      )}
    </>
  );
}

/** The details the save symbol opens: the connection, the changes, and the actions they need. */
function SaveDetails({
  connection,
  changes,
  kept,
  discarded,
  clash,
  onKeepMine,
  onTakeTheirs,
  onRetry,
}: {
  connection: string | null;
  changes: string;
  kept: string | null;
  /**
   * Changes dropped with Use theirs that can be brought back, as their button labels and actions (disabled while
   * their drawing has a clash to settle first).
   */
  discarded: { label: string; disabled: boolean; run: () => void }[];
  clash: string | null;
  onKeepMine: () => void;
  onTakeTheirs: () => void;
  onRetry: (() => void) | null;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  // Without a button to focus, the details themselves take the focus, so Escape closes them.
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="w-[min(20rem,calc(100vw-2rem))] outline-none"
      data-testid="save-details"
    >
      <div className="px-3 pt-2 pb-1 font-semibold">{t("save.details")}</div>
      <dl className="m-0 px-3 pb-2 text-sm">
        {connection && (
          <>
            <dt className="caps pt-1">{t("save.connection")}</dt>
            <dd className="m-0 break-words" data-testid="save-connection">
              {connection}
            </dd>
          </>
        )}
        <dt className="caps pt-2">{t("save.changes")}</dt>
        <dd className="m-0 break-words" data-testid="save-changes">
          {changes}
          {kept && <span className="block pt-1 text-slate-600">{kept}</span>}
        </dd>
      </dl>
      {clash && <p className="m-0 px-3 pb-1 text-sm break-words">{clash}</p>}
      {clash && (
        <>
          <button type="button" role="menuitem" className="menu-item" onClick={onTakeTheirs}>
            {t("save.takeTheirs")}
          </button>
          <button type="button" role="menuitem" className="menu-item" onClick={onKeepMine}>
            {t("save.keepMine")}
          </button>
        </>
      )}
      {onRetry && (
        <button type="button" role="menuitem" className="menu-item" onClick={onRetry}>
          <SyncIcon />
          {t("save.retry")}
        </button>
      )}
      {discarded.length > 0 && (
        <div role="group" aria-labelledby="save-discarded" data-testid="save-discarded">
          <div id="save-discarded" className="caps px-3 pt-2 pb-1 text-sm">
            {t("save.discarded")}
          </div>
          {discarded.map((d, i) => (
            <button
              key={`${i}:${d.label}`}
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={d.disabled}
              onClick={d.run}
            >
              {d.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
