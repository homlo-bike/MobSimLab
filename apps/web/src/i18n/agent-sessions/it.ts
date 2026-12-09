import type { AgentSessionsMessages } from "./en";

/** Agent session messages (it). */
export const agentSessionsIt = {
  "session.project": "Progetti in cui lavora questo agente",
  "session.choose": "Seleziona uno o più progetti",
  "session.account": "Nessun progetto: sessione dell’account",
  "session.help":
    "L’agente lavora solo nei progetti selezionati e non raggiunge nessuno degli altri. Una sessione dell’account non legge alcun progetto: può solo elencare, creare, copiare e aprire file di progetto.",
  "session.inProject": "Progetti: {projects}",
  "session.accountBadge": "Sessione dell’account: solo elenca, crea, copia e apre progetti",
} satisfies AgentSessionsMessages;
