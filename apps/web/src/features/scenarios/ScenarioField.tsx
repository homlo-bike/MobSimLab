import { useI18n } from "../../i18n/i18n";
import type { ObjectRef } from "./model";
import { useScenariosState } from "./useScenarios";

/**
 * Purpose: the Scenarios part of an object's settings: a box for each scenario of the project, ticked for those
 * the object belongs to. An object belongs to one scenario at least, so the last ticked box cannot be cleared. A
 * scenario with its own setup of the same street or junction cannot be ticked: its setup would be lost.
 * Inputs: where the object is (its drawing, list and key). Output: nothing until the object is saved.
 * Side effects: changes the object's scenarios in its drawing.
 */
export function ScenarioField({ object, className = "" }: { object: ObjectRef; className?: string }) {
  const { t } = useI18n();
  const state = useScenariosState();
  if (!state) return null;
  const members = state.membersOf(object);
  if (!members) return null;
  const set = new Set(members);
  const taken = new Set(state.takenBy(object));
  return (
    <fieldset className={`m-0 mt-3 min-w-0 border-0 p-0 ${className}`} disabled={!state.editable}>
      <legend className="p-0 text-xs font-semibold text-slate-600">{t("scn2.field")}</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {state.list.map((s) => {
          const on = set.has(s.id);
          const own = !on && taken.has(s.id);
          return (
            <label
              key={s.id}
              className="flex min-h-9 items-center gap-2 text-sm"
              title={own ? t("scn2.ownSetup") : undefined}
            >
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={on}
                disabled={own || (on && set.size === 1)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? state.list.map((x) => x.id).filter((id) => set.has(id) || id === s.id)
                    : members.filter((id) => id !== s.id);
                  state.setMembers(object, next);
                }}
              />
              <span className={s.archived ? "text-slate-500" : ""}>
                {s.name}
                {s.archived ? ` (${t("scn2.archived")})` : ""}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
