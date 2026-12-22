import { useEffect, useMemo, useState } from "react";
import { benefitsApi } from "../features/benefits/data";
import { terrainVersion } from "../features/geodata/api";
import { preloadRailEngine } from "../features/railways/engine";
import { hasFullSimulation, type Simulation } from "../features/sim-lab/api";
import { setDataProject, setTerrainImports } from "../geodata/projectData";
import type { Project, ProjectsApi } from "../projects/api";
import { closeAnswers, keepAnswersFor } from "../projects/keptAnswers";

const NO_SIMULATIONS: readonly Simulation[] = [];

/**
 * Purpose: the client one project gets from `make`, or null while the project is not open or when the server
 * does not offer it (an older API, the static viewer).
 */
function offered<T>(make: ((id: string) => T) | undefined, projectKey: string | null): T | null {
  return projectKey && typeof make === "function" ? make(projectKey) : null;
}

/**
 * Purpose: the open project's server connections: its map data, comments and the bell's notices, saved results,
 * simulations, demand runs, line designs and population layers.
 * Inputs: the projects API, the project's id, the project once loaded (null before) and whether the person may
 * change it.
 * Output: the clients (null where the server has none or the project has not loaded), the saved simulations as
 * last read (with their setter) and whether a full one has finished, `setPopulationVersion` to say the population layer in use changed, and the
 * population and benefits readers that follow it.
 * Side effects: names the project whose imported map data the map tools read; keeps the project's saved answers
 * for the long calculations (while rendering, before the tabs' effects ask) and loads the rail engine ahead;
 * reads the project's simulations.
 */
export function useProjectServices(
  api: ProjectsApi,
  projectId: string,
  project: Project | null,
  editable: boolean,
) {
  // The map tools read this project's imported OpenStreetMap and elevation data where it has some (ADR-0046).
  const geodata = useMemo(() => api.geodata(projectId), [api, projectId]);
  useEffect(() => {
    let open = true;
    setDataProject(projectId);
    // An answer that arrives after the project closed, or without import state, changes nothing.
    geodata.status().then(
      (s) => {
        if (!open) return;
        setDataProject(projectId, s?.osm?.current?.id ?? null);
        // Without import state (an older API) the heights are not kept.
        setTerrainImports(s ? terrainVersion(s) : null);
      },
      () => open && setTerrainImports(null),
    );
    return () => {
      open = false;
      setDataProject(null);
    };
  }, [geodata, projectId]);
  const projectKey = project?.id ?? null;
  // Comments on the project's objects: everyone who can read the project reads them; Commenters and up write.
  const commentsApi = useMemo(() => offered(api.comments, projectKey), [api, projectKey]);
  // New comments and replies on all the person's projects, for the bell.
  const noticesApi = useMemo(
    () => (typeof api.commentNotices === "function" ? api.commentNotices() : null),
    [api],
  );
  const results = useMemo(() => offered(api.results, projectKey), [api, projectKey]);
  // The long calculations' answers (railway built, timetables planned, schematic laid out) are read back from the
  // project instead of worked out on every visit (bug 14). Set while rendering, before the tabs' effects ask.
  const answersApi = useMemo(
    () => (typeof api.results === "function" ? api.results(projectId) : null),
    [api, projectId],
  );
  keepAnswersFor(answersApi ? projectId : null, answersApi, editable);
  useEffect(() => {
    keepAnswersFor(answersApi ? projectId : null, answersApi, editable);
    // The engine and the saved answers load ahead of the map data the tabs ask for.
    preloadRailEngine();
    return () => closeAnswers(projectId);
    // The right to save follows `editable` from the call above while rendering.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the right to save follows `editable` from the call above while rendering
  }, [answersApi, projectId]);
  // The project's saved simulations as last read: whether a full one has finished, which the Journey view needs,
  // and which one the project's riders come from.
  const [simulationList, setSimulations] = useState<readonly Simulation[]>(NO_SIMULATIONS);
  const fullSim = hasFullSimulation(simulationList);
  const simulations = useMemo(() => offered(api.simulations, projectKey), [api, projectKey]);
  useEffect(() => {
    setSimulations(NO_SIMULATIONS);
    if (!simulations) return;
    let live = true;
    void simulations.list().then(
      (l) => live && setSimulations(l),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [simulations]);
  const demandRuns = useMemo(() => offered(api.demandRuns, projectKey), [api, projectKey]);
  const lineDesigns = useMemo(() => offered(api.lineDesigns, projectKey), [api, projectKey]);
  // The project's population layers (GIS tab). `populationVersion` changes when the layer the project uses
  // changes, so the noise map, the walk analysis and the benefit tables fetch their people again.
  const population = useMemo(() => offered(api.population, projectKey), [api, projectKey]);
  const [populationVersion, setPopulationVersion] = useState(0);
  const fetchPeople = useMemo(
    () => (population ? (bbox: [number, number, number, number]) => population.grid(bbox) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new function when the population data changes
    [population, populationVersion],
  );
  const benefitsApiOfProject = useMemo(
    () => (population ? benefitsApi(undefined, population.catchments) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new API when the population data changes
    [population, populationVersion],
  );
  return {
    geodata,
    commentsApi,
    noticesApi,
    results,
    simulations,
    simulationList,
    fullSim,
    setSimulations,
    demandRuns,
    lineDesigns,
    population,
    setPopulationVersion,
    fetchPeople,
    benefitsApiOfProject,
  };
}
