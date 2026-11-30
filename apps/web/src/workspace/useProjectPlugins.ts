import { useEffect, useMemo, useState } from "react";
import { setPluginRuntime } from "../plugins/code/context";
import { clearPluginCode } from "../plugins/code/runtime";
import {
  localizePlugins,
  PLUGINS,
  PLUGINS_CHANGED,
  pluginTabs,
  type ProjectPlugin,
  pluginsOfProject,
  pluginTools,
  setActivePlugins,
} from "../plugins/registry";
import type { ProjectsApi } from "../projects/api";
import { type Tab, TABS } from "../shell/route";
import { STATIC_TABS, STATIC_VIEWER } from "../static/mode";

/** The tabs the bundled plugins bring. */
const PLUGIN_TABS = pluginTabs();

/**
 * Purpose: the plugins an open project uses (ADR-0036 §9), their tools, and the tabs the project has.
 * Inputs: the projects API, the project, the language shown, the open tab and what changes it.
 * Output: the project's plugins as the server lists them (null until loaded), the plugins in use with their
 * texts, their tools and tabs, the project's tabs, and `setPlugin` to turn one on or off.
 * Side effects: loads the list; sets the registry's active plugins and the plugin runtime while rendering, so
 * the tools read them before their own effects run; moves to the simulator when the open tab is not one of
 * the project's.
 */
export function useProjectPlugins(
  api: ProjectsApi,
  projectId: string,
  language: string,
  tab: Tab,
  onTab: (t: Tab) => void,
) {
  // Bundled plugins the project has not turned off and installed ones it has turned on. Until they load, the
  // bundled plugins are used.
  const [plugins, setPlugins] = useState<ProjectPlugin[] | null>(null);
  useEffect(() => {
    setPlugins(null);
    let live = true;
    // Asked again when an Admin changes the plugins of this MobSimLab, so the tools and tabs follow at once.
    let asked = 0;
    const load = (first: boolean) => {
      const n = ++asked;
      api.plugins(projectId).then(
        (list) => live && n === asked && setPlugins(list),
        () => live && n === asked && first && setPlugins([]),
      );
    };
    load(true);
    const again = () => load(false);
    window.addEventListener(PLUGINS_CHANGED, again);
    return () => {
      live = false;
      window.removeEventListener(PLUGINS_CHANGED, again);
    };
  }, [api, projectId]);
  // The project's plugins, with their texts in the language shown.
  const activePlugins = useMemo(
    () => localizePlugins(plugins ? pluginsOfProject(plugins) : PLUGINS, language),
    [plugins, language],
  );
  // The registry's helpers (modes, tools, calculations) read the open project's plugins.
  setActivePlugins(activePlugins);
  useEffect(() => () => setActivePlugins(PLUGINS), []);
  // Installed plugins' own code and tab pages (ADR-0036 Phase 2) run for this project, by package.
  setPluginRuntime({
    projectId,
    packages: Object.fromEntries((plugins ?? []).flatMap((p) => (p.sha256 ? [[p.id, p.sha256]] : []))),
  });
  useEffect(() => clearPluginCode, [plugins]);
  const PLUGIN_TOOLS = useMemo(() => pluginTools(activePlugins), [activePlugins]);
  // Plugin tabs show only while their plugin is on for the project.
  const activeTabs = useMemo(() => pluginTabs(activePlugins), [activePlugins]);
  const projectTabs = useMemo(() => {
    const on = new Set(activeTabs.map((x) => x.id));
    const bundled = TABS.filter((x) => !PLUGIN_TABS.some((p) => p.id === x) || on.has(x));
    // The static viewer shows the simulator, the schematic, the tables and the preferences only.
    if (STATIC_VIEWER) return bundled.filter((x) => STATIC_TABS.includes(x));
    // Then the tabs of installed plugins, which bring their own pages.
    return [...bundled, ...activeTabs.filter((x) => x.ui && !bundled.includes(x.id)).map((x) => x.id)];
  }, [activeTabs]);
  // A tab the project does not have (a plugin turned off, or a mistyped address) falls back to the simulator.
  useEffect(() => {
    if (plugins && !projectTabs.includes(tab)) onTab("simulator");
  }, [plugins, projectTabs, tab, onTab]);
  const setPlugin = async (pluginId: string, enabled: boolean, version?: string) =>
    setPlugins(await api.setPlugin(projectId, pluginId, enabled, version));
  return { plugins, activePlugins, PLUGIN_TOOLS, activeTabs, projectTabs, setPlugin };
}
