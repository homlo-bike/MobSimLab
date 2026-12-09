import type { AgentSessionsMessages } from "./en";

/** Agent session messages (es). */
export const agentSessionsEs = {
  "session.project": "Proyectos en los que trabaja este agente",
  "session.choose": "Marca uno o más proyectos",
  "session.account": "Sin proyecto: sesión de cuenta",
  "session.help":
    "El agente trabaja solo en los proyectos que marques y no llega a ninguno de los demás. Una sesión de cuenta no lee ningún proyecto: solo puede listar, crear, copiar y abrir archivos de proyecto.",
  "session.inProject": "Proyectos: {projects}",
  "session.accountBadge": "Sesión de cuenta: solo lista, crea, copia y abre proyectos",
} satisfies AgentSessionsMessages;
