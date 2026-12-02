import { createContext, useContext } from "react";
import type { Element, LayerStack } from "./layerStack";

/** An open project's layer list for the map: the person's list, and the kinds of thing the project holds. */
export interface LayerStackState {
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  /** The elements the project has something in (only those get a row). */
  elements: readonly Element[];
}

/** Set by an open project around its map; absent elsewhere (the list is then kept in this browser). */
export const LayerStackContext = createContext<LayerStackState | null>(null);

/** Purpose: the open project's layer list, for the map and its layer panel; null outside a project. */
export function useLayerStackState(): LayerStackState | null {
  return useContext(LayerStackContext);
}
