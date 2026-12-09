import type { AgentSessionsMessages } from "./en";

/** Agent session messages (it). */
export const agentSessionsIt = {
  "session.project": "Progetto",
  "session.choose": "Scegli un progetto",
  "session.account": "Nessun progetto: sessione dell’account",
  "session.help":
    "L’agente lavora solo in questo progetto e non raggiunge nessun altro tuo progetto. Una sessione dell’account non legge alcun progetto: può solo elencare, creare, copiare e aprire file di progetto. Per lavorare in un altro progetto, collega lì una nuova sessione.",
  "session.inProject": "Progetto: {project}",
  "session.accountBadge": "Sessione dell’account: solo elenca, crea, copia e apre progetti",
} satisfies AgentSessionsMessages;
