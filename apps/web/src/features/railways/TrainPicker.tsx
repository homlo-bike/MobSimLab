import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { hasMessage, type Translate, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { BoltIcon, ChevronDownIcon, GaugeIcon, PlatformLengthIcon, StepIcon } from "../../shell/icons";
import { usedVehicles } from "../../workspace/preferences";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { fmtM } from "./modes";
import { accessRules } from "./platformAccess";
import { lineMode, trainById, trainsFor } from "./serviceLines";
import {
  CHECKS,
  type CheckId,
  type CheckStatus,
  checkOf,
  type FitNote,
  type FitReason,
  parseSupply,
  railInfra,
  type TrainFit,
  trainFits,
} from "./trainFit";
import type { Network, RailMode, RailView, ServiceLine } from "./types";

const ICON: Record<CheckId, (p: { size?: number }) => ReactNode> = {
  gauge: GaugeIcon,
  power: BoltIcon,
  length: PlatformLengthIcon,
  step: StepIcon,
};

/** Colour of a check's icon: green fits, amber inconvenient, red does not fit, grey not checked. */
/** A mark on the icon for each state, so it does not rest on colour alone (WCAG 1.4.1). */
const MARK: Record<CheckStatus, string | null> = { ok: null, warn: "!", bad: "×", unknown: "?" };

const TONE: Record<CheckStatus, string> = {
  ok: "bg-green-100 text-green-700",
  warn: "bg-amber-100 text-amber-700",
  bad: "bg-red-100 text-red-700",
  unknown: "bg-slate-100 text-slate-500",
};

/**
 * The train of a service line. The list offers the trains of the line's mode that fit its railway, each with
 * four icons (track gauge, power supply, platform length, boarding step) coloured by how it meets them; the
 * trains that do not fit follow under a divider and cannot be chosen. The highlighted train's problems show
 * at the foot of the list. The train already chosen stays chosen when it no longer fits, with a warning: it
 * is never changed silently.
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
  const fitting = fits.all.filter((f) => !f.reasons.length);
  const left = fits.all.filter((f) => f.reasons.length);
  if (current && !fits.all.includes(current)) (current.reasons.length ? left : fitting).unshift(current);
  const options = [...fitting, ...left];

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    const at = current ? options.indexOf(current) : 0;
    setActive(Math.max(0, at));
    setOpen(true);
    requestAnimationFrame(() => list.current?.focus());
  };
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const choose = (f: TrainFit) => {
    if (f.reasons.length && f !== current) return;
    onChoose(f.train.id);
    close();
  };
  const onButtonKey = (e: KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const move: Record<string, number> = {
      ArrowDown: Math.min(last, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: last,
    };
    if (e.key in move) {
      e.preventDefault();
      setActive(move[e.key]!);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") setOpen(false);
  };

  const misfit = current && current.reasons.length ? current : null;
  const focus = options[active];
  return (
    <>
      {/* Not a <label> row: a click in the list would reach the button through the label and reopen it. */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-slate-700">{t("rail.line.train")}</span>
        <div ref={box} className="relative min-w-0 max-w-64 flex-1">
          <button
            ref={button}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-label={t("rail.line.train")}
            onClick={() => (open ? close() : show())}
            onKeyDown={onButtonKey}
            className={`flex min-h-11 w-full items-center gap-2 rounded border bg-slate-50 px-2 py-1 text-start ${
              misfit ? "border-red-400" : "border-slate-300"
            }`}
            data-testid="train-button"
            data-vehicle={current?.train.id ?? ""}
          >
            <span className="min-w-0 flex-1 truncate">
              {current?.train.name ?? t("rail.line.chooseTrain")}
            </span>
            {current && <Checks t={t} fit={current} />}
            <ChevronDownIcon size={16} />
          </button>
          {open && (
            <div
              className="absolute end-0 top-full z-20 mt-1 overflow-hidden rounded border border-slate-300 bg-white shadow-lg"
              style={{ width: "max(100%, min(20rem, 90vw))" }}
            >
              <ul
                ref={list}
                id={`${id}-list`}
                role="listbox"
                tabIndex={-1}
                aria-label={t("rail.line.train")}
                aria-activedescendant={focus ? `${id}-${active}` : undefined}
                onKeyDown={onListKey}
                className="max-h-72 overflow-auto outline-none"
              >
                {options.map((f, i) => {
                  const out = f.reasons.length > 0;
                  return (
                    <li key={f.train.id} role="presentation">
                      {out && i === fitting.length && (
                        <div className="border-t border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600">
                          {t("rail.fit.group", { count: left.length })}
                        </div>
                      )}
                      <div
                        id={`${id}-${i}`}
                        data-index={i}
                        role="option"
                        aria-selected={f === current}
                        aria-disabled={out && f !== current ? true : undefined}
                        onPointerEnter={() => setActive(i)}
                        onClick={() => choose(f)}
                        className={`flex min-h-11 cursor-pointer items-center gap-2 border-t border-slate-100 px-2 ${
                          i === active ? "bg-blue-50" : ""
                        } ${out ? "text-slate-500" : ""}`}
                      >
                        <span className="line-clamp-2 min-w-0 flex-1 py-1 break-words">{f.train.name}</span>
                        <Checks t={t} fit={f} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {(focus && problems(focus).length > 0) || fits.off > 0 ? (
                <div className="space-y-0.5 border-t border-slate-200 px-2 py-1 text-xs" aria-live="polite">
                  {focus && <Problems t={t} fit={focus} />}
                  {fits.off > 0 && <p className="text-slate-600">{tn("rail.fit.off", fits.off)}</p>}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {!current && !fitting.length && (
        <p className="text-xs text-red-800" role="status" data-testid="train-none">
          {t("rail.fit.none")}
        </p>
      )}
      {misfit && (
        <div className="text-xs" role="status" data-testid="train-misfit">
          <Problems t={t} fit={misfit} only="bad" />
        </div>
      )}
    </>
  );
}

/** The four check icons of a train, with their meaning for screen readers. */
function Checks({ t, fit }: { t: Translate; fit: TrainFit }) {
  return (
    <span className="flex shrink-0 gap-1.5">
      {CHECKS.map((c) => {
        const Glyph = ICON[c];
        return (
          <span
            key={c}
            className={`relative inline-flex size-5 items-center justify-center rounded ${TONE[fit.checks[c]]}`}
            data-check={`${c}:${fit.checks[c]}`}
          >
            <Glyph size={14} />
            {MARK[fit.checks[c]] && (
              <span
                aria-hidden="true"
                className="absolute -end-1 -top-1 flex size-3 items-center justify-center rounded-full bg-white text-[9px] leading-none font-bold ring-1 ring-current"
              >
                {MARK[fit.checks[c]]}
              </span>
            )}
            <span className="sr-only">{`${t(`rail.fit.check.${c}`)}: ${t(`rail.fit.status.${fit.checks[c]}`)}`}</span>
          </span>
        );
      })}
    </span>
  );
}

/** Purpose: what stands in a train's way (red) or makes it inconvenient (amber). */
function problems(fit: TrainFit): (FitReason | FitNote)[] {
  return [...fit.reasons, ...fit.notes];
}

/** One line per problem of a train, with its check's icon; `only="bad"`: only what stands in its way. */
export function Problems({ t, fit, only }: { t: Translate; fit: TrainFit; only?: "bad" }) {
  const items = only ? fit.reasons : problems(fit);
  return (
    <>
      {items.map((x, i) => {
        const c = checkOf(x);
        const Glyph = c ? ICON[c] : null;
        const bad = (fit.reasons as (FitReason | FitNote)[]).includes(x);
        return (
          <p key={i} className={`flex items-start gap-1 ${bad ? "text-red-800" : "text-amber-800"}`}>
            {Glyph ? <Glyph size={14} /> : <span aria-hidden="true">⚠</span>}
            <span>{bad ? reasonText(t, x as FitReason) : noteText(t, x as FitNote)}</span>
          </p>
        );
      })}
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

/** Purpose: why a train that fits is inconvenient, in words. */
export function noteText(t: Translate, n: FitNote): string {
  switch (n.kind) {
    case "step":
      return t("rail.fit.stepAt", {
        name: n.station,
        step: `${n.step_mm > 0 ? "+" : ""}${Math.round(n.step_mm)}`,
      });
    case "aid":
      return t("rail.fit.aidAt", { name: n.station });
    case "edge":
      return t("rail.fit.edgeAt", { name: n.station });
    case "close":
      return t("rail.fit.close", {
        train: n.train.map((s) => supplyText(t, s)).join(", "),
        line: n.line.map((s) => supplyText(t, s)).join(", "),
      });
  }
}
