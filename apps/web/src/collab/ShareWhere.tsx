import { useEffect, useMemo } from "react";
import { legsToGeoJson } from "../features/street-lines/geojson";
import type { LineView } from "../features/street-lines/types";
import { fitShape, type Selected, type Shape, type Where } from "./live";

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * Tells the others in the project where this person is (10 §1.2 presence): the tab, the tool or view in it, and
 * the object selected: the street line being edited, or what the tool in use shared. Draws nothing.
 * Inputs: `street` is the street line open in the street tool (its id and route), if any; `selected` what another
 * tool shared.
 */
export function ShareWhere({
  send,
  tab,
  view,
  street,
  selected,
}: {
  send: (w: Where) => void;
  tab: string;
  view: string | null;
  street: { id: string; view: LineView | null } | null;
  selected: Selected | null;
}) {
  const streetShape = useMemo(
    (): Shape | null => (street?.view?.legs.length ? fitShape(legsToGeoJson(street.view) as Shape) : null),
    [street?.view],
  );
  const object = street ? { type: "street-line", id: street.id } : (selected?.object ?? null);
  const shape = street ? streetShape : (selected?.shape ?? null);
  useEffect(() => {
    send({
      tab: NAME.test(tab) ? tab : "plugin",
      view: view && NAME.test(view) ? view : null,
      object,
      shape,
    });
    // The object by its fields: a new object with the same type and id is no move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send, tab, view, object?.type, object?.id, shape]);
  return null;
}
