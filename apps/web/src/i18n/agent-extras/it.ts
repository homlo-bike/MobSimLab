import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (it). */
export const agentExtrasIt = {
  "agentx.settings": "Impostazioni",
  "agentx.projects": "Progetti",
  "agentx.accessHelp":
    "Cosa può fare questo agente nei tuoi progetti. Non ottiene mai più del tuo ruolo. Sola lettura: legge, ma non cambia nulla e non avvia simulazioni. Nascosto: non vede il progetto. I progetti che l'agente crea restano aperti per lui.",
  "agentx.default": "Altri progetti",
  "agentx.access.write": "Usare e modificare",
  "agentx.access.read": "Sola lettura",
  "agentx.access.none": "Nascosto",
  "agentx.addProject": "Scegli un progetto",
  "agentx.add": "Aggiungi",
  "agentx.remove": "Rimuovi",
  "agentx.limits": "Limiti giornalieri",
  "agentx.runsPerDay": "Simulazioni al giorno",
  "agentx.computePerDay": "Minuti di worker al giorno",
  "agentx.noLimit": "Nessun limite",
  "agentx.used": "Nelle ultime 24 ore: {runs} simulazioni, {minutes} minuti di worker.",
  "agentx.save": "Salva",
  "agentx.saved": "Salvato.",
} satisfies AgentExtrasMessages;
