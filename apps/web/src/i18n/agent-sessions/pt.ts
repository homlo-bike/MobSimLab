import type { AgentSessionsMessages } from "./en";

/** Agent session messages (pt). */
export const agentSessionsPt = {
  "session.project": "Projetos em que este agente trabalha",
  "session.choose": "Marque um ou mais projetos",
  "session.account": "Nenhum projeto: sessão da conta",
  "session.help":
    "O agente trabalha apenas nos projetos marcados e não alcança nenhum dos outros. Uma sessão da conta não lê nenhum projeto: só pode listar, criar, copiar e abrir arquivos de projeto.",
  "session.inProject": "Projetos: {projects}",
  "session.accountBadge": "Sessão da conta: apenas lista, cria, copia e abre projetos",
} satisfies AgentSessionsMessages;
