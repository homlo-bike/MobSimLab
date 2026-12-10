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
  "agentx.access.propose": "Proponer cambios",
  "agentx.proposeHelp":
    "Proponer cambios: lo que el agente cambia en las partes guardadas del proyecto queda como propuesta para que usted la acepte o la rechace. Otros cambios se rechazan.",
  "agentx.changes": "Cambios",
  "agentx.noChanges": "Este agente no cambió nada en los últimos 30 días.",
  "agentx.session": "{project}, de {from} a {to}",
  "agentx.sessionParts": "Cambiado: {parts}",
  "agentx.undo": "Deshacer",
  "agentx.undone": "Deshecho",
  "agentx.undoConflict":
    "Alguien guardó {parts} después del agente. Deshacer igualmente también reemplaza esos cambios posteriores.",
  "agentx.undoAnyway": "Deshacer igualmente",
  "agentx.undoDone": "Deshecho: {parts}.",
  "agentx.proposals": "Propuestas de agentes",
  "agentx.proposal": "{client} propone cambios en {project}",
  "agentx.more": "Más cambios no mostrados: {count}",
  "agentx.partConflict": "Alguien guardó esto desde que el agente partió de ello.",
  "agentx.accept": "Aceptar",
  "agentx.reject": "Rechazar",
  "agentx.acceptConflict":
    "Alguien guardó {parts} desde que empezó el agente. Aceptar igualmente reemplaza esos cambios.",
  "agentx.acceptAnyway": "Aceptar igualmente",
  "agentx.acceptDone": "Guardado: {parts}.",
  "agentx.rejected": "Rechazada. No se guardó nada.",
  "agentx.op.added": "añadido",
  "agentx.op.removed": "quitado",
  "agentx.teams": "Equipos en el chat de agentes",
  "agentx.teamsHelp":
    "Nombres de equipo de este agente, separados por comas, por ejemplo tram o depots. Escribir @tram en el chat de agentes menciona a cada agente de ese equipo.",
} satisfies AgentExtrasMessages;
