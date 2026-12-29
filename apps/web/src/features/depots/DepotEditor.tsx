import { ScenarioField } from "../scenarios/ScenarioField";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEngineValue } from "../../shell/useEngineValue";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEngineText, engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { CommentBadge, ObjectComments } from "../comments/Comments";
import { useCommentFocus } from "../comments/focus";
import { usePublishChecks } from "../../shell/checks";
import type { MessageKey } from "../../i18n/messages";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SavedStreetLine } from "../street-lines/saved";
import { MODES } from "../street-lines/modes";
import type { Mode } from "../street-lines/types";
import { depotIssueFixes } from "./depotFixes";
import { loadDepotEngine } from "./engine";
import {
  ALL_MODES,
  MIN_CORNERS,
  depotInput,
  linesOf,
  typicalVehicle,
  newDepot,
  ringArea,
  scaledOutline,
  withOutline,
  ZONE_COLOR,
  ZONE_KINDS,
  ZONE_LABEL,
  zonesOutside,
} from "./model";
import type {
  DepotEngine,
  DepotEngineLoader,
  DepotsDoc,
  GateKind,
  Issue,
  Lane,
  LaneAngle,
  Report,
  SavedDepot,
  Sizing,
} from "./types";
import { useConsoleMessage } from "../../shell/messageConsole";
import { HintButton } from "../../shell/HintButton";
import {
  CheckIcon,
  CloseIcon,
  DrawAreaIcon,
  LayoutIcon,
  PlusIcon,
  TrashIcon,
  WholeAreaIcon,
} from "../../shell/icons";
import { fitDepot, type Tool, useDepotMap } from "./useDepotMap";
import { DepotLaneBox } from "./DepotLaneBox";
import { GateIcon, NameInput, SectionHead, ZoneRow } from "./DepotPanelParts";
import { DepotCapacity, DepotLines, DepotSizing } from "./DepotTables";

/** No swept path: one value, so the map is not redrawn on each render. */
const NO_PATH: never[] = [];

const GATE_LABEL: Record<GateKind, MessageKey> = {
  entrance: "depot.gate.entrance",
  exit: "depot.gate.exit",
  both: "depot.gate.both",
};
const NO_LINES: readonly SavedStreetLine[] = [];

interface Props {
  /** The map to draw on; `null` until the map has loaded. */
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** The project's depots (drawing kind `depots`). */
  doc: DepotsDoc | null;
  /** Told about every change, so the project can save it. */
  onDoc: (doc: DepotsDoc) => void;
  /** The project's street lines: those using a depot set its vehicles and fleet. */
  lines?: readonly SavedStreetLine[];
  /** Project preferences: the depot values `depot.*` the project changed. */
  prefs?: PreferencesDoc["values"];
  /** Depot layout module loader; tests inject a fake. */
  loadEngine?: DepotEngineLoader;
}

/** The object type a comment chosen in the console brings up here. */
const DEPOT_FOCUS = ["depot"] as const;

/**
 * Purpose: the road depot tool (07-simulation §7): depots shared by all bus, BRT, trolleybus and intercity
 * bus lines. The planner draws the outline, places entrance and exit gates on it, draws zones (parking,
 * charging, maintenance, reserve, circulation) with straight or angled bays, and lets the auto layout fill
 * them with drive-through lanes; lanes can then be moved, copied, resized, given chargers or removed. Every
 * change is checked: the swept path in and out of each lane, the driving network from the entrances and to
 * the exits, and a slot for every vehicle of the lines using the depot. Dynamic sizing tells the area the
 * fleet needs and what the outline holds.
 * Side effects: adds layers and a click handler to the map while mounted; runs the depot layout module.
 */
