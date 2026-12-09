import type { AgentSessionsMessages } from "./en";

/** Agent session messages (es). */
export const agentSessionsEs = {
  "session.project": "Proyecto",
  "session.choose": "Elegir un proyecto",
  "session.account": "Sin proyecto: sesión de cuenta",
  "session.help":
    "El agente trabaja solo en este proyecto y no llega a ninguno de tus otros proyectos. Una sesión de cuenta no lee ningún proyecto: solo puede listar, crear, copiar y abrir archivos de proyecto. Para trabajar en otro proyecto, conecta allí una nueva sesión.",
  "session.inProject": "Proyecto: {project}",
  "session.accountBadge": "Sesión de cuenta: solo lista, crea, copia y abre proyectos",
} satisfies AgentSessionsMessages;
