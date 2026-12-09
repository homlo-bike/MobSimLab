import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { updateChangeover } from "./doc";
import { RAIL_MODES } from "./modes";
import { input, Remove, Row, Section } from "./panelControls";
import type { RailPanelProps as Props } from "./railPanelTypes";
import { trainsFor } from "./serviceLines";
import type { Changeover, RailMode } from "./types";

/**
 * Purpose: inspector of one system changeover point: the railway systems that join there, its name, and which
 * railway systems and vehicles may pass from one system to the other.
 */
export function ChangeoverInspector({ c, doc, view, actions: a }: Props & { c: Changeover }) {
  const { t } = useI18n();
  const issueText = useEngineText();
  const vehiclesOff = useVehiclesOff();
  const set = (f: (x: Changeover) => Changeover) => a.setDoc(updateChangeover(doc, c.id, f));
  const joins = view.changeovers?.find((x) => x.id === c.id)?.joins ?? [];
  const notes = view.issues.filter((i) => i.ref_id === c.id);
  const modeName = (m: RailMode) => t(RAIL_MODES.find((x) => x.id === m)?.label ?? "mode.tram");
  const allowed = c.modes ?? [];
  // The systems to choose from: those that join here, and any chosen before the tracks changed.
  const offered = RAIL_MODES.map((m) => m.id).filter((m) => joins.includes(m) || allowed.includes(m));
  // Vehicles of the systems that may pass: those ticked, else every system that joins here.
  const passing = allowed.length ? allowed : joins;
  const chosen = c.vehicles ?? [];
  const seen = new Set<string>();
  const vehicles = passing
    .flatMap((m) => usedVehicles(trainsFor(m), vehiclesOff))
    .filter((v) => passing.includes(v.mode) && !seen.has(v.id) && seen.add(v.id));
  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  return (
    <Section title={c.name || t("rail.changeover")}>
      {joins.length > 0 && (
        <p className="text-xs text-slate-600">
          {t("rail.changeover.joins", { modes: joins.map(modeName).join(" · ") })}
        </p>
      )}
      {notes.map((i, k) => (
        <p
          key={k}
          className={`text-xs ${i.severity === "error" ? "text-red-700" : i.severity === "warning" ? "text-amber-700" : "text-slate-600"}`}
        >
          {issueText(i)}
        </p>
      ))}
      <Row label={t("rail.name")}>
        <input
          aria-label={t("rail.changeover.name")}
          value={c.name}
          onChange={(e) => set((x) => ({ ...x, name: e.target.value }))}
          className={input}
        />
      </Row>
      {offered.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-slate-700">{t("rail.changeover.modes")}</legend>
          {offered.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allowed.includes(m)}
                onChange={(e) => set((x) => ({ ...x, modes: toggle(x.modes ?? [], m, e.target.checked) }))}
              />
              {modeName(m)}
            </label>
          ))}
          <p className="text-xs text-slate-500">{t("rail.changeover.modesHint")}</p>
        </fieldset>
      )}
      {passing.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-slate-700">{t("rail.changeover.vehicles")}</legend>
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {vehicles.map((v) => (
              <label key={v.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={chosen.includes(v.id)}
                  onChange={(e) =>
                    set((x) => ({ ...x, vehicles: toggle(x.vehicles ?? [], v.id, e.target.checked) }))
                  }
                />
                <span className="truncate" title={v.name}>
                  {v.name}
                </span>
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500">{t("rail.changeover.vehiclesHint")}</p>
        </fieldset>
      )}
      <Remove what={t("rail.deleteChangeover")} onClick={() => a.remove(c.id)} />
    </Section>
  );
}
