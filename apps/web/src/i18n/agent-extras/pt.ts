import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (pt). */
export const agentExtrasPt = {
  "agentx.settings": "Configurações",
  "agentx.projects": "Projetos",
  "agentx.accessHelp":
    "O que este agente pode fazer nos seus projetos. Ele nunca recebe mais do que o seu próprio papel. Somente leitura: lê, mas não muda nada nem inicia execuções. Oculto: não vê o projeto. Os projetos que o agente cria continuam abertos para ele.",
  "agentx.default": "Outros projetos",
  "agentx.access.write": "Usar e alterar",
  "agentx.access.read": "Somente leitura",
  "agentx.access.none": "Oculto",
  "agentx.addProject": "Escolha um projeto",
  "agentx.add": "Adicionar",
  "agentx.remove": "Remover",
  "agentx.limits": "Limites diários",
  "agentx.runsPerDay": "Execuções por dia",
  "agentx.computePerDay": "Minutos de worker por dia",
  "agentx.noLimit": "Sem limite",
  "agentx.used": "Nas últimas 24 horas: {runs} execuções, {minutes} minutos de worker.",
  "agentx.save": "Salvar",
  "agentx.saved": "Salvo.",
  "agentx.access.propose": "Propor alterações",
  "agentx.proposeHelp":
    "Propor alterações: o que o agente altera nas partes salvas do projeto fica como proposta para você aceitar ou rejeitar. Outras alterações são recusadas.",
  "agentx.changes": "Alterações",
  "agentx.noChanges": "Este agente não alterou nada nos últimos 30 dias.",
  "agentx.session": "{project}, de {from} a {to}",
  "agentx.sessionParts": "Alterado: {parts}",
  "agentx.undo": "Desfazer",
  "agentx.undone": "Desfeito",
  "agentx.undoConflict":
    "Alguém salvou {parts} depois do agente. Desfazer mesmo assim também substitui essas alterações posteriores.",
  "agentx.undoAnyway": "Desfazer mesmo assim",
  "agentx.undoDone": "Desfeito: {parts}.",
  "agentx.proposals": "Propostas de agentes",
  "agentx.proposal": "{client} propõe alterações em {project}",
  "agentx.more": "Mais alterações não mostradas: {count}",
  "agentx.partConflict": "Alguém salvou isto desde que o agente partiu desta versão.",
  "agentx.accept": "Aceitar",
  "agentx.reject": "Rejeitar",
  "agentx.acceptConflict":
    "Alguém salvou {parts} desde que o agente começou. Aceitar mesmo assim substitui essas alterações.",
  "agentx.acceptAnyway": "Aceitar mesmo assim",
  "agentx.acceptDone": "Salvo: {parts}.",
  "agentx.rejected": "Rejeitada. Nada foi salvo.",
  "agentx.op.added": "adicionado",
  "agentx.op.removed": "removido",
  "agentx.teams": "Equipes no chat de agentes",
  "agentx.teamsHelp":
    "Nomes de equipe deste agente, separados por vírgulas, por exemplo tram ou depots. Escrever @tram no chat de agentes menciona cada agente dessa equipe.",
} satisfies AgentExtrasMessages;
