import type { AgentSessionsMessages } from "./en";

/** Agent session messages (pt). */
export const agentSessionsPt = {
  "session.project": "Projeto",
  "session.choose": "Escolher um projeto",
  "session.account": "Nenhum projeto: sessão da conta",
  "session.help":
    "O agente trabalha apenas neste projeto e não alcança nenhum dos seus outros projetos. Uma sessão da conta não lê nenhum projeto: só pode listar, criar, copiar e abrir arquivos de projeto. Para trabalhar em outro projeto, conecte uma nova sessão lá.",
  "session.inProject": "Projeto: {project}",
  "session.accountBadge": "Sessão da conta: apenas lista, cria, copia e abre projetos",
} satisfies AgentSessionsMessages;
