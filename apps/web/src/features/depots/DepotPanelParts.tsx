import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { HintButton } from "../../shell/HintButton";
import {
  AngleIcon,
  BusIcon,
  GateBothIcon,
  GateInIcon,
  GateOutIcon,
  HelpIcon,
  LaneIcon,
  TrashIcon,
} from "../../shell/icons";
import { ringArea, ZONE_COLOR, ZONE_KINDS, ZONE_LABEL } from "./model";
import type { GateKind, LaneAngle, Zone } from "./types";

// The depot editor's small parts: a zone's row, the name field, a gate's icon and a section's heading.

const ANGLES: LaneAngle[] = [90, 60, 45];

/** One zone in the panel: kind, bay angle, vehicles per lane, the vehicle the slots are sized for. */
export function ZoneRow({
  zone,
  index,
  vehicles,
  onChange,
  onRemove,
}: {
  zone: Zone;
  index: number;
  vehicles: [string, string][];
  onChange: (z: Zone) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const slots = zone.kind !== "circulation";
  return (
    <li
      className="rounded-lg border border-slate-200 p-2"
      style={{ borderLeft: `4px solid ${ZONE_COLOR[zone.kind]}` }}
    >
      <div className="flex items-center gap-2">
        <span className="text-slate-500">{index + 1}</span>
        <select
          aria-label={t("depot.zoneKind")}
          value={zone.kind}
          onChange={(e) => onChange({ ...zone, kind: e.target.value as Zone["kind"] })}
          className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
        >
          {ZONE_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(ZONE_LABEL[k])}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">{Math.round(ringArea(zone.ring)).toLocaleString()} m²</span>
        <HintButton
          label={t("depot.removeZone", { n: index + 1 })}
          icon={<TrashIcon size={18} />}
          onClick={onRemove}
        />
      </div>
      {slots && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <ZoneField icon={<AngleIcon size={18} />} label={t("depot.angle")}>
            <select
              aria-label={t("depot.angle")}
              title={t("depot.angle")}
              value={zone.angle_deg}
              onChange={(e) => onChange({ ...zone, angle_deg: Number(e.target.value) as LaneAngle })}
              className="rounded border border-slate-300 p-0.5"
            >
              {ANGLES.map((a) => (
                <option key={a} value={a}>
                  {a === 90 ? t("depot.straight") : t("depot.angled", { a })}
                </option>
              ))}
            </select>
          </ZoneField>
          <ZoneField icon={<LaneIcon size={18} />} label={t("depot.perLane")}>
            <select
              aria-label={t("depot.perLane")}
              title={t("depot.perLane")}
              value={zone.vehicles_per_lane ?? ""}
              onChange={(e) =>
                onChange({ ...zone, vehicles_per_lane: e.target.value ? Number(e.target.value) : null })
              }
              className="rounded border border-slate-300 p-0.5"
            >
              <option value="">{t("depot.auto")}</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </ZoneField>
          <ZoneField icon={<BusIcon size={18} />} label={t("depot.sizedFor")}>
            <select
              aria-label={t("depot.sizedFor")}
              title={t("depot.sizedFor")}
              value={zone.vehicle ?? ""}
              onChange={(e) => onChange({ ...zone, vehicle: e.target.value || null })}
              className="min-w-0 rounded border border-slate-300 p-0.5"
            >
              <option value="">{t("depot.longest")}</option>
              {vehicles.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </ZoneField>
        </div>
      )}
    </li>
  );
}

/** Purpose: one of a zone's settings: its icon (named on hover, read out with the field) and its field. */
function ZoneField({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-slate-500" title={label}>
      {icon}
      {children}
    </span>
  );
}

/** How long typing in the name pauses before the name is saved, ms. */
const NAME_PAUSE_MS = 500;

/**
 * Purpose: the depot's name field. What is typed stays in the field and is saved after a short pause, on leaving
 * the field or on Enter: saving each key changed the whole drawing (saved on the device, an undo step, the map and
 * the depot check again), which made typing lag.
 * Inputs: the saved name, what saves a new one, and a place to put what saves a waiting name now (for the panel
 * to save it before it puts the depot back or deletes it).
 */
export function NameInput({
  value,
  onCommit,
  flush,
}: {
  value: string;
  onCommit: (name: string) => void;
  flush: { current: (() => boolean) | null };
}) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The latest values for the pause and for leaving the panel, so the last name typed is not lost.
  const now = useRef({ text, value, onCommit });
  now.current = { text, value, onCommit };
  /** Saves the name typed, if it changed; whether it did. */
  const commit = (): boolean => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const { text: x, value: v, onCommit: f } = now.current;
    if (x === v) return false;
    // Saved: leaving the panel before the new name comes back does not save it again (over a Cancel or Delete).
    now.current.value = x;
    f(x);
    return true;
  };
  flush.current = commit;
  // The name changed elsewhere (undo, someone else): show it, unless a change typed here is still waiting.
  useEffect(() => {
    if (timer.current === undefined) setText(value);
  }, [value]);
  // Leaving the panel saves a name still waiting for its pause.
  useEffect(
    () => () => {
      commit();
      flush.current = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saved once, on leaving
    [],
  );
  return (
    <input
      className="input mt-1 w-full"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        clearTimeout(timer.current);
        timer.current = setTimeout(commit, NAME_PAUSE_MS);
      }}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

/** Purpose: the icon of a gate kind: in, out, or both ways. */
export function GateIcon({ kind, size }: { kind: GateKind; size?: number }) {
  return kind === "entrance" ? (
    <GateInIcon size={size} />
  ) : kind === "exit" ? (
    <GateOutIcon size={size} />
  ) : (
    <GateBothIcon size={size} />
  );
}

/**
 * Purpose: a section's heading with its icon buttons beside it, and its explanation behind an (i) button, so the
 * panel shows names and actions and a planner reads the longer text only when they ask for it.
 */
export function SectionHead({
  title,
  note,
  level = 3,
  children,
}: {
  title: string;
  note?: string;
  level?: 2 | 3;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const H = level === 2 ? "h2" : "h3";
  return (
    <div>
      <div className="flex min-h-10 items-center gap-1">
        <H className={level === 2 ? "text-lg font-semibold" : "font-medium"}>{title}</H>
        {note && (
          <button
            type="button"
            className="icon-btn text-slate-500"
            aria-label={t("depot.about", { section: title })}
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((o) => !o)}
          >
            <HelpIcon size={18} />
          </button>
        )}
        <span className="ms-auto flex flex-wrap justify-end gap-1">{children}</span>
      </div>
      {note && (
        <p id={id} hidden={!open} className="mb-1 text-slate-600">
          {note}
        </p>
      )}
    </div>
  );
}
