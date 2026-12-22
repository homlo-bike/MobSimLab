import { useMemo } from "react";
import { hasMessage, type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { fmtM } from "./modes";
import { Row } from "./panelControls";
import { accessRules } from "./platformAccess";
import { lineMode, trainById, trainsFor } from "./serviceLines";
import { type FitReason, parseSupply, railInfra, trainFits } from "./trainFit";
import type { Network, RailMode, RailView, ServiceLine } from "./types";

const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";

/**
 * The train of a service line: the list offers only the trains of the line's mode that fit its railway
 * (gauge, power supply, platform length); a line under it says how many were left out and why. The train
 * already chosen stays in the list when it no longer fits, with a warning: it is never changed silently.
 */
export function TrainPicker({
  doc,
  view,
  line: l,
  designValues,
  onChoose,
}: {
  doc: Network;
  view: RailView;
  line: ServiceLine;
  designValues: Readonly<Record<string, number>> | null;
  onChoose: (id: string) => void;
}) {
  const { t, tn } = useI18n();
  const vehiclesOff = useVehiclesOff();
  const mode = lineMode(doc, l);
  const train = trainById(l.vehicle);
  // The line's way along the tracks changes only with the tracks, its stops and the build, not with its
  // timetable: worked out again only then.
  const { tracks, switches, stations, mode: docMode } = doc;
  const stops = l.stations;
  const infra = useMemo(
    () =>
      railInfra(
        { tracks, switches, stations, mode: docMode } as Network,
        { stations: stops } as ServiceLine,
        view,
      ),
    [tracks, switches, stations, docMode, stops, view],
  );
  const fits = useMemo(() => {
    const ofMode = trainsFor(mode);
    const used = usedVehicles(ofMode, vehiclesOff, l.vehicle);
    const all = trainFits(doc, l, used, infra, (m) => accessRules(designValues, m), view.stations);
    return { all, off: ofMode.length - used.length };
  }, [doc, l, mode, vehiclesOff, view.stations, infra, designValues]);
  const fitting = fits.all.filter((f) => !f.reasons.length);
  const hidden = fits.all.filter((f) => f.reasons.length);
  const unchecked = fitting.filter((f) => f.unchecked.length);
  // The chosen train, judged too when it is of another mode than the line's.
  const current = useMemo(() => {
    if (!train) return null;
    const own = fits.all.find((f) => f.train.id === train.id);
    if (own) return own;
    const f = trainFits(doc, l, [train], infra, (m) => accessRules(designValues, m), view.stations)[0]!;
    // A train of another mode, where the catalogue has trains of the line's own.
    const other = train.mode !== mode && trainsFor(mode).some((x) => x.mode === mode);
    return other
      ? { ...f, reasons: [{ kind: "mode", train: train.mode, line: mode } as const, ...f.reasons] }
      : f;
  }, [fits, train, doc, l, mode, infra, designValues, view.stations]);
  const currentMisfit = current && current.reasons.length ? current : null;
  const listed = current && !fitting.includes(current) ? [current, ...fitting] : fitting;

  return (
    <>
      <Row label={t("rail.line.train")}>
        <select
          aria-label={t("rail.line.train")}
          aria-describedby={hidden.length || fits.off ? `train-fit-${l.id}` : undefined}
          value={l.vehicle}
          onChange={(e) => onChoose(e.target.value)}
          className={`${field} min-w-0 max-w-56`}
        >
          {!train && <option value="">{t("rail.line.chooseTrain")}</option>}
          {listed.map((f) => (
            <option key={f.train.id} value={f.train.id}>
              {f.reasons.length ? `⚠ ${f.train.name}` : f.train.name}
            </option>
          ))}
        </select>
      </Row>
      {currentMisfit && (
        <p className="text-xs text-red-800" role="status" data-testid="train-misfit">
          ⚠ {t("rail.fit.current", { name: currentMisfit.train.name })}{" "}
          {currentMisfit.reasons.map((r) => reasonText(t, r)).join(" ")}
        </p>
      )}
      {(hidden.length > 0 || fits.off > 0 || unchecked.length > 0) && (
        <details
          id={`train-fit-${l.id}`}
          className="text-xs text-slate-600"
          data-testid="train-fit"
          open={fitting.length === 0 || undefined}
        >
          <summary className="cursor-pointer select-none">
            {fitting.length === 0
              ? t("rail.fit.none")
              : [
                  hidden.length ? tn("rail.fit.hidden", hidden.length) : null,
                  fits.off ? tn("rail.fit.off", fits.off) : null,
                  !hidden.length && !fits.off ? tn("rail.fit.unchecked", unchecked.length) : null,
                ]
                  .filter(Boolean)
                  .join(" ")}
          </summary>
          {hidden.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 ps-4">
              {hidden.map((f) => (
                <li key={f.train.id}>
                  <span className="font-medium text-slate-800">{f.train.name}</span>
                  {": "}
                  {f.reasons.map((r) => reasonText(t, r)).join(" ")}
                </li>
              ))}
            </ul>
          )}
          {fits.off > 0 && <p className="mt-1">{t("rail.fit.offHint")}</p>}
          {unchecked.length > 0 && (
            <p className="mt-1">
              {t("rail.fit.uncheckedList", { names: unchecked.map((f) => f.train.name).join(", ") })}
            </p>
          )}
        </details>
      )}
    </>
  );
}

/** Purpose: a supply system in words: "25 kV 50 Hz overhead", "750 V DC third rail". */
export function supplyText(t: Translate, id: string): string {
  const s = parseSupply(id);
  if (!s) return id;
  const kind = t(s.kind === "ocl" ? "rail.power.overhead" : "rail.power.third_rail").toLowerCase();
  if (s.volts === null) return kind;
  const volts = s.volts >= 1000 ? `${s.volts / 1000} kV` : `${s.volts} V`;
  const current = s.current === "dc" ? "DC" : `${s.current} Hz`;
  return t("rail.fit.system", { voltage: `${volts} ${current}`, kind });
}

/** Purpose: a rail mode's name ("Regional rail", "Intercity"). */
function modeName(t: Translate, m: RailMode): string {
  const own = `rail.mode.${m}`;
  return t((hasMessage(own) ? own : `mode.${m}`) as MessageKey);
}

/** Purpose: why a train does not fit, in words. */
export function reasonText(t: Translate, r: FitReason): string {
  switch (r.kind) {
    case "mode":
      return t("rail.fit.mode", { train: modeName(t, r.train), line: modeName(t, r.line) });
    case "length":
      return t("rail.fit.length", {
        name: r.station,
        platform: fmtM(r.platform_m),
        needed: fmtM(r.needed_m),
      });
    case "gauge":
      return t("rail.fit.gauge", { gauge: r.train_mm, line: r.line_mm.join(" / ") });
    case "unpowered":
      return t("rail.fit.unpowered");
    case "supply":
      return t("rail.fit.supply", {
        train: r.train.map((s) => supplyText(t, s)).join(", "),
        line: r.line.map((s) => supplyText(t, s)).join(", "),
      });
  }
}
