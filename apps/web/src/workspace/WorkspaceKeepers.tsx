import type { ComponentProps } from "react";
import { ShareReport } from "../collab/ShareReport";
import { ImportsWatcher } from "../features/geodata/ImportsWatcher";
import { CalcJob } from "../projects/CalcProgress";
import { RunsWatcher } from "../projects/RunsWatcher";
import { STATIC_VIEWER } from "../static/mode";
import { ClimateKeeper } from "./ClimateKeeper";
import { HolidaysKeeper } from "./HolidaysKeeper";
import type { PreferencesDoc } from "./preferences";

/**
 * Purpose: what runs in the background while a project is open, whichever tab shows: the tabs' calculations in
 * the message console, the report the project's agents read, the map data imports and runs followed, and the
 * holidays and climate kept up to date in the project preferences. Inputs: the project, whether it has loaded,
 * the live connection's report sender, the map data and population connections, whether the person may edit,
 * the project's country, the place its climate is read for, its area, its preferences and how to save them (none
 * while they may not be saved). Renders nothing of its own.
 */
export function WorkspaceKeepers({
  projectId,
  open,
  sendReport,
  geodata,
  population,
  editable,
  country,
  climateAt,
  area,
  preferences,
  onPreferences,
}: {
  projectId: string;
  open: boolean;
  sendReport: ComponentProps<typeof ShareReport>["sendReport"];
  geodata: ComponentProps<typeof ImportsWatcher>["api"];
  population: ComponentProps<typeof ImportsWatcher>["population"];
  editable: boolean;
  country: ComponentProps<typeof HolidaysKeeper>["country"];
  climateAt: ComponentProps<typeof ClimateKeeper>["place"];
  area: {
    bbox?: ComponentProps<typeof ClimateKeeper>["bbox"];
    polygons?: ComponentProps<typeof ClimateKeeper>["polygons"];
  } | null;
  preferences: PreferencesDoc | null;
  onPreferences: ((d: PreferencesDoc) => void) | undefined;
}) {
  const background = open && !STATIC_VIEWER;
  return (
    <>
      {/* The tabs' calculations show in the message console whichever tab is open. */}
      <CalcJob projectId={projectId} />
      {/* The agents in the project read the checks and console messages this page shows. */}
      {background && <ShareReport sendReport={sendReport} />}
      {background && <ImportsWatcher api={geodata} population={population} editable={editable} />}
      {background && <RunsWatcher projectId={projectId} />}
      {background && (
        <HolidaysKeeper country={country} preferences={preferences} onPreferences={onPreferences} />
      )}
      {background && (
        <ClimateKeeper
          place={climateAt}
          bbox={area?.bbox}
          polygons={area?.polygons}
          preferences={preferences}
          onPreferences={onPreferences}
        />
      )}
    </>
  );
}
