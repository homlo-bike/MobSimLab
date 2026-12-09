import type { AgentSessionsMessages } from "./en";

/** Agent session messages (am). */
export const agentSessionsAm = {
  "session.project": "ይህ ወኪል የሚሠራባቸው ፕሮጀክቶች",
  "session.choose": "አንድ ወይም ከዚያ በላይ ፕሮጀክት ይምረጡ",
  "session.account": "ፕሮጀክት የለም፦ የመለያ ክፍለ ጊዜ",
  "session.help":
    "ወኪሉ በመረጧቸው ፕሮጀክቶች ብቻ ይሠራል፤ ወደ ሌሎች አይደርስም። የመለያ ክፍለ ጊዜ ምንም ፕሮጀክት አያነብም፤ የፕሮጀክት ፋይሎችን መዘርዘር፣ መፍጠር፣ መቅዳትና መክፈት ብቻ ይችላል።",
  "session.inProject": "ፕሮጀክቶች፦ {projects}",
  "session.accountBadge": "የመለያ ክፍለ ጊዜ፦ ፕሮጀክቶችን መዘርዘር፣ መፍጠር፣ መቅዳትና መክፈት ብቻ",
} satisfies AgentSessionsMessages;
