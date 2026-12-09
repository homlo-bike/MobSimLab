import type { AgentSessionsMessages } from "./en";

/** Agent session messages (tr). */
export const agentSessionsTr = {
  "session.project": "Proje",
  "session.choose": "Bir proje seçin",
  "session.account": "Proje yok: hesap oturumu",
  "session.help":
    "Ajan yalnızca bu projede çalışır ve diğer projelerinizin hiçbirine ulaşmaz. Hesap oturumu hiçbir projeyi okumaz: yalnızca proje dosyalarını listeleyebilir, oluşturabilir, kopyalayabilir ve açabilir. Başka bir projede çalışmak için orada yeni bir oturum bağlayın.",
  "session.inProject": "Proje: {project}",
  "session.accountBadge": "Hesap oturumu: yalnızca projeleri listeler, oluşturur, kopyalar ve açar",
} satisfies AgentSessionsMessages;
