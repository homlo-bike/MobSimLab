import type { AgentSessionsMessages } from "./en";

/** Agent session messages (tr). */
export const agentSessionsTr = {
  "session.project": "Bu ajanın çalıştığı projeler",
  "session.choose": "Bir veya daha fazla proje işaretleyin",
  "session.account": "Proje yok: hesap oturumu",
  "session.help":
    "Ajan yalnızca işaretlediğiniz projelerde çalışır ve diğerlerinin hiçbirine ulaşmaz. Hesap oturumu hiçbir projeyi okumaz: yalnızca proje dosyalarını listeleyebilir, oluşturabilir, kopyalayabilir ve açabilir.",
  "session.inProject": "Projeler: {projects}",
  "session.accountBadge": "Hesap oturumu: yalnızca projeleri listeler, oluşturur, kopyalar ve açar",
} satisfies AgentSessionsMessages;
