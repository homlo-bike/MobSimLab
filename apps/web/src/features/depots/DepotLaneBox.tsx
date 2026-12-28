import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { HintButton } from "../../shell/HintButton";
import { BoltIcon, CheckIcon, CopyIcon, MoveIcon, TrashIcon } from "../../shell/icons";
import { resizeLane, ZONE_LABEL } from "./model";
import type { Lane, LaneCheck, Reach } from "./types";
import type { Tool } from "./useDepotMap";

/**
 * Purpose: the picked lane's box in the depot editor: its kind and slots, whether vehicles can drive in, out and
 * to it, fewer or more slots, chargers, how its ends are driven, and moving, copying, removing or letting it go.
 * Inputs: the lane, its check and reach from the depot's report, the tool in use and what changes them.
 */
export function DepotLaneBox({
  lane,
  laneCheck,
  laneReach,
  tool,
  setTool,
  setLanes,
  removeLane,
  setLaneId,
}: {
  lane: Lane;
  laneCheck: LaneCheck | null | undefined;
  laneReach: Reach | null | undefined;
  tool: Tool;
  setTool: (tool: Tool) => void;
  setLanes: (f: (lanes: Lane[]) => Lane[]) => void;
  removeLane: () => void;
  setLaneId: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const engineText = useEngineText();
  return (
    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2">
      <p className="font-medium">
        {t("depot.lane", { kind: t(ZONE_LABEL[lane.kind]), n: lane.slots.length })}
      </p>
      {laneCheck && (
        <p className={laneCheck.entry_ok && laneCheck.exit_ok ? "text-slate-600" : "text-red-700"}>
          {laneCheck.entry_ok && laneCheck.exit_ok
            ? t("depot.laneOk")
            : laneCheck.message
              ? engineText({ text: laneCheck.message, msg: laneCheck.message_msg })
              : t("depot.laneBad")}
        </p>
      )}
      {laneReach && (!laneReach.from_entrance || !laneReach.to_exit) && (
        <p className="text-red-700">{t("depot.laneUnreached")}</p>
      )}
      <div role="group" aria-label={t("depot.slots")} className="mt-1 flex flex-wrap items-center gap-1">
        <button
          type="button"
          className="icon-btn"
          aria-label={t("depot.fewer")}
          disabled={lane.slots.length <= 1}
          onClick={() =>
            setLanes((ls) => ls.map((x) => (x.id === lane.id ? resizeLane(x, x.slots.length - 1) : x)))
          }
        >
          −
        </button>
        <span className="min-w-6 text-center font-mono">{lane.slots.length}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={t("depot.more")}
          onClick={() =>
            setLanes((ls) => ls.map((x) => (x.id === lane.id ? resizeLane(x, x.slots.length + 1) : x)))
          }
        >
          +
        </button>
        <HintButton
          label={t("depot.chargers")}
          icon={<BoltIcon />}
          aria-pressed={lane.slots.every((s) => s.charger)}
          className="icon-btn aria-pressed:bg-green-100 aria-pressed:text-green-800"
          onClick={() => {
            const on = !lane.slots.every((s) => s.charger);
            setLanes((ls) =>
              ls.map((x) =>
                x.id === lane.id ? { ...x, slots: x.slots.map((s) => ({ ...s, charger: on })) } : x,
              ),
            );
          }}
        />
        <select
          aria-label={t("depot.ends")}
          title={t("depot.ends")}
          className="ms-1 min-h-10 rounded border border-slate-300 bg-white px-1 dark:bg-slate-800"
          value={lane.dead_end ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            const dead_end = v === "back_in" || v === "back_out" ? v : undefined;
            setLanes((ls) => ls.map((x) => (x.id === lane.id ? { ...x, dead_end } : x)));
          }}
        >
          <option value="">{t("depot.driveThrough")}</option>
          <option value="back_in">{t("depot.backIn")}</option>
          <option value="back_out">{t("depot.backOut")}</option>
        </select>
      </div>
      {tool.kind === "move" || tool.kind === "copy" ? null : (
        <div className="mt-1 flex flex-wrap gap-1">
          <HintButton label={t("depot.move")} icon={<MoveIcon />} onClick={() => setTool({ kind: "move" })} />
          <HintButton label={t("depot.copy")} icon={<CopyIcon />} onClick={() => setTool({ kind: "copy" })} />
          <HintButton label={t("depot.removeLane")} icon={<TrashIcon />} onClick={removeLane} />
          <HintButton label={t("depot.laneDone")} icon={<CheckIcon />} onClick={() => setLaneId(null)} />
        </div>
      )}
    </div>
  );
}
