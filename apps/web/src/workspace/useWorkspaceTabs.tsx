import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { type PluginTab, pluginTabs } from "../plugins/registry";
import {
  CargoBikeIcon,
  GearIcon,
  LayersIcon,
  PenIcon,
  PlayIcon,
  SchematicIcon,
  StoryIcon,
  TableIcon,
} from "../shell/icons";
import { type CoreTab, HIDDEN_TABS, type Tab } from "../shell/route";
import { BottomTabs, TopTabs } from "./WorkspaceTabs";

type IconFn = (p: { size?: number }) => ReactNode;
const TAB_ICONS: Record<CoreTab, IconFn> = {
  simulator: PlayIcon,
  create: PenIcon,
  schematic: SchematicIcon,
  story: StoryIcon,
  gis: LayersIcon,
  tables: TableIcon,
  preferences: GearIcon,
};
/** Icons of the views plugin tabs show (the view id of the tab). */
const VIEW_ICONS: Record<string, IconFn> = { "cargo-bike": CargoBikeIcon };
const PLUGIN_TABS = pluginTabs();
const tabIcon = (x: Tab): IconFn =>
  TAB_ICONS[x as CoreTab] ?? VIEW_ICONS[PLUGIN_TABS.find((p) => p.id === x)?.view ?? ""] ?? LayersIcon;

/**
 * Purpose: the project's tab bars (in the top bar, and at the bottom on phones) and the tabs' names.
 * Inputs: the project, the open tab and what changes it, the project's tabs, the plugin tabs in use and whether
 * this is a phone. Output: each tab's name, the tabs the bars show, the tab shown chosen, and the two bars.
 */
export function useWorkspaceTabs({
  projectId,
  tab,
  onTab,
  projectTabs,
  activeTabs,
  phone,
}: {
  projectId: string;
  tab: Tab;
  onTab: (t: Tab) => void;
  projectTabs: readonly Tab[];
  activeTabs: readonly PluginTab[];
  phone: boolean;
}) {
  const { t } = useI18n();
  const tabLabel = (x: Tab) => {
    const p = activeTabs.find((y) => y.id === x) ?? PLUGIN_TABS.find((y) => y.id === x);
    if (!p) return t(`tab.${x}` as MessageKey);
    // An installed plugin's tab is named by the plugin.
    if (!p.view) return p.label;
    const key = `plugin.${p.view}.tab` as MessageKey;
    const label = t(key);
    return label === key ? p.label : label;
  };

  const tabIconAt = (x: Tab, size: number) => {
    const Icon = tabIcon(x);
    return <Icon size={size} />;
  };
  // Story mode is the Sim Lab map's: the bar shows Sim Lab chosen.
  // Phones never show Create: its editor engines need more memory than a phone browser gives a tab.
  const barTabs = projectTabs.filter((x) => !HIDDEN_TABS.includes(x) && !(phone && x === "create"));
  const barTab = tab === "story" ? "simulator" : tab;
  const tabs = (
    <TopTabs
      projectId={projectId}
      tabs={barTabs}
      tab={barTab}
      onTab={onTab}
      label={tabLabel}
      icon={tabIconAt}
    />
  );
  const bottomTabs = (
    <BottomTabs tabs={barTabs} tab={barTab} onTab={onTab} label={tabLabel} icon={tabIconAt} />
  );
  return { tabLabel, tabs, bottomTabs };
}
