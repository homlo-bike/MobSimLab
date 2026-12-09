import type { AgentSessionsMessages } from "./en";

/** Agent session messages (pl). */
export const agentSessionsPl = {
  "session.project": "Projekty, w których pracuje ten agent",
  "session.choose": "Zaznacz jeden lub więcej projektów",
  "session.account": "Bez projektu: sesja konta",
  "session.help":
    "Agent pracuje tylko w zaznaczonych projektach i nie sięga do żadnego innego. Sesja konta nie czyta żadnego projektu: może tylko wyświetlać, tworzyć, kopiować i otwierać pliki projektów.",
  "session.inProject": "Projekty: {projects}",
  "session.accountBadge": "Sesja konta: tylko wyświetla, tworzy, kopiuje i otwiera projekty",
} satisfies AgentSessionsMessages;
