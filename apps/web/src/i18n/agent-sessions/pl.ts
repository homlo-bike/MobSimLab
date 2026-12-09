import type { AgentSessionsMessages } from "./en";

/** Agent session messages (pl). */
export const agentSessionsPl = {
  "session.project": "Projekt",
  "session.choose": "Wybierz projekt",
  "session.account": "Bez projektu: sesja konta",
  "session.help":
    "Agent pracuje tylko w tym jednym projekcie i nie sięga do żadnego z Twoich innych projektów. Sesja konta nie czyta żadnego projektu: może tylko wyświetlać, tworzyć, kopiować i otwierać pliki projektów. Aby pracować w innym projekcie, połącz tam nową sesję.",
  "session.inProject": "Projekt: {project}",
  "session.accountBadge": "Sesja konta: tylko wyświetla, tworzy, kopiuje i otwiera projekty",
} satisfies AgentSessionsMessages;
