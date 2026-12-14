/**
 * Purpose: the name an agent session is shown by (ADR-0035, migration 0043): its name with its model in brackets,
 * such as "bus n4 (Gemini)", or its name alone when its person gave no model. The API's agent-label.ts does the same.
 */
export function agentLabel(name: string, model: string | null | undefined): string {
  const m = (model ?? "").trim();
  return m ? `${name} (${m})` : name;
}
