import type { AgentSessionsMessages } from "./en";

/** Agent session messages (am). */
export const agentSessionsAm = {
  "session.project": "ፕሮጀክት",
  "session.choose": "ፕሮጀክት ይምረጡ",
  "session.account": "ፕሮጀክት የለም፦ የመለያ ክፍለ ጊዜ",
  "session.help":
    "ወኪሉ በዚህ አንድ ፕሮጀክት ብቻ ይሠራል፤ ወደ ሌሎች ፕሮጀክቶችዎ አይደርስም። የመለያ ክፍለ ጊዜ ምንም ፕሮጀክት አያነብም፤ የፕሮጀክት ፋይሎችን መዘርዘር፣ መፍጠር፣ መቅዳትና መክፈት ብቻ ይችላል። በሌላ ፕሮጀክት ለመሥራት እዚያ አዲስ ክፍለ ጊዜ ያገናኙ።",
  "session.inProject": "ፕሮጀክት፦ {project}",
  "session.accountBadge": "የመለያ ክፍለ ጊዜ፦ ፕሮጀክቶችን መዘርዘር፣ መፍጠር፣ መቅዳትና መክፈት ብቻ",
} satisfies AgentSessionsMessages;
