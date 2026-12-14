import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { MapToolButton, MapToolGroup } from "../../map/MapTools";

/** Editing tools: select and move, add point, and place the bus depot. */
export type Tool = "select" | "add" | "depot";

const TOOLS: { id: Tool; label: MessageKey; key: string; icon: string }[] = [
  { id: "select", label: "rail.tool.select", key: "V", icon: "M5 3l14 8-6 2-2 6z" },
  {
    id: "add",
    label: "street.tool.add",
    key: "P",
    icon: "M5 19l6-6m0 0a3 3 0 104-4 3 3 0 00-4 4zM17 3v6m-3-3h6",
  },
  {
    id: "depot",
    label: "street.tool.depot",
    key: "D",
    icon: "M3 21V9l9-6 9 6v12M7 21v-7h10v7M7 17h10",
  },
];

interface Props {
  map: MapLibreMap | null;
  tool: Tool;
  onTool: (t: Tool) => void;
}

/**
 * Purpose: the street line tools as icon buttons under the map's zoom and north buttons, below the Create line
 * and Suggest lines buttons.
 */
export function ToolPalette({ map, tool, onTool }: Props) {
  const { t: tr } = useI18n();
  return (
    <MapToolGroup map={map} label={tr("street.tools")} order={20}>
      {TOOLS.map((t) => (
        <MapToolButton
          key={t.id}
          label={tr(t.label)}
          shortcut={t.key}
          icon={t.icon}
          pressed={tool === t.id}
          onClick={() => onTool(t.id)}
        />
      ))}
    </MapToolGroup>
  );
}
