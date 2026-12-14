/**
 * The name an agent session is shown by (ADR-0035, migration 0043): its name with its model in brackets, such as
 * "bus n4 (Gemini)", or its name alone when its person gave no model.
 */

/** Most characters of a model. */
export const MAX_MODEL = 40;

/** Purpose: a model as stored: trimmed, null when empty. Inputs: what the person wrote. */
export function cleanModel(model: string | null | undefined): string | null {
  const m = (model ?? "").trim();
  return m ? m.slice(0, MAX_MODEL) : null;
}

/** Purpose: the shown name of an agent session. Inputs: its name and model. Output: "name (model)" or the name. */
export function agentLabel(name: string, model: string | null | undefined): string {
  const m = cleanModel(model);
  return m ? `${name} (${m})` : name;
}
