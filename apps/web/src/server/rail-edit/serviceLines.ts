/** The railway changes for agents that add, change or remove a service line (`railEdit.ts`, `railwayChange`). */
import { addLine, removeLine, updateLine } from "../../features/railways/serviceLines";
import type { ServiceLine } from "../../features/railways/types";
import { vehiclesOffFrom } from "../../workspace/preferences";
import type { RailEditAsk } from "../railEdit";
import { type Change, checkLine, line, LINE_KEYS, pickKeys, setProps, tidy } from "./common";

/** Purpose: add a service line with the properties an agent gave, refused when the timetables cannot run it. Side effects: sets the change's railway and the line made. */
export function addLineChange(ch: Change, ask: Extract<RailEditAsk, { action: "add_line" }>): void {
  const view = ch.e.build(ch.doc, null);
  const [d, id] = addLine(ch.doc, (view.params.platform_length_m ?? 120) - 5, {
    empty: true,
    vehiclesOff: vehiclesOffFrom(ch.prefs),
    electrification: view.params.electrification,
    view,
  });
  const l = tidy(
    setProps(
      d.lines!.find((x) => x.id === id)!,
      pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>,
    ),
  );
  checkLine(ch, l);
  ch.doc = updateLine(d, id, () => l);
  ch.made = id;
}

/** Purpose: change a service line found by its id or its name. Side effects: sets the change's railway and what it made. */
export function changeLineChange(ch: Change, ask: Extract<RailEditAsk, { action: "change_line" }>): void {
  const old = line(ch, ask.line);
  const l = tidy(setProps(old, pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>));
  checkLine(ch, l);
  ch.doc = updateLine(ch.doc, old.id, () => l);
  ch.made = old.id;
}

/** Purpose: remove a service line found by its id or its name. Side effects: sets the change's railway. */
export function removeLineChange(ch: Change, ask: Extract<RailEditAsk, { action: "remove_line" }>): void {
  ch.doc = removeLine(ch.doc, line(ch, ask.line).id);
}
