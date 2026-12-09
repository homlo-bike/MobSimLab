import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (es). */
export const agentExtrasEs = {
  "agentx.settings": "Ajustes",
  "agentx.projects": "Proyectos",
  "agentx.accessHelp":
    "Lo que este agente puede hacer en sus proyectos. Nunca obtiene más que su propio rol. Solo lectura: lee, pero no cambia nada ni inicia ejecuciones. Oculto: no ve el proyecto. Los proyectos que el agente crea quedan abiertos para él.",
  "agentx.default": "Otros proyectos",
  "agentx.access.write": "Usar y cambiar",
  "agentx.access.read": "Solo lectura",
  "agentx.access.none": "Oculto",
  "agentx.addProject": "Elija un proyecto",
  "agentx.add": "Añadir",
  "agentx.remove": "Quitar",
  "agentx.limits": "Límites diarios",
  "agentx.runsPerDay": "Ejecuciones al día",
  "agentx.computePerDay": "Minutos de worker al día",
  "agentx.noLimit": "Sin límite",
  "agentx.used": "En las últimas 24 horas: {runs} ejecuciones, {minutes} minutos de worker.",
  "agentx.save": "Guardar",
  "agentx.saved": "Guardado.",
} satisfies AgentExtrasMessages;
