import { useCallback, useEffect, useState } from "react";
import { type LiveData, watchLiveData } from "../geodata/projectData";

/**
 * Purpose: whether to tell the planner that the tools read map data live, outside the project's imports (#140
 * step 5): said once, with a way to the import in Map data; it shows again when more is read live after the
 * planner hid it. Output: what was read live, whether to show the note, and what hides it.
 */
export function useLiveDataNote(projectId: string) {
  const [liveData, setLiveData] = useState<LiveData>({ tiles: 0, heights: 0, noImport: false });
  const [liveSeen, setLiveSeen] = useState<LiveData>({ tiles: 0, heights: 0, noImport: false });
  useEffect(() => watchLiveData(setLiveData), []);
  useEffect(() => setLiveSeen({ tiles: 0, heights: 0, noImport: false }), [projectId]);
  const liveNote =
    (liveData.tiles > liveSeen.tiles || liveData.heights > liveSeen.heights) &&
    (liveData.tiles > 0 || liveData.heights > 0);
  const hideLiveNote = useCallback(() => setLiveSeen(liveData), [liveData]);
  return { liveData, liveNote, hideLiveNote };
}
