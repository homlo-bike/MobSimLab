import type { AgentSessionsMessages } from "./en";

/** Agent session messages (kk). */
export const agentSessionsKk = {
  "session.project": "Агент жұмыс істейтін жобалар",
  "session.choose": "Бір не бірнеше жобаны белгілеңіз",
  "session.account": "Жоба жоқ: тіркелгі сеансы",
  "session.help":
    "Агент тек белгіленген жобаларда жұмыс істейді және басқаларына жетпейді. Тіркелгі сеансы ешбір жобаны оқымайды: ол тек жоба файлдарын тізімдей, жасай, көшіре және аша алады.",
  "session.inProject": "Жобалар: {projects}",
  "session.accountBadge": "Тіркелгі сеансы: тек жобаларды тізімдейді, жасайды, көшіреді және ашады",
} satisfies AgentSessionsMessages;
