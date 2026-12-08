import { createContext, type ReactNode, useContext } from "react";
import type { Element, LayerStack } from "./layerStack";

/** Other projects shown as read-only layers (#319): a row each in the layer list, and the control to add one. */
export interface ProjectLayerRows {
  /** The other projects shown, by id, with their names, each a row `project:<id>`. */
  rows: readonly { id: string; name: string }[];
  /** A row's own settings: the elements it shows, its snapshot, refresh and remove. */
  settings: (id: string) => ReactNode;
  /** Under the list: add another project. */
  footer: ReactNode;
}

/** An open project's layer list for the map: the person's list, and the kinds of thing the project holds. */
export interface LayerStackState {
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  /** The elements the project has something in (only those get a row). */
  elements: readonly Element[];
  /** Other projects shown as layers. */
  projects?: ProjectLayerRows;
}

/** Set by an open project around its map; absent elsewhere (the list is then kept in this browser). */
export const LayerStackContext = createContext<LayerStackState | null>(null);

/** Purpose: the open project's layer list, for the map and its layer panel; null outside a project. */
export function useLayerStackState(): LayerStackState | null {
  return useContext(LayerStackContext);
}
