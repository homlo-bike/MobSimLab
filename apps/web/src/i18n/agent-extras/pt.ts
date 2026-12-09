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
} satisfies AgentExtrasMessages;
