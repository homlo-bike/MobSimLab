import { useEngineText } from "../../i18n/engine";
import { type Translate, useI18n } from "../../i18n/i18n";
import { HintButton } from "../../shell/HintButton";
import { TrashIcon } from "../../shell/icons";
import type { MessageKey } from "../../i18n/messages";
import { cleanFeatures, STATION_FEATURES, SymbolPicker } from "../stations/features";
import { formatLength } from "./geojson";
import type { PanelActions, StopBuild } from "./LinePanel";
import { Section } from "./panelParts";
import type { LineView, PointKind, StopDesign } from "./types";

const KINDS: { id: PointKind; label: MessageKey; title: MessageKey }[] = [
  { id: "via", label: "street.kind.via", title: "street.kind.viaTitle" },
  { id: "stop", label: "street.kind.stop", title: "street.kind.stopTitle" },
  { id: "end_stop", label: "street.kind.end_stop", title: "street.kind.endTitle" },
];

/**
 * Purpose: the Points section of the line panel: each point with its number, name and leg length, what the
 * engine says about it, and for the open point its name, facilities, sidewalk, bay design, loading areas,
 * length, kerb height, kind and Delete; then Optimise and Clear line.
 * Inputs: the line's view, the open point's id, the line colour, the panel's actions, and the stops'
 * facilities, length and kerb height, and loading areas by point id. Output: the section.
 */
