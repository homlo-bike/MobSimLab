import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { MapToolButton, MapToolGroup } from "../../map/MapTools";
import {
  AddPointIcon,
  AddStopIcon,
  CreateLineIcon,
  DepotIcon,
  SelectIcon,
  SuggestIcon,
} from "../../shell/icons";

/** Editing tools of an open line: select and move, add a stop, add a via point, and place the bus depot. */
export type Tool = "select" | "stop" | "add" | "depot";

/** What the street route tools show: the list of lines, the suggestions, a line open (new or not), or the depots. */
export type StreetMode = "lines" | "suggest" | "line" | "new" | "depots";

interface Props {
  map: MapLibreMap | null;
  mode: StreetMode;
  /** The open line's tool (mode "line" or "new"). */
  tool?: Tool;
  /** Picks a tool of the open line. */
  onTool?: (t: Tool) => void;
  /** Select with no line open: back to the plain list of lines. */
  onSelect: () => void;
  onNew: () => void;
  /** Absent: the project cannot suggest lines, and the button is not shown. */
  onSuggest?: () => void;
  onDepots: () => void;
}

/**
 * Purpose: the street route tools as icon buttons under the map's zoom and north buttons, the same with or without a
 * line open and while the line editor loads: Select, New line, Suggest lines and Bus depot; while a line is open,
 * a second group with Add stop and Add point. Each button's name shows on hover or focus and is read out.
 * Inputs: the map, what is shown, the open line's tool, and what each button does.
 */
export function ToolPalette({ map, mode, tool, onTool, onSelect, onNew, onSuggest, onDepots }: Props) {
  const { t } = useI18n();
  const open = mode === "line" || mode === "new";
  return (
    <>
      <MapToolGroup map={map} label={t("street.tools")} order={20}>
        <MapToolButton
          label={t("rail.tool.select")}
          shortcut="V"
          icon={<SelectIcon />}
          pressed={open ? tool === "select" : mode === "lines"}
          onClick={() => (open && onTool ? onTool("select") : onSelect())}
        />
        <MapToolButton
          label={t("street.newLine")}
          icon={<CreateLineIcon />}
          pressed={mode === "new"}
          onClick={onNew}
        />
        {onSuggest && (
          <MapToolButton
            label={t("suggest.open")}
            icon={<SuggestIcon />}
            pressed={mode === "suggest"}
            onClick={onSuggest}
          />
        )}
        <MapToolButton
          label={t("street.tool.depot")}
          shortcut={open ? "D" : undefined}
          icon={<DepotIcon />}
          pressed={mode === "depots" || (open && tool === "depot")}
          onClick={() => (open && onTool ? onTool("depot") : onDepots())}
        />
      </MapToolGroup>
      {open && onTool && (
        <MapToolGroup map={map} label={t("street.drawTools")} order={21}>
          <MapToolButton
            label={t("street.tool.stop")}
            shortcut="S"
            icon={<AddStopIcon />}
            pressed={tool === "stop"}
            onClick={() => onTool("stop")}
          />
          <MapToolButton
            label={t("street.tool.add")}
            shortcut="P"
            icon={<AddPointIcon />}
            pressed={tool === "add"}
            onClick={() => onTool("add")}
          />
        </MapToolGroup>
      )}
    </>
  );
}
