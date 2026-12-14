import { JoinIcon, SplitIcon } from "../../shell/icons";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { MapToolButton, MapToolGroup } from "../../map/MapTools";
import type { RailTool } from "./RailPanel";

const TOOLS: { id: RailTool; label: MessageKey; key: string; icon: string }[] = [
  { id: "select", label: "rail.tool.select", key: "V", icon: "M5 3l14 8-6 2-2 6z" },
  { id: "station", label: "rail.tool.station", key: "S", icon: "M3 9h18v6H3zM6 9V6h12v3M7 15v3m10-3v3" },
  { id: "track", label: "rail.tool.track", key: "T", icon: "M8 3l-3 18M16 3l3 18M6 7h12M5.5 12h13M5 17h14" },
  { id: "turnout", label: "rail.tool.turnout", key: "B", icon: "M6 21V3m0 10c0-4 4-6 12-10" },
  { id: "crossover", label: "rail.tool.crossover", key: "X", icon: "M6 21V3m12 18V3M6 17l12-10" },
  { id: "signal", label: "rail.tool.signal", key: "G", icon: "M12 21v-9m-3-9h6v9H9zM12 6v.01M12 9v.01" },
  {
    id: "takeover",
    label: "rail.tool.takeover",
    key: "E",
    icon: "M4 20c3-6 5-14 16-16M6 14l3 3m1-7l3 3m1-7l3 3",
  },
  {
    id: "changeover",
    label: "rail.tool.changeover",
    key: "C",
    icon: "M3 9h7l4 6h7M3 15h7m4-6h7M12 4v3m0 10v3",
  },
  {
    id: "line",
    label: "rail.tool.line",
    key: "L",
    icon: "M4 18c4 0 4-12 8-12s4 12 8 12M4 18h.01M12 6h.01M20 18h.01",
  },
];
/** Split: a track cut in two. Join: two tracks made one. */

interface Props {
  map: MapLibreMap | null;
  tool: RailTool;
  onTool: (t: RailTool) => void;
  /** Whether one or more tracks are selected: Split and Join work on them only. */
  tracksSelected: boolean;
  /** Merge the selected tracks connected end to end. */
  onJoin: () => void;
}

/**
 * Purpose: the railway tools as icon buttons under the map's zoom and north buttons. Split and Join are enabled only
 * while tracks are selected: Split cuts the track clicked next and goes back to Select; Join merges at once.
 */
export function RailToolPalette({ map, tool, onTool, tracksSelected, onJoin }: Props) {
  const { t: tr } = useI18n();
  const button = (x: (typeof TOOLS)[number]) => (
    <MapToolButton
      key={x.id}
      label={tr(x.label)}
      shortcut={x.key}
      icon={x.icon}
      pressed={tool === x.id}
      onClick={() => onTool(x.id)}
    />
  );
  return (
    <MapToolGroup map={map} label={tr("rail.tools")} order={20}>
      {TOOLS.slice(0, 6).map(button)}
      <MapToolButton
        label={tr("layout.rail.split")}
        disabledLabel={tr("layout.rail.selectFirst")}
        shortcut="K"
        icon={<SplitIcon size={17} />}
        pressed={tool === "split"}
        disabled={!tracksSelected}
        testId="rail-split"
        onClick={() => onTool("split")}
      />
      <MapToolButton
        label={tr("layout.rail.join")}
        disabledLabel={tr("layout.rail.selectFirst")}
        icon={<JoinIcon size={17} />}
        disabled={!tracksSelected}
        testId="rail-join"
        onClick={onJoin}
      />
      {TOOLS.slice(6).map(button)}
    </MapToolGroup>
  );
}