export function LinePoints({
  view,
  selected,
  color,
  actions: a,
  stopFeatures,
  stopBuild,
  stopAreas,
  defaultAreas,
}: {
  view: LineView;
  selected: number | null;
  color: string;
  actions: PanelActions;
  stopFeatures?: Record<number, string[]>;
  stopBuild?: Record<number, StopBuild>;
  stopAreas?: Record<number, number>;
  defaultAreas?: number;
}) {
  const { t } = useI18n();
  const engineText = useEngineText();
  return (
    <Section title={t("street.points")}>
      {view.points.length === 0 && <p className="text-slate-600">{t("street.noPoints")}</p>}
      <ol className="flex flex-col">
        {view.points.map((p) => {
          const leg = view.legs[p.seq];
          const sel = p.id === selected;
          return (
            <li key={p.id} className={`rounded px-1 py-1 ${sel ? "bg-amber-50 ring-1 ring-amber-400" : ""}`}>
              <div
                className="flex cursor-pointer items-center gap-2"
                onClick={() => a.select(sel ? null : p.id)}
              >
                {p.kind === "via" ? (
                  <span className="flex h-5 w-5 items-center justify-center">
                    <span
                      className="h-3 w-3 rounded-full border-2"
                      style={{ borderColor: p.status === "error" ? "#dc2626" : color }}
                    />
                  </span>
                ) : (
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded text-xs font-bold text-white"
                    style={{ background: p.status === "error" ? "#dc2626" : color }}
                  >
                    {p.seq + 1}
                  </span>
                )}
                <span className={`flex-1 truncate ${p.kind === "via" ? "text-slate-500" : ""}`}>
                  {p.kind === "via" ? t("street.viaN", { n: p.seq + 1 }) : p.name}
                </span>
                {p.kind === "end_stop" && (
                  <span className="rounded-full border border-slate-300 px-1.5 text-xs text-slate-500">
                    {t("street.end")}
                  </span>
                )}
                {leg && (
                  <span
                    className="font-mono text-xs"
                    style={{
                      color:
                        leg.status === "ok" ? "#64748b" : leg.status === "warning" ? "#d97706" : "#dc2626",
                    }}
                  >
                    → {formatLength(leg.length_m)}
                  </span>
                )}
              </div>
              {p.status === "error" && p.message && (
                <p className="ps-7 text-xs text-red-700" role="note">
                  {engineText({ text: p.message, msg: p.message_msg })}
                </p>
              )}
              {p.status === "warning" && p.message && (
                <p className="ps-7 text-xs text-amber-700" role="note">
                  {engineText({ text: p.message, msg: p.message_msg })}
                </p>
              )}
              {leg?.status === "warning" && leg.setup_detour && leg.message && (
                <p className="ps-7 text-xs text-amber-700" role="note">
                  {engineText({ text: leg.message, msg: leg.message_msg })}
                </p>
              )}
              {leg?.status === "error" && leg.message && (
                <p className="ps-7 text-xs text-red-700" role="note">
                  {engineText({ text: leg.message, msg: leg.message_msg })}
                </p>
              )}
              {sel && (
                <div className="mt-1 flex flex-col gap-1 ps-7">
                  {p.kind !== "via" && (
                    <input
                      aria-label={t("street.pointName", { n: p.seq + 1 })}
                      className="rounded border border-slate-300 px-1 py-0.5"
                      defaultValue={p.name}
                      key={p.name}
                      onBlur={(e) => e.target.value !== p.name && a.setPointName(p.id, e.target.value)}
                    />
                  )}
                  {p.kind !== "via" && (
                    <SymbolPicker
                      options={STATION_FEATURES}
                      value={cleanFeatures(stopFeatures?.[p.id])}
                      label={t("station.features")}
                      onChange={(f) => a.setPointFeatures(p.id, f)}
                      t={t}
                    />
                  )}
                  {p.kind !== "via" && <StopSide id={p.id} actions={a} t={t} />}
                  {p.kind !== "via" && (
                    <label className="flex items-center gap-2 text-xs text-slate-600">
                      {t("street.stopDesign")}
                      <select
                        className="rounded border border-slate-300 bg-white p-0.5"
                        value={p.design ?? "curbside"}
                        onChange={(e) => a.setDesign(p.id, e.target.value as StopDesign)}
                      >
                        <option value="curbside">{t("street.stopDesign.curbside")}</option>
                        <option value="bay">{t("street.stopDesign.bay")}</option>
                      </select>
                    </label>
                  )}
                  {p.kind !== "via" && (
                    <label className="flex items-center gap-2 text-xs text-slate-600">
                      {t("street.loadingAreas")}
                      <input
                        type="number"
                        min={1}
                        max={9}
                        step={1}
                        className="w-14 rounded border border-slate-300 px-1 py-0.5"
                        placeholder={String(defaultAreas ?? 1)}
                        title={t("street.loadingAreasHelp")}
                        defaultValue={stopAreas?.[p.id] ?? ""}
                        key={`${p.id}:${stopAreas?.[p.id] ?? ""}`}
                        onBlur={(e) => {
                          const n = Math.round(Number(e.target.value));
                          a.setPointAreas(p.id, e.target.value !== "" && n >= 1 ? Math.min(9, n) : null);
                        }}
                      />
                    </label>
                  )}
                  {p.kind !== "via" && (
                    <StopBuildField
                      id={p.id}
                      field="length_m"
                      label={t("street.stopLength")}
                      help={t("street.stopLengthHelp")}
                      max={200}
                      value={stopBuild?.[p.id]?.length_m}
                      actions={a}
                    />
                  )}
                  {p.kind !== "via" && (
                    <StopBuildField
                      id={p.id}
                      field="kerb_height_mm"
                      label={t("street.kerbHeight")}
                      help={t("street.kerbHeightHelp")}
                      max={1500}
                      value={stopBuild?.[p.id]?.kerb_height_mm}
                      actions={a}
                    />
                  )}
                  <div className="flex items-center gap-1">
                    <span role="group" aria-label={t("street.pointKind", { n: p.seq + 1 })} className="flex">
                      {KINDS.map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          title={t(k.title)}
                          aria-pressed={p.kind === k.id}
                          onClick={() => a.setKind(p.id, k.id)}
                          className={`border border-slate-300 px-1.5 py-0.5 text-xs first:rounded-s last:rounded-e ${p.kind === k.id ? "bg-slate-800 text-white" : "bg-white"}`}
                        >
                          {t(k.label)}
                        </button>
                      ))}
                    </span>
                    <span className="ms-auto">
                      <HintButton
                        label={t("street.deletePoint", { n: p.seq + 1 })}
                        icon={<TrashIcon size={16} />}
                        className="icon-btn text-slate-500 hover:text-red-700"
                        onClick={() => a.deletePoint(p.id)}
                      />
                    </span>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {view.points.length > 1 && <p className="ps-7 text-xs text-slate-500">↺ {t("street.backTo1")}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100 disabled:opacity-40"
          disabled={view.points.length < 2}
          onClick={a.optimise}
          title={t("street.optimiseTitle")}
        >
          {t("street.optimise")}
        </button>
        <HintButton
          label={t("street.clearLine")}
          icon={<TrashIcon size={18} />}
          className="icon-btn ms-auto text-red-700 disabled:opacity-40"
          disabled={view.points.length === 0}
          onClick={a.clear}
        />
      </div>
    </Section>
  );
}

/**
 * Purpose: the sidewalk a stop is served from: what serving it from the other one would add or save, and a
 * button to switch (a stop on the far kerb of a side street can force a loop round the block).
 */
function StopSide({ id, actions: a, t }: { id: number; actions: PanelActions; t: Translate }) {
  const cost = a.sideCost(id);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
      {cost !== null && Math.abs(cost) >= 5 && (
        <span className={cost < 0 ? "text-amber-800" : ""}>
          {t(cost < 0 ? "street.sideSaves" : "street.sideAdds", { length: formatLength(Math.abs(cost)) })}
        </span>
      )}
      <button
        type="button"
        className="rounded border border-slate-300 bg-white px-1.5 py-0.5"
        onClick={() => a.switchSide(id)}
      >
        {t("street.sideSwitch")}
      </button>
    </div>
  );
}

/** Purpose: a number field for a stop's length or kerb height; empty clears it. */
function StopBuildField({
  id,
  field,
  label,
  help,
  max,
  value,
  actions,
}: {
  id: number;
  field: keyof StopBuild;
  label: string;
  help: string;
  max: number;
  value: number | undefined;
  actions: PanelActions;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-600">
      {label}
      <input
        type="number"
        min={0}
        max={max}
        step={1}
        className="w-16 rounded border border-slate-300 px-1 py-0.5"
        title={help}
        defaultValue={value ?? ""}
        key={`${id}:${value ?? ""}`}
        onBlur={(e) => {
          const n = Math.round(Number(e.target.value));
          actions.setPointBuild(id, field, e.target.value !== "" && n >= 0 ? Math.min(max, n) : null);
        }}
      />
    </label>
  );
}