export function DepotEditor({
  map,
  panel = null,
  doc,
  onDoc,
  lines = NO_LINES,
  prefs,
  loadEngine = loadDepotEngine,
}: Props) {
  const { t, tn } = useI18n();
  const engineText = useEngineText();
  // One list while there is no document, so the map layers are not set again on every render.
  const depots = useMemo(() => doc?.depots ?? [], [doc?.depots]);
  // No depot is open until one is picked, so a depot's settings only show for it.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = depots.find((d) => d.id === selectedId) ?? null;
  const [tool, setTool] = useState<Tool>({ kind: "idle" });
  const [laneId, setLaneId] = useState<string | null>(null);
  const [engine, setEngine] = useState<DepotEngine | null>(null);
  // What failed, as the console message naming it, and the engine's words: the check that runs after each change
  // and the job the planner started (or loading the module) apart, so that one ending well does not hide the
  // other's failure. The check runs on a timer of its own and can end just after a job has failed.
  const [checkError, setCheckError] = useState<{ key: MessageKey; text: string } | null>(null);
  const [jobError, setJobError] = useState<{ key: MessageKey; text: string } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [layoutIssues, setLayoutIssues] = useState<Issue[]>([]);
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [busy, setBusy] = useState<MessageKey | null>(null);
  const lane = selected?.layout?.lanes.find((l) => l.id === laneId) ?? null;
  // A comment on a depot chosen in the console: open the depot and bring the map onto its outline.
  const { focus, done } = useCommentFocus(DEPOT_FOCUS);
  useEffect(() => {
    if (!focus) return;
    done(focus.n);
    const d = depots.find((x) => x.id === focus.id);
    if (!d) return;
    setSelectedId(d.id);
    if (!map || d.boundary.length === 0) return;
    fitDepot(map, d.boundary, 18);
  }, [focus, done, depots, map]);

  useEffect(() => {
    let alive = true;
    loadEngine()
      .then((e) => alive && setEngine(e))
      .catch((err) => alive && setJobError({ key: "depot.failed.load", text: engineErrorText(err) }));
    return () => {
      alive = false;
    };
  }, [loadEngine]);

  /** Purpose: save the depots with one of them changed (or removed when `next` is null). */
  const save = (id: string, next: SavedDepot | null) =>
    onDoc({ depots: next ? depots.map((d) => (d.id === id ? next : d)) : depots.filter((d) => d.id !== id) });
  const patch = (f: (d: SavedDepot) => SavedDepot) => selected && save(selected.id, f(selected));
  /** Purpose: save a depot with its lanes changed. */
  const setLanesOf = (d: SavedDepot, f: (lanes: Lane[]) => Lane[]) =>
    save(d.id, { ...d, layout: { lanes: f(d.layout?.lanes ?? []), aisles: d.layout?.aisles ?? [] } });
  const setLanes = (f: (lanes: Lane[]) => Lane[]) => selected && setLanesOf(selected, f);

  const input = useMemo(
    () => (selected ? depotInput(selected, lines, prefs) : null),
    [selected, lines, prefs],
  );
  const inputKey = input ? JSON.stringify(input) : "";

  // Check the depot a moment after each change: swept paths, driving network, capacity.
  useEffect(() => {
    setReport(null);
    if (!engine || !inputKey) return;
    const parsed = JSON.parse(inputKey) as NonNullable<typeof input>;
    if (parsed.boundary.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => engine.analyse(parsed))
        .then(
          (r) => {
            if (!live) return;
            setReport(r);
            setCheckError(null);
          },
          (err: unknown) => live && setCheckError({ key: "depot.failed", text: engineErrorText(err) }),
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [engine, inputKey]);

  // The picked lane's swept path in and out.
  const swept =
    useEngineValue(
      () => (engine && input && lane ? engine.envelope(input, lane.id) : []),
      // `inputKey` stands for the input, and the lane is read by its id.
      [engine, inputKey, lane?.id],
      () => undefined,
    ) ?? NO_PATH;

  const { finish, editCorner, removeLane, latest } = useDepotMap({
    map,
    depots,
    selected,
    selectedId,
    report,
    lane,
    laneId,
    swept,
    tool,
    setTool,
    setSelectedId,
    setLaneId,
    save,
    setLanesOf,
  });

  // The open depot as it was when opened (null: made new), so Cancel puts it back or removes it.
  const before = useRef<{ id: string; depot: SavedDepot | null } | null>(null);
  useEffect(() => {
    if (!selectedId) before.current = null;
    else if (before.current?.id !== selectedId)
      before.current = {
        id: selectedId,
        depot: latest.current.depots.find((d) => d.id === selectedId) ?? null,
      };
    // `latest` is a ref: the same object on every render.
  }, [selectedId, latest]);
  /** Purpose: back to the list of depots, keeping the changes made (`keep`) or undoing them. */
  // Saves a name still waiting for its pause, before the depot is put back or deleted.
  const flushName = useRef<(() => boolean) | null>(null);
  const closeDepot = (keep: boolean) => {
    const named = flushName.current?.() ?? false;
    const b = before.current;
    const now = b && latest.current.depots.find((d) => d.id === b.id);
    // Put back only when something changed, so Cancel on an untouched depot is not a change.
    if (!keep && b && (named || JSON.stringify(now ?? null) !== JSON.stringify(b.depot))) save(b.id, b.depot);
    setSelectedId(null);
    setLaneId(null);
    setTool({ kind: "idle" });
  };

  const addDepot = () => {
    const d = newDepot(t("depot.newName", { n: depots.length + 1 }));
    before.current = { id: d.id, depot: null };
    onDoc({ depots: [...depots, d] });
    setSelectedId(d.id);
    setLaneId(null);
    setSizing(null);
    setLayoutIssues([]);
    setTool({ kind: "outline", points: [] });
  };

  /**
   * Purpose: run one of the depot layout module's longer jobs with its note in the console: the panel shows the
   * note first, then the job runs; an error is shown under `failed`, which names the job, and the note goes when the
   * job ends either way.
   */
  const runBusy = (note: MessageKey, failed: MessageKey, job: () => Promise<void>) => {
    setBusy(note);
    // Let the panel show the note before the job runs.
    setTimeout(async () => {
      try {
        await job();
        setJobError(null);
      } catch (err) {
        setJobError({ key: failed, text: engineErrorText(err) });
      }
      setBusy(null);
    }, 20);
  };

  const autoLayout = () => {
    if (!engine || !input || !selected) return;
    runBusy("depot.busy.layout", "depot.failed.layout", async () => {
      const g = await engine.generate({ ...input, layout: null });
      save(selected.id, { ...selected, layout: g.layout });
      setLayoutIssues(g.issues);
      setLaneId(null);
    });
  };

  const size = () => {
    if (!engine || !input) return;
    runBusy("depot.busy.size", "depot.failed.size", async () => {
      setSizing(await engine.size(input));
    });
  };

  // Shrink the outline to the area the fleet needs at one parking angle, keeping its shape, and lay it out again.
  const shrink = (area_m2: number) => {
    if (!engine || !selected) return;
    runBusy("depot.busy.layout", "depot.failed.shrink", async () => {
      const next = withOutline(selected, scaledOutline(selected.boundary, area_m2));
      const nextInput = depotInput(next, lines, prefs);
      const g = await engine.generate({ ...nextInput, layout: null });
      save(selected.id, { ...next, layout: g.layout });
      setLayoutIssues(g.issues);
      setSizing(await engine.size({ ...nextInput, layout: g.layout }));
      setLaneId(null);
    });
  };

  // Set a zone to straight lanes and lay the depot out again, for a vehicle that cannot turn into angled ones.
  const straightLanes = (zoneId: string) => {
    if (!engine || !selected) return;
    const next = {
      ...selected,
      zones: selected.zones.map((z) => (z.id === zoneId ? { ...z, angle_deg: 90 as LaneAngle } : z)),
    };
    save(selected.id, next);
    runBusy("depot.busy.layout", "depot.failed.layout", async () => {
      const g = await engine.generate({ ...depotInput(next, lines, prefs), layout: null });
      save(selected.id, { ...next, layout: g.layout });
      setLayoutIssues(g.issues);
      setLaneId(null);
    });
  };

  const fixActions = {
    drawOutline: () => setTool({ kind: "outline", points: [] }),
    addGate: (gate: GateKind) => setTool({ kind: "gate", gate }),
    drawZone: () => setTool({ kind: "zone", points: [] }),
    autoLayout,
    selectLane: (id: string) => setLaneId(id),
    removeLane: (id: string) => {
      setLanes((ls) => ls.filter((x) => x.id !== id));
      if (laneId === id) setLaneId(null);
    },
    straightLanes,
    addChargers: (slots: { lane: string; slot: string }[]) =>
      setLanes((ls) =>
        ls.map((l) => ({
          ...l,
          slots: l.slots.map((s) =>
            slots.some((x) => x.lane === l.id && x.slot === s.id) ? { ...s, charger: true } : s,
          ),
        })),
      ),
  };
  const fixTexts = {
    drawOutline: t("depot.drawOutline"),
    addEntrance: t("depot.addGate", { kind: t("depot.gate.entrance") }),
    addExit: t("depot.addGate", { kind: t("depot.gate.exit") }),
    drawZone: t("depot.drawZone"),
    autoLayout: t("depot.autoLayout"),
    relayout: t("depot.relayout"),
    selectLane: t("fix.selectLane"),
    removeLane: t("depot.removeLane"),
    straightLanes: t("fix.straightLanes"),
    addChargers: (count: number) => tn("fix.addChargers", count),
  };

  const drawing = tool.kind === "outline" || tool.kind === "zone";
  const using = selected ? linesOf(selected, lines) : [];
  // The vehicles of the lines using the depot, for the zones' "sized for", and the typical vehicle of each
  // mode the depot takes, so a mode (intercity coaches, say) can have its own slots before its lines use it.
  const vehicleKeys: [string, string][] = (input?.vehicles ?? []).map((v) => [
    v.key,
    `${v.name || t("street.vehicleTypical", { mode: t(MODES[v.key.split(":")[1] as Mode]?.label ?? "mode.bus") })} (${v.length_m} m)`,
  ]);
  for (const m of selected?.modes ?? []) {
    const v = typicalVehicle(m);
    if (!vehicleKeys.some(([k]) => k === v.key))
      vehicleKeys.push([
        v.key,
        `${t("street.vehicleTypical", { mode: t(MODES[m].label) })} (${v.length_m} m)`,
      ]);
  }
  const vehicleName = (key: string) => vehicleKeys.find(([k]) => k === key)?.[1] ?? key;
  const issues = [
    ...(selected ? zonesOutside(selected) : []).map((n) => ({
      severity: "warning" as const,
      subject: null,
      message: t("depot.zoneOutside", { n }),
    })),
    ...layoutIssues,
    ...(report?.issues ?? []),
    ...(report?.capacity.issues ?? []).filter(
      (i) => !(report?.issues ?? []).some((j) => j.message === i.message),
    ),
  ].map((i) => ({ ...i, message: "msg" in i ? engineText({ text: i.message, msg: i.msg }) : i.message }));
  // In a project the checks go to the notifications button in the top bar; on its own the panel lists them.
  const checksElsewhere = usePublishChecks(
    "depots",
    selected ? t("checks.depot", { name: selected.name }) : t("create.depots"),
    selected
      ? issues.map((i) => ({
          severity: i.severity,
          text: i.message,
          ...(map && selected.boundary.length >= 3 ? { onShow: () => fitDepot(map, selected.boundary) } : {}),
          fixes: depotIssueFixes(i, selected, report, fixActions, fixTexts),
        }))
      : [],
  );
  // With the message console on (App settings), the hint, the work in progress and failures are lines there.
  const source = t("depot.title");
  const hint = !selected
    ? null
    : drawing
      ? t(tool.kind === "outline" ? "depot.hint.outline" : "depot.hint.zone")
      : tool.kind === "gate"
        ? t("depot.hint.gate")
        : tool.kind === "corner"
          ? t("depot.hint.corner", { n: tool.index + 1 })
          : lane && (tool.kind === "move" || tool.kind === "copy")
            ? t("depot.hint.place")
            : !lane && selected.layout
              ? `${t("depot.hint.pick")} ${t("depot.hint.corners")}`
              : selected.boundary.length >= 3
                ? t("depot.hint.corners")
                : null;
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("system", source, busy ? t(busy) : null);
  useConsoleMessage("error", source, checkError ? t(checkError.key, { error: checkError.text }) : null);
  useConsoleMessage("error", source, jobError ? t(jobError.key, { error: jobError.text }) : null);
  const laneCheck = lane && report?.lanes.find((c) => c.lane === lane.id);
  const laneReach = lane && report?.reach.find((r) => r.lane === lane.id);

  const body = (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6 text-sm md:px-5">
      <h2 className="flex min-h-10 items-center text-lg font-semibold">{t("depot.title")}</h2>

      {!selected && (
        <section>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{t("depot.list")}</h3>
          <ul className="mt-1 flex flex-col">
            {depots.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  aria-current={d.id === selectedId}
                  onClick={() => {
                    setSelectedId(d.id);
                    setLaneId(null);
                    setSizing(null);
                    setLayoutIssues([]);
                    if (map && d.boundary.length >= 3) fitDepot(map, d.boundary);
                  }}
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-slate-100 aria-[current=true]:bg-amber-50"
                >
                  <span className="bidi-name min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {t("depot.slotsN", {
                      n: (d.layout?.lanes ?? []).reduce((s, l) => s + l.slots.length, 0),
                    })}
                  </span>
                  <CommentBadge type="depot" id={d.id} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn mt-2 inline-flex min-h-10 items-center gap-1.5"
            onClick={addDepot}
          >
            <PlusIcon size={18} />
            {t("depot.add")}
          </button>
        </section>
      )}

      {selected && (
        <section
          aria-label={selected.name}
          className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3"
        >
          <div className="flex items-end gap-2">
            <label className="block min-w-0 flex-1">
              <span className="font-medium">{t("depot.name")}</span>
              <NameInput
                key={selected.id}
                value={selected.name}
                onCommit={(name) => save(selected.id, { ...selected, name })}
                flush={flushName}
              />
            </label>
          </div>
          <ScenarioField object={{ kind: "depots", list: "depots", key: selected.id }} className="mt-0" />
          <fieldset>
            <legend className="font-medium">{t("depot.modes")}</legend>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {ALL_MODES.map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selected.modes.includes(m)}
                    onChange={(e) =>
                      patch((d) => ({
                        ...d,
                        modes: e.target.checked ? [...d.modes, m] : d.modes.filter((x) => x !== m),
                      }))
                    }
                  />
                  {t(MODES[m].label)}
                </label>
              ))}
            </div>
          </fieldset>

          {/* Outline */}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <h3 className="font-medium">{t("depot.outline")}</h3>
              <span className="text-slate-600">
                {selected.boundary.length >= 3
                  ? t("depot.area", { area: Math.round(ringArea(selected.boundary)).toLocaleString() })
                  : t("depot.noOutline")}
              </span>
            </div>
            {tool.kind === "corner" && (
              <div className="mt-1 flex items-center gap-2">
                <span className="min-w-0 flex-1">{t("depot.corner", { n: tool.index + 1 })}</span>
                <HintButton
                  label={t("depot.removeCorner")}
                  icon={<TrashIcon />}
                  disabled={selected.boundary.length <= MIN_CORNERS}
                  onClick={() => editCorner({ kind: "remove", i: tool.index })}
                />
                <HintButton
                  label={t("depot.cornerDone", { n: tool.index + 1 })}
                  icon={<CheckIcon />}
                  onClick={() => setTool({ kind: "idle" })}
                />
              </div>
            )}
            {drawing ? (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn btn-pri min-h-10"
                  disabled={tool.points.length < 3}
                  onClick={() => finish(tool)}
                >
                  {t("depot.finish")}
                </button>
                <button type="button" className="btn min-h-10" onClick={() => setTool({ kind: "idle" })}>
                  {t("depot.cancel")}
                </button>
              </div>
            ) : selected.boundary.length < 3 ? (
              <button
                type="button"
                className="btn btn-pri mt-1 inline-flex min-h-10 items-center gap-1.5"
                onClick={() => setTool({ kind: "outline", points: [] })}
              >
                <DrawAreaIcon size={18} />
                {t("depot.drawOutline")}
              </button>
            ) : null}
          </div>

          {/* Gates */}
          <div>
            <SectionHead title={t("depot.gates")} note={t("depot.gatesNote")}>
              {tool.kind !== "gate" &&
                (Object.keys(GATE_LABEL) as GateKind[]).map((k) => (
                  <HintButton
                    key={k}
                    label={t("depot.addGate", { kind: t(GATE_LABEL[k]) })}
                    icon={<GateIcon kind={k} />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => setTool({ kind: "gate", gate: k })}
                  />
                ))}
            </SectionHead>
            <ul className="mt-1 flex flex-col gap-1">
              {selected.gates.map((g, i) => (
                <li key={g.id} className="flex items-center gap-2">
                  <span className="flex w-10 shrink-0 items-center gap-1 text-slate-500">
                    <GateIcon kind={g.kind} size={16} />
                    {i + 1}
                  </span>
                  <select
                    aria-label={t("depot.gateKind")}
                    value={g.kind}
                    onChange={(e) =>
                      patch((d) => ({
                        ...d,
                        gates: d.gates.map((x) =>
                          x.id === g.id ? { ...x, kind: e.target.value as GateKind } : x,
                        ),
                      }))
                    }
                    className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
                  >
                    {(Object.keys(GATE_LABEL) as GateKind[]).map((k) => (
                      <option key={k} value={k}>
                        {t(GATE_LABEL[k])}
                      </option>
                    ))}
                  </select>
                  <HintButton
                    label={t("depot.removeGate", { n: i + 1 })}
                    icon={<TrashIcon size={18} />}
                    onClick={() => patch((d) => ({ ...d, gates: d.gates.filter((x) => x.id !== g.id) }))}
                  />
                </li>
              ))}
            </ul>
            {tool.kind === "gate" && (
              <div className="mt-1 flex items-center gap-2">
                <GateIcon kind={tool.gate} size={18} />
                <span className="min-w-0 flex-1">{t("depot.hint.gate")}</span>
                <button type="button" className="btn min-h-10" onClick={() => setTool({ kind: "idle" })}>
                  {t("depot.cancel")}
                </button>
              </div>
            )}
          </div>

          {/* Zones */}
          <div>
            <SectionHead title={t("depot.zones")} note={t("depot.zonesNote")}>
              {!drawing && (
                <>
                  <HintButton
                    label={t("depot.drawZone")}
                    icon={<DrawAreaIcon />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => setTool({ kind: "zone", points: [] })}
                  />
                  <HintButton
                    label={t("depot.wholeZone")}
                    icon={<WholeAreaIcon />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => finish({ kind: "zone", points: selected.boundary })}
                  />
                </>
              )}
            </SectionHead>
            <ul className="mt-1 flex flex-col gap-2">
              {selected.zones.map((z, i) => (
                <ZoneRow
                  key={z.id}
                  zone={z}
                  index={i}
                  vehicles={vehicleKeys}
                  onChange={(nz) =>
                    patch((d) => ({ ...d, zones: d.zones.map((x) => (x.id === z.id ? nz : x)) }))
                  }
                  onRemove={() => patch((d) => ({ ...d, zones: d.zones.filter((x) => x.id !== z.id) }))}
                />
              ))}
            </ul>
          </div>

          {/* Layout */}
          <div>
            <SectionHead
              title={t("depot.layout")}
              note={`${t("depot.layoutNote")} ${t("depot.sweptNote")}`}
            />
            <button
              type="button"
              className="btn btn-pri mt-1 inline-flex min-h-10 items-center gap-1.5"
              disabled={!engine || selected.boundary.length < 3 || busy !== null}
              onClick={autoLayout}
            >
              <LayoutIcon size={18} />
              {selected.layout ? t("depot.relayout") : t("depot.autoLayout")}
            </button>
            {lane ? (
              <DepotLaneBox
                lane={lane}
                laneCheck={laneCheck}
                laneReach={laneReach}
                tool={tool}
                setTool={setTool}
                setLanes={setLanes}
                removeLane={removeLane}
                setLaneId={setLaneId}
              />
            ) : null}
          </div>

          {/* Capacity */}
          {report && <DepotCapacity report={report} />}

          {/* Lines */}
          <DepotLines selected={selected} using={using} prefs={prefs} />

          {/* Sizing */}
          <DepotSizing
            engine={engine}
            busy={busy}
            size={size}
            sizing={sizing}
            vehicleName={vehicleName}
            selected={selected}
            shrink={shrink}
          />

          {/* Issues */}
          {!checksElsewhere && issues.length > 0 && (
            <div>
              <h3 className="font-medium">{t("depot.issues")}</h3>
              <ul className="mt-1 flex flex-col gap-1">
                {issues.map((i, k) => (
                  <li
                    key={k}
                    className={
                      i.severity === "error"
                        ? "text-red-700"
                        : i.severity === "warning"
                          ? "text-amber-800"
                          : "text-slate-600"
                    }
                  >
                    {i.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {before.current?.depot !== null && (
            <button
              type="button"
              className="btn inline-flex min-h-10 w-fit items-center gap-1.5 text-red-700"
              onClick={() => {
                flushName.current?.();
                save(selected.id, null);
                before.current = null;
                closeDepot(true);
              }}
            >
              <TrashIcon size={18} />
              {t("depot.delete")}
            </button>
          )}
          <ObjectComments type="depot" id={selected.id} />
          {/* Back to the list: keep the changes, or undo them (a depot made new is removed). */}
          <div className="sticky bottom-0 -mx-3 -mb-3 flex gap-2 rounded-b-xl border-t border-slate-200 bg-white p-3">
            <button
              type="button"
              className="btn btn-pri inline-flex min-h-10 items-center gap-1.5"
              onClick={() => closeDepot(true)}
            >
              <CheckIcon size={18} />
              {t("depot.accept")}
            </button>
            <button
              type="button"
              className="btn inline-flex min-h-10 items-center gap-1.5"
              onClick={() => closeDepot(false)}
            >
              <CloseIcon size={18} />
              {before.current?.depot === null ? t("depot.discardNew") : t("depot.cancel")}
            </button>
          </div>
        </section>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        {ZONE_KINDS.map((k) => (
          <li key={k} className="flex items-center gap-1">
            <span className="inline-block size-3 rounded-sm" style={{ background: ZONE_COLOR[k] }} />
            {t(ZONE_LABEL[k])}
          </li>
        ))}
      </ul>
    </div>
  );
  return panel ? createPortal(body, panel) : body;
}
