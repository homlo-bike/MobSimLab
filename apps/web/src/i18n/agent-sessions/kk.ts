import type { AgentSessionsMessages } from "./en";

/** Agent session messages (kk). */
export const agentSessionsKk = {
  "session.project": "Жоба",
  "session.choose": "Жобаны таңдаңыз",
  "session.account": "Жоба жоқ: тіркелгі сеансы",
  "session.help":
    "Агент тек осы бір жобада жұмыс істейді және басқа жобаларыңызға жетпейді. Тіркелгі сеансы ешбір жобаны оқымайды: ол тек жоба файлдарын тізімдей, жасай, көшіре және аша алады. Басқа жобада жұмыс істеу үшін сол жерде жаңа сеанс қосыңыз.",
  "session.inProject": "Жоба: {project}",
  "session.accountBadge": "Тіркелгі сеансы: тек жобаларды тізімдейді, жасайды, көшіреді және ашады",
} satisfies AgentSessionsMessages;
