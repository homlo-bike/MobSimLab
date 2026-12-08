/**
 * Whether this is the static viewer (`vite build --mode static`, `pnpm build:static`): no server, the projects
 * come from the site's `/projects` folder, and only the Simulator, Schematic, Story, Tables and Project
 * preferences tabs show, read-only.
 *
 * The screenshot tests (apps/web/e2e) build the same viewer with `--mode visual`: it shows every tab, so the
 * Create and GIS tabs can be photographed too.
 */
export const STATIC_VIEWER: boolean = import.meta.env.MODE === "static" || import.meta.env.MODE === "visual";

/** The project tabs the static viewer shows (every tab in the screenshot tests' build). */
export const STATIC_TABS: readonly string[] =
  import.meta.env.MODE === "visual"
    ? ["simulator", "create", "schematic", "story", "gis", "tables", "preferences"]
    : ["simulator", "schematic", "story", "tables", "preferences"];
